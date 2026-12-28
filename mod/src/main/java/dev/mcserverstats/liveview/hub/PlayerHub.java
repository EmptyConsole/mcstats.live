package dev.mcserverstats.liveview.hub;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.assets.AssetStore;
import dev.mcserverstats.liveview.snapshot.ActionEvent;
import dev.mcserverstats.liveview.snapshot.CameraPoint;
import dev.mcserverstats.liveview.snapshot.EntityFrame;
import dev.mcserverstats.liveview.snapshot.EntitySample;
import dev.mcserverstats.liveview.snapshot.Interest;
import dev.mcserverstats.liveview.snapshot.InventorySample;
import dev.mcserverstats.liveview.snapshot.ParticleEvent;
import dev.mcserverstats.liveview.snapshot.PlayerFrame;
import dev.mcserverstats.liveview.snapshot.PlayerSample;
import dev.mcserverstats.liveview.snapshot.SectionId;
import dev.mcserverstats.liveview.snapshot.SlotSample;
import dev.mcserverstats.liveview.snapshot.ContainerView;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Players, mobs, particles, inventories and the action feed: what the server thread read, turned into each viewer's
 * messages. The server thread only hands things over and reads {@link #interest()}, which never waits; working out what
 * is new to whom, and writing it as JSON, is done on workers.
 *
 * <p>Each viewer is only told about what it's looking at (2.25.0): mobs and particles around its camera, players near it
 * as they move, and everyone else about once a second, for the player list and the map.
 */
public final class PlayerHub {
	private static final int QUEUE_CAP = 8;
	static final int OUTBOUND_CAP = 256;
	/** How often a player who isn't near a viewer's camera is sent to it. */
	private static final long FAR_MS = 950;
	/** The kinds of action there can be hundreds of a second of: only told near the camera, and only so many. */
	private static final Set<String> BUSY = Set.of("block_break", "block_place", "attack", "item_use");
	private static final double BUSY_PER_SECOND = 12;
	private static final double BUSY_BURST = 40;

	private final int cameraChunkRadius;
	private final int entityRadiusBlocks;
	private final Object lock = new Object();
	private final ArrayDeque<PlayerFrame> incoming = new ArrayDeque<>();
	private final ArrayDeque<List<InventorySample>> inventories = new ArrayDeque<>();
	private final ArrayDeque<EntityFrame> entityFrames = new ArrayDeque<>();
	private final ArrayDeque<ActionEvent> actions = new ArrayDeque<>();
	private final Map<Outbound, Viewer> viewers = new LinkedHashMap<>();
	/** Everything the server thread asks, worked out again whenever a viewer changes something ({@link #watching}). */
	private volatile Interest interest = Interest.NONE;
	private volatile List<Watch> watches = List.of();
	private volatile List<ContainerWatch> containers = List.of();
	private final java.util.concurrent.ConcurrentLinkedQueue<Flight> flights = new java.util.concurrent.ConcurrentLinkedQueue<>();
	private final java.util.concurrent.ConcurrentLinkedQueue<Visit> visits = new java.util.concurrent.ConcurrentLinkedQueue<>();
	private final AtomicInteger authenticated = new AtomicInteger();
	/** How many of those are home page demos (hub.Demo). */
	private final AtomicInteger demos = new AtomicInteger();
	/** And recordings being made for the Moderation page (Demo.Terrain.RECORD). */
	private final AtomicInteger recorders = new AtomicInteger();
	/** Players further than this from a recording's camera aren't in it. */
	private static final double RECORD_BLOCKS = 80;
	private final AtomicLong droppedDeltas = new AtomicLong();
	private final AtomicBoolean closed = new AtomicBoolean();
	private final AtomicBoolean inventorySoon = new AtomicBoolean();
	private final AtomicBoolean containerSoon = new AtomicBoolean();
	private final AtomicBoolean entityThrottleSticky = new AtomicBoolean();
	private final AtomicLong actionIds = new AtomicLong();
	private final ExecutorService tasks = dev.mcserverstats.compat.Compat.taskExecutor("mcstats-liveview-players");
	private final TerrainHub terrain;
	private final SkinCache skins;
	private final AssetStore assetStore;
	/** Where the model of each block seen in a block display is, or "" for one without (entity worker only). */
	private final Map<String, String> blocks = new java.util.HashMap<>();
	private static final int MAX_BLOCKS = 256;
	private List<PlayerSample> latestList = List.of();
	private Map<UUID, PlayerSample> latestMap = Map.of();
	/** The samples {@link #latestMap} was made from (player worker only): one that's the same again needs no work. */
	private Map<UUID, PlayerSample> latestRaw = Map.of();
	private Map<UUID, InventorySample> latestInventories = Map.of();
	private EntityFrame latestEntities;
	private long nextViewerId = 1;

	public PlayerHub(int cameraChunkRadius, int entityRadiusBlocks, AssetStore assetStore) {
		this.cameraChunkRadius = cameraChunkRadius;
		this.entityRadiusBlocks = entityRadiusBlocks;
		this.latestEntities = EntityFrame.empty(entityRadiusBlocks);
		this.terrain = new TerrainHub(cameraChunkRadius);
		this.assetStore = assetStore;
		this.skins = new SkinCache(assetStore, tasks);
	}

	public TerrainHub terrain() {
		return terrain;
	}

	public void start() {
		terrain.start();
		tasks.submit(this::playerLoop);
		tasks.submit(this::inventoryLoop);
		tasks.submit(this::entityLoop);
		tasks.submit(this::actionLoop);
	}

	public int entityRadius() {
		return entityRadiusBlocks;
	}

	/** How far from a camera something still counts as looked at: a little further than its terrain goes. */
	public double watchedBlocks() {
		return cameraChunkRadius * 16 + 32;
	}

	/** What is being watched right now. Any thread; never waits. */
	public Interest interest() {
		return interest;
	}

	/** A viewer with a camera, as the last change left it. */
	private record Watch(Outbound outbound, CameraPoint camera, Demo demo) {
	}

	/** Holding the lock, after anything about a viewer's camera, picked player or open container changed. */
	private void watching() {
		List<CameraPoint> cameras = new ArrayList<>();
		List<Watch> with = new ArrayList<>();
		List<ContainerWatch> open = new ArrayList<>();
		Set<UUID> followed = new LinkedHashSet<>();
		for (Viewer viewer : viewers.values()) {
			if (viewer.camera != null) {
				cameras.add(viewer.camera);
				cameras.addAll(viewer.eyes);
				with.add(new Watch(viewer.outbound, viewer.camera, viewer.demo));
			}
			if (viewer.inventoryUuid != null && !viewer.record()) {
				followed.add(viewer.inventoryUuid);
			}
			if (viewer.container != null) {
				open.add(viewer.container);
			}
		}
		interest = new Interest(cameras, followed);
		watches = List.copyOf(with);
		containers = List.copyOf(open);
	}

	public boolean hasAuthenticatedViewer() {
		return authenticated.get() > 0;
	}

	/** Admins watching from the dashboard; the home page's demo viewers are counted apart ({@link #demoCount}). */
	public int viewerCount() {
		return Math.max(0, authenticated.get() - demos.get() - recorders.get());
	}

	public int demoCount() {
		return Math.max(0, demos.get());
	}

	/** Server thread: how many chunks around a demo's camera are still on their way (CameraChunks). */
	public void demoChunksPending(long viewerId, int chunks) {
		synchronized (lock) {
			for (Viewer viewer : viewers.values()) {
				if (viewer.id == viewerId) {
					viewer.chunksPending = chunks;
					return;
				}
			}
		}
	}

	/** Everything a demo's page is still to be sent of the terrain around its camera; 0 when it has it all. */
	public int demoPending(Outbound outbound) {
		long id;
		int chunks;
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer == null) {
				return 0;
			}
			id = viewer.id;
			chunks = viewer.chunksPending;
		}
		return chunks + terrain.pending(id);
	}

	public long droppedDeltas() {
		return droppedDeltas.get();
	}

	public void noteDroppedDelta() {
		droppedDeltas.incrementAndGet();
	}

	public boolean atlasReady() {
		return terrain.atlasReady();
	}

	public boolean hasInventorySubscription() {
		return !interest.followed().isEmpty();
	}

	public boolean pullInventorySoon() {
		return inventorySoon.getAndSet(false);
	}

	public void requestInventoryPoll() {
		inventorySoon.set(true);
	}

	public void submit(PlayerFrame frame) {
		offer(incoming, frame, "sample-drop", "Liveview dropped a player sample because the diff worker is behind");
	}

	public void submitInventories(List<InventorySample> samples) {
		offer(inventories, samples, "inventory-drop", "Liveview dropped an inventory sample because the diff worker is behind");
	}

	public void submitEntities(EntityFrame frame) {
		if (frame != null && frame.throttled()) {
			entityThrottleSticky.set(true);
		}
		offer(entityFrames, frame, "entity-drop", "Liveview dropped an entity sample because the diff worker is behind");
	}

	public boolean entityQueuesFull() {
		for (Watch watch : watches) {
			// a visitor on a slow connection must not thin out what the server's own admins see
			if (watch.demo == null && watch.outbound.pendingCount() >= OUTBOUND_CAP) {
				return true;
			}
		}
		return false;
	}

	/** Where a viewer's camera is now. */
	public void camera(Outbound outbound, String dimension, double x, double y, double z) {
		long id;
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer == null || viewer.paused) {
				return;
			}
			id = viewer.id;
			Demo demo = viewer.demo;
			boolean loads = demo == null || (demo.terrain() != Demo.Terrain.COPIED && !demo.record());
			if (demo != null && demo.record()) {
				demo.eye(x, y, z); // (from this side, in the world's own coordinates, and anywhere)
			} else if (demo != null) {
				// the page may name any place: it is held to its own box, in its own dimension
				dimension = demo.dimension();
				x = demo.cameraX(x);
				y = demo.cameraY(y);
				z = demo.cameraZ(z);
				viewer.chunksPending = loads ? 1 : 0; // until the next look at the chunks around the new spot
			}
			viewer.camera = new CameraPoint(id, dimension, x, y, z, demo != null, loads, demo == null || !demo.blind());
			viewer.eyes = List.of();
			watching();
		}
		terrain.camera(id, dimension, x, y, z);
	}

	/**
	 * Everywhere the dashboard's visitors are looking from at one place, for the viewer that keeps its copy of the terrain up to date
	 * (2.27.0), in that place's own coordinates. The chunks around each are loaded, and what differs there is sent, once.
	 */
	public void eyes(Outbound outbound, List<double[]> at) {
		long id;
		List<double[]> real = new ArrayList<>();
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer == null || viewer.demo == null || viewer.demo.terrain() != Demo.Terrain.KEEP || at.isEmpty()) {
				return;
			}
			id = viewer.id;
			Demo demo = viewer.demo;
			List<CameraPoint> points = new ArrayList<>();
			for (double[] one : at) {
				double[] point = {demo.cameraX(one[0]), demo.cameraY(one[1]), demo.cameraZ(one[2])};
				real.add(point);
				points.add(new CameraPoint(id, demo.dimension(), point[0], point[1], point[2], true, true, false));
			}
			viewer.camera = points.get(0);
			viewer.eyes = List.copyOf(points.subList(1, points.size()));
			watching();
		}
		terrain.eyes(id, real);
	}

	/**
	 * Whether a viewer's page is showing the world at all (2.25.0). On the player list, a player's inventory, the log or
	 * the console it isn't, and then no terrain, mobs or particles are read or sent for its camera until it is again.
	 */
	public void showing(Outbound outbound, boolean world) {
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer == null || viewer.paused != world) {
				return;
			}
			viewer.paused = !world;
			if (viewer.paused) {
				if (viewer.camera != null) {
					viewer.camera = viewer.camera.unseen(); // the log still tells what happens there
				}
				viewer.entitiesReady = false; // it starts afresh: what it has is out of date by then
				viewer.knownEntities.clear();
				terrain.pause(viewer.id);
				watching();
			}
		}
	}

	public void sectionDropped(Outbound outbound, SectionId id) {
		terrain.sectionDropped(outbound, id);
	}

	public long viewerId(Outbound outbound) {
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			return viewer == null ? 0L : viewer.id;
		}
	}

	/**
	 * Particles copied this tick. Each viewer gets the ones within 64 blocks of its camera in the same dimension, as a
	 * droppable message, so a viewer that falls behind loses particles before anything else.
	 */
	public void submitParticles(List<ParticleEvent> events) {
		if (closed.get() || events == null || events.isEmpty()) {
			return;
		}
		List<Watch> now = watches;
		if (now.isEmpty()) {
			return;
		}
		try {
			tasks.submit(() -> {
				for (Watch watch : now) {
					CameraPoint camera = watch.camera;
					if (!camera.sees()) {
						continue;
					}
					List<ParticleEvent> near = new ArrayList<>();
					for (ParticleEvent event : events) {
						double dx = event.x() - camera.x(), dy = event.y() - camera.y(), dz = event.z() - camera.z();
						if (event.dimension().equals(camera.dimension()) && dx * dx + dy * dy + dz * dz <= 64 * 64) {
							if (watch.demo == null) {
								near.add(event);
							} else if (watch.demo.inside(event.dimension(), event.x(), event.z())) {
								near.add(watch.demo.particle(event));
							}
						}
					}
					if (!near.isEmpty()) {
						watch.outbound.enqueue(Messages.particles(near), true);
					}
				}
			});
		} catch (RuntimeException closing) {
			// The hub is shutting down.
		}
	}

	public void submitAction(ActionEvent event) {
		if (closed.get() || event == null || (viewerCount() == 0 && recorders.get() == 0)) {
			return; // (a home page demo is never told what anyone does)
		}
		synchronized (actions) {
			if (actions.size() >= 256) {
				actions.removeFirst();
				LogOnce.warn("action-drop", "Liveview dropped an action because the feed worker is behind", null);
			}
			actions.addLast(event);
			actions.notifyAll();
		}
	}

	public void attach(Outbound outbound) {
		attach(outbound, null);
	}

	/** @param demo the box a home page visitor is held to, or null for an admin on the dashboard */
	public void attach(Outbound outbound, Demo demo) {
		synchronized (lock) {
			Viewer viewer = new Viewer(outbound, nextViewerId++, demo);
			long now = System.currentTimeMillis();
			if (demo == null) {
				outbound.enqueue(Messages.hello(now, cameraChunkRadius, entityRadiusBlocks), false);
			} else {
				outbound.enqueue(Messages.demoHello(now, terrain.radius(demo), entityRadiusBlocks, demo), false);
				(demo.record() ? recorders : demos).incrementAndGet();
			}
			if (!viewer.blind() && !viewer.record()) { // (a recording has no camera yet, so there's nobody near it)
				List<PlayerSample> seen = seenBy(viewer, latestList);
				outbound.enqueue(Messages.players(shown(viewer, seen)), false);
				viewer.known.putAll(byId(seen));
				sendEntities(viewer, latestEntities, true);
			}
			viewers.put(outbound, viewer);
			authenticated.incrementAndGet();
			terrain.attach(viewer.id, outbound, demo);
			watching();
		}
		if (demo != null && demo.terrain() == Demo.Terrain.KEEP) {
			// it isn't anyone's camera: it looks from the place itself, until it's told where else to (eyes)
			camera(outbound, demo.dimension(), demo.centerX(), demo.centerY(), demo.centerZ());
		}
	}

	/** An admin's page keeps the sections it's sent, and is to be told their hashes (2.27.0). */
	public void caches(Outbound outbound) {
		terrain.caches(viewerId(outbound));
	}

	/** What such a page has kept from before, by hash; and sections it turned out not to have after all. */
	public void cached(Outbound outbound, Map<SectionId, Long> hashes) {
		terrain.cached(viewerId(outbound), hashes);
	}

	public void missing(Outbound outbound, List<SectionId> ids) {
		for (SectionId id : ids) {
			terrain.sectionDropped(outbound, id);
		}
	}

	/** What the dashboard already has of the terrain, for the viewer that keeps its copy up to date (hub.Demo). */
	public void has(Outbound outbound, Map<SectionId, Long> hashes, boolean last) {
		terrain.has(viewerId(outbound), hashes, last);
	}

	/** The players a viewer may know about, as they were sampled. */
	private static List<PlayerSample> seenBy(Viewer viewer, List<PlayerSample> all) {
		if (viewer.demo == null) {
			return all;
		}
		List<PlayerSample> out = new ArrayList<>();
		CameraPoint camera = viewer.record() ? viewer.camera : null;
		for (PlayerSample sample : all) {
			if (viewer.record() ? camera != null && Interest.near(camera, sample.dimension(), sample.x(), sample.z(), RECORD_BLOCKS) : viewer.demo.sees(sample)) {
				out.add(sample);
			}
		}
		return out;
	}

	/** Those players as they're written to it: a demo's are in its own coordinates. */
	private static List<PlayerSample> shown(Viewer viewer, List<PlayerSample> samples) {
		if (viewer.demo == null) {
			return samples;
		}
		List<PlayerSample> out = new ArrayList<>(samples.size());
		for (PlayerSample sample : samples) {
			out.add(viewer.demo.player(sample));
		}
		return out;
	}

	private static Map<UUID, PlayerSample> byId(List<PlayerSample> samples) {
		Map<UUID, PlayerSample> out = new LinkedHashMap<>();
		for (PlayerSample sample : samples) {
			out.put(sample.uuid(), sample);
		}
		return out;
	}

	public void detach(Outbound outbound) {
		synchronized (lock) {
			Viewer viewer = viewers.remove(outbound);
			if (viewer != null) {
				authenticated.decrementAndGet();
				if (viewer.demo != null) {
					(viewer.record() ? recorders : demos).decrementAndGet();
				}
				terrain.detach(viewer.id);
				watching();
			}
		}
	}

	/** Whose recording this is: what they do is always in it. Its inventories are read by the recording itself. */
	public void about(Outbound outbound, UUID uuid) {
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer != null) {
				viewer.inventoryUuid = uuid;
			}
		}
	}

	public void subscribeInventory(Outbound outbound, UUID uuid) {
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer == null) {
				return;
			}
			if (viewer.demo != null && !viewer.known.containsKey(uuid)) {
				return; // a demo can only look at someone it can see
			}
			viewer.inventoryUuid = uuid;
			viewer.knownSlots = new LinkedHashMap<>();
			watching();
			InventorySample cached = latestInventories.get(uuid);
			if (cached != null) {
				sendInventory(viewer, cached);
			} else {
				inventorySoon.set(true);
			}
		}
	}

	/** A stretch an admin's camera flew, to see whether it went into a portal (mc.Portals). */
	public record Flight(Outbound outbound, String dimension, double x, double y, double z, double toX, double toY, double toZ) {
	}

	/** Far more than are flown in a tick: past it the server is stuck, and portals can wait. */
	private static final int MAX_FLIGHTS = 64;

	public void flew(Flight flight) {
		synchronized (lock) {
			Viewer viewer = viewers.get(flight.outbound());
			if (viewer != null && viewer.demo == null && !viewer.paused && flights.size() < MAX_FLIGHTS) {
				flights.add(flight);
			}
		}
	}

	/** Server thread, every tick: what has been flown since the last. */
	public List<Flight> takeFlights() {
		if (flights.isEmpty()) {
			return List.of();
		}
		List<Flight> taken = new java.util.ArrayList<>();
		for (Flight next = flights.poll(); next != null; next = flights.poll()) {
			taken.add(next);
		}
		return taken;
	}

	/** A dimension an admin picked on the page, and where their camera was (mc.Arrivals). */
	public record Visit(Outbound outbound, String dimension, String from, double x, double y, double z) {
	}

	public void visit(Visit visit) {
		synchronized (lock) {
			Viewer viewer = viewers.get(visit.outbound());
			if (viewer != null && viewer.demo == null && visits.size() < MAX_FLIGHTS) {
				visits.add(visit);
			}
		}
	}

	/** Server thread, every tick: the dimensions picked since the last. */
	public List<Visit> takeVisits() {
		if (visits.isEmpty()) {
			return List.of();
		}
		List<Visit> taken = new java.util.ArrayList<>();
		for (Visit next = visits.poll(); next != null; next = visits.poll()) {
			taken.add(next);
		}
		return taken;
	}

	/** A block container one viewer has open. */
	public record ContainerWatch(long viewerId, String dimension, int x, int y, int z) {
	}

	public void openContainer(Outbound outbound, String dimension, int x, int y, int z) {
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer == null) {
				return;
			}
			if (viewer.demo != null) {
				dimension = viewer.demo.dimension();
				x = viewer.demo.blockX(x);
				y = viewer.demo.blockY(y);
				z = viewer.demo.blockZ(z);
				if (!viewer.demo.inside(dimension, x, z)) {
					return;
				}
			}
			viewer.container = new ContainerWatch(viewer.id, dimension, x, y, z);
			viewer.lastContainer = null;
			watching();
			containerSoon.set(true);
		}
	}

	public void closeContainer(Outbound outbound) {
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer != null) {
				viewer.container = null;
				viewer.lastContainer = null;
				watching();
			}
		}
	}

	public List<ContainerWatch> containerWatches() {
		return containers;
	}

	/** After an item move: re-read open containers and subscribed inventories on the next tick. */
	public void refreshSoon() {
		containerSoon.set(true);
		inventorySoon.set(true);
	}

	public boolean pullContainerSoon() {
		return containerSoon.getAndSet(false);
	}

	/** Sends a container's contents to the viewer that has it open, only when something changed. */
	public void submitContainer(long viewerId, ContainerView view) {
		if (closed.get() || view == null) {
			return;
		}
		synchronized (lock) {
			for (Viewer viewer : viewers.values()) {
				if (viewer.id != viewerId || viewer.container == null) {
					continue;
				}
				ContainerWatch watch = viewer.container;
				if (watch.x() != view.x() || watch.y() != view.y() || watch.z() != view.z() || !watch.dimension().equals(view.dimension())) {
					continue;
				}
				if (view.equals(viewer.lastContainer)) {
					return;
				}
				viewer.lastContainer = view;
				viewer.outbound.enqueue(Messages.container(viewer.demo == null ? view : viewer.demo.container(view)), false);
				return;
			}
		}
	}

	public void unsubscribeInventory(Outbound outbound, UUID uuid) {
		synchronized (lock) {
			Viewer viewer = viewers.get(outbound);
			if (viewer == null) {
				return;
			}
			if (uuid == null || uuid.equals(viewer.inventoryUuid)) {
				viewer.inventoryUuid = null;
				viewer.knownSlots = new LinkedHashMap<>();
				watching();
			}
		}
	}

	public void close() {
		if (!closed.compareAndSet(false, true)) {
			return;
		}
		synchronized (incoming) {
			incoming.notifyAll();
		}
		synchronized (inventories) {
			inventories.notifyAll();
		}
		synchronized (entityFrames) {
			entityFrames.notifyAll();
		}
		synchronized (actions) {
			actions.notifyAll();
		}
		List<Outbound> open;
		synchronized (lock) {
			open = List.copyOf(viewers.keySet());
			viewers.clear();
			watching();
			authenticated.set(0);
			demos.set(0);
			recorders.set(0);
		}
		for (Outbound outbound : open) {
			outbound.close();
		}
		terrain.close();
		tasks.shutdownNow();
	}

	private <T> void offer(ArrayDeque<T> queue, T value, String key, String message) {
		if (closed.get() || value == null) {
			return;
		}
		synchronized (queue) {
			if (queue.size() >= QUEUE_CAP) {
				queue.removeFirst();
				LogOnce.warn(key, message, null);
			}
			queue.addLast(value);
			queue.notifyAll();
		}
	}

	private void playerLoop() {
		while (!closed.get() && !Thread.currentThread().isInterrupted()) {
			PlayerFrame sample;
			try {
				sample = take(incoming);
			} catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return;
			}
			if (sample == null) {
				return;
			}
			try {
				publishPlayers(sample);
			} catch (Throwable thrown) {
				LogOnce.warn("diff", "Liveview failed to publish a player sample", thrown);
			}
		}
	}

	private void inventoryLoop() {
		while (!closed.get() && !Thread.currentThread().isInterrupted()) {
			List<InventorySample> sample;
			try {
				sample = take(inventories);
			} catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return;
			}
			if (sample == null) {
				return;
			}
			try {
				publishInventories(sample);
			} catch (Throwable thrown) {
				LogOnce.warn("inventory-diff", "Liveview failed to publish an inventory sample", thrown);
			}
		}
	}

	private void entityLoop() {
		while (!closed.get() && !Thread.currentThread().isInterrupted()) {
			EntityFrame frame;
			try {
				frame = takeEntities();
			} catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return;
			}
			if (frame == null) {
				return;
			}
			try {
				publishEntities(frame);
			} catch (Throwable thrown) {
				LogOnce.warn("entity-diff", "Liveview failed to publish an entity sample", thrown);
			}
		}
	}

	private void actionLoop() {
		while (!closed.get() && !Thread.currentThread().isInterrupted()) {
			ActionEvent event;
			try {
				event = takeAction();
			} catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return;
			}
			if (event == null) {
				return;
			}
			try {
				publishAction(event.withId(actionIds.incrementAndGet()));
			} catch (Throwable thrown) {
				LogOnce.warn("action-diff", "Liveview failed to publish an action", thrown);
			}
		}
	}

	private <T> T take(ArrayDeque<T> queue) throws InterruptedException {
		synchronized (queue) {
			while (queue.isEmpty() && !closed.get()) {
				queue.wait();
			}
			if (queue.isEmpty()) {
				return null;
			}
			T sample = queue.removeFirst();
			while (!queue.isEmpty()) {
				sample = queue.removeFirst();
			}
			return sample;
		}
	}

	private EntityFrame takeEntities() throws InterruptedException {
		synchronized (entityFrames) {
			while (entityFrames.isEmpty() && !closed.get()) {
				entityFrames.wait();
			}
			if (entityFrames.isEmpty()) {
				return null;
			}
			EntityFrame frame = null;
			boolean throttled = entityThrottleSticky.getAndSet(false);
			while (!entityFrames.isEmpty()) {
				frame = entityFrames.removeFirst();
				throttled = throttled || frame.throttled();
			}
			return frame == null ? null : frame.withThrottled(throttled);
		}
	}

	private ActionEvent takeAction() throws InterruptedException {
		synchronized (actions) {
			while (actions.isEmpty() && !closed.get()) {
				actions.wait();
			}
			if (actions.isEmpty()) {
				return null;
			}
			return actions.removeFirst();
		}
	}

	private void publishPlayers(PlayerFrame frame) {
		Map<UUID, PlayerSample> previous;
		Map<UUID, PlayerSample> before;
		synchronized (lock) {
			before = latestMap;
		}
		Map<UUID, PlayerSample> next = new LinkedHashMap<>();
		Map<UUID, PlayerSample> raw = new LinkedHashMap<>();
		for (PlayerSample sample : frame.players()) {
			PlayerSample was = before.get(sample.uuid());
			raw.put(sample.uuid(), sample);
			// (a sample that's the very same one as last time, for a player nobody's near, is already dressed)
			next.put(sample.uuid(), was != null && was.skin() != null && latestRaw.get(sample.uuid()) == sample ? was : withSkin(sample, was));
		}
		latestRaw = raw;
		List<PlayerSample> ordered = List.copyOf(next.values());
		long now = System.currentTimeMillis();
		synchronized (lock) {
			previous = latestMap;
			latestList = ordered;
			latestMap = Map.copyOf(next);
			for (Viewer viewer : viewers.values()) {
				if (viewer.blind() || (viewer.record() && !frame.full())) {
					continue; // (where everyone is, a recording has from the tape)
				}
				List<PlayerSample> seen = seenBy(viewer, ordered);
				sendPlayers(viewer, seen, now, frame.at());
				if (viewer.demo != null && !viewer.record() && viewer.inventoryUuid != null && !viewer.known.containsKey(viewer.inventoryUuid)) {
					// they left the box (or hid): their inventory stops with them
					viewer.inventoryUuid = null;
					viewer.knownSlots = new LinkedHashMap<>();
					watching();
				}
			}
		}
		for (PlayerSample sample : ordered) {
			PlayerSample was = previous.get(sample.uuid());
			if (was != null && !was.dimension().equals(sample.dimension())) {
				submitAction(ActionEvent.of(
						"dimension_change",
						sample.uuid(),
						sample.dimension(),
						(int) Math.floor(sample.x()),
						(int) Math.floor(sample.y()),
						(int) Math.floor(sample.z()),
						sample.dimension(),
						""));
			}
		}
	}

	private PlayerSample withSkin(PlayerSample sample, PlayerSample previous) {
		SkinCache.Resolved skin = skins.lookup(sample.skinTextures());
		String cape = skins.cape(sample.skinTextures());
		if (cape == null && previous != null && previous.look() != null) {
			cape = previous.look().cape();
		}
		if (skin == null) {
			return previous == null ? sample.withSkin(null, null, cape) : sample.withSkin(previous.skin(), previous.skinModel(), cape);
		}
		return sample.withSkin(skin.path(), skin.model(), cape);
	}

	private void publishInventories(List<InventorySample> samples) {
		synchronized (lock) {
			Map<UUID, InventorySample> next = new LinkedHashMap<>(latestInventories);
			for (InventorySample sample : samples) {
				next.put(sample.uuid(), sample);
			}
			latestInventories = Map.copyOf(next);
			for (Viewer viewer : viewers.values()) {
				if (viewer.inventoryUuid == null || viewer.record()) {
					continue;
				}
				InventorySample sample = next.get(viewer.inventoryUuid);
				if (sample != null) {
					sendInventory(viewer, sample);
				}
			}
		}
	}

	/** A block display says which block it shows; the page needs that block's model, kept among the assets like a skin. */
	private EntityFrame withBlocks(EntityFrame frame) {
		if (!terrain.atlasReady() || frame.entities().stream().noneMatch(PlayerHub::showsBlock)) {
			return frame;
		}
		List<EntitySample> dressed = new ArrayList<>(frame.entities().size());
		for (EntitySample entity : frame.entities()) {
			dressed.add(showsBlock(entity) ? entity.withLook(entity.look().withModel(blockModel(entity.look().model()))) : entity);
		}
		return new EntityFrame(List.copyOf(dressed), frame.radius(), frame.throttled(), frame.at());
	}

	private static boolean showsBlock(EntitySample entity) {
		return entity.look() != null && entity.look().display() != null && entity.look().model() != null;
	}

	private String blockModel(String state) {
		String path = blocks.get(state);
		if (path == null) {
			if (blocks.size() >= MAX_BLOCKS) {
				return null; // the page draws the block's item instead
			}
			byte[] bytes = terrain.block(state);
			path = "";
			if (bytes != null) {
				String name = dev.mcserverstats.liveview.assets.AssetPipeline.sha256(bytes) + ".json";
				assetStore.put(name, bytes, "application/json", true);
				path = AssetStore.PREFIX + name;
			}
			blocks.put(state, path);
		}
		return path.isEmpty() ? null : path;
	}

	private void publishEntities(EntityFrame sampled) {
		EntityFrame frame = withBlocks(sampled);
		synchronized (lock) {
			latestEntities = frame;
			for (Viewer viewer : viewers.values()) {
				if (viewer.camera == null || !viewer.camera.sees()) {
					continue;
				}
				if (frame.throttled()) {
					viewer.entityThrottled = true;
				}
				sendEntities(viewer, frame, false);
			}
		}
	}

	private void publishAction(ActionEvent event) {
		boolean busy = BUSY.contains(event.kind()), screens = event.kind().startsWith("container_"); // (screens are only for rewinds)
		String json = null;
		synchronized (lock) {
			for (Viewer viewer : viewers.values()) {
				if (viewer.record()) {
					// a recording has what was done near its camera, and everyone's chat; its own player's doings always
					boolean near = watches(viewer, event);
					if (!busy || near && (event.actor() != null && event.actor().equals(viewer.inventoryUuid) || viewer.mayTellBusy())) {
						viewer.outbound.enqueue(Messages.action(viewer.demo.action(event, near)), false);
					}
					continue;
				}
				// the feed says where things happened, so a demo never gets it
				if (viewer.demo != null || screens || (busy && !(watches(viewer, event) && viewer.mayTellBusy()))) {
					continue;
				}
				json = json == null ? Messages.action(event) : json;
				viewer.outbound.enqueue(json, false);
			}
		}
	}

	private boolean watches(Viewer viewer, ActionEvent event) {
		if (event.actor() != null && event.actor().equals(viewer.inventoryUuid)) {
			return true;
		}
		return viewer.camera != null && event.x() != null && event.z() != null
				&& Interest.near(viewer.camera, event.dimension(), event.x(), event.z(), watchedBlocks());
	}

	/**
	 * What changed about the players a viewer may know of. The ones near its camera, and the one it has picked, as they
	 * move; the rest about once a second, and without how they look (what they wear and whether they swing), which it
	 * gets when it comes near.
	 */
	private void sendPlayers(Viewer viewer, List<PlayerSample> seen, long now, long at) {
		Map<UUID, PlayerSample> known = viewer.known;
		Map<UUID, PlayerSample> next = byId(seen);
		Set<UUID> removed = new LinkedHashSet<>(known.keySet());
		removed.removeAll(next.keySet());
		if (!removed.isEmpty()) {
			viewer.outbound.enqueue(Messages.remove(removed), false);
		}
		if (!removed.isEmpty() || !known.keySet().containsAll(next.keySet())) {
			if (viewer.outbound.enqueue(Messages.players(shown(viewer, seen)), false)) {
				known.clear();
				known.putAll(next);
				viewer.sentAt.keySet().retainAll(next.keySet());
			}
			return;
		}
		List<PlayerSample> before = new ArrayList<>();
		List<PlayerSample> after = new ArrayList<>();
		for (PlayerSample sample : seen) {
			PlayerSample was = known.get(sample.uuid());
			if (was == sample) {
				continue;
			}
			boolean near = sample.uuid().equals(viewer.inventoryUuid) || (viewer.camera != null && viewer.camera.sees()
					&& Interest.near(viewer.camera, sample.dimension(), sample.x(), sample.z(), watchedBlocks()));
			if (!near) {
				if (was.dimension().equals(sample.dimension()) && now - viewer.sentAt.getOrDefault(sample.uuid(), 0L) < FAR_MS) {
					continue;
				}
				sample = sample.withLook(was.look());
			}
			if (!Messages.samePose(was, sample)) {
				before.add(was);
				after.add(sample);
			}
		}
		if (after.isEmpty()) {
			return;
		}
		if (viewer.outbound.enqueue(Messages.deltas(shown(viewer, before), shown(viewer, after), at), true)) {
			for (PlayerSample sample : after) {
				known.put(sample.uuid(), sample);
				viewer.sentAt.put(sample.uuid(), now);
			}
		}
	}

	private void sendEntities(Viewer viewer, EntityFrame frame, boolean join) {
		Map<Integer, EntitySample> visible = visible(viewer, frame);
		if (join || !viewer.entitiesReady) {
			if (viewer.outbound.enqueue(Messages.entities(visible.values()), false)) {
				viewer.knownEntities.clear();
				viewer.knownEntities.putAll(visible);
				viewer.entitiesReady = true;
			}
			return;
		}
		boolean throttled = viewer.entityThrottled;
		String deltas = Messages.entityDeltas(viewer.knownEntities, visible, throttled, frame.at());
		if (deltas == null) {
			return;
		}
		if (viewer.outbound.enqueue(deltas, true)) {
			viewer.knownEntities.clear();
			viewer.knownEntities.putAll(visible);
			viewer.entityThrottled = false;
		}
	}

	/** What's around this viewer's own camera, of everything around anyone's. */
	private static Map<Integer, EntitySample> visible(Viewer viewer, EntityFrame frame) {
		Map<Integer, EntitySample> visible = new LinkedHashMap<>();
		CameraPoint camera = viewer.camera;
		if (camera == null) {
			return visible;
		}
		Demo demo = viewer.demo;
		double radius = EntityFrame.radius(frame.radius(), demo != null);
		for (EntitySample entity : frame.entities()) {
			if (!camera.dimension().equals(entity.dimension()) || distanceSquared(entity, camera.x(), camera.y(), camera.z()) > radius * radius) {
				continue;
			}
			if (demo == null) {
				visible.put(entity.id(), entity);
			} else if (demo.inside(entity.dimension(), entity.x(), entity.z())) {
				visible.put(entity.id(), demo.entity(entity));
			}
		}
		return visible;
	}

	private static double distanceSquared(EntitySample entity, double x, double y, double z) {
		double dx = entity.x() - x;
		double dy = entity.y() - y;
		double dz = entity.z() - z;
		return dx * dx + dy * dy + dz * dz;
	}

	private static void sendInventory(Viewer viewer, InventorySample sample) {
		if (sample.unavailable()) {
			if (viewer.outbound.enqueue(Messages.inventory(sample), false)) {
				viewer.knownSlots.clear();
			}
			return;
		}
		if (viewer.knownSlots.isEmpty()) {
			if (viewer.outbound.enqueue(Messages.inventory(sample), false)) {
				rememberSlots(viewer, sample);
			}
			return;
		}
		List<SlotSample> changed = new ArrayList<>();
		Map<Integer, SlotSample> next = new LinkedHashMap<>();
		for (SlotSample slot : sample.slots()) {
			next.put(slot.slot(), slot);
			SlotSample previous = viewer.knownSlots.get(slot.slot());
			if (previous == null || !sameSlot(previous, slot)) {
				changed.add(slot);
			}
		}
		for (Integer slot : viewer.knownSlots.keySet()) {
			if (!next.containsKey(slot)) {
				changed.add(new SlotSample(slot, "minecraft:air", 0, null));
			}
		}
		if (changed.isEmpty()) {
			return;
		}
		if (viewer.outbound.enqueue(Messages.inventoryDelta(sample.uuid(), changed), true)
				|| viewer.outbound.enqueue(Messages.inventory(sample), false)) {
			rememberSlots(viewer, sample);
		}
	}

	private static void rememberSlots(Viewer viewer, InventorySample sample) {
		viewer.knownSlots.clear();
		for (SlotSample slot : sample.slots()) {
			viewer.knownSlots.put(slot.slot(), slot);
		}
	}

	private static boolean sameSlot(SlotSample left, SlotSample right) {
		return left.slot() == right.slot()
				&& left.count() == right.count()
				&& left.item().equals(right.item())
				&& same(left.customName(), right.customName())
				&& same(left.detail(), right.detail());
	}

	private static boolean same(Object left, Object right) {
		return left == null ? right == null : left.equals(right);
	}

	private static final class Viewer {
		private final Outbound outbound;
		private final long id;
		/** The box a home page visitor is held to; null for an admin on the dashboard. */
		private final Demo demo;
		private int chunksPending = 1;
		/** Where its camera is; null until it says, and while its page isn't showing the world. */
		private CameraPoint camera;
		/** And where else it looks from ({@link PlayerHub#eyes}). */
		private List<CameraPoint> eyes = List.of();
		private boolean paused;
		/** The players as last sent to it, in the world's own coordinates, and when each was. */
		private final Map<UUID, PlayerSample> known = new LinkedHashMap<>();
		private final Map<UUID, Long> sentAt = new java.util.HashMap<>();
		private double busyLeft = BUSY_BURST;
		private long busyAt = System.nanoTime();
		private final Map<Integer, EntitySample> knownEntities = new LinkedHashMap<>();
		private Map<Integer, SlotSample> knownSlots = new LinkedHashMap<>();
		private UUID inventoryUuid;
		private ContainerWatch container;
		private ContainerView lastContainer;
		private boolean entitiesReady;
		private boolean entityThrottled;

		private Viewer(Outbound outbound, long id, Demo demo) {
			this.outbound = outbound;
			this.id = id;
			this.demo = demo;
		}

		/** The dashboard's own copy being made or kept, which wants terrain and nothing else. */
		private boolean blind() {
			return demo != null && demo.blind();
		}

		/** A recording being made here (Demo.Terrain.RECORD). */
		private boolean record() {
			return demo != null && demo.record();
		}

		/** A crowd breaking blocks right by the camera is more than anyone reads: past a point the feed skips some. */
		private boolean mayTellBusy() {
			long now = System.nanoTime();
			busyLeft = Math.min(BUSY_BURST, busyLeft + (now - busyAt) / 1e9 * BUSY_PER_SECOND);
			busyAt = now;
			if (busyLeft < 1) {
				return false;
			}
			busyLeft--;
			return true;
		}
	}
}
