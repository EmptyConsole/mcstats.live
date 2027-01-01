package dev.mcserverstats.chatlog;

import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Properties;

import dev.mcserverstats.liveview.LiveSettings;

// config/mcstats-chat.properties. Created with blank values on first start; edits are
// picked up within a few seconds, without a restart. The only thing it needs is token, which /mcstats setup fills in (2.39.0, Setup): every server
// uploads to the same address (the key says which server it is), so url isn't in the file. A url= line still
// wins when there is one: files made before 2.6.1 have it, and a test copy of the site needs it. Files made before
// 2.6.2 also have access_client_id / access_client_secret (for the old dashboard behind Cloudflare Access); they're
// ignored now.
// recordChat (2.16.0): false keeps what players say (chat, /say, /me) out of the chat log. Web chat needs it, since
// messages from the website and Discord are logged as chat, so with it off webChat is off too, whatever web_chat says.
// afk (2.17.0): false stops the mod working out who's away from their keyboard (AfkTracker); afkAfterSeconds is how
// long without any input makes a player AFK.
// backend (2.18.0): on a network (several servers behind a proxy on one mcstats page), which of them this is, sent
// with every upload and connection as X-MCS-Backend. "" on a single server, and when backend= isn't a good name.
// noticeEvery15Minutes (2.20.0): false stops the "tracked by mcstats.live" message everyone on hears every 15 minutes
// (TrackingNotice). The one each player hears 5 seconds after joining is sent either way.
// noticeFirstJoinOnly (2.24.0): true sends that one after joining only the first time a player joins, not every time.
// Off unless the file says so. It's left out of TEMPLATE on purpose, so it's in no new config file or the dashboard's
// config file builder, and out of the README and release notes: owners who need it are told to add the line.
// liveview.commands (2.35.0, liveview_commands): console commands from the website are opt-in, off in a new file. A file made
// before that has no such line: it's added with what the file had until then (liveview_control), so nothing changes there.
// liveview.control (opt-in since 2.36.0, liveview_control): the same for Liveview's controls as a whole. A file with no such line keeps
// them on, and gets the line added.
// autoUpdate (opt-in since 2.37.0, auto_update): the same again. The website has a switch of its own for updates, and both have to be on, so
// nobody who gets into the website can switch updates on for a server whose owner never allowed them in this file.
record Config(String url, String token, boolean recordChat, boolean systemMessages, boolean webChat,
		LiveSettings liveview, String resourcePack, boolean autoUpdate, boolean updateWithoutRestart, boolean autoRestart,
		boolean afk, int afkAfterSeconds, String backend, boolean noticeEvery15Minutes, boolean noticeFirstJoinOnly) {
	static final int AFK_AFTER_MINUTES = 5;
	static final Config EMPTY = new Config("", "", true, true, true, LiveSettings.DEFAULT, "", false, true, false, true, AFK_AFTER_MINUTES * 60, "", true, false);
	// what backend= may be: lowercase letters, digits, _ and -, as the dashboard takes it
	private static final java.util.regex.Pattern BACKEND = java.util.regex.Pattern.compile("[a-z0-9_-]{1,24}");
	// Where uploads go when the file has no url= line (or a blank one).
	static final String DEFAULT_URL = "https://mcstats.live/api/ingest/chat";

	private static final String TEMPLATE = """
			# mcstats: sends this server's chat and stats to its page on mcstats.live.
			# Saved changes are picked up within a few seconds; no restart needed. Updating the mod
			# keeps this file as it is.

			# This server's key. You don't need to fill it in: run the /mcstats setup command from your setup page
			# (https://mcstats.live/new) in the server console, and the mod writes it here. If you can't run commands,
			# put the setup code here instead, like token=ABCD-1234, and the mod swaps it for the key (2.39.0).
			token=

			# Networks (2.18.0): running several servers behind a proxy (Velocity, BungeeCord) on one mcstats page? Give
			# each one a different name here, like lobby or survival (lowercase letters, digits, _ and -), or add it to
			# the setup command: /mcstats setup ABCD-1234 survival. Leave it blank on a single server.
			backend=

			# Log what players say in chat (and /say and /me), for the page's Chat log. false = players' messages
			# are never sent to mcstats.live; web chat is then off too, and only the server's admins see the
			# Chat log page (2.31.0). Commands are never sent, and
			# private messages only if you switch that on there (Admin > Chat and deaths). A file without this line has it on.
			record_chat=true

			# Also log joins, leaves, deaths and advancements.
			system_messages=true

			# AFK detection (2.17.0): work out when a player is away from their keyboard, so the page can tell active
			# time from AFK time and show who's AFK now. A player is AFK after afk_after_minutes (1-60) without moving
			# the mouse, pressing a key, changing what they hold, chatting or running a command. Being carried by
			# water, pistons or a minecart, holding a key down and clicking in place don't count as being there.
			# Nobody is kicked or told anything in game. true = on, false = off. A file without these lines has it
			# on, after 5 minutes.
			afk_detection=true
			afk_after_minutes=5

			# Web chat: people on your server's mcstats page can send messages into the game, where they
			# show as "[Web] Name: message". Who may send is set on the page's Admin tab, under Roles.
			# true = on, false = off. Liveview works either way.
			web_chat=true

			# Players are told this server's stats are on mcstats.live, with a link to its page: each one 5 seconds after
			# joining, and everyone on every 15 minutes. false = no message every 15 minutes (2.20.0); the one after
			# joining is still sent. A file without this line has it on.
			notice_every_15_minutes=true

			# Liveview: admins can watch the world in 3D from the page's Liveview tab.
			# Who may watch is set on that page, under Admin > Roles: everyone with the Liveview tick,
			# which owners and admins have from the start. true = on, false = off for everyone.
			liveview=true

			# Liveview controls: lets everyone with the Liveview controls tick there (owners and admins have it
			# from the start) move items in chests and players' inventories from the website, and run console
			# commands if liveview_commands below is on too. Leave it ticked only for people you'd make an
			# operator. true = on, false = off, commands included (watching still works). Only this file can turn it
			# on; the website can't.
			liveview_control=false

			# Liveview console commands (2.35.0): lets everyone with the Liveview controls tick run any command as this
			# server's console from the website, and use its buttons for game mode, teleport, heal, kick and kill.
			# It needs liveview_control=true as well. true = on, false = off. Only this file can turn it on; the website can't.
			liveview_commands=false

			# How much of the world a viewer is sent: chunks around their camera (2-12), and how far from it mobs
			# are sent, in blocks (0-128). Lower numbers are less work for the server while someone watches.
			liveview_camera_chunks=8
			liveview_entity_blocks=64

			# A Minecraft client jar to read the game's textures from. Leave blank to download the official one
			# for this version from Mojang the first time someone watches (kept in mcstats-liveview-cache, next to this file).
			liveview_client_jar=

			# Where custom items' and armor's looks come from (2.5.0): the resource pack players get, so the 3D model on
			# the dashboard shows them as players see them. Leave blank to use server.properties' resource-pack (plus
			# Nexo's, Oraxen's or ItemsAdder's generated pack on Paper). Otherwise a pack's https:// address or its path
			# on this server (a .zip or a folder), or several separated by commas, the first winning where they overlap.
			resource_pack=

			# Updates (2.14.0): lets mcstats download a newer version of itself when it's out and put it in place of this jar
			# (the old one is kept beside it as a .jar.old file until the next start). It also has to be switched on at the
			# page's Admin > Mod and commands, under Updates. Only jars signed by mcstats are installed (2.35.0).
			# true = let the page decide, false = never, whatever the page says. Only this file can allow it; the website can't.
			# Leave it off if something else manages your mods folder, such as a panel or script that puts back the jars it knows.
			auto_update=false

			# With updates allowed above: start a downloaded one at once, while the server runs (2.15.0). Players stay on; Liveview viewers and the
			# website's connection reconnect. An update that changes how mcstats hooks into the game itself still needs a
			# restart. true = on, false = wait for the next restart. A file without this line has it on.
			update_without_restart=true

			# For an update that needs a restart: restart the server for it once nobody has been on for 5 minutes
			# (when_empty), or leave the restart to you (off). Only use when_empty if something starts the server again
			# after it stops: your host's automatic restart, a loop in the start script, Docker's restart policy, or
			# Paper's restart-script in spigot.yml. Otherwise the server stays stopped.
			auto_restart=off
			""";

	// Whether there's a key to send with. A setup code in its place isn't one yet (Setup swaps it).
	boolean ready() {
		return !token.isEmpty() && Setup.code(token) == null;
	}

	// Puts a key in the file (and, on a network, this server's name), leaving every other line as it is.
	static void link(Path file, String token, String backend) throws IOException {
		String text = Files.exists(file) ? Files.readString(file, StandardCharsets.UTF_8) : TEMPLATE;
		text = set(text, "token", token);
		if (backend != null && !backend.isEmpty()) text = set(text, "backend", backend);
		Files.createDirectories(file.getParent());
		Files.writeString(file, text, StandardCharsets.UTF_8);
	}

	private static String set(String text, String key, String value) {
		String line = key + "=" + value;
		java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?m)^(\uFEFF?)[ \t\f]*" + key + "(?:[ \t\f]*[=:].*|[ \t\f]*)$").matcher(text);
		if (m.find()) return m.replaceAll(r -> java.util.regex.Matcher.quoteReplacement(r.group(1) + line));
		return (text.isEmpty() || text.endsWith("\n") ? text : text + "\n") + line + "\n";
	}

	static Config load(Path file) throws IOException {
		if (!Files.exists(file)) {
			Files.createDirectories(file.getParent());
			Files.writeString(file, TEMPLATE, StandardCharsets.UTF_8);
			ChatLogMod.LOG.info("Created {}.", file);
		}
		// Files saved by some web panels and Windows editors start with a byte-order mark,
		// which would otherwise become part of the first key.
		String text = Files.readString(file, StandardCharsets.UTF_8);
		if (text.startsWith("\uFEFF")) text = text.substring(1);
		Properties p = new Properties();
		p.load(new StringReader(pathsAsWritten(text)));
		boolean recordChat = on(p, "record_chat", true, false), control = control(p);
		addMissingLines(file, text, p, control);
		return new Config(
				get(p, "url").isEmpty() ? DEFAULT_URL : get(p, "url"), get(p, "token"),
				recordChat,
				on(p, "system_messages", true, true),
				on(p, "web_chat", true, false) && recordChat,
				new LiveSettings(
						on(p, "liveview", true, false),
						control,
						commands(p, control),
						LiveSettings.number(get(p, "liveview_camera_chunks")),
						LiveSettings.number(get(p, "liveview_entity_blocks")),
						-1,
						get(p, "liveview_client_jar"),
						recordChat),
				get(p, "resource_pack"),
				autoUpdate(p),
				on(p, "update_without_restart", true, true),
				get(p, "auto_restart").equalsIgnoreCase("when_empty"),
				on(p, "afk_detection", true, true),
				afkAfter(get(p, "afk_after_minutes")) * 60,
				backend(get(p, "backend")),
				on(p, "notice_every_15_minutes", true, true),
				on(p, "notice_first_join_only", false, false));
	}

	// An on/off setting as written: true, on, yes or 1, and false, off, no or 0 (2.35.1; before, only "false" turned most of
	// them off, so liveview_control=off left it on). blank: what it is with no line, or nothing after the =. unclear: what it
	// is when the value is something else, which is said in the log: off for what lets the website act on the server or sends
	// it chat, since whoever changed that line most likely meant to stop it.
	private static boolean on(Properties p, String key, boolean blank, boolean unclear) {
		String v = get(p, key);
		switch (v.toLowerCase(java.util.Locale.ROOT)) {
			case "": return blank;
			case "true", "on", "yes", "1": return true;
			case "false", "off", "no", "0": return false;
			default:
				ChatLogMod.LOG.warn("{}={} in mcstats-chat.properties isn't true or false, so it's {}. Write {}=true or {}=false, with nothing after it.",
						key, v, unclear ? "on" : "off", key, key);
				return unclear;
		}
	}

	// The settings that hold a path on this server, which on Windows has backslashes. In a properties file a backslash starts
	// an escape: C:\packs\a.zip loses them, and a folder starting with u (C:\\users, with one) stops the whole file from being read.
	private static final java.util.regex.Pattern PATH_LINE = java.util.regex.Pattern.compile(
			"(?m)^([ \\t\\f]*(?:resource_pack|liveview_client_jar)[ \\t\\f]*[=:][ \\t\\f]*)(.*)$");
	// A backslash on its own that isn't an escape a program saving the file would write (\:, \=, \#, \!, a space, \\u00e9).
	private static final java.util.regex.Pattern LONE_BACKSLASH = java.util.regex.Pattern.compile(
			"(?<!\\\\)(?:\\\\\\\\)*\\\\(?![\\\\:=#! ]|u[0-9a-fA-F]{4})");

	// The file's text with those paths' backslashes doubled, so they're read as written (2.35.1). A value that has them
	// doubled or escaped already is left alone, and so is a backslash after the last comma, which goes on to the next line.
	private static String pathsAsWritten(String text) {
		return PATH_LINE.matcher(text).replaceAll(m -> {
			String value = m.group(2), more = "";
			java.util.regex.Matcher next = CONTINUED.matcher(value);
			if (next.find()) {
				more = value.substring(next.start());
				value = value.substring(0, next.start());
			}
			if (LONE_BACKSLASH.matcher(value).find()) value = value.replace("\\", "\\\\");
			return java.util.regex.Matcher.quoteReplacement(m.group(1) + value + more);
		});
	}
	private static final java.util.regex.Pattern CONTINUED = java.util.regex.Pattern.compile(",[ \\t]*\\\\$");

	// backend= as written, lowercased: "" when it's blank or isn't a name the dashboard takes (said once in the log).
	private static String lastBadBackend = null;
	private static String backend(String v) {
		String b = v.toLowerCase(java.util.Locale.ROOT);
		if (b.isEmpty() || BACKEND.matcher(b).matches()) return b;
		if (!v.equals(lastBadBackend)) {
			lastBadBackend = v;
			ChatLogMod.LOG.warn("backend={} in mcstats-chat.properties isn't a name mcstats can use: 1 to 24 lowercase letters, digits, _ or -, like survival or lobby-1. Sending without one.", v);
		}
		return "";
	}

	// liveview_control as written: on only when it says so. A file with no such line has had the controls on all along, and keeps them.
	private static boolean control(Properties p) {
		return !p.containsKey("liveview_control") || on(p, "liveview_control", false, false);
	}

	// liveview_commands as written: on only when it says so. A file made before 2.35.0 has no such line and keeps what it
	// had, commands on unless liveview_control is off.
	private static boolean commands(Properties p, boolean control) {
		return p.containsKey("liveview_commands") ? on(p, "liveview_commands", false, false) : control;
	}

	// auto_update as written: on only when it says so. A file with no such line has left it to the website's switch all along, and still does.
	private static boolean autoUpdate(Properties p) {
		return !p.containsKey("auto_update") || on(p, "auto_update", false, false);
	}

	// Settings a file made by an older version doesn't have are added at its end once, with their explanation and the value
	// the server has without them, so the line is there to see and change: AFK detection (2.21.0), Liveview console commands
	// and updates (2.35.0), Liveview controls (2.36.0). A file that can't be written stays as it is, and works the same.
	private static void addMissingLines(Path file, String text, Properties p, boolean control) {
		StringBuilder add = new StringBuilder();
		StringBuilder names = new StringBuilder();
		if (!p.containsKey("afk_detection")) {
			String block = block("# AFK detection");
			// (a file with its own afk_after_minutes keeps it)
			if (p.containsKey("afk_after_minutes")) block = block.replaceAll("(?m)^afk_after_minutes=.*\n", "");
			add.append('\n').append(block);
			names.append("afk_detection=true");
		}
		if (!p.containsKey("liveview_control")) {
			add.append('\n').append(block("# Liveview controls").replaceAll("(?m)^liveview_control=.*$", "liveview_control=" + control));
			names.append(names.isEmpty() ? "" : ", ").append("liveview_control=").append(control);
		}
		if (!p.containsKey("liveview_commands")) {
			String line = "liveview_commands=" + commands(p, control);
			add.append('\n').append(block("# Liveview console commands").replaceAll("(?m)^liveview_commands=.*$", line));
			names.append(names.isEmpty() ? "" : ", ").append(line);
		}
		if (!p.containsKey("auto_update")) {
			add.append('\n').append(block("# Updates").replaceAll("(?m)^auto_update=.*$", "auto_update=true"));
			names.append(names.isEmpty() ? "" : ", ").append("auto_update=true");
		}
		if (add.isEmpty()) return;
		try {
			Files.writeString(file, (text.isEmpty() || text.endsWith("\n") ? text : text + "\n") + add, StandardCharsets.UTF_8);
			ChatLogMod.LOG.info("Added {} to {}, as this server had it already. Change it there if you want.", names, file);
		} catch (IOException e) {
			// read-only, or a panel's copy: the settings are the same without the lines
		}
	}

	// The part of TEMPLATE that starts with this comment, up to the blank line after it.
	private static String block(String start) {
		int at = TEMPLATE.indexOf(start);
		return TEMPLATE.substring(at, TEMPLATE.indexOf("\n\n", at) + 1);
	}

	// afk_after_minutes as written: a whole number from 1 to 60, or 5 when it's missing or isn't one.
	private static int afkAfter(String v) {
		try {
			int n = Integer.parseInt(v);
			return n >= 1 && n <= 60 ? n : AFK_AFTER_MINUTES;
		} catch (NumberFormatException e) {
			return AFK_AFTER_MINUTES;
		}
	}

	private static String get(Properties p, String key) {
		return p.getProperty(key, "").trim();
	}
}
