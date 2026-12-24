package dev.mcserverstats.liveview.hub;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.assets.AssetBundle;
import dev.mcserverstats.liveview.mesh.FrameCodec;
import dev.mcserverstats.liveview.mesh.SectionMesher;
import dev.mcserverstats.liveview.mesh.Tints;
import dev.mcserverstats.liveview.snapshot.BlockTouch;
import dev.mcserverstats.liveview.snapshot.ColumnQuery;
import dev.mcserverstats.liveview.snapshot.ColumnReport;
import dev.mcserverstats.liveview.snapshot.Columns;
import dev.mcserverstats.liveview.snapshot.SectionBatch;
import dev.mcserverstats.liveview.snapshot.SectionId;
import dev.mcserverstats.liveview.snapshot.SectionSnapshot;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Per-viewer terrain windows: the chunk sections around each viewer's camera. The server thread takes what it is to
 * read next ({@link #takePlan()}), which a worker made ready, and hands back what it read ({@link #onColumns(List)},
 * {@link #onBatch(SectionBatch)}, {@link #changed(List)}) and which blocks players touched ({@link #touch(BlockTouch)}).
 * None of those waits for anything. Window math, reading the copied blocks, meshing, compression and sends are all done
 * on workers.
 *
 * <p>A section is sent once and then only when it changes. A player's own digging and building marks what they touch;
 * everything else (water, growth, explosions, pistons, other plugins) is found by looking over the sections in view, a
 * few each tick, for a different fingerprint ({@link Plan#look}, TerrainSampler.changed). Until 2.25.0
 * every section was copied and drawn again and again to find that out, and terrain was kept around every player on the
 * server as well, which had it sent anew each time one of them moved on.
 */
public final class TerrainHub {
	private static final int MAX_INFLIGHT = 48;
	private static final int MAX_QUEUED_FRAMES = 64;
	private static final long FLUSH_MS = 50;
	/** A section that keeps changing (someone digging in it, a machine) is copied again at most this often. */
	private static final long AGAIN_NANOS = 400_000_000L;
	/** One look over everything in view starts at most this often. */
	private static final long LOOK_NANOS = 5_000_000_000L;
	private static final int LOOKS_PER_PLAN = 40;
	private static final int COPIES_PER_PLAN = 48;
	/** How often it is asked which chunks are loaded. */
	private static final long COLUMNS_NANOS = 500_000_000L;
	/** Touched blocks waiting for a worker; past this, the look over everything finds them. */
	private static final int MAX_TOUCHES = 1024;
	/** A chunk whose neighbours aren't there is drawn without them after this many column reports (half a second each). */
	private static final int ALONE_REPORTS = 4;
	/** Sections a page may have kept that are remembered for it: a few hundred bytes each here. */
	private static final int MAX_CACHED = 60_000;
	/** A demo sees no further than this, whatever the server lets its own admins see. */
	private static final int MAX_DEMO_RADIUS = 8;
	/** And a recording: enough round a player to see what they did and to whom, at a megabyte or so. */
	private static final int RECORD_RADIUS = 4;

	private final int cameraRadius;
	private final Object lock = new Object();
	private final Map<Long, View> views = new LinkedHashMap<>();
	private final Map<String, Loaded> columns = new HashMap<>();
	private final Map<SectionId, Set<Long>> waiting = new HashMap<>();
	private final Map<SectionId, Long> copiedAt = new HashMap<>();
	/** Each section's outermost blocks and light, as last read (SectionBatch.Read): its neighbours are drawn with them. */
	private final Map<SectionId, Long> edges = new HashMap<>();
	private final ArrayDeque<SectionId> toLookAt = new ArrayDeque<>();
	private long lookedAt;
	private long columnsAt;
	private final AtomicReference<Plan> plan = new AtomicReference<>();
	private final ConcurrentLinkedQueue<BlockTouch> touches = new ConcurrentLinkedQueue<>();
	private final AtomicInteger touching = new AtomicInteger();
	private final ExecutorService tasks = dev.mcserverstats.compat.Compat.taskExecutor("mcstats-liveview-terrain");
	/** Drawing sections takes a processor's whole attention: a quarter of them at most, so the game keeps the rest. */
	private final Semaphore meshPermits = new Semaphore(Math.max(1, Math.min(3, Runtime.getRuntime().availableProcessors() / 4)));
	private final AtomicBoolean closed = new AtomicBoolean();
	private volatile AssetBundle assets;
	private volatile Tints tints;
	private volatile String assetError;
	private volatile boolean wanted;
	private long roundRobin;

	public TerrainHub(int cameraRadius) {
		this.cameraRadius = cameraRadius;
	}

	public void start() {
		tasks.submit(this::flushLoop);
	}

	public void close() {
		closed.set(true);
		tasks.shutdownNow();
	}

	public boolean atlasReady() {
		return assets != null;
	}

	/** Whether any viewer's camera needs terrain read. Never waits. */
	public boolean wantsTerrain() {
		return wanted;
	}

	/** Holding the lock, after a view's camera or textures changed. */
	private void wanting() {
		boolean any = false;
		for (View view : views.values()) {
			any |= view.active();
		}
		wanted = any;
	}

	/** The model of one block on its own (a block display), or null while there are no textures or for one that has none. */
	byte[] block(String state) {
		AssetBundle bundle = assets;
		Tints colors = tints;
		return bundle == null || colors == null ? null
				: dev.mcserverstats.liveview.assets.ItemModels.block(bundle.models().render(state), colors.alone(dev.mcserverstats.liveview.assets.BlockModels.blockOf(state)));
	}

	public void setAssets(AssetBundle bundle) {
		assets = bundle;
		tints = new Tints(bundle.colormaps());
		String message = Messages.atlas(bundle.atlasUrl(), bundle.metaUrl(), bundle.atlas().size());
		synchronized (lock) {
			for (View view : views.values()) {
				if (!view.atlasSent && view.out.enqueue(message, false)) {
					view.atlasSent = true;
				}
			}
			wanting();
		}
	}

	public void assetsFailed(String message) {
		assetError = message;
		String json = Messages.assetsError(message);
		synchronized (lock) {
			for (View view : views.values()) {
				view.out.enqueue(json, false);
			}
		}
	}

	/** How many chunks around its camera a viewer is sent. */
	int radius(Demo demo) {
		return demo == null ? cameraRadius : Math.min(cameraRadius, demo.record() ? RECORD_RADIUS : MAX_DEMO_RADIUS);
	}

	/** Sections a viewer is still to be sent, for a demo's status; at least 1 while it isn't known yet. */
	int pending(long viewerId) {
		synchronized (lock) {
			View view = views.get(viewerId);
			if (view == null || view.copied()) {
				return 0;
			}
			if (assetError != null && assets == null) {
				return 0; // there will be none
			}
			if (!view.atlasSent || view.dimension == null || columns.get(view.dimension) == null) {
				return 1;
			}
			return view.queue.size() + view.inflight.size() + view.ready.size() + view.out.pendingSections();
		}
	}

	void attach(long viewerId, Outbound out, Demo demo) {
		View view = new View(viewerId, out, demo);
		AssetBundle bundle = assets;
		synchronized (lock) {
			views.put(viewerId, view);
			if (bundle != null) {
				view.atlasSent = out.enqueue(Messages.atlas(bundle.atlasUrl(), bundle.metaUrl(), bundle.atlas().size()), false);
			} else if (assetError != null) {
				out.enqueue(Messages.assetsError(assetError), false);
			}
		}
	}

	/** Its page isn't showing the world: what it has is kept, and nothing more is read for it until its camera is back. */
	void pause(long viewerId) {
		synchronized (lock) {
			View view = views.get(viewerId);
			if (view != null) {
				view.paused = true;
				wanting();
			}
		}
	}

	/**
	 * What the dashboard's copy has already: each section's hash. A {@link Demo.Terrain#KEEP} viewer is sent nothing until
	 * the last of it is in, and then only the sections whose hash is another.
	 */
	void has(long viewerId, Map<SectionId, Long> hashes, boolean last) {
		synchronized (lock) {
			View view = views.get(viewerId);
			if (view != null && view.keeps()) {
				// (later on too, for where its eyes are to go next; but what was sent since is newer than what the dashboard says)
				for (Map.Entry<SectionId, Long> entry : hashes.entrySet()) {
					if (!view.added.contains(entry.getKey())) {
						view.hashes.put(entry.getKey(), entry.getValue());
					}
				}
				if (!view.paused) {
					return;
				}
				view.paused = !last;
				if (last && view.dimension != null) {
					recompute(view);
				}
				wanting();
			}
		}
	}

	/** A page that keeps what it's sent: its sections come with their hash, and what it has already isn't drawn and sent again. */
	void caches(long viewerId) {
		synchronized (lock) {
			View view = views.get(viewerId);
			if (view != null && view.demo == null) {
				view.caches = true;
			}
		}
	}

	void cached(long viewerId, Map<SectionId, Long> hashes) {
		synchronized (lock) {
			View view = views.get(viewerId);
			if (view != null && view.caches) {
				if (view.cached.size() > MAX_CACHED) {
					view.cached.clear(); // (it's only a saving: whatever isn't known to be there is sent)
				}
				for (Map.Entry<SectionId, Long> entry : hashes.entrySet()) {
					if (!view.added.contains(entry.getKey())) { // else what was sent since is newer
						view.cached.put(entry.getKey(), entry.getValue());
					}
				}
			}
		}
	}

	void detach(long viewerId) {
		synchronized (lock) {
			views.remove(viewerId);
			wanting();
			for (Set<Long> waiters : waiting.values()) {
				waiters.remove(viewerId);
			}
		}
	}

	void camera(long viewerId, String dimension, double x, double y, double z) {
		synchronized (lock) {
			View view = views.get(viewerId);
			if (view == null || view.copied()) {
				return;
			}
			boolean back = view.paused && !view.keeps();
			if (back) {
				view.paused = false;
				toLookAt.clear(); // what changed meanwhile is looked for at once
				lookedAt = 0;
			}
			int sx = Math.floorDiv((int) Math.floor(x), 16);
			int sy = Math.floorDiv((int) Math.floor(y), 16);
			int sz = Math.floorDiv((int) Math.floor(z), 16);
			view.x = x;
			view.y = y;
			view.z = z;
			if (!dimension.equals(view.dimension)) {
				view.resetFor(dimension);
			} else if (sx == view.sx && sy == view.sy && sz == view.sz && !back) {
				return;
			}
			view.sx = sx;
			view.sy = sy;
			view.sz = sz;
			view.eyes = List.of(new int[] {sx, sy, sz});
			columnsAt = 0; // there are chunks to ask about that nobody has yet
			recompute(view);
			wanting();
		}
	}

	/** A {@link Demo.Terrain#KEEP} viewer looks from several places at once: wherever the dashboard's visitors are (2.27.0). */
	void eyes(long viewerId, List<double[]> at) {
		synchronized (lock) {
			View view = views.get(viewerId);
			if (view == null || !view.keeps() || view.dimension == null || at.isEmpty()) {
				return;
			}
			List<int[]> eyes = new ArrayList<>();
			for (double[] one : at) {
				eyes.add(new int[] {Math.floorDiv((int) Math.floor(one[0]), 16), Math.floorDiv((int) Math.floor(one[1]), 16), Math.floorDiv((int) Math.floor(one[2]), 16)});
			}
			view.eyes = eyes;
			view.x = at.get(0)[0];
			view.y = at.get(0)[1];
			view.z = at.get(0)[2];
			columnsAt = 0;
			recompute(view);
			wanting();
		}
	}

	/**
	 * What the server thread is to do next: list the loaded chunks of {@code columns}, copy {@code copy}, and look at
	 * {@code look} for changes. {@code all} is every section anyone has, now and then, else null.
	 */
	public record Plan(List<ColumnQuery> columns, List<SectionId> copy, List<SectionId> look, Set<SectionId> all) {
	}

	/** Server thread: what to read this tick, once; null when there's nothing. */
	public Plan takePlan() {
		return plan.getAndSet(null);
	}

	/** Worker: the next plan, or null when nobody needs anything. */
	private Plan nextPlan() {
		synchronized (lock) {
			touched();
			if (!wanted) {
				return null;
			}
			long now = System.nanoTime();
			List<ColumnQuery> columns = List.of();
			if (columnsAt == 0 || now - columnsAt >= COLUMNS_NANOS) {
				columnsAt = now;
				columns = columnQueries();
			}
			List<SectionId> copy = takeRequests(COPIES_PER_PLAN, now);
			Set<SectionId> all = null;
			if (toLookAt.isEmpty() && (lookedAt == 0 || now - lookedAt >= LOOK_NANOS)) {
				lookedAt = now;
				all = lookOver();
			}
			List<SectionId> look = new ArrayList<>();
			while (look.size() < LOOKS_PER_PLAN && !toLookAt.isEmpty()) {
				look.add(toLookAt.pollFirst());
			}
			return columns.isEmpty() && copy.isEmpty() && look.isEmpty() && all == null ? null : new Plan(columns, copy, look, all);
		}
	}

	private List<ColumnQuery> columnQueries() {
		List<ColumnQuery> queries = new ArrayList<>();
		Set<String> dimensions = new HashSet<>();
		for (View view : views.values()) {
			if (view.active()) {
				for (int[] eye : view.eyes) {
					queries.add(new ColumnQuery(view.dimension, eye[0], eye[2], radius(view.demo)));
				}
				dimensions.add(view.dimension);
			}
		}
		this.columns.keySet().retainAll(dimensions);
		return queries;
	}

	/** Holding the lock: every section anyone has, and the ones being watched queued to be looked at, chunk by chunk. */
	private Set<SectionId> lookOver() {
		Set<SectionId> all = new HashSet<>();
		Set<SectionId> watched = new HashSet<>();
		for (View view : views.values()) {
			all.addAll(view.added);
			all.addAll(view.inflight);
			for (Ready ready : view.ready) {
				all.add(ready.id);
			}
			if (view.active()) {
				watched.addAll(view.added);
			}
		}
		copiedAt.keySet().retainAll(all);
		edges.keySet().retainAll(all);
		List<SectionId> order = new ArrayList<>(watched);
		order.sort(Comparator.comparing(SectionId::dimension).thenComparingInt(SectionId::cx).thenComparingInt(SectionId::cz)
				.thenComparingInt(SectionId::sy));
		toLookAt.addAll(order);
		return all;
	}

	/** Server thread: hands the reports to a worker. */
	public void onColumns(List<ColumnReport> reports) {
		if (closed.get() || reports.isEmpty()) {
			return;
		}
		tasks.submit(() -> {
			try {
				applyColumns(reports);
			} catch (Throwable thrown) {
				LogOnce.warn("terrain-columns-apply", "Liveview failed to update terrain windows", thrown);
			}
		});
	}

	/** Holding the lock: the sections to copy next, nearest first, bounded per viewer by queue depth. */
	private List<SectionId> takeRequests(int max, long now) {
		List<SectionId> out = new ArrayList<>();
		if (assets == null || views.isEmpty()) {
			return out;
		}
		List<View> order = new ArrayList<>(views.values());
		int start = (int) (roundRobin++ % order.size());
		boolean progress = true;
		while (out.size() < max && progress) {
			progress = false;
			for (int i = 0; i < order.size() && out.size() < max; i++) {
				View view = order.get((start + i) % order.size());
				SectionId next = nextRequest(view, now);
				if (next == null) {
					continue;
				}
				progress = true;
				view.inflight.add(next);
				Set<Long> waiters = waiting.get(next);
				if (waiters == null) {
					waiters = new HashSet<>();
					waiting.put(next, waiters);
					copiedAt.put(next, now);
					out.add(next);
				}
				waiters.add(view.id);
			}
		}
		return out;
	}

	/** Server thread: these sections aren't what they were. They're copied again for whoever has them. */
	public void changed(List<SectionId> ids) {
		if (ids.isEmpty() || closed.get()) {
			return;
		}
		tasks.submit(() -> {
			synchronized (lock) {
				for (SectionId id : ids) {
					again(id);
				}
			}
		});
	}

	/** Holding the lock: copies a section again for whoever has it. If it turns out the same, it isn't sent. */
	private void again(SectionId id) {
		for (View view : views.values()) {
			if (view.has(id)) {
				view.dirty.add(id);
			}
		}
	}

	/** Server thread: hands the copied sections to a worker. */
	public void onBatch(SectionBatch batch) {
		if (closed.get()) {
			return;
		}
		tasks.submit(() -> {
			try {
				applyBatch(batch);
			} catch (Throwable thrown) {
				LogOnce.warn("terrain-batch", "Liveview failed to process copied sections", thrown);
			}
		});
	}

	/** Server thread: a block at this position may have changed. */
	public void touch(BlockTouch touch) {
		if (wanted && touching.get() < MAX_TOUCHES) {
			touching.incrementAndGet();
			touches.add(touch);
		}
	}

	/** Holding the lock: marks what players have touched since the last plan. (Neighbours: see {@link #read}.) */
	private void touched() {
		for (BlockTouch touch = touches.poll(); touch != null; touch = touches.poll()) {
			touching.decrementAndGet();
			again(new SectionId(touch.dimension(), Math.floorDiv(touch.x(), 16), Math.floorDiv(touch.y(), 16), Math.floorDiv(touch.z(), 16)));
		}
	}

	void sectionDropped(Outbound out, SectionId id) {
		synchronized (lock) {
			for (View view : views.values()) {
				if (view.out == out) {
					view.added.remove(id);
					view.hashes.remove(id);
					view.cached.remove(id);
					if (view.desired.contains(id)) {
						view.queue.addFirst(id);
					}
				}
			}
		}
	}

	private SectionId nextRequest(View view, long now) {
		if (!view.active()) {
			return null;
		}
		if (view.inflight.size() >= MAX_INFLIGHT || view.out.pendingSections() + view.ready.size() >= MAX_QUEUED_FRAMES) {
			return null;
		}
		var dirty = view.dirty.iterator();
		while (dirty.hasNext()) {
			SectionId id = dirty.next();
			if (!view.desired.contains(id)) {
				dirty.remove();
				continue;
			}
			Long at = copiedAt.get(id);
			if (view.inflight.contains(id) || (at != null && now - at < AGAIN_NANOS)) {
				continue; // in a moment
			}
			dirty.remove();
			return id;
		}
		while (!view.queue.isEmpty()) {
			SectionId id = view.queue.pollFirst();
			if (view.desired.contains(id) && !view.added.contains(id) && !view.inflight.contains(id)) {
				return id;
			}
		}
		return null;
	}

	private void applyColumns(List<ColumnReport> reports) {
		synchronized (lock) {
			for (ColumnReport report : reports) {
				Loaded loaded = columns.computeIfAbsent(report.dimension(), key -> new Loaded());
				Set<Long> fresh = loaded.update(report);
				if (!loaded.moved) {
					continue; // the same chunks as last time, and none still waiting for a neighbour
				}
				for (View view : views.values()) {
					if (!view.active() || !report.dimension().equals(view.dimension)) {
						continue;
					}
					// a section sent before the chunk beside it was there has bare edges: draw it again
					if (!fresh.isEmpty()) {
						for (Set<SectionId> had : List.of(view.added, view.inflight)) {
							for (SectionId id : had) {
								if (loaded.beside(id, fresh)) {
									view.dirty.add(id);
								}
							}
						}
					}
					recompute(view);
				}
			}
		}
	}

	/** Which sections a view should have, by its camera and the chunks that are loaded; what's missing is queued, nearest first. */
	private void recompute(View view) {
		Loaded loaded = columns.get(view.dimension);
		if (loaded == null) {
			return;
		}
		ColumnReport report = loaded.report;
		Set<SectionId> desired = new HashSet<>();
		int r = radius(view.demo);
		for (int[] eye : view.eyes) {
			int minY = Math.max(report.minSectionY(), eye[1] - r);
			int maxY = Math.min(report.maxSectionY(), eye[1] + r);
			for (int[] d : Columns.view(r)) {
				int cx = eye[0] + d[0], cz = eye[2] + d[1];
				// (a chunk already drawn stays, whatever happens to the ones beside it)
				if (!report.isLoaded(cx, cz) || !(loaded.settled(cx, cz) || view.columns.contains(ColumnReport.key(cx, cz)))) {
					continue;
				}
				for (int sy = minY; sy <= maxY; sy++) {
					desired.add(new SectionId(view.dimension, cx, sy, cz));
				}
			}
		}
		view.desired = desired;
		view.columns.clear();
		for (SectionId id : desired) {
			view.columns.add(ColumnReport.key(id.cx(), id.cz()));
		}
		for (SectionId id : view.added) {
			if (!desired.contains(id)) {
				view.removes.add(id);
			}
		}
		view.added.removeAll(view.removes);
		if (view.keeps()) {
			view.removes.clear(); // nobody draws these: the hashes stay, to compare with when the chunk is loaded again
		}
		for (SectionId id : view.removes) {
			view.hashes.remove(id);
		}
		List<SectionId> missing = new ArrayList<>();
		for (SectionId id : desired) {
			if (!view.added.contains(id) && !view.inflight.contains(id)) {
				missing.add(id);
			}
		}
		view.queue.clear();
		view.queue.addAll(sorted(view, missing));
		view.dirty.retainAll(desired);
	}

	/** The chunks loaded in one dimension around its viewers, by the last report, and for how many reports each has been. */
	private static final class Loaded {
		private ColumnReport report = new ColumnReport("", 0, 0, Set.of());
		private Map<Long, Integer> age = new HashMap<>();
		/** Whether the last report changed what may be drawn. */
		private boolean moved;
		/** Chunks that turned out not to be loaded after all when they were to be copied. */
		private final Set<Long> gone = new HashSet<>();

		/** Takes in a report. Returns the chunks that weren't in the one before. */
		private Set<Long> update(ColumnReport next) {
			Set<Long> fresh = new HashSet<>();
			Map<Long, Integer> ages = new HashMap<>();
			moved = !gone.isEmpty() || !next.loaded().equals(report.loaded());
			age.keySet().removeAll(gone);
			gone.clear();
			for (Long key : next.loaded()) {
				Integer been = age.get(key);
				if (been == null) {
					fresh.add(key);
				}
				int now = been == null ? 0 : Math.min(ALONE_REPORTS, been + 1);
				moved |= been != null && been < ALONE_REPORTS && now == ALONE_REPORTS;
				ages.put(key, now);
			}
			age = ages;
			report = next;
			return fresh;
		}

		/** Whether a chunk can be drawn as it will stay: with all eight around it there, or having waited for them long enough. */
		private boolean settled(int cx, int cz) {
			if (age.getOrDefault(ColumnReport.key(cx, cz), 0) >= ALONE_REPORTS) {
				return true;
			}
			for (int dx = -1; dx <= 1; dx++) {
				for (int dz = -1; dz <= 1; dz++) {
					if (!report.isLoaded(cx + dx, cz + dz)) {
						return false;
					}
				}
			}
			return true;
		}

		private boolean beside(SectionId id, Set<Long> chunks) {
			for (int dx = -1; dx <= 1; dx++) {
				for (int dz = -1; dz <= 1; dz++) {
					if (chunks.contains(ColumnReport.key(id.cx() + dx, id.cz() + dz))) {
						return true;
					}
				}
			}
			return false;
		}
	}

	private static List<SectionId> sorted(View view, java.util.Collection<SectionId> ids) {
		List<SectionId> list = new ArrayList<>(ids);
		list.sort(Comparator.comparingDouble(id -> distance(view, id)));
		return list;
	}

	private static double distance(View view, SectionId id) {
		if (view.eyes.size() > 1) {
			double nearest = Double.MAX_VALUE;
			for (int[] eye : view.eyes) {
				double dx = (id.cx() - eye[0]) * 16.0, dy = (id.sy() - eye[1]) * 16.0, dz = (id.cz() - eye[2]) * 16.0;
				nearest = Math.min(nearest, dx * dx + dy * dy * 1.5 + dz * dz);
			}
			return nearest;
		}
		double dx = id.blockX() + 8 - view.x;
		double dy = id.blockY() + 8 - view.y;
		double dz = id.blockZ() + 8 - view.z;
		return dx * dx + dy * dy * 1.5 + dz * dz;
	}

	private void applyBatch(SectionBatch batch) {
		synchronized (lock) {
			for (SectionId id : batch.unloaded()) {
				Set<Long> waiters = waiting.remove(id);
				if (waiters == null) {
					continue;
				}
				for (Long viewerId : waiters) {
					View view = views.get(viewerId);
					if (view != null) {
						view.inflight.remove(id);
						view.desired.remove(id);
					}
				}
				Loaded loaded = columns.get(id.dimension());
				if (loaded != null) {
					loaded.gone.add(ColumnReport.key(id.cx(), id.cz()));
				}
			}
			for (SectionId id : batch.deferred()) {
				Set<Long> waiters = waiting.remove(id);
				if (waiters == null) {
					continue;
				}
				for (Long viewerId : waiters) {
					View view = views.get(viewerId);
					if (view != null) {
						view.inflight.remove(id);
						if (view.desired.contains(id) && !view.added.contains(id)) {
							view.queue.addFirst(id);
						} else if (view.added.contains(id)) {
							view.dirty.add(id);
						}
					}
				}
			}
		}
		for (SectionBatch.Copied copied : batch.copies()) {
			tasks.submit(() -> meshOne(copied));
		}
	}

	private void meshOne(SectionBatch.Copied copied) {
		try {
			meshPermits.acquire();
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			return;
		}
		try {
			SectionId id = copied.id();
			SectionBatch.Read read = copied.read().get();
			SectionSnapshot snapshot = read.snapshot();
			long hash = snapshot.contentHash() * 31 + SectionMesher.VERSION;
			List<View> needing = new ArrayList<>();
			synchronized (lock) {
				Set<Long> waiters = waiting.remove(id);
				read(id, read.edge(), hash, waiters);
				if (waiters == null) {
					return;
				}
				for (Long viewerId : waiters) {
					View view = views.get(viewerId);
					if (view == null) {
						continue;
					}
					if (!view.desired.contains(id) || !id.dimension().equals(view.dimension)) {
						view.inflight.remove(id);
						continue;
					}
					Long known = view.hashes.get(id);
					if (known != null && known == hash && (view.added.contains(id) || view.keeps())) {
						view.inflight.remove(id);
						view.added.add(id);
						continue;
					}
					Long kept = view.cached.get(id);
					if (kept != null && kept == hash && !view.added.contains(id)) {
						view.inflight.remove(id);
						view.ready.add(new Ready(id, null, hash)); // its page has it: it's only told so
						continue;
					}
					needing.add(view);
				}
			}
			if (needing.isEmpty()) {
				return;
			}
			SectionMesher.Mesh mesh;
			try {
				mesh = SectionMesher.mesh(snapshot, assets.models(), tints);
			} catch (Throwable thrown) {
				LogOnce.warn("mesh-" + thrown.getClass().getName(), "Liveview failed to mesh a section; it is sent empty", thrown);
				mesh = new SectionMesher.Mesh(new float[0], 0, new byte[0], new byte[0]);
			}
			// the admins' is one frame for all of them; a demo's is its own, in its own coordinates
			byte[] shared = null, hashed = null;
			Map<View, byte[]> frames = new HashMap<>();
			for (View view : needing) {
				if (view.demo != null) {
					frames.put(view, view.demo.frame(snapshot, mesh, assets.models(), hash));
				} else {
					shared = shared == null ? FrameCodec.compact(id, mesh, null) : shared;
					if (view.caches) {
						hashed = hashed == null ? FrameCodec.withHash(shared, hash) : hashed;
					}
					frames.put(view, view.caches ? hashed : shared);
				}
			}
			synchronized (lock) {
				for (View view : needing) {
					byte[] frame = frames.get(view);
					view.inflight.remove(id);
					if (views.get(view.id) == view && view.desired.contains(id)) {
						view.ready.add(new Ready(id, frame, hash));
					}
				}
			}
		} catch (Throwable thrown) {
			LogOnce.warn("terrain-mesh", "Liveview failed to read a copied section", thrown);
			synchronized (lock) {
				Set<Long> waiters = waiting.remove(copied.id());
				for (Long viewerId : waiters == null ? Set.<Long>of() : waiters) {
					View view = views.get(viewerId);
					if (view != null) {
						view.inflight.remove(copied.id());
					}
				}
			}
		} finally {
			meshPermits.release();
		}
	}

	/** Holding the lock: a section was read. What it shows of itself elsewhere, and to others who have it, may be old now. */
	private void read(SectionId id, long edge, long hash, Set<Long> waiters) {
		Long before = edges.put(id, edge);
		if (before != null && before != edge) {
			// the sections touching it are drawn with its outermost blocks and light
			for (int dy = -1; dy <= 1; dy++) {
				for (int dz = -1; dz <= 1; dz++) {
					for (int dx = -1; dx <= 1; dx++) {
						if (dx != 0 || dy != 0 || dz != 0) {
							again(new SectionId(id.dimension(), id.cx() + dx, id.sy() + dy, id.cz() + dz));
						}
					}
				}
			}
		}
		for (View view : views.values()) {
			// (its fingerprint was taken again with this copy, so the next look over it won't find it changed)
			Long known = view.hashes.get(id);
			if (known != null && known != hash && view.added.contains(id) && (waiters == null || !waiters.contains(view.id))) {
				view.dirty.add(id);
			}
		}
	}

	private void flushLoop() {
		while (!closed.get() && !Thread.currentThread().isInterrupted()) {
			try {
				Thread.sleep(FLUSH_MS);
			} catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return;
			}
			try {
				flush();
				if (plan.get() == null) { // the server thread has taken the last one
					plan.set(nextPlan());
				}
			} catch (Throwable thrown) {
				LogOnce.warn("terrain-flush", "Liveview failed to send terrain", thrown);
			}
		}
	}

	private void flush() {
		List<Send> sends = new ArrayList<>();
		synchronized (lock) {
			for (View view : views.values()) {
				if (view.dimension == null) {
					view.ready.clear();
					view.removes.clear();
					continue;
				}
				List<SectionId> adds = new ArrayList<>();
				List<Ready> frames = new ArrayList<>();
				List<SectionId> same = new ArrayList<>();
				for (Ready ready : view.ready) {
					if (!view.desired.contains(ready.id) || !ready.id.dimension().equals(view.dimension)) {
						continue;
					}
					if (view.added.add(ready.id)) {
						adds.add(ready.id);
					}
					view.hashes.put(ready.id, ready.hash);
					if (view.caches) {
						view.cached.put(ready.id, ready.hash);
					}
					if (ready.frame == null) {
						same.add(ready.id);
					} else {
						frames.add(ready);
					}
				}
				view.ready.clear();
				List<SectionId> removes = new ArrayList<>(view.removes);
				view.removes.clear();
				if (adds.isEmpty() && removes.isEmpty() && frames.isEmpty() && same.isEmpty()) {
					continue;
				}
				String window = (adds.isEmpty() && removes.isEmpty()) || view.keeps() ? null : view.demo == null
						? Messages.window(view.dimension, adds, removes)
						: Messages.window(view.dimension, view.demo.sections(adds), view.demo.sections(removes));
				sends.add(new Send(view.out, window, same.isEmpty() ? null : Messages.same(view.dimension, same), frames));
			}
		}
		for (Send send : sends) {
			if (send.window != null) {
				send.out.enqueueTerrain(send.window);
			}
			if (send.same != null) {
				send.out.enqueueTerrain(send.same);
			}
			for (Ready ready : send.frames) {
				// (the id is the world's own even for a demo: it is only for sending the section again if it is dropped)
				send.out.enqueueSection(ready.frame, ready.id);
			}
		}
	}

	/** @param frame null for one its page has already */
	private record Ready(SectionId id, byte[] frame, long hash) {
	}

	private record Send(Outbound out, String window, String same, List<Ready> frames) {
	}

	private static final class View {
		private final long id;
		private final Outbound out;
		private final Demo demo;
		private boolean atlasSent;
		private String dimension;
		private double x;
		private double y;
		private double z;
		private int sx;
		private int sy;
		private int sz;
		/** The sections its cameras are in: one, but for a keeper, which has one for each spot anyone's looking from. */
		private List<int[]> eyes = List.of();
		private Set<SectionId> desired = new HashSet<>();
		private final Set<SectionId> added = new HashSet<>();
		private final Map<SectionId, Long> hashes = new HashMap<>();
		private final Set<SectionId> inflight = new HashSet<>();
		/** Whether its page keeps what it's sent, and the hashes of what that is. */
		private boolean caches;
		private final Map<SectionId, Long> cached = new HashMap<>();
		private final LinkedHashSet<SectionId> dirty = new LinkedHashSet<>();
		private final ArrayDeque<SectionId> queue = new ArrayDeque<>();
		private final Set<SectionId> removes = new LinkedHashSet<>();
		private final List<Ready> ready = new ArrayList<>();
		/** The chunks it has been given sections of. */
		private final Set<Long> columns = new HashSet<>();
		/** Its page isn't showing the world; or, keeping the dashboard's copy, that hasn't said yet what it has. */
		private boolean paused;

		private View(long id, Outbound out, Demo demo) {
			this.id = id;
			this.out = out;
			this.demo = demo;
			this.paused = keeps();
		}

		/** Its terrain comes from the dashboard's own copy, not from here. */
		private boolean copied() {
			return demo != null && demo.terrain() == Demo.Terrain.COPIED;
		}

		private boolean keeps() {
			return demo != null && demo.terrain() == Demo.Terrain.KEEP;
		}

		/** Whether it has been sent this section, or is about to be. */
		private boolean has(SectionId section) {
			if (added.contains(section) || inflight.contains(section)) {
				return true;
			}
			for (Ready one : ready) {
				if (one.id.equals(section)) {
					return true;
				}
			}
			return false;
		}

		/** Whether sections are to be read for it now. */
		private boolean active() {
			return atlasSent && dimension != null && !paused && !copied();
		}

		private void resetFor(String nextDimension) {
			dimension = nextDimension;
			desired = new HashSet<>();
			added.clear();
			columns.clear();
			if (!keeps()) {
				hashes.clear(); // (a keeper's say what the dashboard has, and it has only the one dimension)
			}
			dirty.clear();
			queue.clear();
			removes.clear();
			ready.clear();
			sx = Integer.MIN_VALUE;
			sy = Integer.MIN_VALUE;
			sz = Integer.MIN_VALUE;
			eyes = List.of();
		}
	}
}
