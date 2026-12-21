package dev.mcserverstats.liveview.snapshot;

import java.util.List;

/**
 * A block container's contents as a viewer would see them in its screen.
 *
 * @param kind  {@code generic} (rows of 9: chests, barrels, trapped chests), {@code shulker}, {@code dispenser} (3x3,
 *              also droppers and crafters), {@code hopper} (5), or {@code other}
 * @param title the screen title as JSON segments, like a tooltip line
 * @param rows  rows of 9 for {@code generic}
 * @param unopened a loot chest nobody has opened: what is in it isn't decided until someone does, so nothing is read
 */
public record ContainerView(String dimension, int x, int y, int z, String block, String kind, String title, int rows,
		List<SlotSample> slots, boolean missing, boolean unopened) {
	public ContainerView {
		slots = slots == null ? List.of() : List.copyOf(slots);
	}

	public static ContainerView missing(String dimension, int x, int y, int z) {
		return new ContainerView(dimension, x, y, z, "minecraft:air", "other", "[]", 0, List.of(), true, false);
	}

	/** The same container at other coordinates (a demo viewer's own, hub.Demo). */
	public ContainerView at(int nx, int ny, int nz) {
		return new ContainerView(dimension, nx, ny, nz, block, kind, title, rows, slots, missing, unopened);
	}
}
