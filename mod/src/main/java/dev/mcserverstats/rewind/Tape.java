package dev.mcserverstats.rewind;

import dev.mcserverstats.compat.Compat;
import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.mc.Ids;
import dev.mcserverstats.liveview.mc.Looks;
import dev.mcserverstats.liveview.snapshot.ActionEvent;
import dev.mcserverstats.liveview.snapshot.Look;
import it.unimi.dsi.fastutil.ints.Int2ObjectOpenHashMap;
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
 * <p>It runs all the time, for everyone, so it has to be next to nothing. A tick is a fixed set of arrays used over and over
 * ({@link Moment}), and a player in it is ten plain field reads: no objects, nothing for the garbage collector. Each
 * player's surroundings (mobs, items, arrows within {@value #ENTITY_BLOCKS} blocks) are read every {@value #EVERY}th
 * tick, a quarter of the players on each, so no tick has more to do than another; an entity near several of them once.
 * What a player holds and wears is only looked at closely when it has changed. When ticks are slow, the surroundings are
 * left out, then every other tick: the game comes first.
 *
 * <p>A recording also goes on being written from here once it has begun, so there's no seam at the flag.
 *
 * <p>Server thread only.
 */
final class Tape {
	static final int ENTITY_BLOCKS = 24;
	private static final int EVERY = 4;
	/** Surroundings are kept no longer than this, however far back a rewind goes: there can be a lot of them. */
	private static final long ENTITY_MS = 30_000;
	private static final int MAX_ENTITIES = 4_000; // in one tick, for all players together
	private static final int MAX_ACTIONS = 8_000;
	/** From the player a recording is about, how far others are still in it. */
	static final double PLAYER_BLOCKS = 80;

	/** One tick: everyone on, and what was around a quarter of them. */
	private static final class Moment {
		private long at;
		private int players;
		private Track[] who = new Track[16];
		private double[] x = new double[16], y = new double[16], z = new double[16];
		private float[] yaw = new float[16], pitch = new float[16], head = new float[16];
		private int[] bits = new int[16];
		private String[] in = new String[16];
		private int entities;
		private Kind[] kind = new Kind[0];
		private int[] ex = new int[0], ey = new int[0], ez = new int[0], angles = new int[0];

		private void player() {
			if (players == who.length) {
				int n = players * 2;
				who = java.util.Arrays.copyOf(who, n);
				x = java.util.Arrays.copyOf(x, n);
				y = java.util.Arrays.copyOf(y, n);
				z = java.util.Arrays.copyOf(z, n);
				yaw = java.util.Arrays.copyOf(yaw, n);
				pitch = java.util.Arrays.copyOf(pitch, n);
				head = java.util.Arrays.copyOf(head, n);
				bits = java.util.Arrays.copyOf(bits, n);
				in = java.util.Arrays.copyOf(in, n);
			}
			players++;
		}

		private void entity() {
			if (entities == kind.length) {
				int n = Math.max(32, entities * 2);
				kind = java.util.Arrays.copyOf(kind, n);
				ex = java.util.Arrays.copyOf(ex, n);
				ey = java.util.Arrays.copyOf(ey, n);
				ez = java.util.Arrays.copyOf(ez, n);
				angles = java.util.Arrays.copyOf(angles, n);
			}
			entities++;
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
		private int turn = -1;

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
		private int turn;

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
	private long lastAt;
	private long keepMs;

	/** What it costs, for the log and for measuring: ticks counted and the time they took in all. */
	private long ticks;
	private long nanos;

	/** How many seconds to keep. A longer or shorter tape starts empty. */
	void length(int seconds) {
		int slots = Math.max(1, seconds) * 20 + 40; // two seconds over, for a tick that ran quick
		if (slots != ring.length) {
			ring = new Moment[slots];
			head = 0;
			keepMs = seconds * 1000L + 2_000;
		}
	}

	void clear() {
		ring = new Moment[0];
		head = 0;
		tracks.clear();
		kinds.clear();
		actions.clear();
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
		int at = (int) (head % ring.length);
		Moment moment = ring[at] == null ? ring[at] = new Moment() : ring[at];
		moment.at = now;
		moment.players = 0;
		moment.entities = 0;
		List<ServerPlayer> online = server.getPlayerList().getPlayers();
		int n = online.size(), room = MAX_ENTITIES;
		boolean around = before && mspt <= 42;
		for (int i = 0; i < n; i++) {
			ServerPlayer player = online.get(i);
			Track track = tracks.get(player.getUUID());
			if (track == null) {
				tracks.put(player.getUUID(), track = new Track(player));
			}
			track.turn = turn;
			track.player = player;
			int row = moment.players;
			moment.player();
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
			if ((i + turn) % EVERY == 0) {
				looks(player, track, slot, now);
				if (around && room > 0) {
					room -= around(level, moment.in[row], player, moment, now, room);
				}
			}
		}
		head++;
		lastAt = now;
		clock = now;
		if (turn % 40 == 0) {
			forget(now);
		}
		ticks++;
		nanos += System.nanoTime() - began;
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

	private int around(ServerLevel level, String dimension, ServerPlayer player, Moment moment, long now, int room) {
		double x = player.getX(), y = player.getY(), z = player.getZ();
		int before = moment.entities;
		try {
			// (the filter does the noting, so the game's own list stays empty)
			level.getEntities(EntityTypeTest.forClass(Entity.class), new AABB(x - ENTITY_BLOCKS, y - ENTITY_BLOCKS, z - ENTITY_BLOCKS,
					x + ENTITY_BLOCKS, y + ENTITY_BLOCKS, z + ENTITY_BLOCKS), entity -> {
				if (entity instanceof Player || moment.entities - before >= room) {
					return false;
				}
				Kind kind = kinds.get(entity.getId());
				if (kind == null || !kind.dimension.equals(dimension)) {
					kinds.put(entity.getId(), kind = new Kind(entity, dimension));
				}
				if (kind.turn == turn) {
					return false; // someone beside this player has it already
				}
				kind.turn = turn;
				kind.seen = now;
				int row = moment.entities;
				moment.entity();
				moment.kind[row] = kind;
				moment.ex[row] = (int) Math.floor(entity.getX() * 64);
				moment.ey[row] = (int) Math.floor(entity.getY() * 64);
				moment.ez[row] = (int) Math.floor(entity.getZ() * 64);
				float yaw = entity instanceof net.minecraft.world.entity.LivingEntity living ? living.yBodyRot : entity.getYRot();
				moment.angles[row] = turned(yaw) << 18 | turned(entity.getYHeadRot()) << 8 | Math.max(0, Math.min(255, Math.round(entity.getXRot()) + 90));
				return false;
			});
		} catch (Throwable thrown) {
			LogOnce.warn("tape-entities", "mcstats could not note what's around a player for rewinds", thrown);
		}
		return moment.entities - before;
	}

	/** An angle in 1024ths of a turn. */
	private static int turned(float degrees) {
		return Math.round(degrees * 1024 / 360) & 1023;
	}

	/** People and things that are gone, once they're off the tape. */
	private void forget(long now) {
		tracks.values().removeIf(track -> turn - track.turn > ring.length);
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

	/** What was done in one dimension near a spot since then, oldest first, and what was said to everyone. */
	List<ActionEvent> actions(long since, String dimension, double x, double z, double blocks) {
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

	/** What a player had on from {@code since}, the first being what they had on then. */
	List<Seen> looks(Track track, long since) {
		List<Seen> out = new ArrayList<>();
		for (Seen seen : track.looks) {
			if (seen.at <= since) {
				out.clear();
			}
			out.add(seen);
		}
		return out;
	}

	/** Everyone who was near the player this is about at any point from {@code since} on. */
	List<Track> company(Track about, long since) {
		java.util.Set<Track> out = new java.util.LinkedHashSet<>();
		out.add(about);
		for (long i = Math.max(0, head - ring.length); i < head; i++) {
			Moment moment = ring[(int) (i % ring.length)];
			if (moment == null || moment.at < since) {
				continue;
			}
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
	 * Writes the ticks from {@code from} on (as {@link #next} counted them; ones no longer kept are skipped), with everyone near
	 * the player this is about, and with {@code surroundings} the mobs and things too, which Liveview gives a recording
	 * itself once it has begun.
	 *
	 * @param since leaves out ticks before this time
	 * @return where to go on from next time
	 */
	long write(PoseWriter out, Track about, long from, long since, boolean surroundings) {
		for (long i = Math.max(from, head - ring.length); i < head; i++) {
			Moment moment = ring[(int) (i % ring.length)];
			if (moment == null || moment.at < since) {
				continue;
			}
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
			for (int e = 0; surroundings && e < moment.entities; e++) {
				Kind kind = moment.kind[e];
				if (!kind.dimension.equals(moment.in[self]) || Math.abs(moment.ex[e] / 64.0 - moment.x[self]) > ENTITY_BLOCKS * 2
						|| Math.abs(moment.ez[e] / 64.0 - moment.z[self]) > ENTITY_BLOCKS * 2) {
					continue;
				}
				int angles = moment.angles[e];
				out.entity(kind.id, kind.type, kind.width, kind.height, moment.ex[e], moment.ey[e], moment.ez[e],
						(angles >>> 18) * 360f / 1024, (angles & 255) - 90, (angles >>> 8 & 1023) * 360f / 1024);
			}
			out.done();
		}
		return head;
	}

	/** The average cost of a tick so far in microseconds, and starts counting again. */
	double cost() {
		double each = ticks == 0 ? 0 : nanos / 1000.0 / ticks;
		ticks = 0;
		nanos = 0;
		return each;
	}
}
