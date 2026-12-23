package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.snapshot.CameraPoint;
import dev.mcserverstats.liveview.snapshot.EntityFrame;
import dev.mcserverstats.liveview.snapshot.EntitySample;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.entity.EntityTypeTest;
import net.minecraft.world.phys.AABB;

/**
 * The mobs and things around each viewer's camera, and nowhere else (2.25.0: before that, around every player on the
 * server too, which on a busy one was thousands of mobs read ten times a second whoever was looking at what).
 */
public final class EntitySampler {
	/** Most things sent around one camera: the nearest. A mob farm can have thousands in one place. */
	private static final int MAX_PER_CAMERA = 400;
	/** Things further from every camera than this are read half as often; the page draws them moving smoothly all the same. */
	private static final double OFTEN_BLOCKS = 24;

	/** The last frame's, to use again for what isn't due. Server thread only. */
	private static Map<Integer, EntitySample> last = Map.of();
	private static int turn;

	private EntitySampler() {
	}

	/** Server thread, when nobody's watching: nothing is kept. */
	public static void clearCaches() {
		last = Map.of();
	}

	// VERIFIED by javap and by compiling against minecraft-merged-a8e9c7b123-26.2.jar (listed in DESIGN.md "Sampler names"):
	// MinecraftServer.getAllLevels, Level.getEntities(EntityTypeTest, AABB, Predicate), EntityTypeTest.forClass,
	// AABB(double, double, double, double, double, double),
	// Entity.getId/getUUID/getX/getY/getZ/getYRot/getXRot/getType, LivingEntity.getHealth,
	// Entity.getBbWidth/getBbHeight (Phase 4, javap: both public final float),
	// BuiltInRegistries.ENTITY_TYPE.getKey via Ids.entityType.
	public static Optional<EntityFrame> sample(MinecraftServer server, int radius, List<CameraPoint> cameras) {
		try {
			turn++;
			Map<Integer, EntitySample> found = new LinkedHashMap<>();
			Map<String, List<CameraPoint>> byDimension = new HashMap<>();
			for (CameraPoint camera : cameras) {
				if (camera.sees() && !camera.dimension().isBlank()) {
					byDimension.computeIfAbsent(camera.dimension(), key -> new ArrayList<>()).add(camera);
				}
			}
			if (!byDimension.isEmpty()) {
				for (ServerLevel level : server.getAllLevels()) {
					String dimension = Ids.dimension(level);
					List<CameraPoint> here = byDimension.get(dimension);
					if (here != null) {
						for (CameraPoint camera : here) {
							copyAround(level, dimension, camera, EntityFrame.radius(radius, camera.demo()), found);
						}
					}
				}
			}
			last = found;
			return Optional.of(new EntityFrame(List.copyOf(found.values()), radius, false, dev.mcserverstats.liveview.snapshot.PlayerFrame.clock()));
		} catch (Throwable thrown) {
			LogOnce.warn("entity-sample", "Liveview could not sample nearby entities", thrown);
			return Optional.empty();
		}
	}

	private static void copyAround(ServerLevel level, String dimension, CameraPoint camera, double radius, Map<Integer, EntitySample> found) {
		List<Entity> nearby;
		try {
			nearby = level.getEntities(
					EntityTypeTest.forClass(Entity.class),
					new AABB(camera.x() - radius, camera.y() - radius, camera.z() - radius,
							camera.x() + radius, camera.y() + radius, camera.z() + radius),
					entity -> !(entity instanceof Player) && distance(entity, camera) <= radius * radius);
		} catch (Throwable thrown) {
			LogOnce.warn("entity-query", "Liveview skipped an entity query", thrown);
			return;
		}
		double limit = Double.MAX_VALUE;
		if (nearby.size() > MAX_PER_CAMERA) {
			double[] far = new double[nearby.size()];
			for (int i = 0; i < far.length; i++) {
				far[i] = distance(nearby.get(i), camera);
			}
			Arrays.sort(far);
			limit = far[MAX_PER_CAMERA - 1];
		}
		for (Entity entity : nearby) {
			try {
				int id = entity.getId();
				double away = distance(entity, camera);
				EntitySample had = found.get(id);
				if (away > limit) {
					continue;
				}
				EntitySample before = last.get(id);
				boolean often = away <= OFTEN_BLOCKS * OFTEN_BLOCKS;
				if (had != null && !(often && had == before)) {
					continue; // another camera has it already, as fresh as this one wants it
				}
				if (!often && before != null && ((turn + id) & 1) != 0 && before.dimension().equals(dimension)) {
					found.put(id, before);
					continue;
				}
				found.put(id, copy(entity, id, dimension));
			} catch (Throwable thrown) {
				LogOnce.warn("entity-read", "Liveview skipped an entity that disappeared mid-copy", thrown);
			}
		}
	}

	private static EntitySample copy(Entity entity, int id, String dimension) {
		Double health = null;
		boolean baby = false;
		// Living mobs face their body yaw and turn the head separately (LivingEntity.yBodyRot, getYHeadRot, isBaby:
		// VERIFIED by javap on the 26.2 merged jar). Everything else uses its plain rotation for both.
		float yaw = entity.getYRot();
		float headYaw = entity.getYHeadRot();
		// Dropped items carry their item id so the page can draw the item's icon (ItemEntity.getItem: VERIFIED by javap).
		String item = entity instanceof net.minecraft.world.entity.item.ItemEntity drop ? Ids.item(drop.getItem())
				: entity instanceof net.minecraft.world.entity.projectile.ItemSupplier supplier ? Ids.item(supplier.getItem()) : null;
		if (entity instanceof LivingEntity living) {
			health = (double) living.getHealth();
			baby = living.isBaby();
			yaw = living.yBodyRot;
		}
		return new EntitySample(
				id,
				entity.getUUID(),
				Ids.entityType(entity),
				dimension,
				entity.getX(),
				entity.getY(),
				entity.getZ(),
				yaw,
				entity.getXRot(),
				health,
				entity.getBbWidth(),
				entity.getBbHeight(),
				baby,
				headYaw,
				item,
				Looks.of(entity));
	}

	private static double distance(Entity entity, CameraPoint camera) {
		double dx = entity.getX() - camera.x();
		double dy = entity.getY() - camera.y();
		double dz = entity.getZ() - camera.z();
		return dx * dx + dy * dy + dz * dz;
	}
}
