package dev.mcserverstats.liveview.snapshot;

import java.util.List;
import java.util.UUID;

/**
 * {@code skinTextures} is the raw base64 {@code textures} profile property copied on the server thread. It never goes
 * on the wire. A worker resolves it into {@code skin} (a hashed asset path) and {@code skinModel} ({@code wide} or
 * {@code slim}). {@code concealed} is a player others in the game aren't meant to see (invisible, vanished): it never
 * goes on the wire either, and keeps them out of what a home page demo shows (hub.Demo).
 */
public record PlayerSample(
		UUID uuid,
		String name,
		String dimension,
		double x,
		double y,
		double z,
		float yaw,
		float pitch,
		Double health,
		Double maxHealth,
		Integer hunger,
		Float saturation,
		String gameMode,
		Integer selectedSlot,
		String heldItem,
		List<String> armor,
		String skinTextures,
		String skin,
		String skinModel,
		Look look,
		boolean concealed) {

	public PlayerSample {
		if (uuid == null || name == null || dimension == null) {
			throw new IllegalArgumentException("player sample is missing identity");
		}
		armor = armor == null ? List.of() : List.copyOf(armor);
	}

	public PlayerSample withSkin(String resolvedSkin, String resolvedModel, String cape) {
		return new PlayerSample(
				uuid,
				name,
				dimension,
				x,
				y,
				z,
				yaw,
				pitch,
				health,
				maxHealth,
				hunger,
				saturation,
				gameMode,
				selectedSlot,
				heldItem,
				armor,
				skinTextures,
				resolvedSkin,
				resolvedModel,
				look == null ? null : look.withCape(cape),
				concealed);
	}

	/** The same player with another look: one far from the camera keeps the look it was last sent with. */
	public PlayerSample withLook(Look other) {
		return other == look ? this : new PlayerSample(uuid, name, dimension, x, y, z, yaw, pitch, health, maxHealth, hunger, saturation, gameMode,
				selectedSlot, heldItem, armor, skinTextures, skin, skinModel, other, concealed);
	}

	/** The same player, moved: everything else as it was read last. The very same one if they haven't. */
	public PlayerSample moved(double nx, double ny, double nz, float nyaw, float npitch) {
		return nx == x && ny == y && nz == z && nyaw == yaw && npitch == pitch ? this
				: new PlayerSample(uuid, name, dimension, nx, ny, nz, nyaw, npitch, health, maxHealth, hunger, saturation, gameMode,
						selectedSlot, heldItem, armor, skinTextures, skin, skinModel, look, concealed);
	}

	/** The same player at other coordinates (a demo viewer's own, hub.Demo). */
	public PlayerSample at(double nx, double ny, double nz) {
		return new PlayerSample(uuid, name, dimension, nx, ny, nz, yaw, pitch, health, maxHealth, hunger, saturation, gameMode,
				selectedSlot, heldItem, armor, skinTextures, skin, skinModel, look, concealed);
	}

	public static PlayerSample pose(
			UUID uuid,
			String name,
			String dimension,
			double x,
			double y,
			double z,
			float yaw,
			float pitch) {
		return new PlayerSample(
				uuid,
				name,
				dimension,
				x,
				y,
				z,
				yaw,
				pitch,
				null,
				null,
				null,
				null,
				null,
				null,
				null,
				List.of(),
				null,
				null,
				null,
				null,
				false);
	}
}
