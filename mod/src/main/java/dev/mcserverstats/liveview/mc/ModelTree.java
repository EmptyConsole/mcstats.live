package dev.mcserverstats.liveview.mc;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One of Minecraft's entity models as plain data, between the client's own classes ({@link ModelExtractor} reads them)
 * and the JSON the page draws (mod/PROTOCOL.md, "Rendering additions"): the texture's size and a tree of parts.
 * {@link OldModels} changes it for the versions that kept some of a mob's shape outside its model.
 */
final class ModelTree {
	final int textureWidth;
	final int textureHeight;
	final Part root;

	ModelTree(int textureWidth, int textureHeight, Part root) {
		this.textureWidth = textureWidth;
		this.textureHeight = textureHeight;
		this.root = root;
	}

	ModelTree copy() {
		return new ModelTree(textureWidth, textureHeight, root.copy());
	}

	void write(StringBuilder out) {
		out.append("{\"tw\":").append(textureWidth).append(",\"th\":").append(textureHeight).append(",\"root\":");
		root.write(out);
		out.append('}');
	}

	/**
	 * A part: its pose (x, y, z, xRot, yRot, zRot, xScale, yScale, zScale), its cubes (each the fifteen numbers in the
	 * JSON, in its order) and the parts that move with it.
	 */
	static final class Part {
		final float[] pose;
		final List<float[]> cubes = new ArrayList<>();
		final Map<String, Part> children = new LinkedHashMap<>();

		Part(float... pose) {
			this.pose = pose;
		}

		static Part at(float x, float y, float z) {
			return new Part(x, y, z, 0, 0, 0, 1, 1, 1);
		}

		Part copy() {
			Part out = new Part(pose.clone());
			for (float[] cube : cubes) {
				out.cubes.add(cube.clone());
			}
			children.forEach((name, child) -> out.children.put(name, child.copy()));
			return out;
		}

		Part turn(float xRot, float yRot, float zRot) {
			pose[3] = xRot;
			pose[4] = yRot;
			pose[5] = zRot;
			return this;
		}

		/** Moved, then made larger or smaller about its parent's origin, as PartPose.translated and scaled do. */
		void place(float dx, float dy, float dz, float sx, float sy, float sz) {
			pose[0] = (pose[0] + dx) * sx;
			pose[1] = (pose[1] + dy) * sy;
			pose[2] = (pose[2] + dz) * sz;
			pose[6] *= sx;
			pose[7] *= sy;
			pose[8] *= sz;
		}

		private void write(StringBuilder out) {
			out.append("{\"pose\":");
			numbers(out, pose);
			out.append(",\"cubes\":[");
			for (int i = 0; i < cubes.size(); i++) {
				if (i > 0) {
					out.append(',');
				}
				numbers(out, cubes.get(i));
			}
			out.append("],\"children\":{");
			boolean first = true;
			for (Map.Entry<String, Part> child : children.entrySet()) {
				if (!first) {
					out.append(',');
				}
				first = false;
				ModelExtractor.string(out, child.getKey());
				out.append(':');
				child.getValue().write(out);
			}
			out.append("}}");
		}
	}

	private static void numbers(StringBuilder out, float[] values) {
		out.append('[');
		for (int i = 0; i < values.length; i++) {
			if (i > 0) {
				out.append(',');
			}
			number(out, values[i]);
		}
		out.append(']');
	}

	private static void number(StringBuilder out, float value) {
		if (!Float.isFinite(value)) {
			out.append('0');
		} else if (value == Math.rint(value) && Math.abs(value) < 1e7) {
			out.append((long) value);
		} else {
			out.append(Math.round(value * 10000.0) / 10000.0);
		}
	}
}
