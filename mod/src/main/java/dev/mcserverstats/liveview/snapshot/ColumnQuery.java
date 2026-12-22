package dev.mcserverstats.liveview.snapshot;

/** A camera's chunk and how many chunks around it are shown; the columns asked about are {@link Columns#edged}. */
public record ColumnQuery(String dimension, int cx, int cz, int radius) {
	public ColumnQuery {
		dimension = dimension == null ? "" : dimension;
		radius = Math.max(0, radius);
	}
}
