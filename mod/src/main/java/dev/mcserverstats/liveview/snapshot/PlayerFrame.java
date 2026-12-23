package dev.mcserverstats.liveview.snapshot;

import java.util.List;

/**
 * Everyone on the server at one moment.
 *
 * @param at   when it was, in ms on a clock that only goes forward ({@link #clock()}): a page evens movement out by it
 * @param full false when only where the players near a camera are was read (every other tick), and the rest is as it was
 */
public record PlayerFrame(List<PlayerSample> players, long at, boolean full) {
	public PlayerFrame {
		players = List.copyOf(players);
	}

	/** Now. It says nothing about the time of day: only how far apart two moments are. */
	public static long clock() {
		return System.nanoTime() / 1_000_000L;
	}
}
