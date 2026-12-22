package dev.mcserverstats.rewind;

import dev.mcserverstats.liveview.LiveviewRuntime;
import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.hub.Demo;
import dev.mcserverstats.liveview.hub.Messages;
import dev.mcserverstats.liveview.hub.Outbound;
import dev.mcserverstats.liveview.hub.PlayerHub;
import dev.mcserverstats.liveview.mc.ContainerSampler;
import dev.mcserverstats.liveview.mc.Ids;
import dev.mcserverstats.liveview.snapshot.ActionEvent;
import dev.mcserverstats.liveview.snapshot.ContainerView;
import dev.mcserverstats.liveview.snapshot.InventorySample;
import dev.mcserverstats.liveview.snapshot.PlayerSample;
import dev.mcserverstats.liveview.snapshot.SectionId;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.Deflater;
import net.minecraft.core.BlockPos;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.Container;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.chunk.LevelChunk;

/**
 * One rewind being made: a player and everything around them, from some seconds before they were flagged to some after.
 *
 * <p>From the flag on it's a viewer of Liveview's own hub, whose camera is the player ({@link Demo.Terrain#RECORD}): the world,
 * mobs, particles, who did what and what they look like come in as they would to a page, and are written down instead of
 * sent. On top of that: where everyone was, every tick ({@link PoseWriter}, off the tape, which is also where the seconds
 * before the flag come from), and, read on the server's own thread a little each tick, the inventories of the player and
 * those beside them and what's in every chest around, so they can all be opened when it's watched.
 *
 * <p>The server's thread only ever reads the game and hands things over. All of the writing is one queue ({@link #add},
 * {@link #later}) that a worker empties, in order, the seconds before the flag first: with a minute of them and a crowd
 * around, that used to stop the game for a quarter of a second (2.26.7).
 *
 * <p>It goes to the dashboard in parts of about a megabyte as it's made, so a long one needs no more memory than a short
 * one. A part is a zlib stream of records: u8 kind, i32 ms from the flag (before it: negative), u32 length, payload. Kinds:
 * 0 a JSON message of Liveview's protocol, 1 a terrain section (not zipped by itself), 2 where everyone was (PoseWriter).
 */
final class Recording implements Outbound {
	private static final int PART_BYTES = 900 * 1024;
	/** From the player, how far inventories and chests are looked into. */
	private static final double INVENTORY_BLOCKS = 32;
	private static final int INVENTORIES = 10;
	private static final int CONTAINER_BLOCKS = 24;
	private static final int CONTAINERS = 128;
	/** After the last moment, how long the world around may still be coming. The first ever has the textures to wait for too. */
	private static final long LINGER_MS = 15_000;
	private static final long LINGER_FIRST_MS = 60_000;
	/** And how long there is for chests that haven't been looked into yet: on a slow server that takes a while. */
	private static final long LINGER_UNREAD_MS = 30_000;
	/** It's all there once nothing new has come for this long. (Sections go on changing, which is of no interest any more.) */
	private static final long SETTLED_MS = 1_500;
	private static final Pattern ASSET = Pattern.compile("[0-9a-f]{64}\\.(?:png|json)");

	/** Where the finished parts go. */
	interface Sink {
		void part(Recording recording, int n, byte[] bytes);

		/** Everything has been handed over. */
		void finished(Recording recording);
	}

	final String id;
	final UUID player;
	final String name;
	/** The flag; every time in the recording is from it. */
	final long flagAt;
	final long startAt;
	/** When it stops. Moved on by another flag, up to {@link #latest}. */
	private long endAt;
	private final long latest;
	/** Made by staff for minutes, rather than by a flag. */
	final boolean manual;
	final Demo demo;
	private final Tape tape;
	private final Tape.Track track;
	private final LiveviewRuntime runtime;
	private final PlayerHub hub;
	private final ExecutorService work;
	private final Sink sink;
	private final long maxBytes;

	/** The worker's ({@link #drain}). */
	private final PoseWriter poses;
	/** Server thread. */
	private long taped;
	private int tick;
	/** It has come to its end, and only the last of the world around is still wanted. Workers look at it too. */
	private volatile boolean over;
	private long overAt;
	private double cameraX = Double.NaN, cameraY, cameraZ;
	private String cameraDimension;
	private final Contents contents;
	/** Which version of each player's inventory was written last. */
	private final Map<UUID, Integer> wrote = new HashMap<>();
	/** Someone beside the player whose inventory there wasn't time for all of. */
	private ServerPlayer reading;
	private final List<Box> boxes = new ArrayList<>();
	private int boxAt;
	private double boxesX = Double.NaN, boxesZ;
	private String boxesDimension;
	private ServerLevel boxesLevel;

	/** The parts of the world there are so far, and when the last new one came. */
	private final Set<SectionId> sections = java.util.concurrent.ConcurrentHashMap.newKeySet();
	private volatile long newest;

	/** Any thread, holding {@link #lock}. */
	private final Object lock = new Object();
	private List<Item> pending = new ArrayList<>();
	private boolean draining;
	private boolean open = true;
	private boolean finishing;

	/** The one task at a time that writes ({@link #drain}). */
	private final Deflater deflater = new Deflater(6);
	private ByteArrayOutputStream part = new ByteArrayOutputStream(64 * 1024);
	private final byte[] buffer = new byte[32 * 1024];
	private int parts;
	private volatile long written;
	private final Set<String> assets = new TreeSet<>();
	private volatile String failed;
	private final CountDownLatch done = new CountDownLatch(1);

	/** Something to write; or, with {@code make}, something that takes some working out first, which then writes itself. */
	private record Item(int kind, long at, byte[] bytes, Runnable make) {
	}

	/** A chest or the like nearby, and which version of what's in it was written last. */
	private static final class Box {
		private final BlockPos pos;
		private final Contents.Chest chest;
		private int wrote;
		/** Its chunk isn't loaded any more, so there's nothing to wait for. */
		private boolean away;

		private Box(BlockPos pos, Contents.Chest chest) {
			this.pos = pos;
			this.chest = chest;
		}

		private boolean read() {
			return wrote > 0 || away;
		}
	}

	Recording(String id, Tape tape, Tape.Track track, ServerPlayer about, long flagAt, long startAt, long endAt, long latest, boolean manual,
			LiveviewRuntime runtime, PlayerHub hub, ExecutorService work, Sink sink, long maxBytes, Contents contents) {
		this.id = id;
		this.tape = tape;
		this.track = track;
		this.player = track.uuid;
		this.name = track.name;
		this.flagAt = flagAt;
		this.startAt = startAt;
		this.endAt = endAt;
		this.latest = latest;
		this.manual = manual;
		this.runtime = runtime;
		this.hub = hub;
		this.work = work;
		this.sink = sink;
		this.maxBytes = maxBytes;
		this.contents = contents;
		this.demo = new Demo(Ids.dimension(about.level()), about.getX(), about.getY(), about.getZ(), Demo.MAX_RADIUS, Demo.Terrain.RECORD);
		this.poses = new PoseWriter(demo.origin());
	}

	/** Server thread, once: what the tape has of the time before, and from here on a camera on the player. */
	void begin(ServerPlayer about) {
		past(about);
		runtime.ensureAssets();
		hub.attach(this, demo);
		hub.about(this, player);
		camera(about);
	}

	/**
	 * Who was there and what they had on, did and said since {@link #startAt}, and where they all were. The tape gives what it
	 * has at once; making something of it is the worker's.
	 */
	private void past(ServerPlayer about) {
		taped = tape.next();
		List<Tape.Moment> moments = tape.take(0, startAt, true);
		Map<Tape.Track, List<Tape.Seen>> worn = tape.looks();
		List<ActionEvent> actions = tape.actions();
		double x = about.getX(), z = about.getZ();
		later(() -> {
			List<PlayerSample> first = new ArrayList<>();
			for (Tape.Track one : Tape.company(moments, track)) {
				List<Tape.Seen> looks = Tape.since(worn.get(one), startAt);
				if (looks.isEmpty()) {
					continue;
				}
				PlayerSample sample = PlayerSample.pose(one.uuid, one.name, demo.dimension(), 0, 0, 0, 0, 0).withLook(looks.get(0).look());
				first.add(sample);
				for (int i = 1; i < looks.size(); i++) {
					PlayerSample next = sample.withLook(looks.get(i).look());
					write(looks.get(i).at(), Messages.deltas(List.of(sample), List.of(next)));
					sample = next;
				}
			}
			write(startAt, Messages.players(first));
			for (ActionEvent event : Tape.near(actions, startAt, demo.dimension(), x, z, Tape.PLAYER_BLOCKS)) {
				write(event.time(), Messages.action(demo.action(event, event.x() != null)));
			}
			Tape.write(moments, poses, track, true);
			writePoses();
		});
	}

	/** Where everyone has been since this was last asked. */
	private void poses() {
		List<Tape.Moment> moments = tape.take(taped, startAt, false);
		taped = tape.next();
		if (!moments.isEmpty()) {
			later(() -> {
				Tape.write(moments, poses, track, false);
				writePoses();
			});
		}
	}

	/**
	 * Server thread, every tick. Returns whether it's done and can be forgotten.
	 *
	 * @param until when it has had its share of the tick: what it hasn't looked into by then waits for the next
	 */
	boolean tick(MinecraftServer server, long now, long until) {
		tick++;
		ServerPlayer about = server.getPlayerList().getPlayer(player);
		if (!over && (now >= endAt || about == null || failed != null || written > maxBytes)) {
			over = true;
			overAt = now;
			endAt = Math.min(endAt, now);
			poses();
		}
		if (over) {
			// the last of the world may still be on its way: it was there all along, so it counts for the whole of it
			boolean first = !hub.atlasReady(), all = !first && now - Math.max(newest, overAt) > SETTLED_MS || hub.demoPending(this) == 0 && now - overAt > SETTLED_MS;
			boolean unread = unread();
			if (all && !unread || failed != null || now - overAt > (first ? LINGER_FIRST_MS : unread ? LINGER_UNREAD_MS : LINGER_MS)) {
				finish();
				return true;
			}
			look(server, track.player, endAt, false, until); // the chests there wasn't time for
			return false;
		}
		if (tick % 5 == 0 || !Ids.dimension(about.level()).equals(cameraDimension)) {
			camera(about);
		}
		if (tick % 10 == 0) {
			poses();
		}
		if (tick % 40 == 1) {
			json(now, runtime.demoStatus(this));
		}
		look(server, about, now, true, until);
		return false;
	}

	/** Whether there's a chest around that there hasn't been time for yet. */
	private boolean unread() {
		for (Box box : boxes) {
			if (!box.read()) {
				return true;
			}
		}
		return false;
	}

	/** Another flag while it's going: it goes on for as long after that one, as far as the server's plan lets it. */
	void extend(long until) {
		if (!over && !manual) {
			endAt = Math.max(endAt, Math.min(until, latest));
		}
	}

	/** Staff want it to stop now. What there is of it is kept. */
	void stop(long now) {
		endAt = Math.min(endAt, now);
	}

	boolean over() {
		return over;
	}

	long endAt() {
		return endAt;
	}

	private void camera(ServerPlayer about) {
		double x = about.getX(), y = about.getEyeY(), z = about.getZ();
		String dimension = Ids.dimension(about.level());
		if (dimension.equals(cameraDimension) && Math.abs(x - cameraX) < 1 && Math.abs(y - cameraY) < 1 && Math.abs(z - cameraZ) < 1) {
			return;
		}
		cameraX = x;
		cameraY = y;
		cameraZ = z;
		cameraDimension = dimension;
		hub.camera(this, dimension, x, y, z);
	}

	/** The worker. */
	private void writePoses() {
		String names = poses.takeNames();
		long at = poses.from();
		if (names != null) {
			write(Math.max(startAt, at), names);
		}
		byte[] bytes = poses.take();
		if (bytes != null) {
			write(2, at, bytes);
		}
	}

	/* ---------- inventories and chests: a little each tick, and again only when something in them has changed ---------- */

	/** @param going false once it's over: then only what hasn't been looked into yet is */
	private void look(MinecraftServer server, ServerPlayer about, long now, boolean going, long until) {
		try {
			boolean unread = !wrote.containsKey(player); // (someone kicked at once is still looked through)
			if (unread || going && tick % 4 == 1) {
				inventory(about, now, until);
			}
			if (going && (tick % 4 == 3 || reading != null)) {
				ServerPlayer next = reading;
				if (next == null) {
					List<ServerPlayer> near = beside(server, about);
					next = near.isEmpty() ? null : near.get(tick / 4 % near.size());
				}
				reading = next != null && !next.isRemoved() && inventory(next, now, until) ? next : null;
			}
			ServerLevel level = dev.mcserverstats.compat.Compat.level(about);
			String dimension = Ids.dimension(level);
			// (once it's over, the ones to finish are those around where it ended, wherever the player has gone since)
			if (boxesDimension == null || going && (!dimension.equals(boxesDimension) || Math.abs(about.getX() - boxesX) > 12 || Math.abs(about.getZ() - boxesZ) > 12 || tick % 200 == 0)) {
				find(level, dimension, about);
			}
			// every one is looked into once, nearest first; after that they take turns, to see whether anything has changed
			for (int n = 0; n < boxes.size() && n < 16 && System.nanoTime() < until; n++) {
				Box box = boxes.get(boxAt % boxes.size());
				if ((going || !box.read()) && container(box, now, until)) {
					break; // the rest of this one in the next tick
				}
				boxAt++;
			}
		} catch (Throwable thrown) {
			LogOnce.warn("rewind-look", "A rewind could not look into a chest or an inventory", thrown);
		}
	}

	private List<ServerPlayer> beside(MinecraftServer server, ServerPlayer about) {
		List<ServerPlayer> near = new ArrayList<>();
		for (ServerPlayer other : server.getPlayerList().getPlayers()) {
			if (other != about && other.level() == about.level() && other.distanceToSqr(about) <= INVENTORY_BLOCKS * INVENTORY_BLOCKS && near.size() < INVENTORIES) {
				near.add(other);
			}
		}
		return near;
	}

	/** Returns whether there's more of it to read than there was time for. */
	private boolean inventory(ServerPlayer who, long now, long until) {
		Contents.Pockets held = contents.inventory(who, until);
		int version = held.version;
		if (version > 0 && !Integer.valueOf(version).equals(wrote.put(who.getUUID(), version))) {
			InventorySample sample = held.last;
			later(() -> write(now, Messages.inventory(sample)));
		}
		return held.more;
	}

	/** Which chests and the like there are around: the ones still to be read first, by how near they are. Those known already stay as they were. */
	private void find(ServerLevel level, String dimension, ServerPlayer about) {
		boxesX = about.getX();
		boxesZ = about.getZ();
		if (!dimension.equals(boxesDimension)) {
			boxes.clear();
			boxesDimension = dimension;
			boxesLevel = level;
		}
		BlockPos middle = about.blockPosition();
		Map<BlockPos, Box> had = new HashMap<>();
		for (Box box : boxes) {
			had.put(box.pos, box);
		}
		List<Box> found = new ArrayList<>();
		int cx = middle.getX() >> 4, cz = middle.getZ() >> 4;
		for (int dx = -2; dx <= 2; dx++) {
			for (int dz = -2; dz <= 2; dz++) {
				LevelChunk chunk = level.getChunkSource().getChunkNow(cx + dx, cz + dz);
				if (chunk == null) {
					continue;
				}
				for (Map.Entry<BlockPos, BlockEntity> entry : chunk.getBlockEntities().entrySet()) {
					if (entry.getValue() instanceof Container && entry.getKey().distSqr(middle) <= CONTAINER_BLOCKS * CONTAINER_BLOCKS) {
						BlockPos pos = entry.getKey().immutable();
						found.add(had.containsKey(pos) ? had.get(pos) : new Box(pos, contents.chest(dimension, pos)));
					}
				}
			}
		}
		found.sort(java.util.Comparator.comparing(Box::read).thenComparingDouble(box -> box.pos.distSqr(middle)));
		// the ones they've gone past before there was time for them come after those; a player on the move passes a lot of them
		List<Box> passed = new ArrayList<>();
		for (Box box : boxes) {
			if (!box.read() && !found.contains(box) && passed.size() < CONTAINERS) {
				passed.add(box);
			}
		}
		int unread = 0;
		while (unread < found.size() && !found.get(unread).read()) {
			unread++;
		}
		boxes.clear();
		boxes.addAll(found.size() > CONTAINERS ? found.subList(0, CONTAINERS) : found);
		boxes.addAll(Math.min(unread, boxes.size()), passed);
		boxAt = 0;
	}

	/** Returns whether there's more in it to read than there was time for. */
	private boolean container(Box box, long now, long until) {
		box.away = !boxesLevel.isLoaded(box.pos);
		if (box.away) {
			return false;
		}
		boolean more = contents.look(box.chest, boxesLevel, boxesDimension, box.pos, until);
		if (box.chest.version != box.wrote) {
			box.wrote = box.chest.version;
			ContainerView view = box.chest.last;
			later(() -> write(now, Messages.container(demo.container(view))));
		}
		return more;
	}

	/* ---------- what Liveview's hub sends, written down ---------- */

	@Override
	public boolean enqueue(String json, boolean droppable) {
		// (which sections are in view, and the greeting: a page works those out from what's in the recording)
		if (over && !json.startsWith("{\"type\":\"a") || json.startsWith("{\"type\":\"action\"") && over) {
			return true; // nobody's any more: only the textures, if they've only just been packed
		}
		if (!json.startsWith("{\"type\":\"window\"") && !json.startsWith("{\"type\":\"hello\"")) {
			json(Math.max(flagAt, tape.clock()), json);
		}
		return true;
	}

	@Override
	public boolean enqueueSection(byte[] frame, SectionId section) {
		boolean fresh = sections.add(section);
		if (fresh) {
			newest = System.currentTimeMillis();
		}
		if ((fresh || !over) && written < maxBytes * 9 / 10) { // the end is kept for the people in it
			add(1, Math.max(flagAt, tape.clock()), frame);
		}
		return true;
	}

	private void json(long at, String json) {
		add(0, at, json.getBytes(StandardCharsets.UTF_8));
	}

	private void add(int kind, long at, byte[] bytes) {
		add(new Item(kind, at, bytes, null));
	}

	/** Has the worker do this when it comes to it, after everything handed over before; it writes with {@link #write}. */
	private void later(Runnable make) {
		add(new Item(0, 0, null, make));
	}

	private void add(Item item) {
		synchronized (lock) {
			if (!open) {
				return;
			}
			pending.add(item);
			if (draining) {
				return;
			}
			draining = true;
		}
		run();
	}

	private void run() {
		try {
			work.execute(this::drain);
		} catch (RuntimeException stopping) {
			synchronized (lock) {
				open = false;
				draining = false;
			}
		}
	}

	private void drain() {
		try {
			while (true) {
				List<Item> batch;
				boolean last;
				synchronized (lock) {
					batch = pending;
					last = finishing;
					if (batch.isEmpty() && !last) {
						draining = false;
						return;
					}
					pending = new ArrayList<>();
					if (batch.isEmpty()) {
						open = false;
					}
				}
				for (Item item : batch) {
					if (item.make == null) {
						write(item.kind, item.at, item.bytes);
						continue;
					}
					try {
						item.make.run();
					} catch (Exception thrown) {
						LogOnce.warn("rewind-write", "A rewind could not write down a part of what happened", thrown);
					}
				}
				if (batch.isEmpty()) {
					cut();
					deflater.end();
					sink.finished(this);
					done.countDown();
					return;
				}
			}
		} catch (Throwable thrown) {
			LogOnce.warn("rewind-encode", "A rewind could not be written", thrown);
			failed = "The server couldn’t write the recording.";
			synchronized (lock) {
				open = false;
			}
			deflater.end();
			sink.finished(this);
			done.countDown();
		}
	}

	/** The worker, as is all below. */
	private void write(long at, String json) {
		write(0, at, json.getBytes(StandardCharsets.UTF_8));
	}

	private void write(int kind, long when, byte[] bytes) {
		if (kind == 0) {
			// the textures and skins it names, which have to go along with it
			String text = new String(bytes, StandardCharsets.UTF_8);
			if (text.contains("/assets/")) {
				Matcher names = ASSET.matcher(text);
				while (names.find()) {
					assets.add(names.group());
				}
			}
		}
		int at = (int) (when - flagAt), length = bytes.length;
		byte[] head = {(byte) kind, (byte) (at >> 24), (byte) (at >> 16), (byte) (at >> 8), (byte) at,
				(byte) (length >> 24), (byte) (length >> 16), (byte) (length >> 8), (byte) length};
		deflate(head);
		deflate(bytes);
		if (part.size() >= PART_BYTES) {
			cut();
		}
	}

	private void deflate(byte[] bytes) {
		deflater.setInput(bytes);
		while (!deflater.needsInput()) {
			int n = deflater.deflate(buffer);
			part.write(buffer, 0, n);
			written += n;
		}
	}

	/** Ends the part being written and hands it over. */
	private void cut() {
		deflater.finish();
		while (!deflater.finished()) {
			int n = deflater.deflate(buffer);
			part.write(buffer, 0, n);
			written += n;
		}
		deflater.reset();
		sink.part(this, parts++, part.toByteArray());
		part = new ByteArrayOutputStream(64 * 1024);
	}

	private void finish() {
		hub.detach(this);
		synchronized (lock) {
			finishing = true;
			if (draining || !open) {
				return;
			}
			draining = true;
		}
		run();
	}

	/** Server thread: the server is stopping, or a newer mcstats is taking over. What there is of it is kept. */
	void abandon(long now) {
		if (!over) {
			endAt = Math.min(endAt, now);
			poses();
		}
		over = true;
		finish();
	}

	/** Waits up to this long for all of it to be written and handed on. */
	void await(long ms) throws InterruptedException {
		done.await(Math.max(0, ms), TimeUnit.MILLISECONDS);
	}

	/** Once it's finished: what it's drawn with, by name. */
	Set<String> assets() {
		return assets;
	}

	String failed() {
		return failed;
	}

	long bytes() {
		return written;
	}

	@Override
	public int pendingCount() {
		synchronized (lock) {
			return pending.size() / 8; // (a worker is never far behind; the hub only asks so as not to run ahead of a slow page)
		}
	}

	@Override
	public int pendingSections() {
		return 0;
	}

	@Override
	public void close() {
		finish();
	}
}
