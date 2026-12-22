package dev.mcserverstats.rewind;

import dev.mcserverstats.liveview.LiveviewRuntime;
import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.hub.Demo;
import dev.mcserverstats.liveview.hub.Messages;
import dev.mcserverstats.liveview.hub.Outbound;
import dev.mcserverstats.liveview.hub.PlayerHub;
import dev.mcserverstats.liveview.mc.ContainerSampler;
import dev.mcserverstats.liveview.mc.Ids;
import dev.mcserverstats.liveview.mc.InventorySampler;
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
import java.util.concurrent.ExecutorService;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.Deflater;
import net.minecraft.core.BlockPos;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.Container;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.chunk.LevelChunk;

/**
 * One rewind being made: a player and everything around them, from some seconds before they were flagged to some after.
 *
 * <p>From the flag on it's a viewer of Liveview's own hub, whose camera is the player ({@link Demo.Terrain#RECORD}): the world,
 * mobs, particles, who did what and what they look like come in as they would to a page, and are written down instead of
 * sent. On top of that, from the server's own thread and a little each tick: where everyone was, every tick ({@link
 * PoseWriter}, off the tape, which is also where the seconds before the flag come from), the inventories of the player and
 * those beside them, and what's in every chest around, so they can all be opened when it's watched.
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
	/** What looking into them may take of one tick. */
	private static final long LOOK_NANOS = 400_000;
	/** After the last moment, how long the world around may still be coming. The first ever has the textures to wait for too. */
	private static final long LINGER_MS = 15_000;
	private static final long LINGER_FIRST_MS = 60_000;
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

	/** Server thread. */
	private final PoseWriter poses;
	private long taped;
	private int tick;
	/** It has come to its end, and only the last of the world around is still wanted. Workers look at it too. */
	private volatile boolean over;
	private long overAt;
	private double cameraX = Double.NaN, cameraY, cameraZ;
	private String cameraDimension;
	private final Map<UUID, Integer> inventories = new HashMap<>();
	private final List<Box> boxes = new ArrayList<>();
	private int boxAt;
	private double boxesX = Double.NaN, boxesZ;
	private String boxesDimension;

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

	private record Item(int kind, long at, byte[] bytes) {
	}

	/** A chest or the like nearby, and what was in it when last looked at. */
	private static final class Box {
		private final BlockPos pos;
		private int print;
		private boolean read;

		private Box(BlockPos pos) {
			this.pos = pos;
		}
	}

	Recording(String id, Tape tape, Tape.Track track, ServerPlayer about, long flagAt, long startAt, long endAt, long latest, boolean manual,
			LiveviewRuntime runtime, PlayerHub hub, ExecutorService work, Sink sink, long maxBytes) {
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
		this.demo = new Demo(Ids.dimension(about.level()), about.getX(), about.getY(), about.getZ(), Demo.MAX_RADIUS, Demo.Terrain.RECORD);
		this.poses = new PoseWriter(demo.origin());
	}

	/** Server thread, once: what the tape has of the time before, and from here on a camera on the player. */
	void begin(MinecraftServer server, ServerPlayer about) {
		past(server, about);
		runtime.ensureAssets();
		hub.attach(this, demo);
		hub.about(this, player);
		camera(about);
	}

	/** Who was there and what they had on, did and said since {@link #startAt}, and where they all were. */
	private void past(MinecraftServer server, ServerPlayer about) {
		taped = tape.next();
		if (startAt >= flagAt) {
			taped = Math.max(0, taped - 1); // the tick of the flag itself
		}
		List<PlayerSample> first = new ArrayList<>();
		List<Tape.Track> company = tape.company(track, startAt);
		for (Tape.Track one : company) {
			List<Tape.Seen> looks = tape.looks(one, startAt);
			if (looks.isEmpty()) {
				continue;
			}
			PlayerSample sample = PlayerSample.pose(one.uuid, one.name, demo.dimension(), 0, 0, 0, 0, 0).withLook(looks.get(0).look());
			first.add(sample);
			for (int i = 1; i < looks.size(); i++) {
				PlayerSample next = sample.withLook(looks.get(i).look());
				json(looks.get(i).at(), Messages.deltas(List.of(sample), List.of(next)));
				sample = next;
			}
		}
		json(startAt, Messages.players(first));
		for (ActionEvent event : tape.actions(startAt, demo.dimension(), about.getX(), about.getZ(), Tape.PLAYER_BLOCKS)) {
			json(event.time(), Messages.action(demo.action(event, event.x() != null)));
		}
		tape.write(poses, track, 0, startAt, true);
		flushPoses();
	}

	/** Server thread, every tick. Returns whether it's done and can be forgotten. */
	boolean tick(MinecraftServer server, long now) {
		tick++;
		ServerPlayer about = server.getPlayerList().getPlayer(player);
		if (!over && (now >= endAt || about == null || failed != null || written > maxBytes)) {
			over = true;
			overAt = now;
			endAt = Math.min(endAt, now);
			taped = tape.write(poses, track, taped, startAt, false);
			flushPoses();
		}
		if (over) {
			// the last of the world may still be on its way: it was there all along, so it counts for the whole of it
			boolean first = !hub.atlasReady(), all = !first && now - Math.max(newest, overAt) > SETTLED_MS || hub.demoPending(this) == 0 && now - overAt > SETTLED_MS;
			if (all || failed != null || now - overAt > (first ? LINGER_FIRST_MS : LINGER_MS)) {
				finish();
				return true;
			}
			look(server, track.player, endAt, false); // the chests there wasn't time for
			return false;
		}
		if (tick % 5 == 0 || !Ids.dimension(about.level()).equals(cameraDimension)) {
			camera(about);
		}
		if (tick % 10 == 0) {
			taped = tape.write(poses, track, taped, startAt, false);
			flushPoses();
		}
		if (tick % 40 == 1) {
			json(now, runtime.demoStatus(this));
		}
		look(server, about, now, true);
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

	private void flushPoses() {
		String names = poses.takeNames();
		long at = poses.from();
		if (names != null) {
			json(Math.max(startAt, at), names);
		}
		byte[] bytes = poses.take();
		if (bytes != null) {
			add(2, at, bytes);
		}
	}

	/* ---------- inventories and chests: a little each tick, and again only when something in them has changed ---------- */

	/** @param going false once it's over: then only what hasn't been looked into yet is */
	private void look(MinecraftServer server, ServerPlayer about, long now, boolean going) {
		long until = System.nanoTime() + LOOK_NANOS;
		try {
			inventory(server, about, now, going && tick % 4 == 1);
			if (going && tick % 4 == 3) {
				List<ServerPlayer> near = beside(server, about);
				if (!near.isEmpty()) {
					inventory(server, near.get(tick / 4 % near.size()), now, true);
				}
			}
			ServerLevel level = dev.mcserverstats.compat.Compat.level(about);
			String dimension = Ids.dimension(level);
			if (!dimension.equals(boxesDimension) || Math.abs(about.getX() - boxesX) > 12 || Math.abs(about.getZ() - boxesZ) > 12 || going && tick % 200 == 0) {
				find(level, dimension, about);
			}
			// every one is looked into once, nearest first; after that they take turns, to see whether anything has changed
			for (int n = 0; n < boxes.size() && n < 16 && System.nanoTime() < until; n++) {
				Box box = boxes.get(boxAt++ % boxes.size());
				if (!going && box.read) {
					continue;
				}
				container(server, level, dimension, box, now);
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

	private void inventory(MinecraftServer server, ServerPlayer who, long now, boolean due) {
		if (!due) {
			return;
		}
		int print = print(who.getInventory()) * 31 + print(who.getEnderChestInventory());
		Integer had = inventories.put(who.getUUID(), print);
		if (had != null && had == print) {
			return;
		}
		for (InventorySample sample : InventorySampler.sample(server, Set.of(who.getUUID()))) {
			later(() -> json(now, Messages.inventory(sample)));
		}
	}

	/** Which chests and the like there are around, nearest first. Those known already stay as they were. */
	private void find(ServerLevel level, String dimension, ServerPlayer about) {
		boxesX = about.getX();
		boxesZ = about.getZ();
		if (!dimension.equals(boxesDimension)) {
			boxes.clear();
			boxesDimension = dimension;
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
						found.add(had.getOrDefault(pos, new Box(pos)));
					}
				}
			}
		}
		found.sort(java.util.Comparator.comparing((Box box) -> box.read).thenComparingDouble(box -> box.pos.distSqr(middle)));
		boxes.clear();
		boxes.addAll(found.size() > CONTAINERS ? found.subList(0, CONTAINERS) : found);
		boxAt = 0;
	}

	private void container(MinecraftServer server, ServerLevel level, String dimension, Box box, long now) {
		BlockPos pos = box.pos;
		if (!level.isLoaded(pos)) {
			return;
		}
		Container container = ContainerSampler.container(level, pos);
		// (reading a slot of loot nobody has found yet would have the game pick it there and then)
		int print = container == null ? 0 : ContainerSampler.unopened(level, pos) ? 1 : print(container);
		if (box.read && box.print == print) {
			return;
		}
		box.read = true;
		box.print = print;
		ContainerView view = ContainerSampler.read(server, dimension, pos.getX(), pos.getY(), pos.getZ());
		later(() -> json(now, Messages.container(demo.container(view))));
	}

	/** A number that changes when anything in there does: next to nothing to work out, unlike what the items say. */
	private static int print(Container container) {
		int print = 17;
		for (int i = 0, n = container.getContainerSize(); i < n; i++) {
			ItemStack stack = container.getItem(i);
			print = print * 31 + (stack.isEmpty() ? 0 : System.identityHashCode(stack.getItem()) * 31 + stack.getCount() * 7 + stack.getDamageValue());
		}
		return print;
	}

	private void later(Runnable task) {
		try {
			work.execute(() -> {
				try {
					task.run();
				} catch (Throwable thrown) {
					LogOnce.warn("rewind-write", "A rewind could not write down what was in a chest or an inventory", thrown);
				}
			});
		} catch (RuntimeException stopping) {
			// The server is stopping.
		}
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
		synchronized (lock) {
			if (!open) {
				return;
			}
			pending.add(new Item(kind, at, bytes));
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
					write(item);
				}
				if (batch.isEmpty()) {
					cut();
					deflater.end();
					sink.finished(this);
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
		}
	}

	private void write(Item item) {
		if (item.kind == 0) {
			// the textures and skins it names, which have to go along with it
			String text = new String(item.bytes, StandardCharsets.UTF_8);
			if (text.contains("/assets/")) {
				Matcher names = ASSET.matcher(text);
				while (names.find()) {
					assets.add(names.group());
				}
			}
		}
		int at = (int) (item.at - flagAt), length = item.bytes.length;
		byte[] head = {(byte) item.kind, (byte) (at >> 24), (byte) (at >> 16), (byte) (at >> 8), (byte) at,
				(byte) (length >> 24), (byte) (length >> 16), (byte) (length >> 8), (byte) length};
		deflate(head);
		deflate(item.bytes);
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
			tape.write(poses, track, taped, startAt, false);
			flushPoses();
		}
		over = true;
		finish();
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
