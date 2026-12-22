package dev.mcserverstats.liveview.snapshot;

/**
 * Where a viewer's camera is.
 *
 * @param demo  someone on the mcstats.live home page, whose camera must change nothing
 * @param loads whether the chunks around it are loaded for it; not for a visitor whose terrain comes from the
 *              dashboard's own copy (hub.Demo), who sees what's loaded anyway
 * @param sees  whether anyone looks through it at players, mobs and particles; not when it's only the dashboard's copy
 *              of the terrain being made or kept up to date
 */
public record CameraPoint(long viewerId, String dimension, double x, double y, double z, boolean demo, boolean loads, boolean sees) {
	public CameraPoint {
		dimension = dimension == null ? "" : dimension;
	}

	/** The same place with nobody looking: its page is showing something other than the world. */
	public CameraPoint unseen() {
		return new CameraPoint(viewerId, dimension, x, y, z, demo, false, false);
	}
}
