package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.snapshot.CameraPoint;
import java.nio.file.Path;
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
 * Loads the chunks around each viewer's camera, the way a spectator's own view distance would. Each camera holds a
 * chunk ticket of the configured camera radius at its chunk; tickets time out after 2 seconds unless refreshed, so a
 * camera that moves on or a page that closes lets the server unload what it left behind. The chunks load (and
 * generate, if new) and simulate like a forceloaded area: entities within radius - 2 chunks tick, so mobs move, and
 * blocks within radius - 1 tick. Natural mob spawning still needs a real player nearby, as in vanilla.
 *
 * <p>The ticket is the game's own {@code ender_pearl} type, which is exactly what a camera needs: it loads, it
 * simulates, it keeps the dimension ticking, it times out by itself (40 ticks) and it is never saved. A type of
 * Liveview's own would have to be added to the game's ticket-type registry, which is already frozen when a mod
 * starts unless Fabric API's registry sync is installed, and this mod doesn't ask for that.
 *
 * <p>VERIFIED by javap on the 26.2 merged jar: {@code TicketType.ENDER_PEARL} is {@code register("ender_pearl", 40L,
 * FLAG_LOADING | FLAG_SIMULATION | FLAG_KEEP_DIMENSION_ACTIVE)}; {@code ServerChunkCache.addTicketWithRadius(
 * TicketType, ChunkPos, int)}; and {@code TicketStorage.addTicket} resetting an existing equal ticket's timeout.
 *
 * <p>A home page demo's camera ({@link #refreshDemos}) is another matter: it must change nothing. Each chunk around it
 * gets a ticket of its own at radius 0, which is level 33, "full": the chunk is there to be read and nothing in it
 * ticks (blocks tick from 32, entities from 31). Only chunks already saved to disk are asked for ({@link SavedChunks}),
 * with every neighbour saved too, since lighting a chunk takes its neighbours; so a demo never makes the game generate
 * anything. {@code TicketType.PLAYER_SPAWN} (1.21.9) only loads: {@code register("player_spawn", 20L, FLAG_LOADING)}.
 */
public final class CameraChunks {
	/** Mobs closer than this to a camera do not despawn for lack of a nearby player (Mob.checkDespawn's 128). */
	private static final double WATCHED_BLOCKS = 128.0;
	//#if MC >= 1.21.5
	private static final TicketType TICKET = TicketType.ENDER_PEARL;
	//#else
	//$$ // before 1.21.5 a ticket type of its own, which lasts as long as 26.2's ender pearl one (40 ticks)
	//$$ private static final TicketType<ChunkPos> TICKET = TicketType.create("mcstats_camera", java.util.Comparator.comparingLong(ChunkPos::toLong), 40);
	//#endif
	//#if MC >= 1.21.9
	private static final TicketType DEMO_TICKET = TicketType.PLAYER_SPAWN;
	//#elseif MC >= 1.21.5
	//$$ private static final TicketType DEMO_TICKET = TICKET; // at radius 0 it ticks nothing either
	//#endif
	/** Chunks loaded for demos per refresh (twice a second), all of them together, so many visitors can't cause a spike. */
	private static final int DEMO_LOADS = 48;
	private static final Map<String, SavedChunks> SAVED = new HashMap<>();
	private static volatile List<CameraPoint> watched = List.of();
	/** When {@link #watched} was last refreshed; once no page refreshes it (all closed), mobs despawn normally again. */
	private static volatile long watchedAt;

	private CameraChunks() {
	}

	/**
	 * Server thread (MobMixin): whether a viewer's camera is watching this spot. Hostile mobs despawn at once when the
	 * nearest player is over 128 blocks away; around a camera that would empty the view the moment its chunks tick.
	 */
	public static boolean watching(net.minecraft.world.entity.Entity entity) {
		List<CameraPoint> cameras = watched;
		if (cameras.isEmpty() || System.nanoTime() - watchedAt > 5_000_000_000L || !(entity.level() instanceof ServerLevel level)) {
			return false;
		}
		String dimension = Ids.dimension(level);
		for (CameraPoint camera : cameras) {
			if (!dimension.equals(camera.dimension())) {
				continue;
			}
			double dx = entity.getX() - camera.x(), dz = entity.getZ() - camera.z();
			if (dx * dx + dz * dz <= WATCHED_BLOCKS * WATCHED_BLOCKS) {
				return true;
			}
		}
		return false;
	}

	/** Server thread, on stop: another run may have another world. */
	public static void clearCaches() {
		SAVED.clear();
	}

	/**
	 * Server thread, twice a second (inside the ticket's 20 ticks): loads what exists of the chunks around each demo's
	 * camera. Returns how many each viewer is still waiting for.
	 */
	public static Map<Long, Integer> refreshDemos(MinecraftServer server, List<CameraPoint> cameras, int radius) {
		Map<Long, Integer> pending = new HashMap<>();
		int loads = DEMO_LOADS;
		int r = Math.max(1, Math.min(radius, 8)) + 1; // one more than is shown: a chunk's edges are drawn with its neighbours
		for (CameraPoint camera : cameras) {
			try {
				ServerLevel level = server.getLevel(ResourceKey.create(Registries.DIMENSION, Identifier.parse(camera.dimension())));
				if (level == null) {
					continue;
				}
				SavedChunks saved = SAVED.computeIfAbsent(camera.dimension(), key -> new SavedChunks(regionFolder(server, level)));
				int cx = (int) Math.floor(camera.x()) >> 4, cz = (int) Math.floor(camera.z()) >> 4;
				List<int[]> around = new ArrayList<>();
				for (int dx = -r; dx <= r; dx++) {
					for (int dz = -r; dz <= r; dz++) {
						if (dx * dx + dz * dz <= r * r + r) {
							around.add(new int[] {dx, dz});
						}
					}
				}
				around.sort(java.util.Comparator.comparingInt(d -> d[0] * d[0] + d[1] * d[1]));
				int waiting = 0;
				for (int[] d : around) {
					int x = cx + d[0], z = cz + d[1];
					if (level.getChunkSource().getChunkNow(x, z) == null) {
						SavedChunks.Saved there = withNeighbours(saved, x, z);
						if (there == SavedChunks.Saved.NO) {
							continue;
						}
						waiting++;
						if (there == SavedChunks.Saved.NOT_YET_KNOWN || loads <= 0) {
							continue;
						}
						loads--;
					}
					ChunkPos pos = new ChunkPos(x, z);
					//#if MC >= 1.21.5
					level.getChunkSource().addTicketWithRadius(DEMO_TICKET, pos, 0);
					//#else
					//$$ level.getChunkSource().addRegionTicket(TICKET, pos, 0, pos);
					//#endif
				}
				pending.put(camera.viewerId(), waiting);
			} catch (Throwable thrown) {
				LogOnce.warn("demo-chunks", "Liveview could not load saved chunks for the home page demo", thrown);
			}
		}
		return pending;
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

	/** Server thread, twice a second (well inside the ticket's 40-tick timeout). */
	public static void refresh(MinecraftServer server, List<CameraPoint> cameras, int radius) {
		watched = cameras == null ? List.of() : List.copyOf(cameras);
		watchedAt = System.nanoTime();
		if (cameras == null || cameras.isEmpty()) {
			return;
		}
		int r = Math.max(1, Math.min(radius, 12));
		for (CameraPoint camera : cameras) {
			try {
				ServerLevel level = server.getLevel(ResourceKey.create(Registries.DIMENSION, Identifier.parse(camera.dimension())));
				if (level == null) {
					continue;
				}
				ChunkPos pos = new ChunkPos((int) Math.floor(camera.x()) >> 4, (int) Math.floor(camera.z()) >> 4);
				//#if MC >= 1.21.5
				level.getChunkSource().addTicketWithRadius(TICKET, pos, r);
				//#else
				//$$ level.getChunkSource().addRegionTicket(TICKET, pos, r, pos);
				//#endif
			} catch (Throwable thrown) {
				LogOnce.warn("camera-chunks", "Liveview could not load chunks around a viewer's camera", thrown);
			}
		}
	}
}
