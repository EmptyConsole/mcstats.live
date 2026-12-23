package dev.mcserverstats.liveview.snapshot;

import java.util.List;

/** The mobs and things around the cameras at one moment. {@code radius} is how far from an admin's camera they go. */
public record EntityFrame(
		List<EntitySample> entities,
		int radius,
		boolean throttled,
		/** When it was (PlayerFrame.clock). */
		long at) {

	/** A home page demo sees no further than this. */
	public static final int DEMO_BLOCKS = 48;

	public EntityFrame {
		entities = entities == null ? List.of() : List.copyOf(entities);
		radius = Math.max(0, radius);
	}

	public static int radius(int entityRadius, boolean demo) {
		return demo ? Math.min(DEMO_BLOCKS, Math.max(0, entityRadius)) : Math.max(0, entityRadius);
	}

	public EntityFrame withThrottled(boolean value) {
		if (value == throttled) {
			return this;
		}
		return new EntityFrame(entities, radius, value, at);
	}

	public static EntityFrame empty(int radius) {
		return new EntityFrame(List.of(), radius, false, PlayerFrame.clock());
	}
}
