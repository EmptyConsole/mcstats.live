package dev.mcserverstats.chatlog;

import java.nio.file.Path;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import dev.mcserverstats.liveview.LiveSettings;
import dev.mcserverstats.liveview.LiveviewMod;
import dev.mcserverstats.liveview.relay.RelayLink;
import com.mojang.brigadier.CommandDispatcher;
import dev.mcserverstats.compat.Platform;
import dev.mcserverstats.shell.Shell;
import net.minecraft.ChatFormatting;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.HoverEvent;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.network.chat.Style;
import net.minecraft.network.chat.TextColor;
import net.minecraft.network.chat.contents.TranslatableContents;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
//#if MC >= 26.2
import net.minecraft.world.entity.EntityTypes;
//#else
//$$ import net.minecraft.world.entity.EntityType;
//#endif
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.TooltipFlag;
import net.minecraft.world.scores.PlayerTeam;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

// Records public chat (plus joins, leaves, deaths and advancements) and hands it to the
// uploader, which sends it to the dashboard in the background. Private messages
// (/msg, /tell) are only recorded while the server's admins have switched that on (PlayersWhispers), /teammsg never. Also reports what each player is wearing and
// carrying (GearReporter) and their advancements (AdvancementReporter), for their dashboard page,
// shows chat sent from the dashboard in game (WebChatLink), and reports who's online (OnlineReporter).
//
// Nothing here knows which loader it runs on. It's part of the core (2.15.0, dev.mcserverstats.shell.Shell): CoreMain
// makes one, and the Fabric mod, the Paper plugin and the Forge mod call its methods from their own events through
// Shell.core(), in the order each method's comment gives. A newer core can take over while the server runs (detach,
// then the new one's attach).
public final class ChatLogMod {
	public static final Logger LOG = LoggerFactory.getLogger("mcstats-chat");

	// Player names (Java, or Bedrock through Floodgate's "." prefix); mobs' insertions are UUIDs.
	private static final Pattern PLAYER_NAME = Pattern.compile("[A-Za-z0-9_.]{1,20}");

	private final Path dir;
	private final String version; // this mod's
	private final Uploader uploader;
	private final WebChatLink link;
	private final LiveviewMod liveview;
	private final OnlineReporter online;
	private final GearReporter gear;
	private final PackLooks packLooks;
	private final McstatsMenus menus;
	private final AdvancementReporter advancements;
	private final TrackingNotice notice;
	private final dev.mcserverstats.rewind.Rewinds rewinds;
	private final AutoUpdater updater;
	private final Setup setup;
	private volatile MinecraftServer server;
	private static volatile MinecraftServer current; // the same, for the static helpers
	private static volatile ChatLogMod instance; // for the whisper and system-message hooks
	// "msg Name text", "tell Name text" or "w Name text", as the command arrives (no slash)
	private static final Pattern WHISPER_COMMAND = Pattern.compile("(?i)/?(?:msg|tell|w)\\s+([A-Za-z0-9_.]{1,20})\\s+(\\S.*)", Pattern.DOTALL);
	// set while this mod posts a web message itself, so the system-message logger doesn't log it again
	private boolean postingWeb;
	// whispers between players in game, for admins who see them all
	private final PlayersWhispers whispers = new PlayersWhispers(this::sendWhisper);

	// dir: the folder the mod's files go in (config/ on Fabric, plugins/mcstats/ on Paper). version: this mod's.
	// minecraft: the game's, which goes in the User-Agent too (2.3.0), so the dashboard can offer the jar built
	// for it; so does the platform when it isn't Fabric ("… (Minecraft 26.2) Paper"), for the same reason.
	public ChatLogMod(Path dir, String version, String minecraft) {
		this.dir = dir;
		this.version = version;
		String agent = "mcstats-chat/" + version + " (Minecraft " + minecraft + ")"
				+ (Platform.name().equals("Fabric") ? "" : " " + Platform.name());
		uploader = new Uploader(dir.resolve("mcstats-chat.properties"), dir.resolve("mcstats-chat-pending.json"), agent);
		link = new WebChatLink(uploader::config, uploader::linkDownFor, agent, new WebChatLink.Handler() {
			@Override
			public CompletableFuture<String> say(String name, String text, boolean log, java.util.function.BooleanSupplier claim) {
				return webMessage(name, text, log, claim);
			}

			@Override
			public CompletableFuture<String> sayFromDiscord(String name, String text, boolean guest, boolean log, java.util.function.BooleanSupplier claim) {
				return discordMessage(name, text, guest, log, claim);
			}

			@Override
			public CompletableFuture<String> whisper(String from, String to, String text, java.util.function.BooleanSupplier claim) {
				return webWhisper(from, to, text, claim);
			}

			@Override
			public void update(JsonObject m) {
				newUpdate(m);
			}

			@Override
			public void moderation(JsonObject m) {
				rewinds().settings(m, server);
			}

			@Override
			public CompletableFuture<String> record(String player, int minutes, String who) {
				MinecraftServer s = server;
				if (s == null) return CompletableFuture.completedFuture("The server is starting or stopping.");
				CompletableFuture<String> done = new CompletableFuture<>();
				s.execute(() -> {
					String why = rewinds().record(s, null, who, player, minutes);
					done.complete(why == null ? "" : why);
				});
				return done;
			}

			@Override
			public void connected() {
				rewinds().connected(server);
			}

			@Override
			public void commands(java.util.List<String> off) {
				McstatsCommands.setOff(off, server);
			}

			@Override
			public void whispers(boolean log) {
				whispers.set(log);
			}
		});
		instance = this;
		// a newer version, downloaded and put in place of this jar when the dashboard offers it (2.14.0)
		// only a core starting with the server clears the jar's folder: after an update was put in place, the .jar.old
		// there is the one the shell is still running from
		updater = new AutoUpdater(version, dev.mcserverstats.compat.Platform.name().toLowerCase(java.util.Locale.ROOT), agent, uploader::config, Shell::jar, Shell.staged(), Shell.bundled() && Shell.staged() == null, Shell::staged,
				st -> link.tell(st.json()), this::tellOperators, this::updateReady);

		// Liveview (dev.mcserverstats.liveview): the dashboard's admins watching the world. It has its own
		// connection for the view, opened only while someone watches; what it needs from this side is the
		// settings, where the dashboard is, and the web chat connection for the handshake. That connection is open
		// whenever Liveview is on, web chat or not (2.8.0).
		liveview = new LiveviewMod(
				() -> {
					Config c = uploader.config();
					return c.ready() ? c.liveview() : LiveSettings.DEFAULT.off();
				},
				() -> relayTarget(uploader.config(), agent),
				() -> link.sendLiveInfo());
		link.live(new WebChatLink.Live() {
			@Override
			public String info() {
				return liveview.info();
			}

			@Override
			public void open() {
				liveview.requestRelay();
			}

			@Override
			public void verify(String level, String key, String who, java.util.function.BiConsumer<String, String> done) {
				liveview.verify(level, key, who, r -> done.accept(r.ok() ? null : r.error(), r.keyId()));
			}
		});

		// Moderation (dev.mcserverstats.rewind, 2.26.0): players flagged for cheating are recorded in 3D, for the dashboard's
		// Moderation page. It borrows Liveview's view of the world, so liveview=false means none of this either.
		rewinds = new dev.mcserverstats.rewind.Rewinds(dir.resolve("mcstats-moderation.json"), liveview, () -> {
			Config c = uploader.config();
			return c.ready() ? new String[] {c.url().replaceFirst("/chat/?$", "/"), c.token(), agent, c.backend()} : null;
		}, this::page, () -> uploader.config().ready() && uploader.config().liveview().enabled(), link::tell);
		rewinds.say((p, message) -> unlogged(message, () -> p.sendSystemMessage(message)));

		online = new OnlineReporter(uploader);
		// /mcstats: menus for stats, and for players to choose how they look on the dashboard (sent with the gear)
		ProfileStore profiles = new ProfileStore(dir.resolve("mcstats-profiles.json"));
		gear = new GearReporter(uploader, profiles);
		// custom items' looks from the server's resource pack (2.5.0), whose pictures go up when the dashboard asks
		packLooks = new PackLooks(dir.resolve("mcstats-pack-cache"), uploader::config, agent);
		GearReporter.looks = packLooks;
		uploader.packAssets(sha -> {
			PackLooks.Asset skin = gear.eagler().asset(sha);
			return skin != null ? skin : packLooks.asset(sha);
		});
		// players connect their mcstats account in game (2.3.0), to chat as themselves from the website
		McstatsCommands.load(dir.resolve("mcstats-commands-off.txt")); // the ones switched off on the dashboard (2.4.0)
		menus = new McstatsMenus(profiles, this::page, new Accounts(link));
		advancements = new AdvancementReporter(uploader);
		// "this server's stats are tracked by mcstats", 5 seconds after each join and every 15 minutes (unless
		// notice_every_15_minutes=false; notice_first_join_only=true keeps the one after a join to a player's first)
		notice = new TrackingNotice(this::page, this::unlogged, this::noticeToEveryone, () -> uploader.config().noticeEvery15Minutes(),
				() -> uploader.config().noticeFirstJoinOnly());
		setup = new Setup(uploader, agent, () -> server, this::page, this::unlogged);
		uploader.onMoved(notice::moved); // not again for a player who only changed servers on a network (2.38.0)
	}

	// This server's pages on the dashboard ("https://…/<server>/"), or null while nobody has said: the web chat
	// connection's hello says it, and so does every upload (2.7.1), which is how a server with web_chat=false
	// knows it. Without it there's nothing to link to, and the tracking notice isn't sent.
	private String page() {
		String p = link.page();
		return p != null ? p : uploader.page();
	}

	dev.mcserverstats.rewind.Rewinds rewinds() {
		return rewinds;
	}

	public LiveviewMod liveview() {
		return liveview;
	}

	/* ---------- what the entry points call ---------- */

	// Before the worlds load (Fabric SERVER_STARTING; Paper: onEnable).
	public void starting(MinecraftServer s) {
		liveview.starting(s);
	}

	// Once the server is up (Fabric SERVER_STARTED; Paper: its first tick).
	public void started(MinecraftServer s) {
		liveview.started(s, dir);
		this.server = s;
		current = s;
		uploader.start();
		packLooks.started(s);
		gear.eagler().start(s);
		uploader.add("server", null, null, null, null, "Server started");
		link.start();
		advancements.sendTree(s);
		notice.started();
		startRestartClock(s);
		rewinds.started();
		setup.started();
	}

	// When it starts to stop (Fabric SERVER_STOPPING; Paper: onDisable).
	public void stopping(MinecraftServer s) {
		stopRestartClock();
		rewinds.stopping();
		liveview.stopping(s);
		link.stop();
		uploader.add("server", null, null, null, null, "Server stopped");
		online.stopping(s);
	}

	// Once it has stopped (Fabric SERVER_STOPPED; Paper: onDisable, after stopping).
	public void stopped(MinecraftServer s) {
		uploader.stop(true);
		updater.stop();
		packLooks.stop();
		gear.eagler().stop();
		this.server = null;
		current = null;
	}

	// A newer mcstats is taking over while the server runs (2.15.0, Shell.live): everything stops as at a server stop,
	// except that nothing says the server stopped, everyone on stays online, and what's waiting to be sent is saved
	// at once for the newer one to send (it reads the same file), so the server isn't held up. mcstats menus open
	// are closed, as they belong to this version.
	public void detach(MinecraftServer s) {
		for (ServerPlayer p : s.getPlayerList().getPlayers()) {
			if (p.containerMenu instanceof ChestGui) p.closeContainer();
		}
		stopRestartClock();
		rewinds.detach(); // (sends what was being recorded by itself: the game goes on meanwhile)
		liveview.stopping(s);
		link.stop();
		uploader.stop(false);
		updater.stop();
		packLooks.stop();
		gear.eagler().stop();
		this.server = null;
		if (current == s) current = null;
		if (instance == this) instance = null;
	}

	// This version takes over on a server that's already running (Shell.live): what starting and started do, without
	// saying the server started. Operators online are told.
	public void attach(MinecraftServer s) {
		liveview.starting(s);
		liveview.started(s, dir);
		this.server = s;
		current = s;
		uploader.start();
		packLooks.started(s);
		gear.eagler().start(s);
		link.start();
		advancements.sendTree(s);
		notice.started();
		startRestartClock(s);
		rewinds.started();
		MutableComponent msg = Component.empty()
				.append(Component.literal("[mcstats] ").withStyle(ChatFormatting.GRAY))
				.append(Component.literal("Now running " + version + ", started without a restart.").withStyle(ChatFormatting.GREEN));
		for (ServerPlayer p : s.getPlayerList().getPlayers()) {
			if (dev.mcserverstats.compat.Compat.admins().test(p.createCommandSourceStack())) unlogged(msg, () -> p.sendSystemMessage(msg));
		}
	}

	// The commands are being built (at start and on /reload).
	public void registerCommands(CommandDispatcher<CommandSourceStack> dispatcher) {
		liveview.registerCommands(dispatcher);
		McstatsCommands.register(dispatcher, menus, rewinds, setup);
	}

	// A player joined: they're told the server's stats are tracked by mcstats (TrackingNotice), and operators
	// hear about a newer mod each time they join (UpdateNotice), and that it isn't linked while it isn't (Setup).
	public void joined(ServerPlayer player) {
		gear.joined(player);
		notice.joined(player);
		tellUpdate(player);
		setup.joined(player);
	}

	// The end of every server tick.
	public void tick(MinecraftServer s) {
		rewinds.tick(s); // (first: a rewind's clock is the tick Liveview's samples are then from)
		liveview.tick(s);
		online.tick(s);
		gear.tick(s);
		ChestGui.runQueued(s);
		advancements.tick(s);
		notice.tick(s);
		logSentToEveryone(s);
	}

	// auto_restart=when_empty (2.15.0): with a newer version in place that needs a restart to start, restart once
	// nobody has been on for this long.
	private static final long EMPTY_FOR_MS = 5 * 60_000L;
	private long emptySince;
	private boolean restarting;
	// The check runs every 20 seconds from a clock of its own, not from server ticks: since 1.21.2 an empty server
	// stops ticking after pause-when-empty-seconds (60 by default), which is exactly when this has to keep going. The
	// check itself still runs on the server thread, whose queued tasks run while it's paused.
	private ScheduledExecutorService restartClock;

	private void startRestartClock(MinecraftServer s) {
		stopRestartClock();
		ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor(r -> {
			Thread t = new Thread(r, "mcstats-restart-clock");
			t.setDaemon(true);
			return t;
		});
		restartClock = clock;
		clock.scheduleWithFixedDelay(() -> s.execute(() -> {
			if (restartClock == clock) restartWhenEmpty(s);
		}), 20, 20, TimeUnit.SECONDS);
	}

	private void stopRestartClock() {
		ScheduledExecutorService clock = restartClock;
		restartClock = null;
		if (clock != null) clock.shutdownNow();
	}

	private void restartWhenEmpty(MinecraftServer s) {
		String staged = Shell.staged();
		if (restarting || staged == null || staged.equals(version) || !uploader.config().autoRestart()
				|| !s.getPlayerList().getPlayers().isEmpty()) {
			emptySince = 0;
			return;
		}
		long now = System.currentTimeMillis();
		if (emptySince == 0) {
			emptySince = now;
			return;
		}
		if (now - emptySince < EMPTY_FOR_MS) return;
		restarting = true;
		LOG.warn("Restarting the server to start mcstats {}: nobody has been on for {} minutes (auto_restart=when_empty in {}mcstats-chat.properties)",
				staged, EMPTY_FOR_MS / 60_000, Platform.configFolder());
		Shell.restart(s);
	}

	// Data packs were reloaded (/reload), which can change the advancements and what items' tooltips say.
	public void dataPacksReloaded(MinecraftServer s) {
		advancements.sendTree(s);
		gear.readAgain();
	}

	// A player's chat message. name: their name as chat shows it (team prefix, colors, click-to-insert).
	// recentChat runs whatever record_chat says, so the message isn't logged a second way as a server message.
	public void chat(ServerPlayer sender, Component name, String text) {
		online.active(sender.getUUID()); // (for who's AFK, whatever record_chat says)
		recentChat(sender.getScoreboardName(), text);
		if (!uploader.recordChat()) return;
		uploader.add("chat", sender.getUUID(), sender.getScoreboardName(), styled(name, 8), null, text);
	}

	// /say ("say") and /me ("emote"). Other command messages (like /teammsg) only go to some players, so they're
	// not passed here. player: who ran it, if a player did; who: the source's name (Server, a command block's).
	public void sayCommand(String kind, ServerPlayer player, String who, Component name, String text) {
		recentChat(who, text);
		if (!uploader.recordChat()) return;
		uploader.add(kind, player == null ? null : player.getUUID(), who, styled(name, 8), null, text);
	}

	// A system message broadcast to everyone (joins, leaves, deaths, advancements, …).
	public void gameMessage(MinecraftServer s, Component message, boolean overlay) {
		if (overlay) return;
		broadcastThisTick.add(message.getString()); // so playerMessage doesn't log it a second time
		recent(message.getString());
		if (!postingWeb && uploader.systemMessages()) systemMessage(s, message, null, null);
	}

	// The same for a message the platform says is a join, leave, death or advancement (Paper's events), so it's
	// logged as that kind about that player even when a plugin has worded it its own way.
	public void announced(MinecraftServer s, Component message, String kind, ServerPlayer about) {
		recent(message.getString());
		if (uploader.systemMessages()) systemMessage(s, message, kind, about);
	}

	/* ---------- messages players were sent one by one, as seen on the network (Paper) ---------- */

	// Texts this mod sent itself or logged already in the last few seconds, so a copy seen going out to each
	// player isn't logged again; and chat lines (name, text), which a chat plugin may send on as system messages
	// ("<Name> text"). Only the Paper plugin reads these; Fabric sees its own sends on the server thread.
	private static final java.util.Map<String, Long> RECENT = new java.util.concurrent.ConcurrentHashMap<>();
	private static final java.util.Map<java.util.Map.Entry<String, String>, Long> RECENT_CHAT = new java.util.concurrent.ConcurrentHashMap<>();
	private static final long RECENT_NANOS = 5_000_000_000L;

	private static <K> void remember(java.util.Map<K, Long> map, K key) {
		long now = System.nanoTime();
		if (map.size() > 500) map.values().removeIf(t -> now - t > RECENT_NANOS);
		map.put(key, now);
	}

	private static void recent(String text) {
		if (text != null && !text.isBlank()) remember(RECENT, text);
	}

	private static void recentChat(String name, String text) {
		if (name != null && text != null && !text.isBlank()) remember(RECENT_CHAT, java.util.Map.entry(name, text));
	}

	// Whether `text` is one of those: this mod's own, already logged, or a chat line passed on.
	public static boolean recentlySeen(String text) {
		long now = System.nanoTime();
		Long at = RECENT.get(text);
		if (at != null && now - at <= RECENT_NANOS) return true;
		for (java.util.Map.Entry<java.util.Map.Entry<String, String>, Long> e : RECENT_CHAT.entrySet()) {
			if (now - e.getValue() <= RECENT_NANOS && text.contains(e.getKey().getKey()) && text.contains(e.getKey().getValue())) return true;
		}
		return false;
	}

	// A system message every player on got, one by one: logged as a server message (unless system messages are off).
	public void sentToEveryone(MinecraftServer s, Component message) {
		if (uploader.systemMessages()) systemMessage(s, message, null, null);
	}

	// The "tracked by mcstats.live" message everyone on got (TrackingNotice): always logged as a server message,
	// whatever system_messages says, since it's how the chat log shows players were told (2.9.2).
	// id: the same on every server of a network, which all send it at once, so the chat log has it once (2.38.0).
	private void noticeToEveryone(String id, Component message) {
		uploader.addShared(id, message.getString());
	}

	// Where Liveview connects: /api/ingest/liveview next to the chat url, with the same token. Null until
	// the mod is set up.
	private static RelayLink.Target relayTarget(Config c, String userAgent) {
		if (!c.ready()) return null;
		try {
			java.net.URI uri = java.net.URI.create(c.url().replaceFirst("/chat/?$", "/liveview").replaceFirst("^http", "ws"));
			return new RelayLink.Target(uri, c.token(), userAgent, c.backend());
		} catch (IllegalArgumentException e) {
			return null;
		}
	}

	// A message sent from the dashboard by a roster player: shown to everyone as "[Web] <name> text",
	// the name in their team's colors, and logged as their chat (marked as from the web). An admin's
	// (name null) shows as "[Web] [Admin] text" with the tag in yellow. Runs on the server thread;
	// the answer is "" when it was shown.
	// `claim` says whether it's still wanted: false once the wait for the server thread ran out and the
	// sender was told it wasn't shown, so it mustn't turn up afterwards.
	// log: false when another server of the network logs the same message (2.18.0), so it's shown here but not logged.
	private CompletableFuture<String> webMessage(String name, String text, boolean log, java.util.function.BooleanSupplier claim) {
		MinecraftServer s = server;
		if (s == null) return CompletableFuture.completedFuture("the server is starting or stopping");
		CompletableFuture<String> done = new CompletableFuture<>();
		s.execute(() -> {
			if (!claim.getAsBoolean()) return;
			try {
				Component who;
				MutableComponent line = Component.empty().append(Component.literal("[Web] ").withStyle(ChatFormatting.GRAY));
				if (name == null) {
					who = Component.literal("[Admin]").withStyle(ChatFormatting.YELLOW);
					line.append(who).append(" ").append(Component.literal(text));
				} else {
					who = PlayerTeam.formatNameForTeam(teamOf(s, name), Component.literal(name).withStyle(st -> st.withInsertion(name)));
					line.append(Component.translatable("chat.type.text", who, Component.literal(text)));
				}
				postingWeb = true;
				recent(line.getString());
				try {
					s.getPlayerList().broadcastSystemMessage(line, false);
				} finally {
					postingWeb = false;
				}
				if (!log) {
					// another server of the network logs it
				} else if (name == null) {
					uploader.add("chat", null, null, styled(who, 8), null, text, "admin");
				} else {
					ServerPlayer online = s.getPlayerList().getPlayerByName(name);
					uploader.add("chat", online == null ? null : online.getUUID(), name, styled(who, 8), null, text, "web");
				}
				if (log) uploader.flushSoon();
				done.complete("");
			} catch (RuntimeException e) {
				LOG.error("Couldn't show a web chat message", e);
				done.complete("the server couldn't show it");
			}
		});
		return done;
	}

	// Discord's blurple, for the [Discord] tag.
	private static final TextColor DISCORD = TextColor.fromRgb(0x5865F2);

	// A message sent from Discord with /say (2.4.0): "[Discord] <name> text". A linked player's name is in their
	// team's colors and logged as their chat, like one from the dashboard; a guest's (someone on Discord who isn't
	// linked to a player) is grey, italic and ends in *, and is logged under no player, so it can't pass for one.
	// Logged with via "discord", so the dashboard doesn't post it back to Discord.
	private CompletableFuture<String> discordMessage(String name, String text, boolean guest, boolean log, java.util.function.BooleanSupplier claim) {
		MinecraftServer s = server;
		if (s == null) return CompletableFuture.completedFuture("the server is starting or stopping");
		CompletableFuture<String> done = new CompletableFuture<>();
		s.execute(() -> {
			if (!claim.getAsBoolean()) return;
			try {
				Component who = guest
						? Component.literal(name + "*").withStyle(ChatFormatting.GRAY, ChatFormatting.ITALIC)
						: PlayerTeam.formatNameForTeam(teamOf(s, name), Component.literal(name).withStyle(st -> st.withInsertion(name)));
				MutableComponent line = Component.empty()
						.append(Component.literal("[Discord] ").withStyle(st -> st.withColor(DISCORD)))
						.append(Component.translatable("chat.type.text", who, Component.literal(text)));
				postingWeb = true;
				recent(line.getString());
				try {
					s.getPlayerList().broadcastSystemMessage(line, false);
				} finally {
					postingWeb = false;
				}
				if (log) {
					ServerPlayer online = guest ? null : s.getPlayerList().getPlayerByName(name);
					uploader.add("chat", online == null ? null : online.getUUID(), guest ? null : name, styled(who, 8), null, text, "discord");
					uploader.flushSoon();
				}
				done.complete("");
			} catch (RuntimeException e) {
				LOG.error("Couldn't show a message from Discord", e);
				done.complete("the server couldn't show it");
			}
		});
		return done;
	}

	// A whisper typed on the dashboard, shown only to `to` (if they're on) the way the game shows one,
	// with a [Web] tag: "[Web] Name whispers to you: text", the name in their team's colors (an admin's,
	// from null, as a yellow [Admin]). Never logged. Runs on the server thread; "" when it was shown.
	private CompletableFuture<String> webWhisper(String from, String to, String text, java.util.function.BooleanSupplier claim) {
		MinecraftServer s = server;
		if (s == null) return CompletableFuture.completedFuture("the server is starting or stopping");
		CompletableFuture<String> done = new CompletableFuture<>();
		s.execute(() -> {
			if (!claim.getAsBoolean()) return;
			try {
				ServerPlayer target = s.getPlayerList().getPlayerByName(to);
				if (target == null) {
					done.complete("No player was found");
					return;
				}
				Component line = webTag().append(Component.translatable("commands.message.display.incoming",
						from == null ? Component.literal("[Admin]").withStyle(ChatFormatting.YELLOW) : teamName(s, from), Component.literal(text))
						.withStyle(ChatFormatting.GRAY, ChatFormatting.ITALIC));
				unlogged(line, () -> target.sendSystemMessage(line));
				done.complete("");
			} catch (RuntimeException e) {
				LOG.error("Couldn't show a web whisper", e);
				done.complete("the server couldn't show it");
			}
		});
		return done;
	}

	// A newer version of this mod, as the dashboard last said (2.1.0); null while this one is the newest.
	private volatile JsonObject update;

	// The dashboard says there's a newer mod. It says so on every reconnect, so the server log and the
	// operators online now only hear about it when it's news; operators who join later hear each time.
	// From 2.14.0 it's downloaded and put in place by itself (AutoUpdater), unless auto_update=false; the updater is
	// told each time, so the dashboard hears how it's going on each connection.
	private void newUpdate(JsonObject m) {
		JsonObject old = update;
		update = m;
		updater.offered(m, base());
		if (old != null && old.equals(m)) return;
		String latest = str(m, "latest");
		boolean urgent = m.has("urgent") && m.get("urgent").getAsBoolean();
		if (refused(m)) { // the updater said so in the log; the website's own words about it aren't repeated
			tellOperators();
			return;
		}
		boolean auto = m.has("auto") && Platform.jar() != null && uploader.config().autoUpdate();
		String how = !auto ? "Download it from the dashboard: " + jarUrl(m)
				: uploader.config().updateWithoutRestart() ? "Downloading it, to start it without a restart if it can."
				: "Downloading it; it starts with the next restart.";
		if (urgent) LOG.warn("An urgent mcstats update is out: {} (this server runs {}). {}", latest, str(m, "current"), how);
		else LOG.info("A newer mcstats is out: {} (this server runs {}). {}", latest, str(m, "current"), how);
		tellOperators();
	}

	// Tells the operators online about the newer mod, as things are now.
	private void tellOperators() {
		MinecraftServer s = server;
		if (s != null) s.execute(() -> {
			for (ServerPlayer p : s.getPlayerList().getPlayers()) tellUpdate(p);
		});
	}

	// Whether the jar this update message is about wasn't signed by mcstats (AutoUpdater). The version is looked up by both
	// names it goes by there, so it stays refused if the website stops offering it to the updater and only says it's out.
	private boolean refused(JsonObject m) {
		return updater.refused(str(m, "latest"))
				|| m.has("auto") && m.get("auto").isJsonObject() && updater.refused(str(m.getAsJsonObject("auto"), "version"));
	}

	// The newer version is in place of this jar (AutoUpdater, on its own thread). From 2.15.0 it takes over now
	// (Shell.live) unless update_without_restart=false or the update changes the shell, in which case it waits for the
	// next restart (which auto_restart=when_empty can do) and operators online hear so. What to tell the dashboard.
	private AutoUpdater.State updateReady(String next) {
		MinecraftServer s = server;
		Config c = uploader.config();
		String note;
		if (!c.updateWithoutRestart()) note = "starting updates without a restart is off (update_without_restart=false)";
		else if (s == null) note = "the server was stopping";
		else {
			note = Shell.live(s, Shell.jar(), next);
			if (note == null) return new AutoUpdater.State("live", next, null, null, null);
		}
		tellOperators();
		return new AutoUpdater.State("staged", next, null, note, c.autoRestart() ? "when_empty" : null);
	}

	// Tells an operator (permission level 3, like /liveview key) about the newer mod, if there is one: what to
	// download, that it's updating itself, or, once it has, that a restart starts it. A jar that isn't signed by mcstats is
	// never offered (2.35.1): they're warned about it instead, in this mod's own words only.
	private void tellUpdate(ServerPlayer p) {
		JsonObject m = update;
		if (m == null || !dev.mcserverstats.compat.Compat.admins().test(p.createCommandSourceStack())) return;
		if (refused(m)) {
			MutableComponent no = Component.empty()
					.append(Component.literal("[mcstats] ").withStyle(ChatFormatting.GRAY))
					.append(Component.literal("Update refused: ").withStyle(ChatFormatting.RED, ChatFormatting.BOLD))
					.append(Component.literal("the website offered " + WebChatLink.clean(str(m, "latest")) + ", but its jar isn't signed by mcstats. Nothing was installed. ").withStyle(ChatFormatting.RED))
					.append(Component.literal("Don't install a jar from the website by hand until mcstats says what happened.").withStyle(ChatFormatting.GRAY));
			unlogged(no, () -> p.sendSystemMessage(no));
			return;
		}
		boolean urgent = m.has("urgent") && m.get("urgent").getAsBoolean();
		boolean ready = str(m, "latest").equals(updater.staged());
		ChatFormatting tone = urgent ? ChatFormatting.RED : ChatFormatting.YELLOW;
		MutableComponent msg = Component.empty()
				.append(Component.literal("[mcstats] ").withStyle(ChatFormatting.GRAY))
				.append(Component.literal(ready ? (urgent ? "Urgent update ready: " : "Update ready: ") : urgent ? "Urgent update: " : "Update available: ").withStyle(tone, ChatFormatting.BOLD))
				.append(Component.literal(WebChatLink.clean(str(m, "current")) + " → " + WebChatLink.clean(str(m, "latest"))).withStyle(tone));
		for (String why : strings(m, "urgent_why")) {
			msg.append(Component.literal("\n  ! " + why).withStyle(ChatFormatting.RED));
		}
		for (String change : strings(m, "changes")) {
			msg.append(Component.literal("\n  - " + change).withStyle(ChatFormatting.GRAY));
		}
		int more = m.has("more") ? m.get("more").getAsInt() : 0;
		if (more > 0) msg.append(Component.literal("\n  …and " + more + " more").withStyle(ChatFormatting.DARK_GRAY));
		msg.append(Component.literal("\n  "));
		if (ready) {
			msg.append(Component.literal(WebChatLink.clean(str(m, "latest")) + " is downloaded and in place. It starts the next time the server restarts"
					+ (uploader.config().autoRestart() ? ", which it does by itself once nobody's been on for 5 minutes."
							: urgent ? "; restart soon." : ".")).withStyle(ChatFormatting.GRAY));
			unlogged(msg, () -> p.sendSystemMessage(msg));
			return;
		}
		if (updater.installing(str(m, "latest"))) {
			msg.append(Component.literal("mcstats is updating itself, so there's nothing to download.").withStyle(ChatFormatting.GRAY));
			unlogged(msg, () -> p.sendSystemMessage(msg));
			return;
		}
		String jar = jarUrl(m);
		if (jar != null) {
			msg.append(Component.literal("[Download " + WebChatLink.clean(str(m, "latest")) + "]")
					.withStyle(st -> st.withColor(ChatFormatting.AQUA).withUnderlined(true).withClickEvent(dev.mcserverstats.compat.Compat.openUrl(java.net.URI.create(jar)))));
			msg.append(Component.literal(" ").withStyle(ChatFormatting.GRAY));
		}
		msg.append(Component.literal("swap the jar in " + Platform.jarFolder() + " and restart. The whole changelog is on the dashboard's Admin page.").withStyle(ChatFormatting.GRAY));
		unlogged(msg, () -> p.sendSystemMessage(msg));
	}

	private static String str(JsonObject m, String key) {
		return m.has(key) && m.get(key).isJsonPrimitive() ? m.get(key).getAsString() : "?";
	}

	private static java.util.List<String> strings(JsonObject m, String key) {
		java.util.List<String> out = new java.util.ArrayList<>();
		if (m.has(key) && m.get(key).isJsonArray()) {
			for (var e : m.getAsJsonArray(key)) {
				if (e.isJsonPrimitive() && out.size() < 12) out.add(WebChatLink.clean(e.getAsString()));
			}
		}
		return out;
	}

	// The jar's address on the dashboard: its path from the message, on the host of the chat url.
	private String jarUrl(JsonObject m) {
		String path = m.has("jar") ? m.get("jar").getAsString() : "";
		if (!path.matches("/downloads/[A-Za-z0-9._+-]+\\.jar")) return null;
		String base = base();
		return base == null ? null : base + path;
	}

	// The scheme, host and port of the chat url ("https://mcstats.live"), where downloads are too; null if it can't be read.
	private String base() {
		try {
			java.net.URI u = java.net.URI.create(uploader.config().url());
			if (u.getScheme() == null || u.getHost() == null) return null;
			return new java.net.URI(u.getScheme(), null, u.getHost(), u.getPort(), null, null, null).toString();
		} catch (Exception e) {
			return null;
		}
	}

	// Sends something of this mod's own (a whisper, say) without the chat log picking it up.
	private void unlogged(Component message, Runnable send) {
		recent(message.getString());
		boolean was = postingWeb;
		postingWeb = true;
		try {
			send.run();
		} finally {
			postingWeb = was;
		}
	}

	private static MutableComponent webTag() {
		return Component.empty().append(Component.literal("[Web] ").withStyle(ChatFormatting.GRAY));
	}

	private static MutableComponent teamName(MinecraftServer s, String name) {
		return PlayerTeam.formatNameForTeam(teamOf(s, name), Component.literal(name).withStyle(st -> st.withInsertion(name)));
	}

	// Roster players with the dashboard open who aren't in game: who /msg can suggest, besides the game's own.
	static java.util.List<String> webOnlyPlayers() {
		ChatLogMod mod = instance;
		MinecraftServer s = current;
		if (mod == null || s == null) return java.util.List.of();
		java.util.List<String> out = new java.util.ArrayList<>();
		for (String name : mod.link.webPlayers()) if (s.getPlayerList().getPlayerByName(name) == null) out.add(name);
		out.sort(String.CASE_INSENSITIVE_ORDER);
		return out;
	}

	private boolean sendWhisper(String from, String to, String text, long at) {
		return link.playersWhisper(from, to, text, at);
	}

	// Called by CommandsMixin before any command runs: a whisper (/msg, /tell, /w) to a player who isn't
	// in game but has the dashboard open goes to them there instead of failing with "No player was
	// found". The sender sees it the way the game shows one sent, with a [Web] tag. True if it was
	// handled (the command doesn't run); anything else, including whispers between players in game,
	// runs as usual, and is only recorded while the server's admins see every whisper (PlayersWhispers).
	public static boolean whisperToWeb(CommandSourceStack source, String command) {
		ChatLogMod mod = instance;
		MinecraftServer s = current;
		if (mod == null || s == null || command == null) return false;
		// every command comes through here, so this is also where a player running one counts as at their keyboard
		// (AfkTracker); nothing about the command is kept
		ServerPlayer typed = source.getPlayer();
		if (typed != null) mod.online.active(typed.getUUID());
		if (typed != null && mod.uploader.config().recordChat()) mod.whispers.command(s, typed, command.strip());
		var m = WHISPER_COMMAND.matcher(command.strip());
		if (!m.matches()) return false;
		String to = m.group(1);
		if (s.getPlayerList().getPlayerByName(to) != null) return false; // in game: the game's own whisper
		String webName = mod.link.webPlayer(to);
		if (webName == null) return false;
		ServerPlayer player = source.getPlayer();
		String from = player != null ? player.getScoreboardName() : null;
		if (from == null) return false; // the console and command blocks whisper as usual
		String text = WebChatLink.clean(m.group(2));
		if (text.isEmpty()) return false;
		boolean sent = mod.link.whisperUp(from, webName, text, why -> s.execute(() -> {
			ServerPlayer p = s.getPlayerList().getPlayer(player.getUUID());
			if (p == null) return;
			Component failed = webTag().append(Component.literal("Couldn't reach " + webName + " on the website: " + why).withStyle(ChatFormatting.RED));
			mod.unlogged(failed, () -> p.sendSystemMessage(failed));
		}));
		if (!sent) return false;
		Component outgoing = webTag().append(Component.translatable("commands.message.display.outgoing", teamName(s, webName), Component.literal(text))
				.withStyle(ChatFormatting.GRAY, ChatFormatting.ITALIC));
		mod.unlogged(outgoing, () -> source.sendSystemMessage(outgoing));
		return true;
	}

	// System messages sent to players one at a time this tick: text -> who got it. Some mods announce
	// things to everyone that way (a combat logger's location, say) rather than as a broadcast.
	private static final class Sent {
		final Component message;
		final java.util.Set<UUID> to = new java.util.HashSet<>();
		boolean onlyOneOnline; // sent while one player was on: public unless it answers something they did
		boolean answer;

		Sent(Component message) {
			this.message = message;
		}
	}

	private final java.util.Map<String, Sent> sentThisTick = new java.util.LinkedHashMap<>();
	private final java.util.Set<String> broadcastThisTick = new java.util.HashSet<>();

	// Called by ServerPlayerMixin for every system message a player is sent (on the server thread).
	public static void playerMessage(ServerPlayer player, Component message, boolean overlay) {
		ChatLogMod mod = instance;
		MinecraftServer s = current;
		if (mod == null || s == null || overlay || mod.postingWeb || !s.isSameThread() || !mod.uploader.systemMessages()) return;
		if (mod.sentThisTick.size() >= 200) return;
		String text = message.getString();
		if (text.isBlank() || text.length() > 1000) return;
		Sent sent = mod.sentThisTick.get(text);
		if (sent == null) {
			sent = new Sent(message);
			mod.sentThisTick.put(text, sent);
			// With one player on, "sent to everyone" and "sent to them" look the same. It counts as an
			// answer to them (not logged) when it comes out of a command, or out of handling something
			// they did other than a player leaving.
			if (s.getPlayerList().getPlayerCount() <= 1) {
				sent.onlyOneOnline = true;
				sent.answer = StackWalker.getInstance().walk(frames -> frames.limit(80).anyMatch(f -> {
					String c = f.getClassName();
					return c.startsWith("com.mojang.brigadier.")
							|| (c.endsWith("ServerGamePacketListenerImpl") && !f.getMethodName().toLowerCase().contains("disconnect"));
				}));
			}
		}
		sent.to.add(player.getUUID());
	}

	// At the end of each tick: whatever was sent to every player on (and wasn't a broadcast, which is
	// logged already) goes in the chat log as a server message.
	private void logSentToEveryone(MinecraftServer server) {
		if (sentThisTick.isEmpty()) {
			broadcastThisTick.clear();
			return;
		}
		try {
			java.util.List<ServerPlayer> online = server.getPlayerList().getPlayers();
			for (java.util.Map.Entry<String, Sent> e : sentThisTick.entrySet()) {
				Sent sent = e.getValue();
				if (broadcastThisTick.contains(e.getKey())) continue;
				boolean everyone = sent.to.size() >= 2 && online.stream().allMatch(p -> sent.to.contains(p.getUUID()));
				if (everyone || (sent.onlyOneOnline && !sent.answer)) systemMessage(server, sent.message, null, null);
			}
		} finally {
			sentThisTick.clear();
			broadcastThisTick.clear();
		}
	}

	// A player's team by name, whatever capitals the name was given in (teams hold names exactly).
	private static PlayerTeam teamOf(MinecraftServer s, String name) {
		PlayerTeam team = s.getScoreboard().getPlayersTeam(name);
		if (team != null) return team;
		for (PlayerTeam t : s.getScoreboard().getPlayerTeams()) {
			for (String member : t.getPlayers()) if (member.equalsIgnoreCase(name)) return t;
		}
		return null;
	}

	// Broadcast server messages, sorted by their translation key. The first argument of a
	// join/leave/death/advancement message is the player it's about. forced and about, when given (Paper's join,
	// leave, death and advancement events), say what it is and who it's about whatever its wording.
	private void systemMessage(MinecraftServer server, Component message, String forced, ServerPlayer about) {
		String kind = "system";
		String name = null;
		JsonArray display = null;
		JsonObject death = null;
		if (message.getContents() instanceof TranslatableContents tc) {
			String key = tc.getKey();
			if (key.startsWith("multiplayer.player.joined")) kind = "join";
			else if (key.equals("multiplayer.player.left")) kind = "leave";
			else if (key.startsWith("death.")) kind = "death";
			else if (key.startsWith("chat.type.advancement.")) kind = "advancement";
			Object[] args = tc.getArgs();
			if (!kind.equals("system") && args.length > 0 && args[0] instanceof Component who) {
				name = plainName(who);
				display = styled(who, 8);
			}
			if (kind.equals("death")) death = deathDetails(server, key, args);
		}
		if (forced != null && about != null && (!kind.equals(forced) || name == null)) {
			kind = forced;
			name = about.getScoreboardName();
			display = styled(about.getDisplayName(), 8);
		}
		UUID uuid = null;
		if (name != null) {
			// exactly that name first: the game's own lookup ignores case, and on an offline-mode server
			// "Name" and "name" are different accounts (both can be on, e.g. while one reconnects)
			ServerPlayer player = null;
			for (ServerPlayer p : server.getPlayerList().getPlayers()) {
				if (p.getScoreboardName().equals(name)) { player = p; break; }
			}
			if (player == null) player = server.getPlayerList().getPlayerByName(name);
			if (player != null) uuid = player.getUUID();
		}
		// The whole message too, so other names in it (a killer) and item names keep their colors.
		uploader.add(kind, uuid, name, display, kind.equals("system") ? null : styled(message, 32), message.getString(), null, death);
	}

	// How a death happened, from the death message itself, for the dashboard's combat page:
	// { cause, killer?, killer_uuid?, mob?, weapon? }. cause is the message's translation key
	// (death.attack.player.item, death.fell.accident.generic, …). The second argument of a death
	// message is who the game credits with it: a player (killer, killer_uuid) or another creature
	// (mob, its entity type, like "zombie"). The third is the named item it was done with.
	// From 2.19.0 a player's kill also has item: the id of what they did it with ("mace", "air" for a bare hand), for
	// the dashboard's top weapons: the item in the message when there is one, otherwise what's in the killer's hand.
	private static JsonObject deathDetails(MinecraftServer server, String key, Object[] args) {
		JsonObject d = new JsonObject();
		d.addProperty("cause", key);
		if (args.length > 1 && args[1] instanceof Component by) {
			HoverEvent.EntityTooltipInfo info = entityOf(by);
			//#if MC >= 26.2
			if (info != null && info.type == EntityTypes.PLAYER) {
			//#else
			//$$ if (info != null && info.type == EntityType.PLAYER) {
			//#endif
				d.addProperty("killer", plainName(by));
				UUID killer = dev.mcserverstats.compat.Compat.uuid(info);
				d.addProperty("killer_uuid", killer.toString());
				String item = killItem(server, killer, args.length > 2 && args[2] instanceof Component named ? named : null);
				if (item != null) d.addProperty("item", item);
			} else if (info != null) {
				String type = BuiltInRegistries.ENTITY_TYPE.getKey(info.type).toString();
				d.addProperty("mob", type.startsWith("minecraft:") ? type.substring(10) : type);
			}
		}
		if (args.length > 2 && args[2] instanceof Component item) {
			String weapon = item.getString().replaceAll("^\\[|\\]$", "");
			if (!weapon.isBlank()) d.addProperty("weapon", weapon.length() > 60 ? weapon.substring(0, 60) : weapon);
		}
		return d;
	}

	// What a player killed with, as an item id without "minecraft:" (another mod's keeps its own): the item the death
	// message names (it carries the stack as its hover text), or else the one in the killer's main hand, "air" if
	// it's empty. Null when neither can be told (the killer already gone).
	private static String killItem(MinecraftServer server, UUID killer, Component named) {
		try {
			ItemStack stack = null;
			if (named != null) stack = named.visitUnbounded((style, text) -> Optional.ofNullable(dev.mcserverstats.compat.Compat.hoverItem(style)), Style.EMPTY).orElse(null);
			if (stack == null) {
				ServerPlayer p = server.getPlayerList().getPlayer(killer);
				if (p == null) return null;
				stack = p.getMainHandItem();
			}
			if (stack.isEmpty()) return "air";
			String id = BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
			return id.startsWith("minecraft:") ? id.substring(10) : id;
		} catch (RuntimeException e) {
			return null;
		}
	}

	// The entity a name in a message stands for (names carry it as their hover text).
	private static HoverEvent.EntityTooltipInfo entityOf(Component c) {
		return c.visitUnbounded((style, text) -> Optional.ofNullable(dev.mcserverstats.compat.Compat.hoverEntity(style)), Style.EMPTY).orElse(null);
	}

	// Text as chat shows it (team prefixes, colors), as [{ t: text, c: "#rrggbb", p: player }] pieces.
	// p marks pieces of a player's name (its click-to-insert text), so the dashboard can link it.
	static JsonArray styled(Component c, int max) {
		JsonArray out = new JsonArray();
		HoverEvent[] seen = new HoverEvent[1];
		c.visitUnbounded((style, text) -> {
			if (!text.isEmpty() && out.size() < max) {
				JsonObject piece = new JsonObject();
				piece.addProperty("t", text);
				TextColor color = style.getColor();
				if (color != null) piece.addProperty("c", String.format("#%06x", color.getValue() & 0xFFFFFF));
				String who = style.getInsertion();
				if (who != null && PLAYER_NAME.matcher(who).matches()) piece.addProperty("p", who);
				// An item's name (the weapon in a death message): marked, and the first piece of it
				// carries what hovering over it shows in game.
				ItemStack shown = dev.mcserverstats.compat.Compat.hoverItem(style);
				if (shown != null) {
					piece.addProperty("w", true);
					if (seen[0] != style.getHoverEvent()) {
						seen[0] = style.getHoverEvent();
						JsonArray lines = hoverTooltip(shown);
						if (lines != null) piece.add("i", lines);
					}
				}
				out.add(piece);
			}
			return Optional.empty();
		}, Style.EMPTY);
		return out.isEmpty() ? null : out;
	}

	// An item's tooltip as the game shows it (name, enchantments, attributes, lore): a list of
	// lines, each a list of { t, c?, i? (italic) } pieces. An empty list is a blank line.
	private static JsonArray hoverTooltip(ItemStack shown) {
		try {
			return tooltip(shown);
		} catch (RuntimeException e) {
			LOG.debug("Couldn't read an item's tooltip", e);
			return null;
		}
	}

	// The game's registries (for an armor trim before 1.20.5), or null before the server starts.
	static net.minecraft.core.RegistryAccess registries() {
		MinecraftServer s = current;
		return s == null ? null : s.registryAccess();
	}

	// The same for an item in hand (GearReporter: the weapons and tools a player carries).
	static JsonArray tooltip(ItemStack stack) {
		try {
			JsonArray lines = new JsonArray();
			for (Component line : dev.mcserverstats.compat.ItemData.tooltip(stack, current)) {
				if (lines.size() >= 24) break;
				JsonArray pieces = new JsonArray();
				line.visitUnbounded((style, text) -> {
					if (!text.isEmpty() && pieces.size() < 8) {
						JsonObject piece = new JsonObject();
						piece.addProperty("t", text.length() > 120 ? text.substring(0, 120) : text);
						TextColor color = style.getColor();
						if (color != null) piece.addProperty("c", String.format("#%06x", color.getValue() & 0xFFFFFF));
						if (style.isItalic()) piece.addProperty("i", true);
						pieces.add(piece);
					}
					return Optional.empty();
				}, Style.EMPTY);
				lines.add(pieces);
			}
			return lines.isEmpty() ? null : lines;
		} catch (RuntimeException e) {
			LOG.debug("Couldn't read an item's tooltip", e);
			return null;
		}
	}

	// A player's display name can carry a team prefix; its click-to-insert text is the bare name.
	private static String plainName(Component c) {
		String insertion = c.getStyle().getInsertion();
		return insertion != null && !insertion.isEmpty() ? insertion : c.getString();
	}
}
