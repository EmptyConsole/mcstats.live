package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.hub.Messages;
import dev.mcserverstats.liveview.hub.PlayerHub;
import java.util.ArrayDeque;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.Identifier;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.ai.village.poi.PoiManager;
import net.minecraft.world.entity.ai.village.poi.PoiRecord;
import net.minecraft.world.entity.ai.village.poi.PoiTypes;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.NetherPortalBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.levelgen.Heightmap;

/**
 * Takes a viewer's camera through a nether portal or an end portal, to where a player would come out. Server thread only.
 *
 * <p>Going through one as a player can change the world: the game builds a portal on the other side when there isn't one, and makes the End's
 * platform. Watching must not, so a portal only works here when its other side is there already: a nether portal the game would link it to,
 * or an End somebody has been to. Nothing is generated or built to find out.
 *
 * <p>VERIFIED by javap on the 26.2 merged jar: {@code PoiManager.getInSquare(Predicate, BlockPos, int, Occupancy)}, {@code PoiRecord.getPos},
 * {@code DimensionType.getTeleportationScale}, {@code ServerLevel.END_SPAWN_POINT}. The search is {@code PortalForcer.findClosestPortalPosition}'s,
 * without the chunks it loads.
 */
public final class Portals {
	/** A player's eyes above their feet, where the camera is. */
	private static final double EYES = 1.62;
	/** Looks along the flight this often, in blocks: enough not to miss more than the corner of one. */
	private static final double STEP = 0.2;
	/** Whether the End has been made is read from its files on a worker: how many ticks to wait for that. */
	private static final int WAIT_TICKS = 60;
	private static final ArrayDeque<Waiting> WAITING = new ArrayDeque<>();

	private record Waiting(PlayerHub.Flight flight, int[] ticks) {
	}

	private Portals() {
	}

	/** Every tick: the stretches flown since the last one, and those waiting to hear about the End. */
	public static void tick(MinecraftServer server, List<PlayerHub.Flight> flights) {
		for (PlayerHub.Flight flight : flights) {
			follow(server, flight);
		}
		for (int n = WAITING.size(); n > 0; n--) {
			Waiting next = WAITING.pollFirst();
			if (!toEnd(server, next.flight, next.ticks[0]-- <= 0)) {
				WAITING.addLast(next);
			}
		}
	}

	/** The server is stopping. */
	public static void clear() {
		WAITING.clear();
	}

	private static void follow(MinecraftServer server, PlayerHub.Flight flight) {
		try {
			ServerLevel level = server.getLevel(ResourceKey.create(Registries.DIMENSION, Identifier.parse(flight.dimension())));
			if (level == null) {
				return;
			}
			BlockPos entered = entered(level, flight);
			if (entered == null) {
				return;
			}
			if (level.getBlockState(entered).is(Blocks.NETHER_PORTAL)) {
				toNether(server, level, entered, flight);
			} else if (level.dimension() == Level.END) {
				toSpawn(server, flight);
			} else if (!toEnd(server, flight, false)) {
				WAITING.addLast(new Waiting(flight, new int[] {WAIT_TICKS}));
			}
		} catch (Throwable thrown) {
			LogOnce.warn("portal", "Liveview could not take a camera through a portal", thrown);
		}
	}

	/** The first portal block the camera went into. One it was in to begin with (it has just come out of it) doesn't count. */
	private static BlockPos entered(ServerLevel level, PlayerHub.Flight flight) {
		double dx = flight.toX() - flight.x(), dy = flight.toY() - flight.y(), dz = flight.toZ() - flight.z();
		int steps = (int) Math.ceil(Math.sqrt(dx * dx + dy * dy + dz * dz) / STEP);
		boolean in = true; // as far as anyone knows before the first look
		BlockPos last = null;
		for (int i = 0; i <= steps; i++) {
			double t = steps == 0 ? 0 : (double) i / steps;
			BlockPos pos = BlockPos.containing(flight.x() + dx * t, flight.y() + dy * t, flight.z() + dz * t);
			if (pos.equals(last)) {
				continue;
			}
			last = pos;
			boolean portal = false;
			if (level.isLoaded(pos)) {
				BlockState state = level.getBlockState(pos);
				portal = state.is(Blocks.NETHER_PORTAL) || state.is(Blocks.END_PORTAL);
			}
			if (portal && !in) {
				return pos;
			}
			in = portal;
		}
		return null;
	}

	private static void toNether(MinecraftServer server, ServerLevel from, BlockPos entered, PlayerHub.Flight flight) {
		ServerLevel to = server.getLevel(from.dimension() == Level.NETHER ? Level.OVERWORLD : Level.NETHER);
		if (to == null) {
			closed(flight);
			return;
		}
		double scale = DimensionType.getTeleportationScale(from.dimensionType(), to.dimensionType());
		var border = to.getWorldBorder();
		BlockPos near = border.clampToBounds(entered.getX() * scale, entered.getY(), entered.getZ() * scale);
		int radius = to.dimension() == Level.NETHER ? 16 : 128;
		Set<BlockPos> portals = new HashSet<>();
		to.getPoiManager().getInSquare(type -> type.is(PoiTypes.NETHER_PORTAL), near, radius, PoiManager.Occupancy.ANY)
				.map(PoiRecord::getPos).filter(border::isWithinBounds).forEach(pos -> portals.add(pos.immutable()));
		Optional<BlockPos> closest = portals.stream()
				.min(Comparator.<BlockPos>comparingDouble(pos -> pos.distSqr(near)).thenComparingInt(BlockPos::getY));
		if (closest.isEmpty()) {
			closed(flight);
			return;
		}
		// the whole portal: down to its bottom row, then to both ends of it
		BlockPos low = closest.get();
		while (portals.contains(low.below())) {
			low = low.below();
		}
		boolean alongX = portals.contains(low.east()) || portals.contains(low.west());
		BlockPos first = low, end = low;
		while (portals.contains(alongX ? first.west() : first.north())) {
			first = alongX ? first.west() : first.north();
		}
		while (portals.contains(alongX ? end.east() : end.south())) {
			end = alongX ? end.east() : end.south();
		}
		boolean wasAlongX = from.getBlockState(entered).getValue(NetherPortalBlock.AXIS) == net.minecraft.core.Direction.Axis.X;
		flight.outbound().enqueue(Messages.portal(flight.dimension(), to.dimension().identifier().toString(),
				(first.getX() + end.getX() + 1) / 2.0, low.getY() + EYES, (first.getZ() + end.getZ() + 1) / 2.0, null, wasAlongX != alongX), false);
	}

	/** Whether that's settled; not while the End's files are still being looked at. */
	private static boolean toEnd(MinecraftServer server, PlayerHub.Flight flight, boolean giveUp) {
		try {
			ServerLevel to = server.getLevel(Level.END);
			BlockPos at = ServerLevel.END_SPAWN_POINT;
			SavedChunks.Saved there = to == null ? SavedChunks.Saved.NO
					: to.isLoaded(at) ? SavedChunks.Saved.YES : CameraChunks.saved(server, to, at.getX() >> 4, at.getZ() >> 4);
			if (there == SavedChunks.Saved.YES) {
				// a player stands on the platform a block under that point, facing west
				flight.outbound().enqueue(Messages.portal(flight.dimension(), to.dimension().identifier().toString(),
						at.getX() + 0.5, at.getY() - 1 + EYES, at.getZ() + 0.5, 90, false), false);
			} else if (there == SavedChunks.Saved.NO || giveUp) {
				closed(flight);
			} else {
				return false;
			}
		} catch (Throwable thrown) {
			LogOnce.warn("portal-end", "Liveview could not take a camera to the End", thrown);
		}
		return true;
	}

	/** Out of the End: the world spawn, as for a player without a bed. */
	private static void toSpawn(MinecraftServer server, PlayerHub.Flight flight) {
		//#if MC >= 1.21.9
		var data = server.getRespawnData();
		BlockPos pos = data.pos();
		ServerLevel to = server.getLevel(data.dimension());
		//#else
		//$$ BlockPos pos = server.overworld().getSharedSpawnPos();
		//$$ ServerLevel to = server.overworld();
		//#endif
		if (to == null) {
			closed(flight);
			return;
		}
		// on top of whatever has been built there, when that can be told
		int y = to.isLoaded(pos) ? Math.max(pos.getY(), to.getHeight(Heightmap.Types.MOTION_BLOCKING_NO_LEAVES, pos.getX(), pos.getZ())) : pos.getY();
		flight.outbound().enqueue(Messages.portal(flight.dimension(), to.dimension().identifier().toString(),
				pos.getX() + 0.5, y + EYES, pos.getZ() + 0.5, null, false), false);
	}

	private static void closed(PlayerHub.Flight flight) {
		flight.outbound().enqueue(Messages.portalClosed(flight.dimension()), false);
	}
}
