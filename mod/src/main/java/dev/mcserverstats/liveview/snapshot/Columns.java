package dev.mcserverstats.liveview.snapshot;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

/** Which chunk columns make up a view, as offsets from the camera's own, nearest first. */
public final class Columns {
	private static final ConcurrentHashMap<Integer, int[][]> VIEW = new ConcurrentHashMap<>();
	private static final ConcurrentHashMap<Integer, int[][]> EDGED = new ConcurrentHashMap<>();

	private Columns() {
	}

	/** The columns drawn for a camera that sees {@code radius} chunks: a circle. */
	public static int[][] view(int radius) {
		return VIEW.computeIfAbsent(radius, r -> collect(r, 0));
	}

	/** Those, and every column touching one: a section is drawn with its neighbours' blocks and light at its edges. */
	public static int[][] edged(int radius) {
		return EDGED.computeIfAbsent(radius, r -> collect(r, 1));
	}

	private static int[][] collect(int r, int edge) {
		List<int[]> out = new ArrayList<>();
		for (int dx = -r - edge; dx <= r + edge; dx++) {
			for (int dz = -r - edge; dz <= r + edge; dz++) {
				// the nearest column to this one that is within `edge` of it
				int nx = Math.max(0, Math.abs(dx) - edge), nz = Math.max(0, Math.abs(dz) - edge);
				if (nx * nx + nz * nz <= r * r + r) {
					out.add(new int[] {dx, dz});
				}
			}
		}
		out.sort(java.util.Comparator.comparingInt(d -> d[0] * d[0] + d[1] * d[1]));
		return out.toArray(new int[0][]);
	}
}
