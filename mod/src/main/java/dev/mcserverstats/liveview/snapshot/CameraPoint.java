package dev.mcserverstats.liveview.snapshot;

/** Where a viewer's camera is. {@code demo}: someone on the mcstats.live home page, whose camera must change nothing. */
public record CameraPoint(long viewerId, String dimension, double x, double y, double z, boolean demo) {
	public CameraPoint {
		dimension = dimension == null ? "" : dimension;
	}
}
