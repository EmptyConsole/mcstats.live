package dev.mcserverstats.chatlog;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import dev.mcserverstats.liveview.mc.ServerChecks;
import dev.mcserverstats.compat.Vanish;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.stats.ServerStatsCounter;
import net.minecraft.stats.Stat;
import net.minecraft.stats.Stats;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.block.Block;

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
//
// From 2.19.0 the report also carries:
//   "perf": how the server is running, for Admin → Performance: ticks per second (counted here, over the time since
//     the last figures), milliseconds per tick (the game's own average), memory in use and the most it may use (MB),
//     and the entities and chunks loaded. Measured at most every PERF_MS; every report has the latest.
//   "stats": [{ uuid, mined, placed, mob_kills }], each player's totals from the game's statistics (blocks mined,
//     block items used, which is blocks placed, and mobs killed), every STATS_MS for the players whose numbers
//     changed, and for a player who just left their last numbers. The dashboard works out what each grew by, so a
//     report that gets lost (a newer one replaces it before it's sent) costs nothing; for that reason the same stats
//     ride on every report for STATS_RIDE_MS after they're taken. A player's totals add up a couple of thousand
//     numbers, so they're read a player a tick rather than everyone's at once.
//
// From 2.33.0 a player who's vanished (compat/Vanish) has "vanished": true: the dashboard counts them nowhere and
// shows them only to the server's admins. Their entry in "stats" has it too if they were vanished at any time since
// their last numbers, so what they did then isn't counted. EssentialsX vanishes whoever joins silently a few ticks after
// they've joined, so a list with someone new on it waits half a second, or they'd be shown to everyone for that long.
final class OnlineReporter {
	private static final int CHECK_TICKS = 20;
	private static final int NEWCOMER_TICKS = 10;
	private static final long HEARTBEAT_MS = 20_000;
	private static final long PERF_MS = 15_000;
	private static final long STATS_MS = 5 * 60_000;
	private static final long STATS_RIDE_MS = 60_000;

	private final Uploader uploader;
	private final AfkTracker afk = new AfkTracker();
	private String last;
	private long lastAt;
	private int ticks;

	// ticks counted since perfFrom (System.nanoTime), for ticks per second
	private int perfTicks;
	private long perfFrom;
	private long lastTickNs;
	private JsonObject perf;
	private long perfAt;

	// each player's join address (JoinHosts) for as long as they're on
	private final Map<UUID, Optional<String>> hosts = new HashMap<>();
	// who was on at the last check, so a player who leaves can have their last numbers read
	private Map<UUID, ServerPlayer> was = new HashMap<>();
	// numbers read from players who left, waiting for the next stats
	private final Map<UUID, int[]> leftWith = new HashMap<>();
	// the numbers last sent for each player
	private final Map<UUID, int[]> sent = new HashMap<>();
	private JsonArray stats;
	private long statsAt;
	private long statsUntil;
	// the players whose numbers are still to be read for the stats being taken, and the ones read so far
	private final ArrayDeque<ServerPlayer> toRead = new ArrayDeque<>();
	private final Map<UUID, int[]> read = new HashMap<>();
	private boolean taking;
	// players vanished at any check since their numbers were last sent
	private final Set<UUID> hid = new HashSet<>();
	// the list is waiting for someone new to be vanished, if they're going to be
	private boolean waited;

	OnlineReporter(Uploader uploader) {
		this.uploader = uploader;
	}

	// Called at the end of every server tick.
	void tick(MinecraftServer server) {
		long ns = System.nanoTime();
		// a server with nobody on may pause (1.21.2+): a gap with nobody on starts the count again rather than
		// looking like lag
		if (lastTickNs != 0 && ns - lastTickNs > 2_000_000_000L && server.getPlayerList().getPlayerCount() == 0) {
			perfFrom = 0;
		}
		lastTickNs = ns;
		if (perfFrom == 0) { perfFrom = ns; perfTicks = 0; }
		else perfTicks++;
		if (!toRead.isEmpty()) readOne(toRead.poll());
		if (++ticks < CHECK_TICKS) return;
		ticks = 0;
		List<ServerPlayer> online = new ArrayList<>(server.getPlayerList().getPlayers());
		if (Vanish.POSSIBLE && !waited && online.stream().anyMatch(p -> !was.containsKey(p.getUUID()))) {
			waited = true;
			ticks = CHECK_TICKS - NEWCOMER_TICKS;
			return;
		}
		waited = false;
		online.sort(Comparator.comparing(ServerPlayer::getUUID));
		long t = System.currentTimeMillis();
		noteLeavers(online);
		boolean statsDue = taking && toRead.isEmpty();
		if (statsDue) {
			taking = false;
			takeStats(t);
		} else if (!taking && t - statsAt >= STATS_MS) {
			statsAt = t;
			taking = true;
			toRead.addAll(online);
		}
		if (t - perfAt >= PERF_MS) measure(server, ns, t);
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
			// the address they typed to get here (2.19.0), found once when they come on
			String host = hosts.computeIfAbsent(p.getUUID(), (u) -> Optional.ofNullable(JoinHosts.of(p))).orElse(null);
			if (host != null) o.addProperty("host", host);
			if (Vanish.on(p)) {
				o.addProperty("vanished", true);
				hid.add(p.getUUID());
			}
			if (afkAfter > 0 && afk.idle(p.getUUID(), t) >= afkAfter) {
				o.addProperty("afk", true);
				away.add(o);
			}
			players.add(o);
		}
		String now = afkAfter + players.toString();
		boolean changed = !now.equals(last);
		if (!changed && !statsDue && t - lastAt < HEARTBEAT_MS) return;
		last = now;
		lastAt = t;
		// (after the comparison above, so a list isn't "changed" every second by these)
		for (JsonObject o : away) {
			o.addProperty("idle", afk.idle(UUID.fromString(o.get("uuid").getAsString()), t) / 1000);
		}
		JsonObject report = new JsonObject();
		report.add("players", players);
		if (afkAfter > 0) report.addProperty("afk_after", afkAfter / 1000);
		// and the server's groups, each with its display name, weight and prefix colour
		JsonArray groups = Groups.catalog();
		if (groups != null && !groups.isEmpty()) report.add("groups", groups);
		if (perf != null) report.add("perf", perf);
		if (stats != null && t < statsUntil) report.add("stats", stats);
		uploader.setOnline(report);
		if (changed) uploader.flushSoon();
	}

	// Ticks per second since the last figures, and the rest as they are now.
	private void measure(MinecraftServer server, long ns, long t) {
		perfAt = t;
		double secs = (ns - perfFrom) / 1e9;
		JsonObject p = new JsonObject();
		if (secs >= 1) p.addProperty("tps", Math.round(Math.min(20.0, perfTicks / secs) * 100) / 100.0);
		perfFrom = ns;
		perfTicks = 0;
		long tick = ServerChecks.averageTickNanos(server);
		if (tick >= 0) p.addProperty("mspt", Math.round(tick / 10_000.0) / 100.0);
		Runtime rt = Runtime.getRuntime();
		p.addProperty("ram", (rt.totalMemory() - rt.freeMemory()) >> 20);
		if (rt.maxMemory() != Long.MAX_VALUE) p.addProperty("ram_max", rt.maxMemory() >> 20);
		try {
			int entities = 0, chunks = 0;
			for (ServerLevel level : server.getAllLevels()) {
				for (Entity ignored : level.getAllEntities()) entities++;
				chunks += level.getChunkSource().getLoadedChunksCount();
			}
			p.addProperty("entities", entities);
			p.addProperty("chunks", chunks);
		} catch (RuntimeException e) {
			// figures that can't be counted are left out
		}
		if (p.has("tps") || p.has("mspt")) perf = p;
	}

	// The players who've left since the last check: their numbers as they left.
	private void noteLeavers(List<ServerPlayer> online) {
		Map<UUID, ServerPlayer> now = new HashMap<>();
		for (ServerPlayer p : online) now.put(p.getUUID(), p);
		for (Map.Entry<UUID, ServerPlayer> e : was.entrySet()) {
			if (now.containsKey(e.getKey())) continue;
			hosts.remove(e.getKey());
			int[] n = numbers(e.getValue());
			if (n != null) leftWith.put(e.getKey(), n);
		}
		was = now;
	}

	private void readOne(ServerPlayer p) {
		int[] n = numbers(p);
		if (n == null) return;
		read.put(p.getUUID(), n);
		leftWith.remove(p.getUUID()); // they left and came back: these are newer
	}

	// Everyone's numbers that changed since they were last sent, to go with the next reports.
	private void takeStats(long t) {
		Map<UUID, int[]> all = new HashMap<>(read);
		read.clear();
		all.putAll(leftWith); // (read as they left, so after any reading above)
		leftWith.clear();
		JsonArray out = new JsonArray();
		for (Map.Entry<UUID, int[]> e : all.entrySet()) {
			int[] n = e.getValue();
			if (Arrays.equals(n, sent.get(e.getKey()))) continue;
			sent.put(e.getKey(), n);
			JsonObject o = new JsonObject();
			o.addProperty("uuid", e.getKey().toString());
			o.addProperty("mined", n[0]);
			o.addProperty("placed", n[1]);
			o.addProperty("mob_kills", n[2]);
			if (hid.contains(e.getKey())) o.addProperty("vanished", true);
			out.add(o);
		}
		// players who aren't on any more needn't be remembered once their last numbers are out
		sent.keySet().retainAll(was.keySet());
		// (whoever is still vanished is noted again as the list is made)
		hid.clear();
		stats = out.isEmpty() ? null : out;
		statsUntil = t + STATS_RIDE_MS;
	}

	// The stats for every block (mined) and every block item (used, that is placed), found once.
	private static List<Stat<?>> minedStats;
	private static List<Stat<?>> placedStats;

	private static void findStats() {
		if (minedStats != null) return;
		List<Stat<?>> mined = new ArrayList<>();
		List<Stat<?>> placed = new ArrayList<>();
		for (Block b : BuiltInRegistries.BLOCK) mined.add(Stats.BLOCK_MINED.get(b));
		for (Item i : BuiltInRegistries.ITEM) if (i instanceof BlockItem) placed.add(Stats.ITEM_USED.get(i));
		placedStats = placed;
		minedStats = mined;
	}

	// A player's [blocks mined, blocks placed, mobs killed], or null if the game's stats can't be read.
	private static int[] numbers(ServerPlayer p) {
		try {
			findStats();
			ServerStatsCounter s = p.getStats();
			long mined = 0, placed = 0;
			for (Stat<?> st : minedStats) mined += Math.max(0, s.getValue(st));
			for (Stat<?> st : placedStats) placed += Math.max(0, s.getValue(st));
			int kills = Math.max(0, s.getValue(Stats.CUSTOM, Stats.MOB_KILLS));
			return new int[] { (int) Math.min(Integer.MAX_VALUE - 1, mined), (int) Math.min(Integer.MAX_VALUE - 1, placed), kills };
		} catch (RuntimeException e) {
			return null;
		}
	}

	// A player said something in chat or ran a command: they're at the keyboard.
	void active(UUID player) {
		afk.active(player, System.currentTimeMillis());
	}

	// The server is shutting down: nobody's on any more (sent on the way out, best effort).
	void stopping(MinecraftServer server) {
		JsonObject report = new JsonObject();
		report.add("players", new JsonArray());
		report.addProperty("stopping", true);
		// and everyone's last numbers, so the minutes since the last stats aren't lost
		try {
			List<ServerPlayer> online = new ArrayList<>(server.getPlayerList().getPlayers());
			noteLeavers(online);
			toRead.clear();
			taking = false;
			for (ServerPlayer p : online) readOne(p);
			takeStats(System.currentTimeMillis());
			if (stats != null) report.add("stats", stats);
		} catch (RuntimeException e) {
			// best effort, like the rest of this report
		}
		uploader.setOnline(report);
		last = null;
	}
}
