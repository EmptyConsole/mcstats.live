package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.hub.Messages;
import dev.mcserverstats.liveview.hub.PlayerHub;
import java.util.ArrayDeque;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.Identifier;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.levelgen.Heightmap;

/**
 * Puts a viewer's camera somewhere worth looking at in another dimension, when they pick one on the page (2.34.0). Until then the camera
 * kept its coordinates, which in the Nether, the End or a plugin's world is mostly land nobody has been to, so there was nothing to see.
 * Server thread only.
 *
 * <p>Between the Overworld and the Nether it's where the camera was, 8 blocks to 1. In the End it's the platform players arrive on, and
 * anywhere else that world's spawn. When that isn't saved land, it's the nearest that is: nothing is ever generated. Then the chunk is
 * loaded, as {@link CameraChunks} does, to find room to be in that isn't inside a wall.
 */
public final class Arrivals {
	private static final double EYES = 1.62;
	/** Ticks to wait for the search and then the chunk: a busy server may take a while over either. */
	private static final int WAIT_TICKS = 160;
	private static final int HOLD_EVERY = 5;
	private static final int MAX_GOING = 16;
	private static final int MAX_SEARCHES = 3;
	private static final AtomicInteger SEARCHES = new AtomicInteger();
	private static final ArrayDeque<Going> GOING = new ArrayDeque<>();

	/** Where to be, if there's anything there. {@code yaw} is which way to face, or null for the way the camera did. */
	private record Target(BlockPos feet, Integer yaw) {
	}

	private static final class Going {
		private final PlayerHub.Visit visit;
		private final ServerLevel level;
		private final Target target;
		private CompletableFuture<ChunkPos> search;
		private ChunkPos chunk;
		private int ticks;

		private Going(PlayerHub.Visit visit, ServerLevel level, Target target) {
			this.visit = visit;
			this.level = level;
			this.target = target;
		}
	}

	private Arrivals() {
	}

	/** Every tick: the dimensions picked since the last one, and those still on their way. */
	public static void tick(MinecraftServer server, List<PlayerHub.Visit> visits) {
		for (PlayerHub.Visit visit : visits) {
			GOING.removeIf(going -> going.visit.outbound() == visit.outbound()); // only the last one picked counts
			try {
				ServerLevel level = server.getLevel(ResourceKey.create(Registries.DIMENSION, Identifier.parse(visit.dimension())));
				if (level == null || GOING.size() >= MAX_GOING) {
					nowhere(visit);
				} else {
					GOING.addLast(new Going(visit, level, target(server, level, visit)));
				}
			} catch (Throwable thrown) {
				LogOnce.warn("visit", "Liveview could not take a camera to another dimension", thrown);
				nowhere(visit);
			}
		}
		for (int n = GOING.size(); n > 0; n--) {
			Going next = GOING.pollFirst();
			try {
				if (!arrived(server, next)) {
					GOING.addLast(next);
				}
			} catch (Throwable thrown) {
				LogOnce.warn("visit-arrive", "Liveview could not find a place for a camera in another dimension", thrown);
				nowhere(next.visit);
			}
		}
	}

	/** The server is stopping. */
	public static void clear() {
		GOING.clear();
	}

	private static Target target(MinecraftServer server, ServerLevel to, PlayerHub.Visit visit) {
		if (to.dimension() == Level.END) {
			// a player stands on the platform a block under that point, facing west: the island is that way
			return new Target(ServerLevel.END_SPAWN_POINT.below(), 90);
		}
		ServerLevel from = server.getLevel(ResourceKey.create(Registries.DIMENSION, Identifier.parse(visit.from())));
		if (from != null && ((from.dimension() == Level.NETHER && to.dimension() == Level.OVERWORLD)
				|| (from.dimension() == Level.OVERWORLD && to.dimension() == Level.NETHER))) {
			return new Target(across(from, to, BlockPos.containing(visit.x(), visit.y() - EYES, visit.z())), null);
		}
		//#if PAPER
		if (to.dimension() != Level.NETHER) { // (its own spawn there is a number nobody chose)
			org.bukkit.Location spawn = to.getWorld().getSpawnLocation(); // each of a plugin's worlds has one
			return new Target(new BlockPos(spawn.getBlockX(), spawn.getBlockY(), spawn.getBlockZ()), Math.round(spawn.getYaw()));
		}
		//#endif
		//#if MC >= 1.21.9
		var data = server.getRespawnData();
		BlockPos pos = data.pos();
		ServerLevel home = server.getLevel(data.dimension());
		//#else
		//$$ BlockPos pos = server.overworld().getSharedSpawnPos();
		//$$ ServerLevel home = server.overworld();
		//#endif
		return new Target(home == null || home == to ? pos : across(home, to, pos), null);
	}

	private static BlockPos across(ServerLevel from, ServerLevel to, BlockPos pos) {
		double scale = DimensionType.getTeleportationScale(from.dimensionType(), to.dimensionType());
		return to.getWorldBorder().clampToBounds(pos.getX() * scale, pos.getY(), pos.getZ() * scale);
	}

	/** Whether that's settled, one way or the other. */
	private static boolean arrived(MinecraftServer server, Going going) {
		int x = going.target.feet.getX() >> 4, z = going.target.feet.getZ() >> 4;
		if (going.chunk == null) {
			LevelChunk there = going.level.getChunkSource().getChunkNow(x, z);
			if (there != null) {
				land(going, there);
				return true;
			}
			if (going.search == null) {
				if (SEARCHES.get() < MAX_SEARCHES) {
					going.search = search(CameraChunks.savedIn(going.level), x, z);
				}
			} else if (going.search.isDone()) {
				going.chunk = going.search.getNow(null);
				if (going.chunk == null) {
					unsaved(going);
					return true;
				}
				going.ticks = 0;
			}
		}
		if (going.chunk != null) {
			LevelChunk there = going.level.getChunkSource().getChunkNow(chunkX(going.chunk), chunkZ(going.chunk));
			if (there != null) {
				land(going, there);
				return true;
			}
			if (going.ticks % HOLD_EVERY == 0) {
				CameraChunks.hold(going.level, going.chunk);
			}
		}
		if (++going.ticks <= WAIT_TICKS) {
			return false;
		}
		if (going.chunk == null) {
			nowhere(going.visit);
		} else { // slow to load, but it's there: the camera's own chunks go on loading
			send(going, chunkX(going.chunk) * 16 + 8, going.target.feet.getY(), chunkZ(going.chunk) * 16 + 8);
		}
		return true;
	}

	private static int chunkX(ChunkPos pos) {
		return pos.getMinBlockX() >> 4;
	}

	private static int chunkZ(ChunkPos pos) {
		return pos.getMinBlockZ() >> 4;
	}

	private static CompletableFuture<ChunkPos> search(SavedChunks saved, int x, int z) {
		CompletableFuture<ChunkPos> found = new CompletableFuture<>();
		SEARCHES.incrementAndGet();
		dev.mcserverstats.compat.Compat.startThread("mcstats-liveview-arrival", () -> {
			int[] at = null;
			try {
				at = saved.nearest(x, z);
			} catch (Throwable thrown) {
				LogOnce.info("visit-search", "Liveview couldn't look through a dimension's saved chunks (" + thrown.getClass().getSimpleName() + ")");
			} finally {
				SEARCHES.decrementAndGet();
				found.complete(at == null ? null : new ChunkPos(at[0], at[1]));
			}
		});
		return found;
	}

	/** Nothing is saved there, or not in a way this can read (a plugin that keeps worlds in a database): beside a player, if one's there. */
	private static void unsaved(Going going) {
		for (ServerPlayer player : going.level.players()) {
			if (!player.isSpectator()) {
				send(going, player.getBlockX(), player.getBlockY() + 2, player.getBlockZ());
				return;
			}
		}
		nowhere(going.visit);
	}

	/** Finds room in a loaded chunk: where it was meant to be if there's some, else the nearest there is in that chunk. */
	private static void land(Going going, LevelChunk chunk) {
		BlockPos want = going.target.feet;
		int minX = chunkX(chunk.getPos()) * 16, minZ = chunkZ(chunk.getPos()) * 16;
		if (want.getX() >> 4 == minX >> 4 && want.getZ() >> 4 == minZ >> 4 && room(chunk, want) && !buried(going.level, chunk, want)) {
			send(going, want.getX(), want.getY(), want.getZ());
			return;
		}
		boolean roof = going.level.dimensionType().hasCeiling();
		int bottom = dev.mcserverstats.compat.Compat.minSectionY(going.level) * 16;
		int top = bottom + going.level.dimensionType().logicalHeight() - 2;
		int wantX = Math.max(minX, Math.min(minX + 15, want.getX())), wantZ = Math.max(minZ, Math.min(minZ + 15, want.getZ()));
		BlockPos best = null;
		double nearest = Double.MAX_VALUE;
		for (int x = minX; x < minX + 16; x++) {
			for (int z = minZ; z < minZ + 16; z++) {
				double aside = Math.hypot(x - wantX, z - wantZ);
				if (!roof) {
					int y = chunk.getHeight(Heightmap.Types.MOTION_BLOCKING, x & 15, z & 15) + 1;
					if (y > bottom && aside < nearest) { // (a column of the void has no top)
						nearest = aside;
						best = new BlockPos(x, y, z);
					}
					continue;
				}
				for (int y = bottom + 1; y < top; y++) {
					double away = aside + Math.abs(y - want.getY());
					BlockPos pos = new BlockPos(x, y, z);
					if (away < nearest && room(chunk, pos) && !chunk.getBlockState(pos.below()).isAir() && chunk.getBlockState(pos.below()).getFluidState().isEmpty()) {
						nearest = away;
						best = pos;
					}
				}
			}
		}
		if (best == null) {
			best = new BlockPos(wantX, Math.max(bottom, Math.min(top, want.getY())), wantZ);
		}
		send(going, best.getX(), best.getY(), best.getZ());
	}

	private static boolean room(LevelChunk chunk, BlockPos feet) {
		return clear(chunk.getBlockState(feet)) && clear(chunk.getBlockState(feet.above()));
	}

	private static boolean clear(BlockState state) {
		return !state.canOcclude() && state.getFluidState().isEmpty();
	}

	/** In a cave under the ground, when it was meant to be on top: a camera that came up from the Nether at y 40. */
	private static boolean buried(ServerLevel level, LevelChunk chunk, BlockPos feet) {
		return level.dimension() == Level.OVERWORLD && feet.getY() < chunk.getHeight(Heightmap.Types.MOTION_BLOCKING_NO_LEAVES, feet.getX() & 15, feet.getZ() & 15) - 8;
	}

	private static void send(Going going, int x, int y, int z) {
		going.visit.outbound().enqueue(Messages.arrive(going.visit.dimension(), x + 0.5, y + EYES, z + 0.5, going.target.yaw), false);
	}

	private static void nowhere(PlayerHub.Visit visit) {
		visit.outbound().enqueue(Messages.arriveNowhere(visit.dimension()), false);
	}
}
