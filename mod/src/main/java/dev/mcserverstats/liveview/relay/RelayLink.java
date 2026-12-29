package dev.mcserverstats.liveview.relay;

import dev.mcserverstats.liveview.AdminCommands;
import dev.mcserverstats.liveview.LiveviewRuntime;
import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.assets.AssetStore;
import dev.mcserverstats.liveview.hub.Demo;
import dev.mcserverstats.liveview.hub.Messages;
import dev.mcserverstats.liveview.hub.Outbound;
import dev.mcserverstats.liveview.hub.PlayerHub;
import dev.mcserverstats.liveview.json.Json;
import dev.mcserverstats.liveview.snapshot.SectionId;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * Liveview's one connection to the dashboard. The mod dials out, as it does for web chat, so the server needs no open
 * port and no certificate: browsers talk to the dashboard (behind its sign-in), and the dashboard's relay passes
 * frames between them and this socket.
 *
 * <p>The socket only exists while someone watches. The dashboard asks for it over the web chat connection
 * ({@link #request}); it is closed again a minute after the last viewer leaves.
 *
 * <p>From the relay, text frames whose first character says what they are:
 * <pre>
 *   o{"v":3,"who":"a@b.c","control":false}   a viewer opened the page (v is its number on this socket)
 *                                            with "demo":{"dimension","x","y","z","radius"} it is one of the
 *                                            dashboard's visitors, held to that box (hub.Demo, 2.23.0). The same
 *                                            number opened again is that viewer at another place. With "copy":true in
 *                                            it, the dashboard is making its copy: terrain comes without unlit faces.
 *                                            With "terrain":"copied" (2.25.0) the page has the terrain from that copy, and
 *                                            with "terrain":"keep" this is the dashboard keeping the copy up to date
 *   g3                                       viewer 3 left
 *   c{"v":3,"on":true}                       viewer 3 switched controls on or off (the dashboard checked its permission)
 *   m3 {...}                                 a message from viewer 3's page, as the page sent it
 *   a{"id":7,"name":"&lt;sha256&gt;.png"}          the dashboard wants an asset (texture atlas, models, a skin)
 *   pong
 * </pre>
 * and, for a viewer opened with "terrain":"keep", binary ones saying what the copy has:
 * <pre>
 *   0x03, u16 viewer, u8 flags (1 last), then for each section: i16 x, i16 y, i16 z (in sections, from the place's own), i64 hash
 * </pre>
 * To the relay: {@code ping}; {@code x{"v":3,"code":"bad_message"}} to drop a viewer (for a demo also {@code busy},
 * when the server is struggling); and binary frames:
 * <pre>
 *   0x01, then per viewer: u16 viewer, u32 length, and that many bytes of frames for the page, each
 *         u8 kind (0 JSON text, 1 a binary section frame), u32 length, payload
 *   0x02, u32 asset request id, u8 flags (1 last chunk, 2 no such asset), u16 content type length, content type, bytes
 * </pre>
 * Everything for the pages is gathered into one frame every {@value #BATCH_MS} ms, however many viewers there are,
 * because the relay is billed per frame it receives.
 */
public final class RelayLink {
	/**
	 * Where and how to connect: the dashboard's {@code /api/ingest/liveview}, with the same credentials as chat.
	 * backend (2.18.0): which server of a network this is ("" for none), so each has a Liveview of its own.
	 */
	public record Target(URI uri, String token, String userAgent, String backend) {
	}

	/** Someone watching, for {@code /liveview who}. */
	public record Watcher(String who, boolean control, long sinceMs) {
	}

	private static final int BATCH_MS = 50;
	/** Places a keeper may look from at once: as many as the dashboard lets visitors in. */
	private static final int MAX_EYES = 16;
	/**
	 * Where players are goes out as soon as it's known, once a tick, and everything else goes along with it: so a frame isn't sent
	 * just before one of those, only for it to wait for the next. This is how soon after the last one it may, and how long the rest
	 * waits for it when nobody moves.
	 */
	private static final int MOVED_MS = 25;
	private static final int ALONG_MS = BATCH_MS + 12;
	/** Enough for terrain to come quickly (3 MB/s) and little enough that it doesn't fill the server's connection. */
	private static final int MAX_BATCH_BYTES = 160 * 1024;
	private static final int ASSET_CHUNK_BYTES = 256 * 1024;
	/**
	 * Asset bytes sent between two batch frames. A page asks for a few dozen small files at once (the font, the GUI
	 * textures): several of them go out per pass, so none waits out the relay's 30 s for its turn.
	 */
	private static final int ASSET_BYTES_PER_PASS = 1024 * 1024;
	/** Asset requests waiting to be sent. A page opening asks for about 60; a few pages at once can ask for more. */
	private static final int MAX_ASSET_JOBS = 512;
	private static final int MAX_TEXT_BYTES = 8 * 1024;
	private static final int MAX_COMMAND_CHARS = 1024;
	private static final long PING_MS = 20_000;
	private static final long DEAD_MS = 70_000;
	private static final long IDLE_CLOSE_MS = 60_000;
	private static final long STATUS_MS = 2_000;
	private static final long CAMERA_INTERVAL_MS = 100;
	private static final long SEND_TIMEOUT_SECONDS = 20;
	private static final int COMMANDS_PER_10S = 40;
	/** What all demos together may be sent in one batch: about 1.3 MB/s, so they can't crowd the server's connection. */
	private static final int MAX_DEMO_BATCH_BYTES = 64 * 1024;
	/** What the dashboard's copy has of a place is a hash for each of a few thousand sections. */
	private static final int MAX_BINARY_BYTES = 512 * 1024;
	private static final int HAS_BYTES = 14;
	/**
	 * Demos stop when ticks have taken longer than this for {@link #BUSY_MS}; a tick has 50 ms before the game slows. One that has its
	 * ground from the dashboard's copy asks next to nothing of the server, so it stays until the game really is slow (2.28.1).
	 */
	private static final double BUSY_MSPT = 45, STRUGGLING_MSPT = 55;
	private static final long BUSY_MS = 30_000;
	private static final double MAX_HORIZONTAL = 3.0e7;
	private static final double MAX_VERTICAL = 4096;
	/** Blocks on each axis between two camera messages: further than that isn't flying. */
	private static final double MAX_FLOWN = 256;
	private static final Pattern DIMENSION = Pattern.compile("[a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,128}");

	private final Supplier<Target> target;
	private final LiveviewRuntime runtime;
	private final PlayerHub hub;
	private final AssetStore assets;
	private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

	/** Guards {@link #texts} and {@link #assetJobs} and is what the sender waits on. */
	private final Object work = new Object();
	private final ArrayDeque<String> texts = new ArrayDeque<>();
	private final ArrayDeque<AssetJob> assetJobs = new ArrayDeque<>();
	private final Map<Integer, Viewer> viewers = new ConcurrentHashMap<>();

	/** Where players are now is waiting to go out ({@link #MOVED_MS}). */
	private volatile boolean moved;
	private volatile WebSocket socket;
	private volatile boolean connecting;
	private volatile boolean closed;
	private volatile long lastHeard;
	private volatile long lastViewerAt;
	private volatile String lastFailure;
	/** Sender thread: when ticks started taking too long, by either measure, or 0. */
	private long busySince;
	private long strugglingSince;

	public RelayLink(Supplier<Target> target, LiveviewRuntime runtime, PlayerHub hub, AssetStore assets) {
		this.target = target;
		this.runtime = runtime;
		this.hub = hub;
		this.assets = assets;
	}

	/** The dashboard has someone who wants to watch: connect, unless already connected or connecting. */
	public void request() {
		if (closed || !runtime.enabled()) {
			return;
		}
		Target t = target.get();
		if (t == null) {
			return;
		}
		synchronized (this) {
			if (socket != null || connecting) {
				return;
			}
			connecting = true;
		}
		WebSocket.Builder builder = http.newWebSocketBuilder()
				.connectTimeout(Duration.ofSeconds(15))
				.header("Authorization", "Bearer " + t.token())
				.header("User-Agent", t.userAgent());
		if (t.backend() != null && !t.backend().isEmpty()) builder.header("X-MCS-Backend", t.backend());
		builder.buildAsync(t.uri(), new Listener()).whenComplete((ws, error) -> {
			if (error != null || closed) {
				connecting = false;
				if (ws != null) {
					ws.abort();
				}
				if (error != null) {
					Throwable cause = error.getCause() != null ? error.getCause() : error;
					String why = cause.getClass().getSimpleName() + (cause.getMessage() != null ? ": " + cause.getMessage() : "");
					if (!why.equals(lastFailure)) {
						lastFailure = why;
						LogOnce.logger().warn("Liveview couldn't connect to the dashboard ({})", why);
					}
				}
				return;
			}
			long now = System.currentTimeMillis();
			lastHeard = now;
			lastViewerAt = now;
			lastFailure = null;
			socket = ws;
			connecting = false;
			dev.mcserverstats.compat.Compat.startThread("mcstats-liveview-relay", () -> sendLoop(ws));
			LogOnce.logger().info("Liveview connected to the dashboard");
		});
	}

	/** Server stopping, or Liveview turned off. */
	public void close(String why) {
		closed = true;
		disconnect(why);
	}

	/** Liveview was turned off in the settings: every page watching is disconnected. */
	public void dropViewers(String why) {
		disconnect(why);
	}

	/** Controls were turned off in the settings: every viewer goes back to watching only. */
	public void lockControls() {
		for (Viewer viewer : viewers.values()) {
			if (viewer.demo != null) {
				continue;
			}
			viewer.control = false;
			viewer.queue.enqueue(runtime.status(false), false);
		}
	}

	public List<Watcher> watchers() {
		List<Watcher> out = new ArrayList<>();
		int demos = 0;
		long since = Long.MAX_VALUE;
		for (Viewer viewer : viewers.values()) {
			if (viewer.demo != null) {
				if (viewer.demo.blind()) {
					continue; // the dashboard itself, not someone watching
				}
				demos++;
				since = Math.min(since, viewer.since);
				continue;
			}
			out.add(new Watcher(viewer.who, viewer.control, viewer.since));
		}
		if (demos > 0) {
			out.add(new Watcher("mcstats.live (" + demos + (demos == 1 ? " visitor" : " visitors") + ")", false, since));
		}
		return out;
	}

	private void disconnect(String why) {
		WebSocket ws = socket;
		socket = null;
		dropAll();
		if (ws != null) {
			try {
				ws.sendClose(WebSocket.NORMAL_CLOSURE, why).orTimeout(3, TimeUnit.SECONDS);
			} catch (RuntimeException ignored) {
				// Already closing.
			}
			ws.abort();
		}
		synchronized (work) {
			texts.clear();
			assetJobs.clear();
			work.notifyAll();
		}
	}

	private void dropAll() {
		for (Integer id : List.copyOf(viewers.keySet())) {
			gone(id);
		}
	}

	private void lost(WebSocket ws, String why) {
		if (socket != ws) {
			return;
		}
		socket = null;
		dropAll();
		synchronized (work) {
			texts.clear();
			assetJobs.clear();
			work.notifyAll();
		}
		LogOnce.logger().info("Liveview disconnected from the dashboard ({})", why);
	}

	// ---------- inbound ----------

	private void handle(WebSocket ws, String message) {
		if (message.isEmpty() || message.equals("pong")) {
			return;
		}
		char op = message.charAt(0);
		String rest = message.substring(1);
		try {
			switch (op) {
				case 'o' -> {
					if (Json.parse(rest) instanceof Json.Obj obj) {
						open(obj);
					}
				}
				case 'g' -> gone(Integer.parseInt(rest.trim()));
				case 'c' -> {
					if (Json.parse(rest) instanceof Json.Obj obj && obj.integer("v") != null) {
						control(obj.integer("v"), Boolean.TRUE.equals(obj.bool("on")));
					}
				}
				case 'm' -> {
					int space = rest.indexOf(' ');
					if (space > 0) {
						Viewer viewer = viewers.get(Integer.parseInt(rest.substring(0, space)));
						if (viewer != null) {
							viewerMessage(viewer, rest.substring(space + 1));
						}
					}
				}
				case 'a' -> {
					if (Json.parse(rest) instanceof Json.Obj obj && obj.integer("id") != null) {
						synchronized (work) {
							if (assetJobs.size() < MAX_ASSET_JOBS) {
								assetJobs.addLast(new AssetJob(obj.integer("id"), obj.string("name")));
							}
							work.notifyAll();
						}
					}
				}
				default -> LogOnce.info("relay-op-" + op, "Liveview ignored an unknown message from the dashboard");
			}
		} catch (Json.JsonException | NumberFormatException e) {
			LogOnce.warn("relay-bad", "Liveview ignored a malformed message from the dashboard", e);
		} catch (Throwable thrown) {
			LogOnce.warn("relay-handle", "Liveview failed to handle a message from the dashboard", thrown);
		}
	}

	private void open(Json.Obj obj) {
		Integer id = obj.integer("v");
		if (id == null || id < 0 || id > 0xFFFF) {
			return;
		}
		if (!runtime.enabled()) {
			text("x{\"v\":" + id + ",\"code\":\"off\"}");
			return;
		}
		Demo demo = null;
		if (obj.get("demo") != null) {
			demo = obj.get("demo") instanceof Json.Obj box ? demo(box) : null;
			if (demo == null) {
				text("x{\"v\":" + id + ",\"code\":\"bad_message\"}"); // never fall back to showing everything
				return;
			}
		}
		String who = clean(obj.string("who"));
		// Who may watch is set on the dashboard (Admin → Roles, the Liveview tick), which checked it before sending this.
		gone(id); // a number reused before its "gone" arrived
		Viewer viewer = new Viewer(id, who, demo);
		viewer.control = demo == null && Boolean.TRUE.equals(obj.bool("control")) && runtime.controlAllowed();
		viewers.put(id, viewer);
		lastViewerAt = System.currentTimeMillis();
		runtime.ensureAssets();
		hub.attach(viewer.queue, demo);
		tellDimensions(viewer);
		viewer.queue.enqueue(status(viewer), false);
		if (demo == null) {
			LogOnce.logger().info("Liveview: {} is watching", who);
		} else {
			// once a run: visitors come and go all day
			LogOnce.info("demo", "Liveview: mcstats.live is showing this server to visitors. They can only look, near the locations its admins made public (Admin, then Liveview, on the dashboard).");
		}
	}

	private static Demo demo(Json.Obj box) {
		String dimension = box.string("dimension");
		Double x = box.number("x"), y = box.number("y"), z = box.number("z"), radius = box.number("radius");
		if (dimension == null || !DIMENSION.matcher(dimension).matches() || !finite(x, MAX_HORIZONTAL) || !finite(y, MAX_VERTICAL)
				|| !finite(z, MAX_HORIZONTAL) || !finite(radius, Demo.MAX_RADIUS) || radius <= 0) {
			return null;
		}
		String from = box.string("terrain");
		Demo.Terrain terrain = Boolean.TRUE.equals(box.bool("copy")) ? Demo.Terrain.COPY
				: "copied".equals(from) ? Demo.Terrain.COPIED
				: "keep".equals(from) ? Demo.Terrain.KEEP
				: Demo.Terrain.SENT;
		return new Demo(dimension, x, y, z, radius.intValue(), terrain);
	}

	/** What the dashboard's copy already has around a place, so only the rest is sent. */
	private void has(ByteBuffer in) {
		if (in.remaining() < 4 || in.get() != 3) {
			return;
		}
		Viewer viewer = viewers.get(in.getShort() & 0xFFFF);
		boolean last = (in.get() & 1) != 0;
		if (viewer == null || viewer.demo == null || viewer.demo.terrain() != Demo.Terrain.KEEP) {
			return;
		}
		Map<SectionId, Long> hashes = new java.util.HashMap<>();
		while (in.remaining() >= HAS_BYTES) {
			int cx = in.getShort(), sy = in.getShort(), cz = in.getShort();
			hashes.put(viewer.demo.real(cx, sy, cz), in.getLong());
		}
		hub.has(viewer.queue, hashes, last);
	}

	/**
	 * What an admin's page has kept from before (2.27.0): 4, u16 viewer, u8 length and the dimension's name, i32 chunk x and z to count
	 * from, then for each section i16 x, y and z and its i64 hash.
	 */
	private void cached(ByteBuffer in) {
		if (in.remaining() < 4 || in.get() != 4) {
			return;
		}
		Viewer viewer = viewers.get(in.getShort() & 0xFFFF);
		byte[] name = new byte[in.get() & 0xFF];
		if (viewer == null || viewer.demo != null || in.remaining() < name.length + 8) {
			return;
		}
		in.get(name);
		String dimension = new String(name, StandardCharsets.UTF_8);
		int x = in.getInt(), z = in.getInt();
		Map<SectionId, Long> hashes = new java.util.HashMap<>();
		while (in.remaining() >= HAS_BYTES) {
			int cx = x + in.getShort(), sy = in.getShort(), cz = z + in.getShort();
			hashes.put(new SectionId(dimension, cx, sy, cz), in.getLong());
		}
		hub.cached(viewer.queue, hashes);
	}

	/** Sections it was told are as it has them, and it hasn't got: {"type":"missing","dimension","s":[[cx,sy,cz],…]}. */
	private void missing(Viewer viewer, Json.Obj obj) {
		String dimension = obj.string("dimension");
		if (viewer.demo != null || dimension == null || !(obj.get("s") instanceof Json.Arr list)) {
			return;
		}
		List<SectionId> ids = new ArrayList<>();
		for (Json.Value value : list.items()) {
			if (value instanceof Json.Arr at && at.items().size() == 3 && at.items().get(0) instanceof Json.Num cx
					&& at.items().get(1) instanceof Json.Num sy && at.items().get(2) instanceof Json.Num cz) {
				ids.add(new SectionId(dimension, (int) cx.value(), (int) sy.value(), (int) cz.value()));
			}
		}
		hub.missing(viewer.queue, ids);
	}

	private String status(Viewer viewer) {
		return viewer.demo == null ? runtime.status(viewer.control) : runtime.demoStatus(viewer.queue);
	}

	/** An admin's page hears which dimensions there are when it opens, and again when that changes. */
	private void tellDimensions(Viewer viewer) {
		String now = runtime.dimensions();
		if (viewer.demo == null && now != null && !now.equals(viewer.dimensions)) {
			viewer.dimensions = now;
			viewer.queue.enqueue(now, false);
		}
	}

	private void gone(int id) {
		Viewer viewer = viewers.remove(id);
		if (viewer == null) {
			return;
		}
		viewer.queue.shutdown();
		hub.detach(viewer.queue);
		lastViewerAt = System.currentTimeMillis();
		if (viewer.demo == null) {
			LogOnce.logger().info("Liveview: {} stopped watching", viewer.who);
		}
	}

	private void control(int id, boolean on) {
		Viewer viewer = viewers.get(id);
		if (viewer == null || viewer.demo != null) {
			return; // a demo never gets controls, whoever asks
		}
		boolean next = on && runtime.controlAllowed();
		if (next != viewer.control) {
			viewer.control = next;
			LogOnce.logger().info("Liveview: {} switched controls {}", viewer.who, next ? "on" : "off");
		}
		viewer.queue.enqueue(runtime.status(viewer.control), false);
	}

	private void fail(Viewer viewer, String code) {
		text("x{\"v\":" + viewer.id + ",\"code\":\"" + code + "\"}");
		gone(viewer.id);
	}

	/** One message from a viewer's page: the same protocol the page always spoke, plus {@code command}. */
	private void viewerMessage(Viewer viewer, String message) {
		if (message.getBytes(StandardCharsets.UTF_8).length > MAX_TEXT_BYTES) {
			fail(viewer, "oversize");
			return;
		}
		Json.Value parsed;
		try {
			parsed = Json.parse(message);
		} catch (Json.JsonException e) {
			fail(viewer, "bad_message");
			return;
		}
		if (!(parsed instanceof Json.Obj obj)) {
			fail(viewer, "bad_message");
			return;
		}
		Double protocol = obj.number("protocol");
		if (protocol != null && protocol != 1.0d) {
			fail(viewer, "protocol_mismatch");
			return;
		}
		String type = obj.string("type");
		if (type == null) {
			fail(viewer, "bad_message");
			return;
		}
		Outbound queue = viewer.queue;
		if (viewer.demo != null && !DEMO_MAY.contains(type)) {
			return; // a visitor can look at things and nothing else
		}
		switch (type) {
			case "subscribe_inventory", "unsubscribe_inventory" -> {
				UUID uuid;
				try {
					String raw = obj.string("uuid");
					uuid = raw == null ? null : UUID.fromString(raw);
				} catch (IllegalArgumentException e) {
					uuid = null;
				}
				if (uuid == null) {
					fail(viewer, "bad_message");
				} else if (type.equals("subscribe_inventory")) {
					hub.subscribeInventory(queue, uuid);
				} else {
					hub.unsubscribeInventory(queue, uuid);
				}
			}
			case "camera" -> camera(viewer, obj);
			case "visit" -> visit(viewer, obj);
			case "cache" -> hub.caches(queue);
			case "eyes" -> eyes(viewer, obj);
			case "missing" -> missing(viewer, obj);
			case "view" -> hub.showing(queue, !Boolean.FALSE.equals(obj.bool("world")));
			case "open_container" -> {
				String dimension = obj.string("dimension");
				Integer x = obj.integer("x"), y = obj.integer("y"), z = obj.integer("z");
				if (!position(dimension, x, y, z)) {
					fail(viewer, "bad_message");
				} else {
					hub.openContainer(queue, dimension, x, y, z);
				}
			}
			case "close_container" -> hub.closeContainer(queue);
			case "container_move" -> containerMove(viewer, obj);
			case "command" -> command(viewer, obj);
			default -> LogOnce.info("inbound-" + type, "Liveview ignored a page message of type " + type);
		}
	}

	/** All a visitor's page can send: where its camera is, and whose inventory or which container it looks at. */
	private static final java.util.Set<String> DEMO_MAY = java.util.Set.of("camera", "eyes", "subscribe_inventory", "unsubscribe_inventory", "open_container", "close_container");

	/** The three places an item move can use: the open container, the player's inventory, their ender chest. */
	private static boolean side(String code) {
		return "c".equals(code) || "p".equals(code) || "e".equals(code);
	}

	private static final java.util.regex.Pattern ITEM_ID = java.util.regex.Pattern.compile("[a-z0-9_.-]+:[a-z0-9_./-]+");

	private static boolean position(String dimension, Integer x, Integer y, Integer z) {
		return dimension != null && DIMENSION.matcher(dimension).matches() && x != null && y != null && z != null
				&& Math.abs(x) <= MAX_HORIZONTAL && Math.abs(z) <= MAX_HORIZONTAL && Math.abs(y) <= MAX_VERTICAL;
	}

	private void camera(Viewer viewer, Json.Obj obj) {
		String dimension = obj.string("dimension");
		Double x = obj.number("x"), y = obj.number("y"), z = obj.number("z");
		if (dimension == null || !DIMENSION.matcher(dimension).matches() || !finite(x, MAX_HORIZONTAL) || !finite(y, MAX_VERTICAL) || !finite(z, MAX_HORIZONTAL)) {
			fail(viewer, "bad_message");
			return;
		}
		// 2.30.0: where it flew from since the last one, when it only flew: it may have gone into a portal on the way
		Double fx = obj.number("fx"), fy = obj.number("fy"), fz = obj.number("fz");
		if (viewer.demo == null && fx != null && fy != null && fz != null
				&& finite(fx, MAX_HORIZONTAL) && finite(fy, MAX_VERTICAL) && finite(fz, MAX_HORIZONTAL)
				&& Math.abs(x - fx) <= MAX_FLOWN && Math.abs(y - fy) <= MAX_FLOWN && Math.abs(z - fz) <= MAX_FLOWN) {
			hub.flew(new PlayerHub.Flight(viewer.queue, dimension, fx, fy, fz, x, y, z));
		}
		long now = System.currentTimeMillis();
		if (dimension.equals(viewer.cameraDimension) && now - viewer.cameraAt < CAMERA_INTERVAL_MS) {
			return;
		}
		viewer.cameraAt = now;
		viewer.cameraDimension = dimension;
		hub.camera(viewer.queue, dimension, x, y, z);
	}

	/** {"type":"visit","dimension","from","x","y","z"}: a dimension picked on the page, and where the camera was. Answered with "arrive" (mc.Arrivals). */
	private void visit(Viewer viewer, Json.Obj obj) {
		String dimension = obj.string("dimension"), from = obj.string("from");
		Double x = obj.number("x"), y = obj.number("y"), z = obj.number("z");
		if (dimension == null || from == null || !DIMENSION.matcher(dimension).matches() || !DIMENSION.matcher(from).matches()
				|| !finite(x, MAX_HORIZONTAL) || !finite(y, MAX_VERTICAL) || !finite(z, MAX_HORIZONTAL)) {
			fail(viewer, "bad_message");
			return;
		}
		hub.visit(new PlayerHub.Visit(viewer.queue, dimension, from, x, y, z));
	}

	/** {"type":"eyes","at":[[x,y,z],…]}: only from the dashboard itself, keeping its copy (hub.eyes); a visitor's are ignored there. */
	private void eyes(Viewer viewer, Json.Obj obj) {
		List<double[]> at = new ArrayList<>();
		if (obj.get("at") instanceof Json.Arr list) {
			for (Json.Value value : list.items()) {
				if (at.size() < MAX_EYES && value instanceof Json.Arr one && one.items().size() == 3 && one.items().get(0) instanceof Json.Num x
						&& one.items().get(1) instanceof Json.Num y && one.items().get(2) instanceof Json.Num z
						&& finite(x.value(), MAX_HORIZONTAL) && finite(y.value(), MAX_VERTICAL) && finite(z.value(), MAX_HORIZONTAL)) {
					at.add(new double[] {x.value(), y.value(), z.value()});
				}
			}
		}
		hub.eyes(viewer.queue, at);
	}

	private static boolean finite(Double value, double limit) {
		return value != null && Double.isFinite(value) && Math.abs(value) <= limit;
	}

	/**
	 * {"type":"command","id","command"}: runs as the server console and answers {"type":"command_result","id","ok",
	 * "lines"}, or "locked":true when this viewer hasn't switched controls on (which needs the dashboard's Liveview controls permission).
	 * Refused too, without "locked", unless the owner turned commands on in the config file (liveview_commands, 2.35.0).
	 */
	private void command(Viewer viewer, Json.Obj obj) {
		Double rawId = obj.number("id");
		long id = rawId == null ? 0 : rawId.longValue();
		if (!viewer.control || !runtime.controlAllowed()) {
			viewer.queue.enqueue("{\"type\":\"command_result\",\"id\":" + id + ",\"ok\":false,\"locked\":true,\"lines\":[\"Controls are locked.\"]}", false);
			return;
		}
		if (!runtime.commandsAllowed()) {
			viewer.queue.enqueue(commandResult(id, false, List.of("Console commands are off on this server. To allow them, set liveview_commands=true in mcstats-chat.properties.")), false);
			return;
		}
		String command = obj.string("command");
		if (command != null) {
			command = command.strip();
			if (command.startsWith("/")) {
				command = command.substring(1);
			}
		}
		if (command == null || command.isEmpty() || command.length() > MAX_COMMAND_CHARS || command.indexOf('\n') >= 0 || command.indexOf('\r') >= 0) {
			viewer.queue.enqueue(commandResult(id, false, List.of("That isn't a command the server can run.")), false);
			return;
		}
		if (!viewer.mayRunCommand()) {
			viewer.queue.enqueue(commandResult(id, false, List.of("Too many commands at once; wait a few seconds.")), false);
			return;
		}
		AdminCommands commands = runtime.commands();
		if (commands == null) {
			viewer.queue.enqueue(commandResult(id, false, List.of("The server is still starting.")), false);
			return;
		}
		LogOnce.logger().info("Liveview command from {}: /{}", viewer.who, command);
		commands.run(command).orTimeout(10, TimeUnit.SECONDS).whenComplete((outcome, error) -> {
			if (error instanceof java.util.concurrent.TimeoutException) {
				viewer.queue.enqueue(commandResult(id, false, List.of("The server did not finish the command within 10 seconds.")), false);
			} else if (error != null || outcome == null) {
				viewer.queue.enqueue(commandResult(id, false, List.of("The command failed: " + (error == null ? "no result" : String.valueOf(error.getMessage())))), false);
			} else {
				viewer.queue.enqueue(commandResult(id, outcome.success(), outcome.lines()), false);
			}
		});
	}

	private static String commandResult(long id, boolean ok, List<String> lines) {
		String body = Messages.commandResult(ok, lines); // {"ok":…,"lines":[…]}
		return "{\"type\":\"command_result\",\"id\":" + id + "," + body.substring(1);
	}

	/** Moving items in an open container: needs controls on, like commands. Answers {"type":"container_result",…}. */
	private void containerMove(Viewer viewer, Json.Obj obj) {
		Double rawId = obj.number("id");
		long id = rawId == null ? 0 : rawId.longValue();
		Outbound out = viewer.queue;
		if (!viewer.control || !runtime.controlAllowed()) {
			out.enqueue("{\"type\":\"container_result\",\"id\":" + id + ",\"ok\":false,\"locked\":true,\"message\":\"Controls are locked.\"}", false);
			return;
		}
		String dimension = obj.string("dimension");
		Integer x = obj.integer("x"), y = obj.integer("y"), z = obj.integer("z");
		Integer fromSlot = obj.integer("fromSlot"), toSlot = obj.integer("toSlot"), amount = obj.integer("amount"), count = obj.integer("count");
		String from = obj.string("from"), to = obj.string("to"), rawPlayer = obj.string("player"), item = obj.string("item");
		UUID player;
		try {
			player = rawPlayer == null || rawPlayer.isEmpty() ? null : UUID.fromString(rawPlayer);
		} catch (IllegalArgumentException e) {
			player = null;
		}
		boolean sides = side(from) && side(to);
		boolean needsPlace = "c".equals(from) || "c".equals(to);
		if (!sides || (needsPlace && !position(dimension, x, y, z)) || fromSlot == null || toSlot == null || amount == null || amount < 0 || amount > 3
				|| (count != null && (count < 0 || count > 99)) || (item != null && (item.length() > 120 || !ITEM_ID.matcher(item).matches()))) {
			out.enqueue("{\"type\":\"container_result\",\"id\":" + id + ",\"ok\":false,\"message\":\"That move doesn't make sense.\"}", false);
			return;
		}
		AdminCommands commands = runtime.commands();
		if (commands == null) {
			out.enqueue("{\"type\":\"container_result\",\"id\":" + id + ",\"ok\":false,\"message\":\"The server is still starting.\"}", false);
			return;
		}
		// what was moved is logged by the move itself (ContainerEditor), right after this line
		LogOnce.logger().info("Liveview item move by {}:", viewer.who);
		commands.moveItem(new AdminCommands.ItemMove(needsPlace ? dimension : null, needsPlace ? x : 0, needsPlace ? y : 0, needsPlace ? z : 0,
				player, from.charAt(0), fromSlot, to.charAt(0), toSlot, amount, count == null ? 0 : count, item))
				.whenComplete((outcome, error) -> {
					boolean ok = error == null && outcome != null && outcome.success();
					String message = error != null || outcome == null || outcome.lines().isEmpty() ? "" : outcome.lines().get(0);
					StringBuilder json = new StringBuilder("{\"type\":\"container_result\",\"id\":").append(id).append(",\"ok\":").append(ok).append(",\"message\":");
					Messages.appendString(json, message);
					out.enqueue(json.append('}').toString(), false);
					hub.refreshSoon();
				});
	}

	private static String clean(String who) {
		if (who == null || who.isBlank()) {
			return "someone";
		}
		String text = who.replaceAll("[\\p{Cntrl}\\s]+", " ").strip();
		return text.length() > 120 ? text.substring(0, 120) : text;
	}

	// ---------- outbound ----------

	private void text(String frame) {
		synchronized (work) {
			if (texts.size() < 256) {
				texts.addLast(frame);
			}
			work.notifyAll();
		}
	}

	private void wake() {
		synchronized (work) {
			work.notifyAll();
		}
	}

	private boolean hasWork() {
		if (!texts.isEmpty() || !assetJobs.isEmpty()) {
			return true;
		}
		for (Viewer viewer : viewers.values()) {
			if (viewer.queue.pendingCount() > 0) {
				return true;
			}
		}
		return false;
	}

	/** The only thread that writes to the socket: java.net.http allows one send at a time. */
	private void sendLoop(WebSocket ws) {
		long lastBatch = 0, lastPing = System.currentTimeMillis(), lastStatus = 0;
		AssetJob job = null;
		int jobOffset = 0;
		try {
			while (socket == ws) {
				String textFrame = null;
				synchronized (work) {
					if (!hasWork() && job == null) {
						work.wait(500);
					}
					textFrame = texts.pollFirst();
					if (job == null) {
						job = assetJobs.pollFirst();
						jobOffset = 0;
					}
				}
				long now = System.currentTimeMillis();
				if (now - lastHeard > DEAD_MS) {
					lost(ws, "no answer");
					ws.abort();
					return;
				}
				if (viewers.isEmpty() && now - lastViewerAt > IDLE_CLOSE_MS) {
					disconnect("nobody is watching");
					return;
				}
				if (textFrame != null) {
					ws.sendText(textFrame, true).get(SEND_TIMEOUT_SECONDS, TimeUnit.SECONDS);
					continue;
				}
				if (now - lastPing > PING_MS) {
					lastPing = now;
					ws.sendText("ping", true).get(SEND_TIMEOUT_SECONDS, TimeUnit.SECONDS);
				}
				if (now - lastStatus > STATUS_MS) {
					lastStatus = now;
					for (Viewer viewer : viewers.values()) {
						viewer.queue.enqueue(status(viewer), true);
						tellDimensions(viewer);
					}
					stopDemosWhenBusy(now);
				}
				// assets, one chunk after another (finishing a file moves straight on to the next) up to the pass budget
				int assetBytes = 0;
				while (job != null && assetBytes < ASSET_BYTES_PER_PASS) {
					AssetStore.Entry entry = assets.get(job.name());
					byte[] bytes = entry == null ? new byte[0] : entry.bytes();
					int length = Math.min(ASSET_CHUNK_BYTES, bytes.length - jobOffset);
					boolean last = jobOffset + length >= bytes.length;
					byte[] type = (entry == null ? "" : entry.contentType()).getBytes(StandardCharsets.UTF_8);
					ByteBuffer chunk = ByteBuffer.allocate(8 + type.length + length);
					chunk.put((byte) 2).putInt(job.id()).put((byte) ((last ? 1 : 0) | (entry == null ? 2 : 0)));
					chunk.putShort((short) type.length).put(type).put(bytes, jobOffset, length).flip();
					ws.sendBinary(chunk, true).get(SEND_TIMEOUT_SECONDS, TimeUnit.SECONDS);
					jobOffset += length;
					assetBytes += Math.max(length, 1);
					if (last) {
						synchronized (work) {
							job = assetJobs.pollFirst();
						}
						jobOffset = 0;
					}
				}
				// one frame for every viewer, at most every BATCH_MS
				boolean due;
				synchronized (work) {
					long since = System.currentTimeMillis() - lastBatch;
					if (job == null && texts.isEmpty() && since < (moved ? MOVED_MS : ALONG_MS)) {
						work.wait((moved ? MOVED_MS : ALONG_MS) - since);
						since = System.currentTimeMillis() - lastBatch;
					}
					due = since >= (moved ? MOVED_MS : ALONG_MS);
				}
				if (due) {
					if (moved) {
						Thread.sleep(1); // the other viewers' are being written this very moment
						moved = false;
					}
					byte[] batch = batch();
					if (batch != null) {
						lastBatch = System.currentTimeMillis();
						ws.sendBinary(ByteBuffer.wrap(batch), true).get(SEND_TIMEOUT_SECONDS, TimeUnit.SECONDS);
					}
				}
			}
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		} catch (Throwable thrown) {
			lost(ws, thrown.getClass().getSimpleName() + (thrown.getMessage() != null ? ": " + thrown.getMessage() : ""));
			ws.abort();
		}
	}

	/** Everything waiting for the pages, up to {@link #MAX_BATCH_BYTES}; null when there is nothing. */
	private byte[] batch() {
		ByteArrayOutputStream out = null;
		int budget = MAX_BATCH_BYTES, demoBudget = MAX_DEMO_BATCH_BYTES;
		// the server's own admins first; then the demos, a different one first each time so they share what they may have
		List<Viewer> order = new ArrayList<>(), demos = new ArrayList<>();
		for (Viewer viewer : viewers.values()) {
			(viewer.demo == null ? order : demos).add(viewer);
		}
		if (demos.size() > 1) {
			java.util.Collections.rotate(demos, demoTurn++ % demos.size());
		}
		order.addAll(demos);
		for (Viewer viewer : order) {
			boolean demo = viewer.demo != null;
			if (budget <= 0 || (demo && demoBudget <= 0)) {
				break;
			}
			byte[] frames = viewer.queue.drain(demo ? Math.min(budget, demoBudget) : budget);
			if (frames == null) {
				continue;
			}
			if (out == null) {
				out = new ByteArrayOutputStream(frames.length + 16);
				out.write(1);
			}
			out.write(viewer.id >>> 8);
			out.write(viewer.id);
			writeInt(out, frames.length);
			out.writeBytes(frames);
			budget -= frames.length;
			if (demo) {
				demoBudget -= frames.length;
			}
		}
		return out == null ? null : out.toByteArray();
	}

	/** Demos come after the server's players: when its ticks have been slow for a while, they are sent away. */
	private void stopDemosWhenBusy(long now) {
		double mspt = runtime.hasDemos() ? runtime.mspt() : 0;
		busySince = mspt <= BUSY_MSPT ? 0 : busySince == 0 ? now : busySince;
		strugglingSince = mspt <= STRUGGLING_MSPT ? 0 : strugglingSince == 0 ? now : strugglingSince;
		boolean busy = busySince != 0 && now - busySince >= BUSY_MS, struggling = strugglingSince != 0 && now - strugglingSince >= BUSY_MS;
		if (!busy) {
			return;
		}
		for (Viewer viewer : List.copyOf(viewers.values())) {
			if (viewer.demo != null && (struggling || !viewer.demo.light())) {
				fail(viewer, "busy");
			}
		}
	}

	private static void writeInt(ByteArrayOutputStream out, int value) {
		out.write(value >>> 24);
		out.write(value >>> 16);
		out.write(value >>> 8);
		out.write(value);
	}

	/** Sender thread: whose turn it is to be first among the demos. */
	private int demoTurn;

	private record AssetJob(int id, String name) {
	}

	/** One page watching. Its queue is what the hubs write to; the sender drains it into the next batch. */
	private final class Viewer {
		private final int id;
		private final String who;
		/** The box a visitor is held to; null for an admin on the dashboard. */
		private final Demo demo;
		private final long since = System.currentTimeMillis();
		private final ViewerQueue queue = new ViewerQueue();
		private volatile boolean control;
		/** The list of dimensions it was told last. */
		private volatile String dimensions;
		private long cameraAt;
		private String cameraDimension;
		private final ArrayDeque<Long> commandTimes = new ArrayDeque<>();

		private Viewer(int id, String who, Demo demo) {
			this.id = id;
			this.who = who;
			this.demo = demo;
		}

		private synchronized boolean mayRunCommand() {
			long now = System.currentTimeMillis();
			while (!commandTimes.isEmpty() && now - commandTimes.peekFirst() > 10_000) {
				commandTimes.removeFirst();
			}
			if (commandTimes.size() >= COMMANDS_PER_10S) {
				return false;
			}
			commandTimes.addLast(now);
			return true;
		}
	}

	/**
	 * A viewer's outbound queue, with the rules the page's own socket always had: at most 256 waiting; when it is full,
	 * droppable messages (movement) go first, then the oldest terrain section (the hub sends it again), then the oldest
	 * message. Terrain has a line of its own behind everything else (2.27.0): there can be megabytes of it, and players would
	 * stand still on the page until it had all gone.
	 */
	private final class ViewerQueue implements Outbound {
		private static final int CAP = 256;
		private final Object lock = new Object();
		private final ArrayDeque<Item> pending = new ArrayDeque<>();
		private final ArrayDeque<Item> terrain = new ArrayDeque<>();
		private boolean open = true;
		private int sections;

		@Override
		public boolean enqueue(String json, boolean droppable) {
			SectionId evicted = null;
			synchronized (lock) {
				if (!open) {
					return false;
				}
				if (pending.size() + terrain.size() >= CAP) {
					if (droppable) {
						hub.noteDroppedDelta();
						LogOnce.warn("outbound-drop", "Liveview dropped a movement update because a viewer is behind", null);
						return false;
					}
					evicted = makeRoom();
				}
				pending.addLast(new Item(json.getBytes(StandardCharsets.UTF_8), false, null, droppable));
			}
			if (evicted != null) {
				hub.sectionDropped(this, evicted);
			}
			if (json.startsWith(Messages.MOVED)) {
				moved = true;
			}
			wake();
			return true;
		}

		@Override
		public boolean enqueueTerrain(String json) {
			synchronized (lock) {
				if (!open) {
					return false;
				}
				terrain.addLast(new Item(json.getBytes(StandardCharsets.UTF_8), false, null, false));
			}
			wake();
			return true;
		}

		@Override
		public boolean enqueueSection(byte[] frame, SectionId id) {
			SectionId evicted = null;
			boolean accepted;
			synchronized (lock) {
				if (!open) {
					return false;
				}
				if (pending.size() + terrain.size() >= CAP) {
					evicted = makeRoom();
				}
				accepted = pending.size() + terrain.size() < CAP;
				if (accepted) {
					terrain.addLast(new Item(frame, true, id, false));
					sections++;
				}
			}
			if (evicted != null) {
				hub.sectionDropped(this, evicted);
			}
			if (!accepted) {
				hub.sectionDropped(this, id);
			} else {
				wake();
			}
			return accepted;
		}

		private SectionId makeRoom() {
			var iterator = pending.iterator();
			while (iterator.hasNext()) {
				if (iterator.next().droppable()) {
					iterator.remove();
					hub.noteDroppedDelta();
					LogOnce.warn("outbound-drop", "Liveview dropped a queued message because a viewer is behind", null);
					return null;
				}
			}
			iterator = terrain.iterator();
			while (iterator.hasNext()) {
				Item item = iterator.next();
				if (item.binary()) {
					iterator.remove();
					sections--;
					LogOnce.warn("outbound-drop-section", "Liveview dropped a queued section frame because a viewer is behind; it is resent", null);
					return item.section();
				}
			}
			if (!pending.isEmpty()) {
				pending.removeFirst();
				LogOnce.warn("outbound-drop", "Liveview dropped a queued message because a viewer is behind", null);
			}
			return null;
		}

		/** Frames for the page, as many as fit in {@code budget} bytes (always at least one); null when empty. */
		private byte[] drain(int budget) {
			synchronized (lock) {
				if (pending.isEmpty() && terrain.isEmpty()) {
					return null;
				}
				ByteArrayOutputStream out = new ByteArrayOutputStream(Math.min(budget, 64 * 1024));
				while (!pending.isEmpty() || !terrain.isEmpty()) {
					ArrayDeque<Item> from = pending.isEmpty() ? terrain : pending;
					Item item = from.peekFirst();
					if (out.size() > 0 && out.size() + 5 + item.bytes().length > budget) {
						break;
					}
					from.removeFirst();
					if (item.binary()) {
						sections--;
					}
					out.write(item.binary() ? 1 : 0);
					writeInt(out, item.bytes().length);
					out.writeBytes(item.bytes());
				}
				return out.toByteArray();
			}
		}

		@Override
		public int pendingCount() {
			synchronized (lock) {
				return pending.size() + terrain.size();
			}
		}

		@Override
		public int pendingSections() {
			synchronized (lock) {
				return sections;
			}
		}

		@Override
		public void close() {
			shutdown();
		}

		private void shutdown() {
			synchronized (lock) {
				open = false;
				pending.clear();
				terrain.clear();
				sections = 0;
			}
		}

		private record Item(byte[] bytes, boolean binary, SectionId section, boolean droppable) {
		}
	}

	private final class Listener implements WebSocket.Listener {
		private final StringBuilder parts = new StringBuilder();
		private final ByteArrayOutputStream binary = new ByteArrayOutputStream();

		@Override
		public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
			lastHeard = System.currentTimeMillis();
			parts.append(data);
			if (last) {
				String message = parts.toString();
				parts.setLength(0);
				if (message.length() <= 2 * MAX_TEXT_BYTES) {
					handle(ws, message);
				}
			} else if (parts.length() > 4 * MAX_TEXT_BYTES) {
				parts.setLength(0);
			}
			ws.request(1);
			return null;
		}

		@Override
		public CompletionStage<?> onBinary(WebSocket ws, ByteBuffer data, boolean last) {
			lastHeard = System.currentTimeMillis();
			if (binary.size() + data.remaining() <= MAX_BINARY_BYTES) {
				byte[] bytes = new byte[data.remaining()];
				data.get(bytes);
				binary.writeBytes(bytes);
			}
			if (last) {
				byte[] message = binary.toByteArray();
				binary.reset();
				try {
					has(ByteBuffer.wrap(message));
					cached(ByteBuffer.wrap(message));
				} catch (Throwable thrown) {
					LogOnce.warn("relay-binary", "Liveview ignored a malformed message from the dashboard", thrown);
				}
			}
			ws.request(1);
			return null;
		}

		@Override
		public CompletionStage<?> onPong(WebSocket ws, ByteBuffer message) {
			lastHeard = System.currentTimeMillis();
			ws.request(1);
			return null;
		}

		@Override
		public CompletionStage<?> onClose(WebSocket ws, int code, String reason) {
			lost(ws, reason == null || reason.isEmpty() ? "code " + code : reason);
			return null;
		}

		@Override
		public void onError(WebSocket ws, Throwable error) {
			lost(ws, error.getClass().getSimpleName());
		}
	}
}
