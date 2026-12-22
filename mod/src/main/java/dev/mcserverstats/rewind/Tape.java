package dev.mcserverstats.rewind;

import dev.mcserverstats.compat.Compat;
import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.mc.Ids;
import dev.mcserverstats.liveview.mc.Looks;
import dev.mcserverstats.liveview.snapshot.ActionEvent;
import dev.mcserverstats.liveview.snapshot.Look;
import it.unimi.dsi.fastutil.ints.Int2ObjectOpenHashMap;
import it.unimi.dsi.fastutil.longs.Long2ObjectOpenHashMap;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.entity.EntityTypeTest;
import net.minecraft.world.phys.AABB;

/**
 * The last few seconds of everyone on the server, kept so that a rewind can begin before the flag that made it: an
 * anticheat speaks up after the fact.
 *
 * <p>It runs all the time, for everyone, so it has to be next to nothing. A tick is a set of arrays used over and over
 * ({@link Moment}), and a player in it is ten plain field reads. What's around them (mobs, items, arrows within {@value
 * #ENTITY_BLOCKS} blocks) is read once every {@value #EVERY} ticks, a part of it on each, and once for all the players who
 * stand together ({@link Group}): in a crowd everyone has the same mobs around them. It stops for the tick when it has used
 * its share of it. What a player holds and wears is only looked at closely when it has changed. When ticks are slow, the
 * surroundings are left out, then every other tick: the game comes first.
 *
 * <p>A recording also goes on being written from here once it has begun, so there's no seam at the flag. Writing takes
 * far longer than reading, so it's done on a worker: the recording is given the ticks themselves ({@link #take}), and the
 * tape never writes in those again but goes on with new ones in their place.
 *
 * <p>Server thread only, but for what's done with ticks that were taken ({@link #company}, {@link #write}).
 */
final class Tape {
	static final int ENTITY_BLOCKS = 24;
	private static final int EVERY = 4;
	/** Players within the same cube of this many blocks have what's around them read together. */
	private static final int CELL = 24;
	/** Surroundings are kept for this many ticks (30 seconds), however far back a rewind goes: there can be a lot of them. */
	private static final int THINGS_TICKS = 600;
	private static final long ENTITY_MS = THINGS_TICKS * 50L;
	private static final int MAX_ENTITIES = 4_000; // in one tick, for all players together
	/** Past this much of a tick, whoever's surroundings are still to be read wait for the next. */
	private static final long AROUND_NANOS = 200_000;
	/** And past this much a single look around is cut short: thousands of mobs in one place. */
	private static final long ONE_NANOS = 1_000_000;
	private static final int MAX_ACTIONS = 8_000;
	/** From the player a recording is about, how far others are still in it. */
	static final double PLAYER_BLOCKS = 80;

	/** One tick: everyone on, and what was around some of them. Once a recording has it, nothing in it changes any more. */
	static final class Moment {
		private long at;
		private int players;
		private final Track[] who;
		private final double[] x, y, z;
		private final float[] yaw, pitch, head;
		private final int[] bits;
		private final String[] in;
		private Things things;
		/** A recording has it, and a worker may be reading it: the tape leaves it alone from then on. */
		private boolean taken;
		private boolean thingsTaken;

		private Moment(int room) {
			who = new Track[room];
			x = new double[room];
			y = new double[room];
			z = new double[room];
			yaw = new float[room];
			pitch = new float[room];
			head = new float[room];
			bits = new int[room];
			in = new String[room];
		}

		/** The same tick without what was around anyone; it has the other's own arrays, so it's as untouchable. */
		private Moment(Moment of) {
			at = of.at;
			players = of.players;
			who = of.who;
			x = of.x;
			y = of.y;
			z = of.z;
			yaw = of.yaw;
			pitch = of.pitch;
			head = of.head;
			bits = of.bits;
			in = of.in;
			taken = true;
		}

		/** Whether that many players go in, without it being far too big for them either (after a busy evening). */
		private boolean fits(int n) {
			return who.length >= n && (who.length <= 64 || who.length <= n * 4);
		}
	}

	/** What was around players in one tick. */
	private static final class Things {
		private int n;
		private Kind[] kind;
		private int[] x, y, z, angles;

		private Things(int room) {
			kind = new Kind[room];
			x = new int[room];
			y = new int[room];
			z = new int[room];
			angles = new int[room];
		}

		private boolean fits(int n) {
			return kind.length <= 256 || kind.length <= n * 8;
		}

		private int add() {
			if (n == kind.length) {
				int room = n * 2;
				kind = java.util.Arrays.copyOf(kind, room);
				x = java.util.Arrays.copyOf(x, room);
				y = java.util.Arrays.copyOf(y, room);
				z = java.util.Arrays.copyOf(z, room);
				angles = java.util.Arrays.copyOf(angles, room);
			}
			return n++;
		}
	}

	/** Players who stand together, for as long as it takes to look around everyone once. */
	private static final class Group {
		private final ServerLevel level;
		private final String dimension;
		private final List<ServerPlayer> players = new ArrayList<>(4);

		private Group(ServerLevel level, String dimension) {
			this.level = level;
			this.dimension = dimension;
		}
	}

	/** An entity that's been around someone lately: what it is, which doesn't change. */
	private static final class Kind {
		private final int id;
		private final String type;
		private final String dimension;
		private final float width;
		private final float height;
		private long seen;
		/** The last time round it was noted in. */
		private int round = -1;

		private Kind(Entity entity, String dimension) {
			this.id = entity.getId();
			this.type = Ids.entityType(entity);
			this.dimension = dimension;
			this.width = entity.getBbWidth();
			this.height = entity.getBbHeight();
		}
	}

	/** Someone on the server, for as long as they stay. */
	static final class Track {
		/** Them as last seen: still where they were for a moment after they've left, which is when a kicked cheater is flagged. */
		ServerPlayer player;
		final UUID uuid;
		final String id;
		final String name;
		private final ArrayDeque<Seen> looks = new ArrayDeque<>();
		private int wearing;
		/** The last tick on the tape they were in. */
		private long last;

		private Track(ServerPlayer player) {
			uuid = player.getUUID();
			id = uuid.toString();
			String plain = player.getPlainTextName();
			name = plain == null ? "" : plain;
		}
	}

	/** What a player held and wore from then on. */
	record Seen(long at, Look look, int slot) {
	}

	private Moment[] ring = new Moment[0];
	/** Where the next tick goes, counted since the tape began; in the ring at the remainder. */
	private long head;
	private final Map<UUID, Track> tracks = new HashMap<>();
	private final Int2ObjectOpenHashMap<Kind> kinds = new Int2ObjectOpenHashMap<>();
	private final ArrayDeque<ActionEvent> actions = new ArrayDeque<>();
	private int turn;
	private long keepMs;

	/** Everyone, by who stands together, as of the start of this time round; {@link #roundAt} of them have been looked around. */
	private final List<Group> groups = new ArrayList<>();
	private final Long2ObjectOpenHashMap<Group> cells = new Long2ObjectOpenHashMap<>();
	private final List<ServerLevel> levels = new ArrayList<>();
	private int round;
	private int roundAt;
	private long roundBegan = -EVERY;
	private int lastThings;

	/** What it costs, for the log and for measuring: ticks counted and the time they took in all. */
	private long ticks;
	private long nanos;

	/** How many seconds to keep. A longer or shorter tape starts empty. */
	void length(int seconds) {
		int slots = Math.max(1, seconds) * 20 + 40; // two seconds over, for a tick that ran quick
		if (slots != ring.length) {
			ring = new Moment[slots];
			restart();
			keepMs = seconds * 1000L + 2_000;
		}
	}

	void clear() {
		ring = new Moment[0];
		tracks.clear();
		kinds.clear();
		actions.clear();
		restart();
	}

	private void restart() {
		head = 0;
		looksNow = Map.of();
		looksAt = -1;
		roundBegan = -EVERY;
		nobody();
		for (Track track : tracks.values()) {
			track.last = 0;
		}
	}

	/** When the last tick on it was: what a worker stamps something with that was read in that tick. Any thread. */
	private volatile long clock;

	long clock() {
		return clock;
	}

	long next() {
		return head;
	}

	Track track(UUID uuid) {
		return tracks.get(uuid);
	}

	/**
	 * The end of a tick.
	 *
	 * @param before whether surroundings are wanted; not when rewinds only begin at the flag
	 * @param mspt   the average tick, in ms
	 */
	void tick(MinecraftServer server, long now, boolean before, double mspt) {
		if (ring.length == 0) {
			return;
		}
		turn++;
		if (mspt > 48 && (turn & 1) == 0) {
			return;
		}
		long began = System.nanoTime();
		List<ServerPlayer> online = server.getPlayerList().getPlayers();
		int n = online.size();
		Moment moment = moment(n);
		moment.at = now;
		int had = moment.players;
		moment.players = 0;
		boolean around = before && mspt <= 42;
		boolean first = around && roundAt >= groups.size() && head - roundBegan >= EVERY;
		if (first || !around) {
			nobody();
		}
		for (int i = 0; i < n; i++) {
			ServerPlayer player = online.get(i);
			Track track = tracks.get(player.getUUID());
			if (track == null) {
				tracks.put(player.getUUID(), track = new Track(player));
			}
			track.last = head;
			track.player = player;
			int row = moment.players++;
			ServerLevel level = Compat.level(player);
			int slot = Compat.selectedSlot(player.getInventory());
			moment.who[row] = track;
			moment.in[row] = Ids.dimension(level);
			moment.x[row] = player.getX();
			moment.y[row] = player.getY();
			moment.z[row] = player.getZ();
			moment.yaw[row] = player.getYRot();
			moment.pitch[row] = player.getXRot();
			moment.head[row] = player.getYHeadRot();
			moment.bits[row] = Looks.bits(player, slot);
			if ((i + head) % EVERY == 0) { // (counted in ticks that are kept, so that everyone has a turn when only every other one is)
				looks(player, track, slot, now);
			}
			if (first) {
				group(level, moment.in[row], player);
			}
		}
		if (had > n) { // whoever has left isn't held on to
			java.util.Arrays.fill(moment.who, n, had, null);
		}
		if (first) {
			cells.clear();
			levels.clear();
			round++;
			roundBegan = head;
		}
		if (around) {
			around(moment.things, now, began);
		}
		head++;
		clock = now;
		if (turn % 40 == 0) {
			looksNow = Map.of();
			looksAt = -1;
			forget(now);
		}
		ticks++;
		nanos += System.nanoTime() - began;
	}

	/** The arrays the next tick goes in: the oldest one's, unless a recording has them. */
	private Moment moment(int n) {
		int at = (int) (head % ring.length);
		Moment moment = ring[at];
		Things spare = moment == null || moment.thingsTaken ? null : moment.things;
		if (ring.length > THINGS_TICKS && head >= THINGS_TICKS) {
			int late = (int) ((head - THINGS_TICKS) % ring.length);
			Moment old = ring[late];
			if (old != null && old.things != null) { // what was around then has been kept for long enough
				if (old.thingsTaken) {
					ring[late] = new Moment(old);
				} else {
					spare = old.things;
					old.things = null;
				}
			}
		}
		if (moment == null || moment.taken || !moment.fits(n)) {
			moment = ring[at] = new Moment(Math.max(16, n + n / 4));
		}
		if (spare == null || !spare.fits(lastThings)) {
			spare = new Things(Math.max(16, lastThings + lastThings / 4));
		}
		java.util.Arrays.fill(spare.kind, 0, spare.n, null);
		spare.n = 0;
		moment.things = spare;
		return moment;
	}

	private static final EquipmentSlot[] WORN = {EquipmentSlot.MAINHAND, EquipmentSlot.OFFHAND, EquipmentSlot.HEAD, EquipmentSlot.CHEST, EquipmentSlot.LEGS, EquipmentSlot.FEET};

	/** Notes what a player holds and wears, if any of it isn't the item it was. */
	private void looks(ServerPlayer player, Track track, int slot, long now) {
		int wearing = slot;
		for (EquipmentSlot place : WORN) {
			wearing = wearing * 31 + System.identityHashCode(player.getItemBySlot(place).getItem());
		}
		if (wearing != track.wearing || track.looks.isEmpty()) {
			track.wearing = wearing;
			track.looks.addLast(new Seen(now, Looks.of(player), slot));
		}
		while (track.looks.size() > 1 && second(track.looks).at < now - keepMs) {
			track.looks.removeFirst(); // (the last one from before the tape stays: it's what they had on at its start)
		}
	}

	private static Seen second(ArrayDeque<Seen> looks) {
		Iterator<Seen> it = looks.iterator();
		it.next();
		return it.next();
	}

	private void nobody() {
		groups.clear();
		roundAt = 0;
	}

	/** Puts a player with the others in the same cube of the world. */
	private void group(ServerLevel level, String dimension, ServerPlayer player) {
		int in = levels.indexOf(level);
		if (in < 0) {
			in = levels.size();
			levels.add(level);
		}
		long cell = (long) in << 52 | (Math.floorDiv(player.getBlockX(), CELL) & 0x3FFFFFL) << 30 | (Math.floorDiv(player.getBlockZ(), CELL) & 0x3FFFFFL) << 8
				| Math.floorDiv(player.getBlockY(), CELL) & 0xFF;
		Group group = cells.get(cell);
		if (group == null) {
			cells.put(cell, group = new Group(level, dimension));
			groups.add(group);
		}
		group.players.add(player);
	}

	/** Looks around some of the groups: as many as it takes to have done them all in {@link #EVERY} ticks, if there's the time. */
	private void around(Things things, long now, long began) {
		int left = groups.size() - roundAt, ticksLeft = (int) Math.max(1, EVERY - (head - roundBegan));
		int due = (left + ticksLeft - 1) / ticksLeft;
		for (int n = 0; n < due && things.n < MAX_ENTITIES && (n == 0 || System.nanoTime() - began < AROUND_NANOS); n++) {
			around(groups.get(roundAt++), things, now);
		}
		lastThings = Math.max(things.n, lastThings - lastThings / 64 - 1);
	}

	private int looked;
	private boolean late;

	private void around(Group group, Things things, long now) {
		double x0 = 0, y0 = 0, z0 = 0, x1 = 0, y1 = 0, z1 = 0;
		boolean any = false;
		for (int i = 0; i < group.players.size(); i++) {
			ServerPlayer player = group.players.get(i);
			double x = player.getX(), y = player.getY(), z = player.getZ();
			if (player.isRemoved() || Compat.level(player) != group.level
					|| any && (Math.abs(x - x0) > CELL * 2 || Math.abs(y - y0) > CELL * 2 || Math.abs(z - z0) > CELL * 2)) {
				continue; // they've gone somewhere else since: they're with others the next time round
			}
			x0 = any ? Math.min(x0, x) : x;
			y0 = any ? Math.min(y0, y) : y;
			z0 = any ? Math.min(z0, z) : z;
			x1 = any ? Math.max(x1, x) : x;
			y1 = any ? Math.max(y1, y) : y;
			z1 = any ? Math.max(z1, z) : z;
			any = true;
		}
		if (!any) {
			return;
		}
		String dimension = group.dimension;
		long until = System.nanoTime() + ONE_NANOS;
		looked = 0;
		late = false;
		try {
			// (the filter does the noting, so the game's own list stays empty)
			group.level.getEntities(EntityTypeTest.forClass(Entity.class), new AABB(x0 - ENTITY_BLOCKS, y0 - ENTITY_BLOCKS, z0 - ENTITY_BLOCKS,
					x1 + ENTITY_BLOCKS, y1 + ENTITY_BLOCKS, z1 + ENTITY_BLOCKS), entity -> {
				if (late || entity instanceof Player || things.n >= MAX_ENTITIES) {
					return false;
				}
				if ((++looked & 127) == 0 && System.nanoTime() > until) {
					late = true;
				}
				Kind kind = kinds.get(entity.getId());
				if (kind == null || !kind.dimension.equals(dimension)) {
					kinds.put(entity.getId(), kind = new Kind(entity, dimension));
				}
				if (kind.round == round) {
					return false; // others who aren't far have it already
				}
				kind.round = round;
				kind.seen = now;
				int row = things.add();
				things.kind[row] = kind;
				things.x[row] = (int) Math.floor(entity.getX() * 64);
				things.y[row] = (int) Math.floor(entity.getY() * 64);
				things.z[row] = (int) Math.floor(entity.getZ() * 64);
				float yaw = entity instanceof net.minecraft.world.entity.LivingEntity living ? living.yBodyRot : entity.getYRot();
				things.angles[row] = turned(yaw) << 18 | turned(entity.getYHeadRot()) << 8 | Math.max(0, Math.min(255, Math.round(entity.getXRot()) + 90));
				return false;
			});
		} catch (Throwable thrown) {
			LogOnce.warn("tape-entities", "mcstats could not note what's around a player for rewinds", thrown);
		}
	}

	/** An angle in 1024ths of a turn. */
	private static int turned(float degrees) {
		return Math.round(degrees * 1024 / 360) & 1023;
	}

	/** People and things that are gone, once they're off the tape. */
	private void forget(long now) {
		tracks.values().removeIf(track -> head - track.last > ring.length);
		long old = now - Math.min(keepMs, ENTITY_MS) - 2_000;
		kinds.values().removeIf(kind -> kind.seen < old);
		while (!actions.isEmpty() && actions.peekFirst().time() < now - keepMs) {
			actions.removeFirst();
		}
	}

	/** Something someone did, whoever is watching. */
	void action(ActionEvent event) {
		if (ring.length == 0) {
			return;
		}
		if (actions.size() >= MAX_ACTIONS) {
			actions.removeFirst();
		}
		actions.addLast(event);
	}

	/** Everything done lately, as it is now, for a recording's worker to go through ({@link #near}). */
	List<ActionEvent> actions() {
		return new ArrayList<>(actions);
	}

	/** What of that was done in one dimension near a spot since then, oldest first, and what was said to everyone. Any thread. */
	static List<ActionEvent> near(List<ActionEvent> actions, long since, String dimension, double x, double z, double blocks) {
		List<ActionEvent> out = new ArrayList<>();
		for (ActionEvent event : actions) {
			if (event.time() < since) {
				continue;
			}
			boolean said = event.x() == null || event.kind().equals("chat");
			if (said || dimension.equals(event.dimension()) && Math.abs(event.x() - x) <= blocks && Math.abs(event.z() - z) <= blocks) {
				out.add(event);
			}
		}
		return out;
	}

	private Map<Track, List<Seen>> looksNow = Map.of();
	private long looksAt = -1;

	/** What everyone who has been on lately has had on, as it is now: the same copy for everyone flagged in one tick. */
	Map<Track, List<Seen>> looks() {
		if (looksAt != head) {
			Map<Track, List<Seen>> all = new java.util.IdentityHashMap<>();
			for (Track track : tracks.values()) {
				all.put(track, new ArrayList<>(track.looks));
			}
			looksNow = all;
			looksAt = head;
		}
		return looksNow;
	}

	/** What of that someone had on from {@code since}, the first being what they had on then. Any thread. */
	static List<Seen> since(List<Seen> looks, long since) {
		List<Seen> out = new ArrayList<>(2);
		for (Seen seen : looks == null ? List.<Seen>of() : looks) {
			if (seen.at <= since) {
				out.clear();
			}
			out.add(seen);
		}
		return out;
	}

	/**
	 * The ticks from {@code from} on (as {@link #next} counted them; ones no longer kept are skipped), for a recording to have:
	 * from now on nothing in them changes, so a worker can write them down.
	 *
	 * @param since  leaves out ticks before this time
	 * @param around whether what was around everyone is wanted too
	 */
	List<Moment> take(long from, long since, boolean around) {
		List<Moment> out = new ArrayList<>();
		for (long i = Math.max(0, Math.max(from, head - ring.length)); i < head; i++) {
			Moment moment = ring[(int) (i % ring.length)];
			if (moment != null && moment.at >= since) {
				moment.taken = true;
				moment.thingsTaken |= around;
				out.add(moment);
			}
		}
		return out;
	}

	/** Everyone who was near the player this is about at any point in ticks that were taken. Any thread. */
	static List<Track> company(List<Moment> moments, Track about) {
		java.util.Set<Track> out = new java.util.LinkedHashSet<>();
		out.add(about);
		for (Moment moment : moments) {
			int self = row(moment, about);
			for (int p = 0; self >= 0 && p < moment.players; p++) {
				if (near(moment, self, p)) {
					out.add(moment.who[p]);
				}
			}
		}
		return new ArrayList<>(out);
	}

	private static int row(Moment moment, Track track) {
		for (int p = 0; p < moment.players; p++) {
			if (moment.who[p] == track) {
				return p;
			}
		}
		return -1;
	}

	private static boolean near(Moment moment, int a, int b) {
		return a == b || moment.in[a].equals(moment.in[b]) && Math.abs(moment.x[a] - moment.x[b]) <= PLAYER_BLOCKS
				&& Math.abs(moment.z[a] - moment.z[b]) <= PLAYER_BLOCKS;
	}

	/**
	 * Writes ticks that were taken, with everyone near the player this is about, and with {@code surroundings} (they have to
	 * have been taken as well) the mobs and things too, which Liveview gives a recording itself once it has begun. Any thread.
	 */
	static void write(List<Moment> moments, PoseWriter out, Track about, boolean surroundings) {
		for (Moment moment : moments) {
			int self = row(moment, about);
			if (self < 0) {
				continue; // they'd left, or hadn't come yet
			}
			out.moment(moment.at);
			for (int p = 0; p < moment.players; p++) {
				if (near(moment, self, p)) {
					Track track = moment.who[p];
					out.player(track, track.id, track.name, moment.x[p], moment.y[p], moment.z[p], moment.yaw[p], moment.pitch[p], moment.head[p], moment.bits[p]);
				}
			}
			Things things = surroundings ? moment.things : null;
			for (int e = 0; things != null && e < things.n; e++) {
				Kind kind = things.kind[e];
				if (!kind.dimension.equals(moment.in[self]) || Math.abs(things.x[e] / 64.0 - moment.x[self]) > ENTITY_BLOCKS * 2
						|| Math.abs(things.z[e] / 64.0 - moment.z[self]) > ENTITY_BLOCKS * 2) {
					continue;
				}
				int angles = things.angles[e];
				out.entity(kind.id, kind.type, kind.width, kind.height, things.x[e], things.y[e], things.z[e],
						(angles >>> 18) * 360f / 1024, (angles & 255) - 90, (angles >>> 8 & 1023) * 360f / 1024);
			}
			out.done();
		}
	}

	/** The average cost of a tick so far in microseconds, and starts counting again. */
	double cost() {
		double each = ticks == 0 ? 0 : nanos / 1000.0 / ticks;
		ticks = 0;
		nanos = 0;
		return each;
	}
}
