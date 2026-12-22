package dev.mcserverstats.liveview.mesh;

import dev.mcserverstats.liveview.snapshot.SectionId;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.zip.Deflater;

/** Binary section frame, kind 1, exactly as {@code mod/PROTOCOL.md} lays it out. Zlib-wrapped, except in a recording. */
public final class FrameCodec {
	public static final byte KIND_SECTION = 1;
	public static final byte FLAG_ZLIB = 1;
	/** Vertices carry sky and block light after the color: 10 floats instead of 8. */
	public static final byte FLAG_LIT = 2;
	/** Vertex floats are little-endian. Not used since {@link #FLAG_COMPACT}; pages still know it, for older mods. */
	public static final byte FLAG_LITTLE_ENDIAN_VERTICES = 4;
	/** Face shading (and the element's shade flag) is already in the vertex color; the page must not shade again. */
	public static final byte FLAG_SHADED = 8;
	/**
	 * Vertices are rounded to whole numbers and written a byte of each at a time (2.23.0): the first byte of every x,
	 * then the second byte of every x, and so on, 15 bytes a vertex. It packs to about a fifth of the size. Home page
	 * demos got it first; every page does from 2.25.0.
	 */
	public static final byte FLAG_COMPACT = 16;
	private static final int COMPACT_BYTES = 15;
	/**
	 * The section's hash, 8 bytes, comes after the dimension and before the body (2.25.0). Only in what the dashboard
	 * keeps for itself (hub.Demo.Terrain): it takes the hash off before any page is sent the frame.
	 */
	public static final byte FLAG_HASH = 32;

	/**
	 * Which faces go in a frame: by the most sky and block light on any of their corners (0 to 15), and where in the
	 * section the block they look out on is (-1 to 16).
	 */
	public interface Faces {
		boolean keep(float sky, float block, int x, int y, int z);
	}

	private FrameCodec() {
	}

	private static byte[] frame(SectionId id, int flags, int count, byte[] vertices, SectionMesher.Mesh mesh, boolean zip) {
		byte[] emitters = mesh.emitters() == null ? new byte[0] : mesh.emitters();
		byte[] specials = mesh.specials() == null ? new byte[0] : mesh.specials();
		ByteBuffer body = ByteBuffer.allocate(4 + vertices.length + 4 + emitters.length + 4 + specials.length).order(ByteOrder.BIG_ENDIAN);
		body.putInt(count);
		body.put(vertices);
		// After the vertices: emitter count, then 4 bytes each (x, y, z, kind). Older pages stop reading at the vertices.
		body.putInt(emitters.length / 4);
		body.put(emitters);
		// Then block entities the page draws itself (chests): count, then 5 bytes each (x, y, z, kind, light).
		body.putInt(specials.length / 5);
		body.put(specials);
		byte[] compressed = zip ? deflate(body.array(), Deflater.DEFAULT_COMPRESSION) : body.array();
		byte[] dimension = id.dimension().getBytes(StandardCharsets.UTF_8);
		ByteBuffer frame = ByteBuffer.allocate(16 + dimension.length + compressed.length).order(ByteOrder.BIG_ENDIAN);
		frame.put(KIND_SECTION);
		frame.put((byte) ((zip ? FLAG_ZLIB : 0) | flags));
		frame.putInt(id.cx());
		frame.putInt(id.cz());
		frame.putInt(id.sy());
		frame.putShort((short) dimension.length);
		frame.put(dimension);
		frame.put(compressed);
		return frame.array();
	}

	/** The frame with its section's hash put in ({@link #FLAG_HASH}). */
	public static byte[] withHash(byte[] frame, long hash) {
		ByteBuffer from = ByteBuffer.wrap(frame);
		int body = 16 + from.getShort(14);
		ByteBuffer out = ByteBuffer.allocate(frame.length + 8);
		out.put(frame, 0, body).putLong(hash).put(frame, body, frame.length - body);
		out.put(1, (byte) (frame[1] | FLAG_HASH));
		return out.array();
	}

	/** A section in the compact form ({@link #FLAG_COMPACT}). {@code faces} leaves some of it out, or is null for all. */
	public static byte[] compact(SectionId id, SectionMesher.Mesh mesh, Faces faces) {
		return compact(id, mesh, faces, true);
	}

	/** @param zip false for a recording, which is compressed as a whole: smaller, and one stream for a page to open */
	public static byte[] compact(SectionId id, SectionMesher.Mesh mesh, Faces faces, boolean zip) {
		float[] data = mesh.data();
		int quad = MeshBuffer.FLOATS * 4, quads = mesh.vertexCount() / 4, kept = 0;
		boolean[] keep = new boolean[quads];
		for (int q = 0; q < quads; q++) {
			float sky = 0, block = 0;
			for (int v = 0; v < 4; v++) {
				int at = q * quad + v * MeshBuffer.FLOATS;
				sky = Math.max(sky, data[at + 8]);
				block = Math.max(block, data[at + 9]);
			}
			keep[q] = faces == null || faces.keep(sky, block, before(data, q * quad, 0), before(data, q * quad, 1), before(data, q * quad, 2));
			kept += keep[q] ? 1 : 0;
		}
		int n = kept * 4;
		byte[] planes = new byte[n * COMPACT_BYTES];
		int w = 0;
		for (int q = 0; q < quads; q++) {
			if (!keep[q]) {
				continue;
			}
			for (int v = 0; v < 4; v++, w++) {
				int at = q * quad + v * MeshBuffer.FLOATS;
				for (int i = 0; i < 3; i++) { // -8 to 24 blocks from the section's corner
					two(planes, n, w, i * 2, (data[at + i] + 8) * 2048);
				}
				for (int i = 0; i < 2; i++) { // a merged face's texture runs past the atlas's edge, never twice its size
					two(planes, n, w, 6 + i * 2, data[at + 3 + i] * 32768);
				}
				for (int i = 0; i < 3; i++) {
					planes[(10 + i) * n + w] = (byte) Math.max(0, Math.min(255, Math.round(data[at + 5 + i] * 255)));
				}
				for (int i = 0; i < 2; i++) {
					planes[(13 + i) * n + w] = (byte) Math.max(0, Math.min(240, Math.round(data[at + 8 + i] * 16)));
				}
			}
		}
		return frame(id, FLAG_LIT | FLAG_SHADED | FLAG_COMPACT, n, planes, mesh, zip);
	}

	/** Along one axis, the block in front of the middle of the quad at {@code at}. */
	private static int before(float[] data, int at, int axis) {
		int f = MeshBuffer.FLOATS, j = (axis + 1) % 3, k = (axis + 2) % 3;
		double normal = (data[at + f + j] - data[at + j]) * (data[at + f * 2 + k] - data[at + k])
				- (data[at + f + k] - data[at + k]) * (data[at + f * 2 + j] - data[at + j]);
		double middle = (data[at + axis] + data[at + f * 2 + axis]) / 2;
		return Math.max(-1, Math.min(16, (int) Math.floor(middle + 0.5 * Math.signum(Math.abs(normal) < 1e-4 ? 0 : normal))));
	}

	private static void two(byte[] planes, int n, int vertex, int plane, float value) {
		int whole = Math.max(0, Math.min(65535, Math.round(value)));
		planes[plane * n + vertex] = (byte) (whole >> 8);
		planes[(plane + 1) * n + vertex] = (byte) whole;
	}

	private static byte[] deflate(byte[] input, int level) {
		Deflater deflater = new Deflater(level, false);
		try {
			deflater.setInput(input);
			deflater.finish();
			ByteArrayOutputStream out = new ByteArrayOutputStream(Math.max(64, input.length / 4));
			byte[] buffer = new byte[16 * 1024];
			while (!deflater.finished()) {
				int n = deflater.deflate(buffer);
				out.write(buffer, 0, n);
			}
			return out.toByteArray();
		} finally {
			deflater.end();
		}
	}
}
