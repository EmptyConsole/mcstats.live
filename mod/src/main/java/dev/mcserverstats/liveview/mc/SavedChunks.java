package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;

/**
 * Whether a chunk has already been made and saved, read from the world's region files. A home page demo (hub.Demo) may
 * only load chunks that exist: asking the game for one that doesn't would generate it, which changes the world.
 *
 * <p>The answers are worked out on a worker, one chunk at a time, and only the start of the chunk's data is read (as
 * far as its {@code Status}). Anything unexpected (a file being written, a format this doesn't know, a chunk from
 * before 1.18) counts as "not there", so the demo shows nothing rather than risk making something.
 */
public final class SavedChunks {
	/** What {@link #check} answers. */
	public enum Saved {
		YES, NO, NOT_YET_KNOWN
	}

	/** A chunk that isn't there may be made by a player later: it is looked up again after this long. */
	private static final long RECHECK_MS = 60_000;
	private static final int MAX_KNOWN = 200_000;

	private final Path folder;
	private final Object lock = new Object();
	private final Set<Long> yes = new HashSet<>();
	private final Map<Long, Long> no = new HashMap<>();
	private final Set<Long> asked = new HashSet<>();
	private final ArrayDeque<Long> queue = new ArrayDeque<>();
	private boolean working;

	/** @param folder the dimension's {@code region} folder */
	public SavedChunks(Path folder) {
		this.folder = folder;
	}

	/** Never waits: a chunk not looked up yet is queued, and known a moment later. */
	public Saved check(int cx, int cz) {
		long key = key(cx, cz);
		synchronized (lock) {
			if (yes.contains(key)) {
				return Saved.YES;
			}
			Long at = no.get(key);
			if (at != null && System.currentTimeMillis() - at < RECHECK_MS) {
				return Saved.NO;
			}
			if (asked.add(key)) {
				queue.addLast(key);
				if (!working) {
					working = true;
					dev.mcserverstats.compat.Compat.startThread("mcstats-liveview-saved-chunks", this::work);
				}
			}
			// one being looked up again is still "no" until the answer changes
			return at != null ? Saved.NO : Saved.NOT_YET_KNOWN;
		}
	}

	private void work() {
		while (true) {
			long key;
			synchronized (lock) {
				Long next = queue.pollFirst();
				if (next == null) {
					working = false;
					return;
				}
				key = next;
			}
			boolean there = false;
			try {
				there = full(folder, (int) (key >> 32), (int) key);
			} catch (Throwable thrown) {
				LogOnce.info("saved-chunks", "Liveview couldn't read a saved chunk, so the demo leaves it out (" + thrown.getClass().getSimpleName() + ")");
			}
			synchronized (lock) {
				asked.remove(key);
				if (yes.size() + no.size() > MAX_KNOWN) {
					yes.clear();
					no.clear();
				}
				if (there) {
					yes.add(key);
					no.remove(key);
				} else {
					no.put(key, System.currentTimeMillis());
				}
			}
		}
	}

	private static long key(int cx, int cz) {
		return ((long) cx << 32) | (cz & 0xffffffffL);
	}

	/** Reads the region file: is this chunk saved, and finished ({@code Status} is {@code full})? */
	static boolean full(Path folder, int cx, int cz) throws IOException {
		Path file = folder.resolve("r." + (cx >> 5) + "." + (cz >> 5) + ".mca");
		try (FileChannel channel = FileChannel.open(file, StandardOpenOption.READ)) {
			ByteBuffer head = read(channel, ((cx & 31) + (cz & 31) * 32) * 4L, 4);
			if (head == null) {
				return false;
			}
			int entry = head.getInt(0);
			int sector = entry >>> 8, sectors = entry & 0xff;
			if (sector < 2 || sectors == 0) {
				return false;
			}
			ByteBuffer start = read(channel, sector * 4096L, 5);
			if (start == null) {
				return false;
			}
			int length = start.getInt(0) - 1, kind = start.get(4) & 0xff;
			InputStream raw;
			if ((kind & 128) != 0) {
				// too big for the region file: the chunk is in a file of its own
				raw = Files.newInputStream(folder.resolve("c." + cx + "." + cz + ".mcc"));
			} else {
				if (length <= 0 || length > sectors * 4096) {
					return false;
				}
				ByteBuffer data = read(channel, sector * 4096L + 5, length);
				if (data == null) {
					return false;
				}
				raw = new ByteArrayInputStream(data.array());
			}
			try (raw) {
				InputStream plain = switch (kind & 127) {
					case 1 -> new GZIPInputStream(raw);
					case 2 -> new InflaterInputStream(raw);
					case 3 -> raw;
					default -> null; // LZ4 needs a library this doesn't carry
				};
				return plain != null && finished(new DataInputStream(new BufferedInputStream(plain, 8192)));
			}
		} catch (NoSuchFileException none) {
			return false;
		}
	}

	private static ByteBuffer read(FileChannel channel, long at, int length) throws IOException {
		ByteBuffer out = ByteBuffer.allocate(length);
		while (out.hasRemaining()) {
			int n = channel.read(out, at + out.position());
			if (n < 0) {
				return null;
			}
		}
		return out;
	}

	/** The chunk's root compound, read as far as its {@code Status}. */
	private static boolean finished(DataInputStream in) throws IOException {
		if (in.readUnsignedByte() != 10) {
			return false;
		}
		in.skipNBytes(in.readUnsignedShort());
		while (true) {
			int type = in.readUnsignedByte();
			if (type == 0) {
				return false;
			}
			String name = in.readUTF();
			if (type == 8 && name.equals("Status")) {
				String status = in.readUTF();
				return status.equals("minecraft:full") || status.equals("full");
			}
			skip(in, type, 0);
		}
	}

	private static void skip(DataInputStream in, int type, int depth) throws IOException {
		if (depth > 512) {
			throw new IOException("nested too deeply");
		}
		switch (type) {
			case 1 -> in.skipNBytes(1);
			case 2 -> in.skipNBytes(2);
			case 3, 5 -> in.skipNBytes(4);
			case 4, 6 -> in.skipNBytes(8);
			case 7 -> in.skipNBytes(in.readInt());
			case 8 -> in.skipNBytes(in.readUnsignedShort());
			case 9 -> {
				int of = in.readUnsignedByte(), n = in.readInt();
				for (int i = 0; i < n; i++) {
					skip(in, of, depth + 1);
				}
			}
			case 10 -> {
				while (true) {
					int child = in.readUnsignedByte();
					if (child == 0) {
						return;
					}
					in.skipNBytes(in.readUnsignedShort());
					skip(in, child, depth + 1);
				}
			}
			case 11 -> in.skipNBytes(4L * in.readInt());
			case 12 -> in.skipNBytes(8L * in.readInt());
			default -> throw new IOException("unknown tag " + type);
		}
	}
}
