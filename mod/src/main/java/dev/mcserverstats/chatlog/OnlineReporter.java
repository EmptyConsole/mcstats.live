package dev.mcserverstats.chatlog;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;

// Who's online, as the server itself knows it (everyone in the tab list), for the dashboard's player
// counts. The dashboard's own check goes through the server-list ping, which can leave players out
// (it shows at most a sample, and players who turned off "Allow Server Listings" appear as
// "Anonymous Player"); it adds in whoever this list has that the ping didn't.
// Looked at every second on the server thread; sent as soon as it changes, and every 20 seconds
// regardless, so the dashboard can tell the list is current (it stops trusting one older than 75 s).
//
// From 2.17.0 the list also says who's AFK (AfkTracker): the report has "afk_after" (the seconds without input that
// make a player AFK) while afk_detection is on, and each AFK player has "afk": true and "idle", the seconds since
// they last did anything, so the dashboard can count their AFK time from when they stopped rather than from when it
// was noticed. Someone going AFK or coming back is a change like any other and is sent at once; "idle" on its own
// isn't (it grows every second).
final class OnlineReporter {
	private static final int CHECK_TICKS = 20;
	private static final long HEARTBEAT_MS = 20_000;

	private final Uploader uploader;
	private final AfkTracker afk = new AfkTracker();
	private String last;
	private long lastAt;
	private int ticks;

	OnlineReporter(Uploader uploader) {
		this.uploader = uploader;
	}

	// Called at the end of every server tick.
	void tick(MinecraftServer server) {
		if (++ticks < CHECK_TICKS) return;
		ticks = 0;
		List<ServerPlayer> online = new ArrayList<>(server.getPlayerList().getPlayers());
		online.sort(Comparator.comparing(ServerPlayer::getUUID));
		long t = System.currentTimeMillis();
		Config config = uploader.config();
		long afkAfter = config.afk() ? config.afkAfterSeconds() * 1000L : 0;
		if (afkAfter > 0) afk.sample(online, t);
		else afk.clear();
		JsonArray players = new JsonArray();
		List<JsonObject> away = new ArrayList<>();
		for (ServerPlayer p : online) {
			JsonObject o = new JsonObject();
			o.addProperty("uuid", p.getUUID().toString());
			o.addProperty("name", p.getScoreboardName());
			// their LuckPerms group (2.9.0): the dashboard colours names by it and can use groups as teams
			String group = Groups.primary(p.getUUID());
			if (group != null) o.addProperty("group", group);
			if (afkAfter > 0 && afk.idle(p.getUUID(), t) >= afkAfter) {
				o.addProperty("afk", true);
				away.add(o);
			}
			players.add(o);
		}
		String now = afkAfter + players.toString();
		boolean changed = !now.equals(last);
		if (!changed && t - lastAt < HEARTBEAT_MS) return;
		last = now;
		lastAt = t;
		// (after the comparison above, so a list isn't "changed" every second by these)
		for (JsonObject o : away) {
			o.addProperty("idle", afk.idle(java.util.UUID.fromString(o.get("uuid").getAsString()), t) / 1000);
		}
		JsonObject report = new JsonObject();
		report.add("players", players);
		if (afkAfter > 0) report.addProperty("afk_after", afkAfter / 1000);
		// and the server's groups, each with its display name, weight and prefix colour
		JsonArray groups = Groups.catalog();
		if (groups != null && !groups.isEmpty()) report.add("groups", groups);
		uploader.setOnline(report);
		if (changed) uploader.flushSoon();
	}

	// A player said something in chat or ran a command: they're at the keyboard.
	void active(java.util.UUID player) {
		afk.active(player, System.currentTimeMillis());
	}

	// The server is shutting down: nobody's on any more (sent on the way out, best effort).
	void stopping(MinecraftServer server) {
		JsonObject report = new JsonObject();
		report.add("players", new JsonArray());
		report.addProperty("stopping", true);
		uploader.setOnline(report);
		last = null;
	}
}
