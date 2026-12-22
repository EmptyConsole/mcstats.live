package dev.mcserverstats.rewind;

import dev.mcserverstats.liveview.hub.Messages;
import it.unimi.dsi.fastutil.ints.Int2ObjectOpenHashMap;
import java.util.IdentityHashMap;
import java.util.Map;

/**
 * Writes where everyone was, tick by tick, as small as it can: a recording's frames of kind 2.
 *
 * <pre>
 *   moments, one after another: varint ms since the one before (the first: since the frame's own time), varint rows, then each row:
 *     varint actor, u8 what follows (1 x, 2 y, 4 z, 8 yaw, 16 pitch, 32 head, 64 motion, 128 gone, with nothing else)
 *     x, y, z      zigzag varint, thousandths of a block, added to the actor's last
 *     yaw, pitch, head   zigzag varint, hundredths of a degree, the same
 *     motion       varint, exclusive-or'd with the actor's last (liveview.mc.Looks.bits)
 * </pre>
 *
 * Actors are numbered as they turn up, and named in a JSON message before the frame that first has them:
 * {@code {"type":"actors","a":[[n,"p",uuid,name],[n,"e",entity id,type,width,height]]}}.
 *
 * <p>One thread at a time: the recording's worker. A standing player costs one map lookup and writes nothing.
 */
final class PoseWriter {
	private static final class Actor {
		private final int n;
		private int x, y, z, yaw, pitch, head, bits;
		private long seen;
		private boolean here;

		private Actor(int n) {
			this.n = n;
		}
	}

	private final int ox;
	private final int oy;
	private final int oz;
	private final Map<Object, Actor> players = new IdentityHashMap<>();
	private final Int2ObjectOpenHashMap<Actor> entities = new Int2ObjectOpenHashMap<>();
	private int next;
	private StringBuilder names;

	private byte[] out = new byte[1024];
	private int size;
	/** The moment being written: its rows go here until it's known how many there are. */
	private byte[] rows = new byte[512];
	private int rowsSize;
	private int rowCount;
	private long at;
	private long from = Long.MIN_VALUE;
	private long last;

	PoseWriter(int[] origin) {
		ox = origin[0];
		oy = origin[1];
		oz = origin[2];
	}

	/** Begins a moment. */
	void moment(long ms) {
		at = ms;
		rowsSize = 0;
		rowCount = 0;
	}

	/** @param who the tape's own object for the player, the same one each time */
	void player(Object who, String uuid, String name, double x, double y, double z, float yaw, float pitch, float head, int bits) {
		Actor actor = players.get(who);
		if (actor == null) {
			players.put(who, actor = new Actor(next++));
			StringBuilder add = names().append('[').append(actor.n).append(",\"p\",");
			Messages.appendString(add, uuid);
			add.append(',');
			Messages.appendString(add, name);
			add.append(']');
		}
		row(actor, (int) Math.round((x - ox) * 1000), (int) Math.round((y - oy) * 1000), (int) Math.round((z - oz) * 1000),
				Math.round(yaw * 100), Math.round(pitch * 100), Math.round(head * 100), bits);
	}

	/** x, y and z in 64ths of a block, as the tape has them. */
	void entity(int id, String type, float width, float height, int x, int y, int z, float yaw, float pitch, float head) {
		Actor actor = entities.get(id);
		if (actor == null) {
			entities.put(id, actor = new Actor(next++));
			StringBuilder add = names().append('[').append(actor.n).append(",\"e\",").append(id).append(',');
			Messages.appendString(add, type);
			add.append(',').append(Math.round(width * 100) / 100.0).append(',').append(Math.round(height * 100) / 100.0).append(']');
		}
		row(actor, (int) ((x - ox * 64L) * 1000 / 64), (int) ((y - oy * 64L) * 1000 / 64), (int) ((z - oz * 64L) * 1000 / 64),
				Math.round(yaw * 100), Math.round(pitch * 100), Math.round(head * 100), 0);
	}

	private StringBuilder names() {
		if (names == null) {
			return names = new StringBuilder("{\"type\":\"actors\",\"a\":[");
		}
		return names.append(',');
	}

	private void row(Actor actor, int x, int y, int z, int yaw, int pitch, int head, int bits) {
		actor.seen = at;
		boolean back = !actor.here;
		actor.here = true;
		int mask = (x != actor.x ? 1 : 0) | (y != actor.y ? 2 : 0) | (z != actor.z ? 4 : 0) | (yaw != actor.yaw ? 8 : 0) | (pitch != actor.pitch ? 16 : 0)
				| (head != actor.head ? 32 : 0) | (bits != actor.bits ? 64 : 0);
		if (mask == 0 && !back) {
			return; // just as it was
		}
		room();
		rows(actor.n);
		rows[rowsSize++] = (byte) mask;
		if ((mask & 1) != 0) {
			rows(zigzag(x - actor.x));
		}
		if ((mask & 2) != 0) {
			rows(zigzag(y - actor.y));
		}
		if ((mask & 4) != 0) {
			rows(zigzag(z - actor.z));
		}
		if ((mask & 8) != 0) {
			rows(zigzag(yaw - actor.yaw));
		}
		if ((mask & 16) != 0) {
			rows(zigzag(pitch - actor.pitch));
		}
		if ((mask & 32) != 0) {
			rows(zigzag(head - actor.head));
		}
		if ((mask & 64) != 0) {
			rows(bits ^ actor.bits);
		}
		actor.x = x;
		actor.y = y;
		actor.z = z;
		actor.yaw = yaw;
		actor.pitch = pitch;
		actor.head = head;
		actor.bits = bits;
		rowCount++;
	}

	/** Ends the moment. Players not in it have gone out of the picture. */
	void done() {
		for (Actor actor : players.values()) {
			if (actor.here && actor.seen < at) {
				actor.here = false;
				room();
				rows(actor.n);
				rows[rowsSize++] = (byte) 128;
				rowCount++;
			}
		}
		if (rowCount == 0) {
			return;
		}
		if (from == Long.MIN_VALUE) {
			from = last = at;
		}
		if (out.length - size < rowsSize + 16) {
			out = java.util.Arrays.copyOf(out, Math.max(out.length * 2, size + rowsSize + 16));
		}
		varint((int) (at - last));
		varint(rowCount);
		System.arraycopy(rows, 0, out, size, rowsSize);
		size += rowsSize;
		last = at;
	}

	/** Who turned up since this was last asked, as a message to go before {@link #take}; or null. */
	String takeNames() {
		if (names == null) {
			return null;
		}
		String json = names.append("]}").toString();
		names = null;
		return json;
	}

	long from() {
		return from;
	}

	/** Everything written since this was last asked; null when nothing moved. Its time is {@link #from}, asked first. */
	byte[] take() {
		if (size == 0) {
			return null;
		}
		byte[] bytes = java.util.Arrays.copyOf(out, size);
		size = 0;
		from = Long.MIN_VALUE;
		return bytes;
	}

	private void room() {
		if (rows.length - rowsSize < 48) { // the most one row takes
			rows = java.util.Arrays.copyOf(rows, rows.length * 2);
		}
	}

	private static int zigzag(int value) {
		return value << 1 ^ value >> 31;
	}

	private void rows(int value) {
		while ((value & ~0x7F) != 0) {
			rows[rowsSize++] = (byte) (value & 0x7F | 0x80);
			value >>>= 7;
		}
		rows[rowsSize++] = (byte) value;
	}

	private void varint(int value) {
		while ((value & ~0x7F) != 0) {
			out[size++] = (byte) (value & 0x7F | 0x80);
			value >>>= 7;
		}
		out[size++] = (byte) value;
	}
}
