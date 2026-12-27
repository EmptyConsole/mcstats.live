package dev.mcserverstats.rewind;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import dev.mcserverstats.chatlog.Groups;
import dev.mcserverstats.compat.Compat;
import dev.mcserverstats.liveview.LiveviewMod;
import dev.mcserverstats.liveview.LiveviewRuntime;
import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.assets.AssetStore;
import dev.mcserverstats.liveview.hub.PlayerHub;
import dev.mcserverstats.liveview.mc.Ids;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;
import dev.mcserverstats.compat.Vanish;
import net.minecraft.ChatFormatting;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;

/**
 * Moderation in the game (2.26.0): when a player is flagged for cheating, by the server's anticheat (AntiCheats,
 * ConsoleWatch) or by someone with /mcstats flag, the moment is recorded in 3D, from some seconds before it, and sent to
 * the server's Moderation page. Mods and admins can also record a player for minutes, where the server's plan has that.
 *
 * <p>What to record, for how long and who the staff are is set there ({@link ModerationSettings}); nothing is until the
 * dashboard has said so once. It uses Liveview's hub, so with {@code liveview=false} in the config, where an owner has said
 * that nobody may watch the world from the website, there are no rewinds either.
 *
 * <p>What it costs while nobody is flagged is the {@link Tape}. While someone is recorded it's about what one admin
 * watching in Liveview costs. All recordings together have one share of a tick to look into inventories and chests
 * ({@link #LOOK_NANOS}), and when ticks are slow there's less of it, and no second recording for an anticheat: lag sets
 * anticheats off, and a rewind of it mustn't make it worse.
 *
 * <p>Everything here is on the server's thread, but for {@link #flagged}, which anticheats call from their own.
 */
public final class Rewinds {
	/** After an anticheat's flag has made a rewind of someone, its next ones only count towards that one for this long. */
	private static final long AGAIN_MS = 60_000;
	/** The same thing said again this soon is the alert for the flag just counted. */
	private static final long TWICE_MS = 20;
	/** Rewinds an anticheat may make in an hour, all players together: one that's set off by everything must not fill the page. */
	private static final int PER_HOUR = 60;
	/** Flags of a kind are gathered this long before they're sent. */
	private static final long GATHER_MS = 2_000;
	private static final int MAX_WAITING = 512;
	/** What looking into inventories and chests may take of one tick, for all recordings together. */
	private static final long LOOK_NANOS = 400_000;
	/** Ticks this long, in ms, leave the game no time to spare. */
	private static final double BUSY_MSPT = 42;

	/** The dashboard's connection, to say which anticheats there are. */
	public interface Link {
		void tell(JsonObject message);
	}

	private record Flag(long at, UUID player, String name, String source, String sourceName, String check, String detail, double vl, boolean alert) {
	}

	/** A rewind made lately, for flags that come after it. */
	private record Made(String id, long at) {
	}

	private static final class Gathered {
		private int n;
		private long at;
		private double vl = Double.NaN;
		private Flag flag;
	}

	private final Path file;
	private final LiveviewMod liveview;
	private final Link link;
	private final RewindUploader uploader;
	private final Supplier<String> page;
	private final BooleanSupplier watchable;
	private final Tape tape = new Tape();
	private final Contents contents = new Contents();
	private final ConcurrentLinkedQueue<Flag> waiting = new ConcurrentLinkedQueue<>();
	private final java.util.concurrent.atomic.AtomicInteger waitingCount = new java.util.concurrent.atomic.AtomicInteger();
	private final Map<UUID, Recording> recordings = new LinkedHashMap<>();
	/** Finished, with the last of the world around still coming in. */
	private final List<Recording> ending = new ArrayList<>();
	private final Map<UUID, Made> made = new HashMap<>();
	private final Map<String, Gathered> gathered = new LinkedHashMap<>();
	private final java.util.ArrayDeque<Long> hour = new java.util.ArrayDeque<>();
	private final Map<UUID, Long> lastFlagged = new HashMap<>();
	/**
	 * Writes the recordings: one thread for all of them, however many are being made, and after everything else where the
	 * system goes by that, so that on a small machine the game keeps the rest.
	 */
	private final ExecutorService work = Executors.newSingleThreadExecutor(task -> {
		Thread thread = new Thread(task, "mcstats-rewind");
		thread.setDaemon(true);
		thread.setPriority(Thread.MIN_PRIORITY);
		return thread;
	});
	private volatile ModerationSettings settings;
	private AntiCheats anticheats;
	/** The last flag counted of each player (twice). */
	private final Map<UUID, Flag> lately = new HashMap<>();
	private ConsoleWatch console;
	private boolean running;
	private int tick;
	private long gatheredAt;

	/**
	 * @param file      where the dashboard's settings are kept
	 * @param target    where the dashboard is, or null while the mod isn't set up
	 * @param page      this server's address on the dashboard, or null while it isn't known
	 * @param watchable whether the config lets the world be watched from the dashboard at all (liveview=true)
	 */
	public Rewinds(Path file, LiveviewMod liveview, Supplier<String[]> target, Supplier<String> page, BooleanSupplier watchable, Link link) {
		this.file = file;
		this.liveview = liveview;
		this.page = page;
		this.watchable = watchable;
		this.link = link;
		this.uploader = new RewindUploader(() -> {
			String[] to = target.get();
			return to == null ? null : new RewindUploader.Target(to[0], to[1], to[2], to[3]);
		}, this::assets);
		this.settings = ModerationSettings.load(file);
	}

	private AssetStore assets() {
		LiveviewRuntime runtime = liveview.runtime();
		return runtime == null ? lastAssets : runtime.assets();
	}

	/** The textures once Liveview has stopped, for the last rewinds still being sent. */
	private volatile AssetStore lastAssets;

	/* ---------- the dashboard ---------- */

	/** What to record and who the staff are, each time the connection opens and whenever any of it changes. Any thread. */
	public void settings(JsonObject message, MinecraftServer server) {
		ModerationSettings next = ModerationSettings.of(message);
		boolean staff = !next.staff().equals(settings.staff()) || next.recordMax() != settings.recordMax() || !next.flagWho().equals(settings.flagWho());
		settings = next;
		try {
			Files.writeString(file, message.toString(), StandardCharsets.UTF_8);
		} catch (IOException thrown) {
			LogOnce.logger().warn("Couldn't write {}", file, thrown);
		}
		if (server != null) {
			server.execute(() -> {
				apply();
				tellInfo();
				if (staff) { // what tab completion offers follows at once
					for (ServerPlayer player : server.getPlayerList().getPlayers()) {
						server.getCommands().sendCommands(player);
					}
				}
			});
		}
	}

	private boolean on() {
		return settings.on() && watchable.getAsBoolean();
	}

	/** Server thread: makes what's running match the settings. */
	private void apply() {
		boolean want = running && on();
		if (want && anticheats == null) {
			anticheats = new AntiCheats(this::flagged);
			console = new ConsoleWatch(this::flagged);
			console.begin();
			anticheats.look();
			liveview.tape(tape::action);
		} else if (!want && anticheats != null) {
			anticheats.stop();
			console.end();
			anticheats = null;
			console = null;
			liveview.tape(null);
			tape.clear();
		}
		if (want) {
			tape.length(settings.before());
			console.look(!settings.off().contains("vanilla"), settings.patterns());
		}
	}

	private void tellInfo() {
		JsonObject info = new JsonObject();
		info.addProperty("type", "moderation_info");
		info.addProperty("v", 1);
		info.addProperty("on", anticheats != null);
		info.addProperty("liveview", watchable.getAsBoolean());
		JsonArray found = new JsonArray();
		if (anticheats != null) {
			anticheats.found().forEach((id, name) -> {
				JsonObject one = new JsonObject();
				one.addProperty("id", id);
				one.addProperty("name", name);
				found.add(one);
			});
		}
		info.add("anticheats", found);
		JsonArray now = new JsonArray();
		for (Recording recording : recordings.values()) {
			if (recording.manual) {
				JsonObject one = new JsonObject();
				one.addProperty("name", recording.name);
				one.addProperty("until", recording.endAt());
				now.add(one);
			}
		}
		info.add("recording", now);
		link.tell(info);
	}

	/** The connection to the dashboard has just opened. Any thread. */
	public void connected(MinecraftServer server) {
		groupsSent = null; // (it may have missed the last ones)
		if (server != null) {
			server.execute(this::tellInfo);
		}
	}

	/* ---------- the server's life ---------- */

	public void started() {
		running = true;
		apply();
		if (anticheats != null) {
			prepare();
		}
	}

	/** The textures a rewind is drawn with take some seconds to pack, once: better before the first flag than after it. */
	private void prepare() {
		LiveviewRuntime runtime = liveview.runtime();
		if (runtime != null) {
			runtime.ensureAssets();
		}
	}

	/** The server is stopping: what's being recorded ends here, and there's a moment to send it in. */
	public void stopping() {
		List<Recording> last = end();
		finish(last, last.isEmpty() ? 500 : 6_000);
	}

	/**
	 * A newer mcstats is taking over while the server runs: the same, but the game goes on, so nobody waits for it. What was
	 * being recorded is sent from a thread of its own while the newer one starts.
	 */
	public void detach() {
		List<Recording> last = end();
		Compat.startThread("mcstats-rewind-last", () -> finish(last, 60_000));
	}

	/** Server thread: ends every recording. Returns them, with the last of it still to be written and sent. */
	private List<Recording> end() {
		LiveviewRuntime runtime = liveview.runtime();
		lastAssets = runtime == null ? null : runtime.assets();
		long now = System.currentTimeMillis();
		List<Recording> last = new ArrayList<>(recordings.values());
		last.addAll(ending);
		for (Recording recording : last) {
			recording.abandon(now);
		}
		recordings.clear();
		ending.clear();
		contents.clear();
		gather(true);
		running = false;
		apply();
		return last;
	}

	/** Waits for those to be written and for everything to be sent, up to this long, and stops the workers. */
	private void finish(List<Recording> last, long ms) {
		try {
			long until = System.currentTimeMillis() + Math.min(ms, 4_000);
			for (Recording recording : last) {
				recording.await(until - System.currentTimeMillis());
			}
		} catch (InterruptedException stop) {
			Thread.currentThread().interrupt();
		}
		uploader.stop(ms);
		work.shutdown();
	}

	/** The end of every tick, before Liveview's own. */
	public void tick(MinecraftServer server) {
		if (!running || (++tick % 20 == 0 && (anticheats != null) != on())) {
			apply();
		}
		if (anticheats == null) {
			if (!waiting.isEmpty()) {
				waiting.clear();
				waitingCount.set(0);
			}
			return;
		}
		long now = System.currentTimeMillis();
		LiveviewRuntime runtime = liveview.runtime();
		try {
			tape.tick(server, now, settings.before() > 0, tick % 20 == 0 || mspt == 0 ? mspt = dev.mcserverstats.liveview.mc.ServerChecks.averageTickNanos(server) / 1e6 : mspt);
		} catch (Throwable thrown) {
			LogOnce.warn("tape", "mcstats could not keep the last seconds for rewinds", thrown);
		}
		// anticheats can start after mcstats does, some of them minutes later
		if (tick < 6_000 && tick % 200 == 100 && anticheats.look()) {
			tellInfo();
		}
		if (tick == 200 || tick % 6_000 == 0 && !server.getPlayerList().getPlayers().isEmpty()) {
			prepare();
		}
		if (tick % 1_200 == 300) {
			sendGroups();
		}
		boolean flags = !waiting.isEmpty();
		long began = System.nanoTime();
		for (Flag flag = waiting.poll(); flag != null; flag = waiting.poll()) {
			waitingCount.decrementAndGet();
			try {
				take(server, runtime, flag, now);
			} catch (Throwable thrown) {
				LogOnce.warn("rewind-flag", "mcstats could not make a rewind of a flag", thrown);
			}
		}
		boolean staffs = false, any = !recordings.isEmpty() || !ending.isEmpty();
		contents.tick();
		long left = mspt > BUSY_MSPT ? LOOK_NANOS / 2 : LOOK_NANOS;
		int sharing = recordings.size() + ending.size();
		for (Iterator<Recording> all = recordings.values().iterator(); all.hasNext();) {
			Recording recording = all.next();
			long from = System.nanoTime();
			boolean gone = step(server, recording, now, from + left / sharing--);
			left = Math.max(0, left - (System.nanoTime() - from));
			if (gone || recording.over()) {
				all.remove();
				staffs |= recording.manual;
				if (!gone) {
					ending.add(recording);
				}
			}
		}
		for (Iterator<Recording> all = ending.iterator(); sharing > 0 && all.hasNext();) {
			long from = System.nanoTime();
			if (step(server, all.next(), now, from + left / sharing--)) {
				all.remove();
			}
			left = Math.max(0, left - (System.nanoTime() - from));
		}
		if (recordings.isEmpty() && ending.isEmpty()) {
			contents.clear();
		}
		if (any || flags) {
			busyTicks++;
			busyNanos += System.nanoTime() - began;
		}
		if (staffs) {
			tellInfo();
		}
		if (!gathered.isEmpty() && now - gatheredAt >= GATHER_MS) {
			gather(false);
		}
		if (tick % 1_200 == 0) {
			made.values().removeIf(one -> now - one.at > 30 * 60_000L);
			lastFlagged.values().removeIf(at -> now - at > settings.cooldown() * 1000L);
			LogOnce.logger().debug("Rewinds: the tape takes {} µs a tick, recording {} µs", Math.round(tape.cost() * 10) / 10.0, Math.round(busy() * 10) / 10.0);
		}
	}

	/** What the LuckPerms groups may do, as last sent; null to send it whatever it is. */
	private volatile String groupsSent;

	/** Sends what the groups may do if it changed (2.28.0): looked up on the worker, as a server can have thousands of permissions. */
	private void sendGroups() {
		work.execute(() -> {
			JsonArray groups = Groups.permissions();
			String now = groups == null ? null : groups.toString();
			if (now == null || now.equals(groupsSent)) {
				return;
			}
			groupsSent = now;
			JsonObject event = new JsonObject();
			event.addProperty("t", "groups");
			event.add("groups", groups);
			uploader.events(List.of(event));
		});
	}

	private double mspt;
	private long busyTicks;
	private long busyNanos;

	/** What recording takes of a tick while there's someone being recorded, in microseconds, since this was last asked. */
	double busy() {
		double each = busyTicks == 0 ? 0 : busyNanos / 1000.0 / busyTicks;
		busyTicks = 0;
		busyNanos = 0;
		return each;
	}

	private static boolean step(MinecraftServer server, Recording recording, long now, long until) {
		try {
			return recording.tick(server, now, until);
		} catch (Throwable thrown) {
			LogOnce.warn("rewind-tick", "A rewind had to stop", thrown);
			recording.abandon(now);
			return true;
		}
	}

	/* ---------- flags ---------- */

	/** An anticheat, or the console, flagged someone. Any thread, and possibly very often. */
	private void flagged(UUID player, String name, String source, String sourceName, String check, String detail, double vl, boolean alert) {
		if (settings.off().contains(source) || waitingCount.get() >= MAX_WAITING) {
			return;
		}
		waitingCount.incrementAndGet();
		waiting.add(new Flag(System.currentTimeMillis(), player, name, source, sourceName, check == null || check.isEmpty() ? "Flagged" : check, detail, vl, alert));
	}

	private ServerPlayer find(MinecraftServer server, UUID uuid, String name) {
		ServerPlayer player = uuid != null ? server.getPlayerList().getPlayer(uuid) : name == null ? null : server.getPlayerList().getPlayerByName(name);
		if (player == null && uuid != null) {
			Tape.Track track = tape.track(uuid); // they may have been kicked for it a moment ago
			player = track == null ? null : track.player;
		}
		return player;
	}

	private void take(MinecraftServer server, LiveviewRuntime runtime, Flag flag, long now) {
		ServerPlayer player = find(server, flag.player, flag.name);
		if (player == null) {
			return;
		}
		UUID uuid = player.getUUID();
		Recording going = recordings.get(uuid);
		Made last = going != null ? null : made.get(uuid);
		if (going != null || last != null && now - last.at < AGAIN_MS) {
			String id = going != null ? going.id : last.id;
			if (going != null && flag.alert) {
				going.extend(now + settings.after() * 1000L);
			}
			if (!twice(uuid, flag)) {
				note(id, flag);
			}
			return;
		}
		if (!flag.alert) {
			return;
		}
		while (!hour.isEmpty() && now - hour.peekFirst() > 3_600_000) {
			hour.removeFirst();
		}
		if (mspt > BUSY_MSPT && recordings.size() + ending.size() > 0) {
			LogOnce.info("rewind-busy", "Rewinds: the server's ticks are slow, so an anticheat's flags make one rewind at a time until they aren't");
			return;
		}
		if (hour.size() >= PER_HOUR) {
			LogOnce.info("rewind-hour", "Rewinds: " + PER_HOUR + " made in an hour, so the next ones wait. An anticheat that flags everyone can be left out on the Moderation page");
			return;
		}
		JsonObject start = start(flag.at, "anticheat", player, server);
		start.addProperty("source", flag.source);
		start.addProperty("source_name", flag.sourceName);
		start.addProperty("check", flag.check);
		start.addProperty("detail", flag.detail);
		number(start, "vl", flag.vl);
		String id = begin(server, runtime, player, start, flag.at, settings.before() * 1000L, settings.after() * 1000L, false, null);
		if (id != null) {
			hour.addLast(now);
			twice(uuid, flag);
			tellStaff(server, player, flag.sourceName + ": " + flag.check, id);
		}
	}

	/** Whether it's only the alert for the flag before it: some anticheats say each thing twice, Grim for one. */
	private boolean twice(UUID uuid, Flag flag) {
		if (lately.size() > 200) {
			lately.clear();
		}
		Flag before = lately.put(uuid, flag);
		return before != null && flag.alert && flag.at - before.at <= TWICE_MS && before.source.equals(flag.source) && before.check.equals(flag.check);
	}

	/** Another flag for a rewind there is already: the same kind are put together for a moment. */
	private void note(String id, Flag flag) {
		if (gathered.isEmpty()) {
			gatheredAt = System.currentTimeMillis();
		}
		Gathered one = gathered.computeIfAbsent(id + '\n' + flag.source + '\n' + flag.check, key -> new Gathered());
		if (one.n++ == 0) {
			one.at = flag.at;
		}
		one.flag = flag;
		one.vl = Double.isNaN(one.vl) ? flag.vl : Double.isNaN(flag.vl) ? one.vl : Math.max(one.vl, flag.vl);
	}

	private void gather(boolean last) {
		List<JsonObject> events = new ArrayList<>();
		for (Map.Entry<String, Gathered> entry : gathered.entrySet()) {
			Gathered one = entry.getValue();
			JsonObject event = new JsonObject();
			event.addProperty("t", "flag");
			event.addProperty("id", entry.getKey().substring(0, entry.getKey().indexOf('\n')));
			event.addProperty("at", one.at);
			event.addProperty("source", one.flag.source);
			event.addProperty("source_name", one.flag.sourceName);
			event.addProperty("check", one.flag.check);
			event.addProperty("detail", one.flag.detail);
			event.addProperty("n", one.n);
			number(event, "vl", one.vl);
			events.add(event);
		}
		gathered.clear();
		if (!events.isEmpty()) {
			uploader.events(events);
		}
	}

	private static void number(JsonObject to, String key, double value) {
		if (Double.isFinite(value)) {
			to.addProperty(key, Math.round(value * 100) / 100.0);
		}
	}

	private static final SecureRandom RANDOM = new SecureRandom();

	/** What's known at the moment someone is flagged, which is what a mod asks next: how their connection was, how they were. */
	private JsonObject start(long at, String kind, ServerPlayer player, MinecraftServer server) {
		JsonObject start = new JsonObject();
		byte[] id = new byte[8];
		RANDOM.nextBytes(id);
		start.addProperty("t", "start");
		start.addProperty("id", HexFormat.of().formatHex(id));
		start.addProperty("at", at);
		start.addProperty("kind", kind);
		JsonObject who = new JsonObject();
		who.addProperty("uuid", player.getUUID().toString());
		who.addProperty("name", player.getScoreboardName());
		start.add("player", who);
		start.addProperty("dimension", Ids.dimension(player.level()));
		JsonObject ctx = new JsonObject();
		ctx.addProperty("ping", Compat.latency(player));
		ctx.addProperty("health", Math.round(player.getHealth() * 10) / 10.0);
		ctx.addProperty("max_health", Math.round(player.getMaxHealth() * 10) / 10.0);
		ctx.addProperty("food", player.getFoodData().getFoodLevel());
		ctx.addProperty("mode", String.valueOf(Compat.gameMode(player).getName()));
		ctx.addProperty("held", Ids.item(player.getMainHandItem()));
		ctx.addProperty("online", server.getPlayerList().getPlayerCount());
		number(ctx, "mspt", mspt);
		String brand = Compat.brand(player);
		if (brand != null) {
			ctx.addProperty("brand", brand);
		}
		JsonArray groups = new JsonArray();
		Groups.of(player.getUUID()).forEach(groups::add);
		if (!groups.isEmpty()) {
			ctx.add("groups", groups);
		}
		start.add("ctx", ctx);
		return start;
	}

	/** Starts recording, and says so to the dashboard. Returns the rewind's id, or null with {@code why} told why not. */
	private String begin(MinecraftServer server, LiveviewRuntime runtime, ServerPlayer player, JsonObject start, long at, long beforeMs, long afterMs, boolean manual,
			Consumer<String> why) {
		PlayerHub hub = runtime == null ? null : runtime.hub();
		Tape.Track track = tape.track(player.getUUID());
		String no = hub == null ? "the server is still starting" : track == null ? "they’ve only just joined"
				: recordings.size() + ending.size() >= settings.atOnce() ? "too many players are being recorded at once" : null;
		if (no != null) {
			if (why != null) {
				why.accept(no);
			}
			return null;
		}
		String id = start.get("id").getAsString();
		long longest = settings.max() * 1000L;
		Recording recording = new Recording(id, tape, track, player, at, at - beforeMs, at + afterMs, manual ? at + afterMs : at - beforeMs + longest, manual,
				runtime, hub, work, sink, settings.bytes(), contents);
		int[] origin = recording.demo.origin();
		JsonArray place = new JsonArray();
		for (int one : origin) {
			place.add(one);
		}
		start.add("origin", place);
		uploader.events(List.of(start)); // first, so its parts have something to belong to
		recording.begin(player);
		recordings.put(player.getUUID(), recording);
		made.put(player.getUUID(), new Made(id, at));
		return id;
	}

	private final Recording.Sink sink = new Recording.Sink() {
		@Override
		public void part(Recording recording, int n, byte[] bytes) {
			uploader.part(recording.id, n, bytes);
		}

		@Override
		public void finished(Recording recording) {
			uploader.assets(recording.id, recording.assets());
			JsonObject end = new JsonObject();
			end.addProperty("t", "end");
			end.addProperty("id", recording.id);
			end.addProperty("start", recording.startAt);
			end.addProperty("end", recording.endAt());
			end.addProperty("ok", recording.failed() == null);
			if (recording.failed() != null) {
				end.addProperty("why", recording.failed());
			}
			uploader.events(List.of(end));
			LogOnce.logger().info("Rewind of {} saved: {} s, {} KB", recording.name, Math.round((recording.endAt() - recording.startAt) / 1000.0), recording.bytes() / 1024);
		}
	};

	/* ---------- /mcstats flag and /mcstats record ---------- */

	/** Whether this player is one of the server's mods or admins, by the names on Admin → Roles. */
	public boolean staff(ServerPlayer player) {
		return player != null && settings.staff(player);
	}

	/** Whether /mcstats flag is there for this player (null: the console, whose anticheat may be the one flagging). */
	public boolean mayFlag(ServerPlayer player) {
		return settings.on() && (player == null || staff(player) || settings.flagWho().equals("all"));
	}

	public boolean mayRecord(ServerPlayer player) {
		return settings.on() && settings.recordMax() > 0 && (player == null || staff(player));
	}

	public int recordMax() {
		return settings.recordMax();
	}

	/**
	 * /mcstats flag: records a player there and then.
	 *
	 * @param by who asked; null for the console or a command block
	 * @return null when it's being recorded, else why not, as a sentence
	 */
	public String flag(MinecraftServer server, ServerPlayer by, String name, String reason) {
		String off = unable();
		if (off != null) {
			return off;
		}
		ServerPlayer player = server.getPlayerList().getPlayerByName(name);
		// (nor is someone vanished, as far as other players are told)
		if (player == null || by != null && player != by && Vanish.on(player) && !staff(by)) {
			return name + " isn’t on the server.";
		}
		if (player == by) {
			return "You can’t flag yourself.";
		}
		long now = System.currentTimeMillis();
		String said = AntiCheats.clean(reason, 200);
		if (by == null) { // most likely an anticheat's own config, so it counts as one
			flagged(player.getUUID(), player.getScoreboardName(), "command", "Console", said, "", Double.NaN, true);
			return null;
		}
		boolean staff = staff(by);
		Long last = lastFlagged.get(by.getUUID());
		long wait = last == null || staff ? 0 : last + settings.cooldown() * 1000L - now;
		if (wait > 0) {
			long minutes = (wait + 59_999) / 60_000;
			return "You can flag someone again in " + minutes + (minutes == 1 ? " minute." : " minutes.");
		}
		Recording going = recordings.get(player.getUUID());
		JsonObject start = start(now, staff ? "staff" : "player", player, server);
		start.addProperty("source", staff ? "staff" : "player");
		start.addProperty("source_name", staff ? "Staff" : "Player");
		JsonObject who = new JsonObject();
		who.addProperty("uuid", by.getUUID().toString());
		who.addProperty("name", by.getScoreboardName());
		start.add("by", who);
		if (!said.isEmpty()) {
			start.addProperty("reason", said);
		}
		if (going != null) { // one more flag on the rewind being made
			start.addProperty("t", "flag");
			start.addProperty("id", going.id);
			start.addProperty("detail", said);
			going.extend(now + settings.after() * 1000L);
			uploader.events(List.of(start));
		} else {
			String[] why = new String[1];
			String id = begin(server, liveview.runtime(), player, start, now, settings.before() * 1000L, settings.after() * 1000L, false, no -> why[0] = no);
			if (id == null) {
				return "That can’t be recorded right now: " + why[0] + ". Try again in a moment.";
			}
			tellStaff(server, player, by.getScoreboardName() + (said.isEmpty() ? "" : ": " + said), id);
		}
		lastFlagged.put(by.getUUID(), now);
		return null;
	}

	/** /mcstats record, or the button on the Moderation page ({@code who} is then the account). Minutes 0 stops it. */
	public String record(MinecraftServer server, ServerPlayer by, String who, String name, int minutes) {
		String off = unable();
		if (off != null) {
			return off;
		}
		if (settings.recordMax() == 0) {
			return "Recording a player is for partner servers.";
		}
		ServerPlayer player = server.getPlayerList().getPlayerByName(name);
		long now = System.currentTimeMillis();
		if (minutes <= 0) {
			for (Recording one : recordings.values()) {
				if (one.name.equalsIgnoreCase(name) && one.manual) {
					one.stop(now);
					return null;
				}
			}
			return name + " isn’t being recorded.";
		}
		if (player == null) {
			return name + " isn’t on the server.";
		}
		if (recordings.containsKey(player.getUUID())) {
			return player.getScoreboardName() + " is being recorded already.";
		}
		JsonObject start = start(now, "record", player, server);
		start.addProperty("source", "record");
		start.addProperty("source_name", "Recording");
		JsonObject asked = new JsonObject();
		if (by != null) {
			asked.addProperty("uuid", by.getUUID().toString());
		}
		asked.addProperty("name", by != null ? by.getScoreboardName() : who);
		start.add("by", asked);
		String[] why = new String[1];
		String id = begin(server, liveview.runtime(), player, start, now, 0, Math.min(minutes, settings.recordMax()) * 60_000L, true, no -> why[0] = no);
		if (id == null) {
			return "That can’t be recorded right now: " + why[0] + ". Try again in a moment.";
		}
		tellInfo();
		return null;
	}

	private String unable() {
		if (!settings.on()) {
			return "Moderation is switched off for this server.";
		}
		return !watchable.getAsBoolean() ? "Rewinds need Liveview, which is off in the mod’s config (liveview=false)." : anticheats == null ? "The server is still starting." : null;
	}

	/** Mods and admins who are on hear of it, with a link to the rewind. The player it's about doesn't, staff or not. */
	private void tellStaff(MinecraftServer server, ServerPlayer about, String what, String id) {
		if (!settings.tell()) {
			return;
		}
		String at = page.get();
		MutableComponent line = Component.empty().append(Component.literal("[mcstats] ").withStyle(ChatFormatting.GRAY))
				.append(Component.literal(about.getScoreboardName()).withStyle(ChatFormatting.YELLOW)).append(Component.literal(" was flagged. ").withStyle(ChatFormatting.WHITE))
				.append(Component.literal(what + " ").withStyle(ChatFormatting.GRAY));
		if (at != null) {
			line.append(Component.literal("[Open the rewind]").withStyle(style -> style.withColor(ChatFormatting.AQUA).withUnderlined(true)
					.withClickEvent(Compat.openUrl(java.net.URI.create(at + "#/admin/rewinds/" + id)))));
		}
		for (ServerPlayer player : server.getPlayerList().getPlayers()) {
			if (player != about && staff(player)) {
				say.accept(player, line);
			}
		}
	}

	/** Sends a player a message of this mod's own, so the chat log leaves it alone. Set by ChatLogMod. */
	private java.util.function.BiConsumer<ServerPlayer, Component> say = ServerPlayer::sendSystemMessage;

	public void say(java.util.function.BiConsumer<ServerPlayer, Component> next) {
		say = next;
	}
}
