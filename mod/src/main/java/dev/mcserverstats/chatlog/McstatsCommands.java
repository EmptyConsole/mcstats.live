package dev.mcserverstats.chatlog;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collection;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.context.CommandContext;

import dev.mcserverstats.chatlog.PlayerRecords.Entry;
import dev.mcserverstats.chatlog.PlayerRecords.Sort;
import dev.mcserverstats.compat.Compat;
import dev.mcserverstats.rewind.Rewinds;
import net.minecraft.ChatFormatting;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.commands.arguments.IntegerArgument;
import net.minecraft.commands.arguments.StringArgument;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;

// /mcstats: menus for players to see stats and choose how they look on the dashboard (McstatsMenus).
//   /mcstats, /mcstats view        the main menu
//   /mcstats profile               Your Profile: what you hold and your particles on the website
//   /mcstats stats [player]        every player's head, or one player's stats
//   /mcstats top                   leaderboards
//   /mcstats page [player]         a link to your (or their) page on the website (/mcstats link before 2.32.0)
//   /mcstats link                  asks whether they meant connect or page: people type it for both
//   /mcstats connect [email]       connect your mcstats account (an anvil to type it in, without one)
//   /mcstats disconnect            stop it chatting as you on the website
//   /mcstats particle <name|none>  set your particles without the menu
//   /mcstats reset                 back to the automatic look
//   /mcstats setup [code] [name]   link this server to its page on mcstats.live (operators and the console; Setup)
//   /mcstats flag <player> [why]   record a player you think is cheating, for the server's mods (2.26.0); once an hour
//   /mcstats record <player> <minutes|stop>   mods and admins, on partner servers: record a player for up to 15 minutes
//   /mcstats help                  this list
// Everything here but record is open to every player; nothing changes the world.
//
// The dashboard's admins can switch any of them off but help (2.4.0; Admin, Mod and commands): the dashboard
// sends the ids that are off over the web chat connection (WebChatLink), and such a command is then gone for
// everyone: it doesn't run, tab completion and /mcstats help leave it out, and the menus lose its button.
// The list is kept in config/mcstats-commands-off.txt, so it still holds after a restart, before the
// dashboard has been heard from.
final class McstatsCommands {
	private McstatsCommands() {
	}

	private static McstatsMenus menus;
	private static Rewinds rewinds;
	private static Setup setup;

	// Also listed on the dashboard's Activity page and README. The third column is the id the dashboard
	// switches the command off by (src/mod/commands.js there); help has none, and stays.
	static final String[][] HELP = {
			{"/mcstats view", "Open the mcstats menu", "view"},
			{"/mcstats profile", "Choose what you hold and your particles on the website", "profile"},
			{"/mcstats stats", "Every player's stats", "stats"},
			{"/mcstats stats <player>", "One player's stats", "stats"},
			{"/mcstats top", "Leaderboards", "top"},
			{"/mcstats page", "A link to your page on the website", "link"},
			{"/mcstats connect", "Connect your mcstats account, to chat as yourself on the website", "connect"},
			{"/mcstats disconnect", "Disconnect your mcstats account", "disconnect"},
			{"/mcstats particle <name>", "Set your particles (or none)", "particle"},
			{"/mcstats reset", "Go back to the automatic look", "reset"},
			{"/mcstats flag <player>", "Report a player you think is cheating; the moment is recorded for the mods", "flag"},
			{"/mcstats record <player> <minutes>", "Record a player for a while (mods and admins)", "record"},
			{"/mcstats setup <code>", "Link this server to its page on mcstats.live (operators)", "setup"},
			{"/mcstats help", "This list", null},
	};
	// (setup isn't one of them: the dashboard can't switch it off)
	private static final Set<String> IDS = Set.of("view", "profile", "stats", "top", "link", "connect", "disconnect", "particle", "reset", "flag", "record");

	// the commands the dashboard's admins switched off, and the file they're kept in
	private static volatile Set<String> off = Set.of();
	private static volatile Path offFile;

	static boolean on(String id) {
		return !off.contains(id);
	}

	// At startup: what was off when the server last heard from the dashboard.
	static void load(Path file) {
		offFile = file;
		try {
			if (Files.exists(file)) off = known(java.util.List.of(Files.readString(file, StandardCharsets.UTF_8).split("[\\s,]+")));
		} catch (IOException | RuntimeException e) {
			ChatLogMod.LOG.warn("Couldn't read {}; every /mcstats command is on until the dashboard says otherwise", file, e);
		}
	}

	private static Set<String> known(Collection<String> ids) {
		Set<String> out = new TreeSet<>();
		for (String id : ids) if (id != null && IDS.contains(id)) out.add(id);
		return Set.copyOf(out);
	}

	// The dashboard said which commands are off (when the connection opens, and whenever an admin changes it).
	// Any thread. Players get their command list again, so tab completion follows at once.
	static void setOff(Collection<String> ids, MinecraftServer server) {
		Set<String> next = known(ids);
		if (next.equals(off)) return;
		off = next;
		ChatLogMod.LOG.info(next.isEmpty() ? "Every /mcstats command is on again (set on the dashboard)"
				: "/mcstats commands switched off on the dashboard: " + String.join(", ", new TreeSet<>(next)));
		Path file = offFile;
		if (file != null) {
			try {
				Files.writeString(file, String.join(",", new TreeSet<>(next)) + "\n", StandardCharsets.UTF_8);
			} catch (IOException e) {
				ChatLogMod.LOG.warn("Couldn't write {}", file, e);
			}
		}
		if (server != null) {
			server.execute(() -> {
				for (ServerPlayer p : server.getPlayerList().getPlayers()) server.getCommands().sendCommands(p);
			});
		}
	}

	static void register(CommandDispatcher<CommandSourceStack> dispatcher, McstatsMenus m, Rewinds r, Setup s) {
		menus = m;
		rewinds = r;
		setup = s;
		dispatcher.register(Commands.literal("mcstats")
				.executes(c -> on("view") ? openOrHelp(c, "main") : help(c.getSource()))
				.then(Commands.literal("help").executes(c -> help(c.getSource())))
				.then(Commands.literal("view").requires(Compat.when(() -> on("view"), p -> true)).executes(c -> openOrHelp(c, "main")))
				.then(Commands.literal("menu").requires(Compat.when(() -> on("view"), p -> true)).executes(c -> openOrHelp(c, "main")))
				.then(Commands.literal("profile").requires(Compat.when(() -> on("profile"), p -> true)).executes(c -> openOrHelp(c, "profile")))
				.then(Commands.literal("top").requires(Compat.when(() -> on("top"), p -> true)).executes(c -> openOrHelp(c, "top")))
				.then(Commands.literal("stats")
						.requires(Compat.when(() -> on("stats"), p -> true))
						.executes(c -> openOrHelp(c, "stats"))
						.then(Commands.argument("player", StringArgument.word())
								.suggests(Compat.suggest((server, me) -> PlayerRecords.all(server).stream().map(Entry::name)))
								.executes(McstatsCommands::statsOf)))
				.then(Commands.literal("link")
						.requires(Compat.when(() -> on("link") || on("connect"), p -> true))
						.executes(McstatsCommands::whichLink)
						.then(Commands.argument("anything", StringArgument.greedyString()).executes(McstatsCommands::whichLink)))
				.then(Commands.literal("page")
						.requires(Compat.when(() -> on("link"), p -> true))
						.executes(c -> page(c, null))
						.then(Commands.argument("player", StringArgument.word())
								.suggests(Compat.suggest((server, me) -> PlayerRecords.all(server).stream().map(Entry::name)))
								.executes(c -> page(c, StringArgument.getString(c, "player")))))
				.then(Commands.literal("connect")
						.requires(Compat.when(() -> on("connect"), p -> true))
						.executes(c -> connect(c, null))
						.then(Commands.argument("email", StringArgument.greedyString())
								.executes(c -> connect(c, StringArgument.getString(c, "email").strip()))))
				.then(Commands.literal("disconnect").requires(Compat.when(() -> on("disconnect"), p -> true)).executes(McstatsCommands::disconnect))
				.then(Commands.literal("particle")
						.requires(Compat.when(() -> on("particle"), p -> true))
						.then(Commands.argument("name", StringArgument.word())
								.suggests(Compat.suggest((server, me) -> java.util.stream.Stream.concat(java.util.stream.Stream.of("none"),
												McstatsMenus.PARTICLES.stream().map(McstatsMenus.Particle::id))))
								.executes(McstatsCommands::particle)))
				.then(Commands.literal("flag")
						.requires(Compat.when(() -> on("flag"), p -> rewinds.mayFlag(p)))
						.then(Commands.argument("player", StringArgument.word())
								.suggests(Compat.suggest(McstatsCommands::others))
								.executes(c -> flag(c, ""))
								.then(Commands.argument("why", StringArgument.greedyString())
										.executes(c -> flag(c, StringArgument.getString(c, "why"))))))
				.then(Commands.literal("record")
						.requires(Compat.when(() -> on("record"), p -> rewinds.mayRecord(p)))
						.then(Commands.argument("player", StringArgument.word())
								.suggests(Compat.suggest(McstatsCommands::others))
								.then(Commands.literal("stop").executes(c -> record(c, 0)))
								.then(Commands.argument("minutes", IntegerArgument.integer(1, 15))
										.executes(c -> record(c, IntegerArgument.getInteger(c, "minutes"))))))
				.then(Commands.literal("setup")
						.requires(Compat.admins())
						.executes(c -> {
							setup.status(say -> c.getSource().sendSuccess(() -> say, false));
							return 1;
						})
						.then(Commands.argument("code", StringArgument.greedyString()).executes(McstatsCommands::setup)))
				.then(Commands.literal("reset").requires(Compat.when(() -> on("reset"), p -> true)).executes(McstatsCommands::reset)));
	}

	static int help(CommandSourceStack source) {
		source.sendSuccess(() -> Component.literal("mcstats commands").withStyle(ChatFormatting.GOLD, ChatFormatting.BOLD), false);
		for (String[] line : HELP) {
			if (line[2] != null && !on(line[2])) continue; // switched off on the dashboard
			if ("setup".equals(line[2]) && !Compat.admins().test(source)) continue;
			if ("flag".equals(line[2]) && !rewinds.mayFlag(source.getPlayer()) || "record".equals(line[2]) && !rewinds.mayRecord(source.getPlayer())) continue;
			String command = line[0];
			String typed = command.contains("<") ? command.substring(0, command.indexOf('<')) : command;
			Component c = Component.literal("  " + command).withStyle(s -> s.withColor(ChatFormatting.AQUA)
							.withClickEvent(Compat.suggestCommand(typed)))
					.append(Component.literal("  " + line[1]).withStyle(ChatFormatting.GRAY));
			source.sendSuccess(() -> c, false);
		}
		source.sendSuccess(() -> Component.literal("  /liveview help").withStyle(s -> s.withColor(ChatFormatting.AQUA)
						.withClickEvent(Compat.suggestCommand("/liveview help")))
				.append(Component.literal("  Liveview's commands").withStyle(ChatFormatting.GRAY)), false);
		return 1;
	}

	// Everyone on but whoever's typing, and (unless they're an admin) anyone vanished.
	private static java.util.stream.Stream<String> others(MinecraftServer server, ServerPlayer me) {
		boolean admin = me == null || Compat.admins().test(me.createCommandSourceStack());
		return server.getPlayerList().getPlayers().stream().filter(p -> p != me && (admin || !dev.mcserverstats.compat.Vanish.on(p)))
				.map(ServerPlayer::getScoreboardName);
	}

	private static int flag(CommandContext<CommandSourceStack> c, String why) {
		// (asked here too: from Minecraft 26.4 the command can't be hidden from only some players, Compat.when)
		if (!rewinds.mayFlag(c.getSource().getPlayer())) return answer(c, "You can’t flag players on this server.", null);
		String name = StringArgument.getString(c, "player");
		String no = rewinds.flag(c.getSource().getServer(), c.getSource().getPlayer(), name, why);
		return answer(c, no, "Thanks. The last few seconds of " + name + " are being saved for the server’s mods to look at.");
	}

	private static int record(CommandContext<CommandSourceStack> c, int minutes) {
		if (!rewinds.mayRecord(c.getSource().getPlayer())) return answer(c, "You can’t record players on this server.", null);
		String name = StringArgument.getString(c, "player");
		int most = rewinds.recordMax();
		if (minutes > most && most > 0) return answer(c, "A player can be recorded for up to " + most + " minutes.", null);
		String no = rewinds.record(c.getSource().getServer(), c.getSource().getPlayer(), c.getSource().getTextName(), name, minutes);
		return answer(c, no, minutes == 0 ? "Stopped recording " + name + ". It’ll be on the Moderation page in a moment."
				: "Recording " + name + " for " + minutes + (minutes == 1 ? " minute" : " minutes") + ". /mcstats record " + name + " stop ends it sooner.");
	}

	private static int answer(CommandContext<CommandSourceStack> c, String no, String yes) {
		if (no != null) {
			c.getSource().sendFailure(Component.literal(no));
			return 0;
		}
		c.getSource().sendSuccess(() -> Component.literal(yes).withStyle(ChatFormatting.GREEN), false);
		return 1;
	}

	private static int setup(CommandContext<CommandSourceStack> c) {
		CommandSourceStack source = c.getSource();
		setup.run(StringArgument.getString(c, "code"), source.getEntity() == null, m -> source.sendSuccess(() -> m, false),
				no -> source.sendFailure(Component.literal(no)));
		return 1;
	}

	private static ServerPlayer playerOrSay(CommandSourceStack source) {
		ServerPlayer p = source.getPlayer();
		if (p == null) source.sendFailure(Component.literal("Only a player in game can open the mcstats menus. Try /mcstats help."));
		return p;
	}

	private static int openOrHelp(CommandContext<CommandSourceStack> c, String which) {
		ServerPlayer p = c.getSource().getPlayer();
		if (p == null) return help(c.getSource());
		try {
			switch (which) {
				case "profile" -> menus.profile(p).open();
				case "stats" -> menus.serverStats(p, Sort.ONLINE, 0).open();
				case "top" -> menus.leaderboards(p).open();
				default -> menus.main(p).open();
			}
			return 1;
		} catch (RuntimeException e) {
			ChatLogMod.LOG.warn("Couldn't open the /mcstats menu", e);
			c.getSource().sendFailure(Component.literal("The menu couldn't open; the server log says why."));
			return 0;
		}
	}

	private static int statsOf(CommandContext<CommandSourceStack> c) {
		ServerPlayer p = playerOrSay(c.getSource());
		if (p == null) return 0;
		String name = StringArgument.getString(c, "player");
		Optional<Entry> e = PlayerRecords.find(c.getSource().getServer(), name);
		if (e.isEmpty()) {
			c.getSource().sendFailure(Component.literal("No stats for " + name + " on this server."));
			return 0;
		}
		menus.playerStats(p, e.get().uuid(), menus.serverStats(p, Sort.ONLINE, 0)).open();
		return 1;
	}

	// /mcstats link: people mean linking their account by it as often as a link to their page, so it says what each is
	// called (only the ones that are on). Clicking one types it.
	private static int whichLink(CommandContext<CommandSourceStack> c) {
		MutableComponent m = Component.literal("Did you mean ").withStyle(ChatFormatting.YELLOW);
		if (on("connect")) m.append(suggested("/mcstats connect")).append(" (link your mcstats.live account by email)");
		if (on("connect") && on("link")) m.append(", or ");
		if (on("link")) m.append(suggested("/mcstats page")).append(" (see your profile on mcstats.live)");
		m.append("?");
		c.getSource().sendSuccess(() -> m, false);
		return 1;
	}

	private static Component suggested(String command) {
		return Component.literal(command).withStyle(s -> s.withColor(ChatFormatting.AQUA)
				.withClickEvent(Compat.suggestCommand(command)));
	}

	private static int page(CommandContext<CommandSourceStack> c, String name) {
		ServerPlayer p = playerOrSay(c.getSource());
		if (p == null) return 0;
		if (name == null) {
			menus.sendLink(p, p.getUUID(), "your page");
			return 1;
		}
		Optional<Entry> e = PlayerRecords.find(c.getSource().getServer(), name);
		if (e.isEmpty()) {
			c.getSource().sendFailure(Component.literal("No stats for " + name + " on this server."));
			return 0;
		}
		menus.sendLink(p, e.get().uuid(), e.get().name() + "'s page");
		return 1;
	}

	private static int connect(CommandContext<CommandSourceStack> c, String email) {
		ServerPlayer p = playerOrSay(c.getSource());
		if (p == null) return 0;
		if (email == null) menus.accounts().prompt(p);
		else menus.accounts().connect(p, email);
		return 1;
	}

	private static int disconnect(CommandContext<CommandSourceStack> c) {
		ServerPlayer p = playerOrSay(c.getSource());
		if (p == null) return 0;
		menus.accounts().disconnect(p);
		return 1;
	}

	private static int particle(CommandContext<CommandSourceStack> c) {
		ServerPlayer p = playerOrSay(c.getSource());
		if (p == null) return 0;
		String name = StringArgument.getString(c, "name").toLowerCase();
		if (name.equals("none") || name.equals("off")) {
			menus.profiles().setParticle(p.getUUID(), null);
			McstatsMenus.say(p, "You have no particle effect on the website now.");
			return 1;
		}
		McstatsMenus.Particle particle = McstatsMenus.particle(name);
		if (particle == null) {
			c.getSource().sendFailure(Component.literal("No particle called " + name + ". Tab shows the ones there are."));
			return 0;
		}
		menus.profiles().setParticle(p.getUUID(), particle.id());
		McstatsMenus.say(p, Component.literal("Your particle effect on the website is now ").withStyle(ChatFormatting.GREEN)
				.append(Component.literal(particle.label()).withStyle(particle.color())).append(Component.literal(".").withStyle(ChatFormatting.GREEN)));
		return 1;
	}

	private static int reset(CommandContext<CommandSourceStack> c) {
		ServerPlayer p = playerOrSay(c.getSource());
		if (p == null) return 0;
		menus.profiles().reset(p.getUUID());
		McstatsMenus.say(p, "Your website display is back to automatic.");
		return 1;
	}
}
