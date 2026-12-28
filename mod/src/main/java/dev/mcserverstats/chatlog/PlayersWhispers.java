package dev.mcserverstats.chatlog;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;

// Whispers between two players in game (2.29.0), sent to the dashboard for the server's admins. Off unless they switch it
// on there (Admin > Chat and deaths > Web chat), which the dashboard says each time it connects: until then this reads
// nothing. It goes by the command a player typed: the game's own, and the names chat plugins like Essentials give it, with
// /r and /reply going to whoever they last whispered with. A whisper counts when the player it's to is on.
final class PlayersWhispers {
	interface Sender {
		boolean send(String from, String to, String text, long at);
	}

	private record Whisper(String from, String to, String text, long at) { }

	private static final Pattern COMMAND = Pattern.compile("(?is)/?(?:[a-z0-9_-]+:)?(?:msg|tell|w|m|t|pm|dm|whisper|emsg|epm|etell|ewhisper)\\s+(\\S{1,40})\\s+(\\S.*)");
	private static final Pattern REPLY = Pattern.compile("(?is)/?(?:[a-z0-9_-]+:)?(?:r|er|reply|ereply)\\s+(\\S.*)");
	private static final int HELD = 200; // kept while the dashboard isn't connected

	private final Sender sender;
	private volatile boolean on;
	private final Map<UUID, UUID> last = new HashMap<>(); // who each player last whispered with
	private final ArrayDeque<Whisper> held = new ArrayDeque<>();

	PlayersWhispers(Sender sender) {
		this.sender = sender;
	}

	synchronized void set(boolean log) {
		on = log;
		if (!log) {
			last.clear();
			held.clear();
			return;
		}
		while (!held.isEmpty()) {
			Whisper w = held.peekFirst();
			if (!sender.send(w.from, w.to, w.text, w.at)) return;
			held.removeFirst();
		}
	}

	// Every command a player runs, before it runs.
	void command(MinecraftServer server, ServerPlayer from, String command) {
		if (!on) return;
		//#if PAPER
		//#else
		// (one the server doesn't have says so to the player, and whispers nothing)
		String name = command.replaceFirst("^/", "").split("\\s", 2)[0];
		if (dev.mcserverstats.shell.CommandTree.of(server.getCommands()).getRoot().getChild(name) == null) return;
		//#endif
		Matcher m = COMMAND.matcher(command);
		ServerPlayer to = null;
		String text = null;
		if (m.matches()) {
			to = find(server, m.group(1));
			text = m.group(2);
		} else {
			Matcher r = REPLY.matcher(command);
			if (!r.matches()) return;
			UUID who;
			synchronized (this) {
				who = last.get(from.getUUID());
			}
			to = who == null ? null : server.getPlayerList().getPlayer(who);
			text = r.group(1);
		}
		if (to == null || to == from) return;
		text = WebChatLink.clean(text);
		if (text.isEmpty()) return;
		Whisper w = new Whisper(from.getScoreboardName(), to.getScoreboardName(), text, System.currentTimeMillis());
		synchronized (this) {
			if (!on) return;
			if (last.size() > 2000) last.clear();
			last.put(from.getUUID(), to.getUUID());
			last.put(to.getUUID(), from.getUUID());
			if (sender.send(w.from, w.to, w.text, w.at)) return;
			if (held.size() >= HELD) held.removeFirst();
			held.addLast(w);
		}
	}

	private static ServerPlayer find(MinecraftServer server, String name) {
		ServerPlayer exact = server.getPlayerList().getPlayerByName(name);
		//#if PAPER
		//$$ // plugins take the start of a name too
		//$$ if (exact == null && name.length() >= 2) {
		//$$ 	for (ServerPlayer p : server.getPlayerList().getPlayers()) {
		//$$ 		if (p.getScoreboardName().regionMatches(true, 0, name, 0, name.length()) && (exact == null || p.getScoreboardName().length() < exact.getScoreboardName().length())) exact = p;
		//$$ 	}
		//$$ }
		//#endif
		return exact;
	}
}
