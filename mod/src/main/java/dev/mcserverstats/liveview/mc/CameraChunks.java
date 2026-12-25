package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.snapshot.CameraPoint;
import dev.mcserverstats.liveview.snapshot.Columns;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.Identifier;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.TicketType;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.storage.LevelResource;

/**
 * Keeps the chunks around each viewer's camera loaded, so there's a world to see where no player is. It must cost the
 * server little and change nothing:
 *
 * <ul>
 * <li>Only chunks already saved to disk are asked for ({@link SavedChunks}), with every neighbour saved too, since
 * lighting a chunk takes its neighbours. So a camera flying out over new land never makes the game generate it, which
 * is the slowest thing a server does (it did until 2.25.0, for the dashboard's admins).
 * <li>Each chunk gets a ticket of its own at radius 0, which is level 33, "full": it is there to be read and nothing in
 * it ticks (blocks tick from 32, entities from 31). They are loaded a few at a time, nearest first, and more slowly
 * while the server is behind.
 * <li>Around an admin's camera the nearest chunks tick as well, so mobs move there as they would with a player near
 * ({@link #TICKING}); not around a home page demo's, and not while the server is behind. Natural mob spawning still needs
 * a real player nearby, as in vanilla.
 * </ul>
 *
 * <p>Tickets time out by themselves (after 1 or 2 seconds) unless refreshed, so a camera that moves on or a page that
 * closes lets the server unload what it left behind.
 *
 * <p>The ticking one is the game's own {@code ender_pearl} type: it loads, it simulates, it keeps the dimension ticking,
 * it times out and it is never saved. A type of Liveview's own would have to be added to the game's ticket-type registry,
 * which is already frozen when a mod starts unless Fabric API's registry sync is installed, and this mod doesn't ask for
 * that. {@code TicketType.PLAYER_SPAWN} (1.21.9) only loads: {@code register("player_spawn", 20L, FLAG_LOADING)}.
 *
 * <p>VERIFIED by javap on the 26.2 merged jar: {@code TicketType.ENDER_PEARL} is {@code register("ender_pearl", 40L,
 * FLAG_LOADING | FLAG_SIMULATION | FLAG_KEEP_DIMENSION_ACTIVE)}; {@code ServerChunkCache.addTicketWithRadius(
 * TicketType, ChunkPos, int)}; and {@code TicketStorage.addTicket} resetting an existing equal ticket's timeout.
 */
public final class CameraChunks {
	/** Mobs closer than this to a camera do not despawn for lack of a nearby player (Mob.checkDespawn's 128). */
	private static final double WATCHED_BLOCKS = 128.0;
	/** The ticking ticket's radius: entities tick within 2 chunks of the camera, blocks within 3. */
	private static final int TICKING = 4;
	//#if MC >= 1.21.5
	private static final TicketType TICKET = TicketType.ENDER_PEARL;
	//#else
	//$$ // before 1.21.5 a ticket type of its own, which lasts as long as 26.2's ender pearl one (40 ticks)
	//$$ private static final TicketType<ChunkPos> TICKET = TicketType.create("mcstats_camera", java.util.Comparator.comparingLong(ChunkPos::toLong), 40);
	//#endif
	//#if MC >= 1.21.9
	private static final TicketType STILL_TICKET = TicketType.PLAYER_SPAWN;
	//#elseif MC >= 1.21.5
	//$$ private static final TicketType STILL_TICKET = TICKET; // at radius 0 it ticks nothing either
	//#endif
	/** Chunks loaded a tick, for all viewers together: about as many as for a player who has just joined, never a burst of them. */
	private static final int LOADS = 5;
	/** Ticks between refreshes: the tickets last at least 20. */
	public static final int REFRESH_TICKS = 10;
	private static final int LOADS_BEHIND = 6; // in all of those ticks
	/** What the last refresh found to load, nearest first; {@link #load} takes a few each tick. */
	private static final ArrayDeque<Load> TO_LOAD = new ArrayDeque<>();
	private static final Map<String, SavedChunks> SAVED = new HashMap<>();
	private static volatile Watched[] watched = {};
	/** When {@link #watched} was last refreshed; once no page refreshes it (all closed), mobs despawn normally again. */
	private static volatile long watchedAt;

	private record Watched(ResourceKey<net.minecraft.world.level.Level> dimension, double x, double z) {
	}

	private record Load(ServerLevel level, ChunkPos pos) {
	}

	private CameraChunks() {
	}

	/**
	 * Server thread (MobMixin): whether a viewer's camera is watching this spot. Hostile mobs despawn at once when the
	 * nearest player is over 128 blocks away; around a camera that would empty the view the moment its chunks tick.
	 * Asked for every mob in the world every tick, so it has to be next to nothing.
	 */
	public static boolean watching(net.minecraft.world.entity.Entity entity) {
		Watched[] cameras = watched;
		if (cameras.length == 0) {
			return false;
		}
		ResourceKey<net.minecraft.world.level.Level> dimension = entity.level().dimension(); // one object for each dimension
		for (Watched camera : cameras) {
			if (camera.dimension != dimension) {
				continue;
			}
			double dx = entity.getX() - camera.x, dz = entity.getZ() - camera.z;
			if (dx * dx + dz * dz <= WATCHED_BLOCKS * WATCHED_BLOCKS) {
				return System.nanoTime() - watchedAt <= 5_000_000_000L;
			}
		}
		return false;
	}

	/** Server thread, when nobody's watching any more. */
	public static void nobody() {
		watched = new Watched[0];
		TO_LOAD.clear();
	}

	/** Server thread, on stop: another run may have another world. */
	public static void clearCaches() {
		SAVED.clear();
		nobody();
	}

	/**
	 * Server thread, every {@link #REFRESH_TICKS}: keeps the chunks around each camera that are there, and queues the ones
	 * that aren't but are saved.
	 *
	 * @param behind the server's ticks are taking too long: load slowly, and make nothing tick
	 * @return how many chunks each viewer is still waiting for
	 */
	public static Map<Long, Integer> refresh(MinecraftServer server, List<CameraPoint> cameras, int radius, boolean behind) {
		List<Watched> admins = new ArrayList<>();
		Map<Long, Integer> pending = new HashMap<>();
		int loads = behind ? LOADS_BEHIND : LOADS * REFRESH_TICKS;
		TO_LOAD.clear();
		for (CameraPoint camera : cameras) {
			if (!camera.loads()) {
				continue;
			}
			try {
				ResourceKey<net.minecraft.world.level.Level> dimension = ResourceKey.create(Registries.DIMENSION, Identifier.parse(camera.dimension()));
				ServerLevel level = server.getLevel(dimension);
				if (level == null) {
					continue;
				}
				if (!camera.demo()) {
					admins.add(new Watched(level.dimension(), camera.x(), camera.z()));
				}
				SavedChunks saved = SAVED.computeIfAbsent(camera.dimension(), key -> new SavedChunks(regionFolder(server, level)));
				int cx = (int) Math.floor(camera.x()) >> 4, cz = (int) Math.floor(camera.z()) >> 4;
				int waiting = 0;
				boolean middle = true; // everything the ticking ticket reaches is there
				for (int[] d : Columns.edged(camera.demo() ? Math.min(radius, 8) : radius)) {
					int x = cx + d[0], z = cz + d[1];
					if (level.getChunkSource().getChunkNow(x, z) == null) {
						if (Math.max(Math.abs(d[0]), Math.abs(d[1])) <= TICKING + 1) {
							middle = false;
						}
						SavedChunks.Saved there = withNeighbours(saved, x, z);
						if (there == SavedChunks.Saved.NO) {
							continue;
						}
						waiting++;
						if (there == SavedChunks.Saved.NOT_YET_KNOWN || loads <= 0) {
							continue;
						}
						loads--;
						TO_LOAD.addLast(new Load(level, new ChunkPos(x, z)));
						continue;
					}
					hold(level, new ChunkPos(x, z));
				}
				if (middle && !camera.demo() && !behind) {
					ChunkPos pos = new ChunkPos(cx, cz);
					//#if MC >= 1.21.5
					level.getChunkSource().addTicketWithRadius(TICKET, pos, TICKING);
					//#else
					//$$ level.getChunkSource().addRegionTicket(TICKET, pos, TICKING, pos);
					//#endif
				}
				pending.put(camera.viewerId(), waiting);
			} catch (Throwable thrown) {
				LogOnce.warn("camera-chunks", "Liveview could not load saved chunks around a viewer's camera", thrown);
			}
		}
		watched = admins.toArray(new Watched[0]);
		watchedAt = System.nanoTime();
		return pending;
	}

	/** Server thread, every tick: loads a few of the chunks the last refresh found. */
	public static void load() {
		for (int n = 0; n < LOADS; n++) {
			Load next = TO_LOAD.pollFirst();
			if (next == null) {
				return;
			}
			hold(next.level, next.pos);
		}
	}

	private static void hold(ServerLevel level, ChunkPos pos) {
		//#if MC >= 1.21.5
		level.getChunkSource().addTicketWithRadius(STILL_TICKET, pos, 0);
		//#else
		//$$ level.getChunkSource().addRegionTicket(TICKET, pos, 0, pos);
		//#endif
	}

	/** Server thread: whether a chunk has been made and saved. Not known the first time: it's looked up meanwhile. */
	static SavedChunks.Saved saved(MinecraftServer server, ServerLevel level, int x, int z) {
		return SAVED.computeIfAbsent(level.dimension().identifier().toString(), key -> new SavedChunks(regionFolder(server, level))).check(x, z);
	}

	private static SavedChunks.Saved withNeighbours(SavedChunks saved, int x, int z) {
		SavedChunks.Saved all = SavedChunks.Saved.YES;
		for (int dx = -1; dx <= 1; dx++) {
			for (int dz = -1; dz <= 1; dz++) {
				SavedChunks.Saved one = saved.check(x + dx, z + dz);
				if (one == SavedChunks.Saved.NO) {
					return one;
				}
				if (one == SavedChunks.Saved.NOT_YET_KNOWN) {
					all = one;
				}
			}
		}
		return all;
	}

	private static Path regionFolder(MinecraftServer server, ServerLevel level) {
		return DimensionType.getStorageFolder(level.dimension(), server.getWorldPath(LevelResource.ROOT)).resolve("region");
	}
}
