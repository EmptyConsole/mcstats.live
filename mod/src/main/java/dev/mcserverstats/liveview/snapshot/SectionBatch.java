package dev.mcserverstats.liveview.snapshot;

import java.util.List;
import java.util.function.Supplier;

/**
 * Result of one server-tick snapshot pass: copied sections, sections whose chunk is not loaded, and requests left for
 * the next tick.
 */
public record SectionBatch(List<Copied> copies, List<SectionId> unloaded, List<SectionId> deferred) {
	public SectionBatch {
		copies = copies == null ? List.of() : List.copyOf(copies);
		unloaded = unloaded == null ? List.of() : List.copyOf(unloaded);
		deferred = deferred == null ? List.of() : List.copyOf(deferred);
	}

	/**
	 * A section as the game had it. Copying what the game holds takes the server thread a few microseconds; reading it
	 * cell by cell takes many times that, so {@code read} does it later, on a worker. Call it once.
	 */
	public record Copied(SectionId id, Supplier<Read> read) {
	}

	/** @param edge a number that is another one when the section's outermost blocks or their light are, which its neighbours are drawn with */
	public record Read(SectionSnapshot snapshot, long edge) {
	}
}
