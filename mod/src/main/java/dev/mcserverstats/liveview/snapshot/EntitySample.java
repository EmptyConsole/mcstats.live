package dev.mcserverstats.liveview.snapshot;

import java.util.UUID;

public record EntitySample(
		int id,
		UUID uuid,
		String type,
		String dimension,
		double x,
		double y,
		double z,
		float yaw,
		float pitch,
		Double health,
		float width,
		float height,
		boolean baby,
		float headYaw,
		String item,
		Look look) {

	public EntitySample {
		type = type == null ? "" : type;
		dimension = dimension == null ? "" : dimension;
	}

	public EntitySample withLook(Look other) {
		return new EntitySample(id, uuid, type, dimension, x, y, z, yaw, pitch, health, width, height, baby, headYaw, item, other);
	}

	/** The same entity at other coordinates (a demo viewer's own, hub.Demo). */
	public EntitySample at(double nx, double ny, double nz) {
		return new EntitySample(id, uuid, type, dimension, nx, ny, nz, yaw, pitch, health, width, height, baby, headYaw, item, look);
	}
}
