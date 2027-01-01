package dev.mcserverstats.chatlog;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HexFormat;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.regex.Pattern;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

// Queues messages in memory and POSTs them to the dashboard in batches from a background
// thread, so the game never waits on the network. If the dashboard can't be reached, messages
// wait in the queue and are retried with backoff; anything still unsent at shutdown is saved
// to disk and sent after the next start. Each message has a unique id, so a retry of a batch
// that actually arrived is ignored by the dashboard.
final class Uploader {
	private static final int BATCH = 100;
	private static final int MAX_QUEUE = 20_000;
	private static final long FLUSH_MS = 3_000;
	private static final long MAX_BACKOFF_MS = 5 * 60_000;
	private static final long REPEAT_WARNING_MS = 10 * 60_000;
	// /api/ingest/pack takes at most 4 MB a request: the base64 of the files plus a little JSON around each.
	private static final int MAX_PACK_BODY = 3_900_000;
	private static final Pattern SHA1 = Pattern.compile("[0-9a-f]{40}");

	private final Path configFile;
	private final Path pendingFile;
	private final String userAgent;
	private final String runId = HexFormat.of().formatHex(new SecureRandom().generateSeed(6));
	private final AtomicLong seq = new AtomicLong();
	private final ArrayDeque<JsonObject> queue = new ArrayDeque<>();
	// Each player's latest gear report waiting to be sent (a newer one replaces an unsent older one).
	private final Map<UUID, JsonObject> gear = new LinkedHashMap<>();
	// The same for each player's advancements, and the advancement tree when it has yet to be sent.
	private final Map<UUID, JsonObject> advancements = new LinkedHashMap<>();
	private JsonObject advancementTree;
	// The latest list of who's online, until it's sent (a newer one replaces it).
	private JsonObject online;
	// The pictures and models custom items' looks name, by SHA-1 (PackLooks), for when the dashboard asks for them.
	private volatile Function<String, PackLooks.Asset> packAssets;
	private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

	private volatile Config config = Config.EMPTY;
	private long configModified = -1;
	private ScheduledExecutorService exec;
	private volatile long lastFlush;
	// What the dashboard last said about the web chat connection (in its answer to the online list): when it
	// first said it doesn't have it, in the current run of such answers (0 once it says it does), and when
	// it last said so. WebChatLink reconnects when this goes on too long.
	private volatile long linkDownSince;
	private volatile long linkDownLast;
	// this server's pages on the dashboard, as the last upload that got in said (X-MCS-Page, 2.7.1); null until then
	private volatile String page;
	// told who came from another of the network's servers, from the online list's answer (2.38.0)
	private volatile Consumer<List<UUID>> moved;
	// mcstats.live last said it doesn't know this key (2.39.0): told once each time it starts, and while it's so operators hear
	// how to link the server again (Setup)
	private volatile boolean refused;
	private volatile Runnable onRefused;
	private volatile Consumer<Config> onCode;
	private long nextAttempt;
	private long backoff;
	private String lastWarning;
	private long lastWarningAt;
	private int dropped;
	private boolean connected;

	// userAgent: the same as the web chat connection's ("mcstats-chat/2.9.4 (Minecraft 26.2) Paper", 2.9.4), so the
	// dashboard knows the game and the edition from the uploads too and offers the jar that will load. Before 2.9.4
	// it was just "mcstats-chat/<version>", which a server with web chat and Liveview off never said more than.
	Uploader(Path configFile, Path pendingFile, String userAgent) {
		this.configFile = configFile;
		this.pendingFile = pendingFile;
		this.userAgent = userAgent;
		reloadConfig();
	}

	// record_chat (2.16.0): false keeps players' chat, /say and /me out of the chat log.
	boolean recordChat() {
		return config.recordChat();
	}

	boolean systemMessages() {
		return config.systemMessages();
	}

	Config config() {
		return config;
	}

	// Called from the server thread.
	void add(String kind, UUID uuid, String name, JsonArray display, JsonArray rich, String text) {
		add(kind, uuid, name, display, rich, text, null);
	}

	// via: "web" for chat sent from the dashboard, "discord" for chat sent from Discord (2.4.0).
	void add(String kind, UUID uuid, String name, JsonArray display, JsonArray rich, String text, String via) {
		add(kind, uuid, name, display, rich, text, via, null);
	}

	// death: for a death message, how it happened ({ cause, killer?, killer_uuid?, mob?, weapon? }).
	void add(String kind, UUID uuid, String name, JsonArray display, JsonArray rich, String text, String via, JsonObject death) {
		if (text == null || text.isBlank()) return;
		enqueue(runId + "-" + seq.incrementAndGet(), kind, uuid, name, display, rich, text, via, death);
	}

	// A server message every server of a network sends at once (2.38.0): they give it the same id, so the dashboard keeps it once.
	void addShared(String id, String text) {
		enqueue(id, "system", null, null, null, null, text, null, null);
	}

	private void enqueue(String id, String kind, UUID uuid, String name, JsonArray display, JsonArray rich, String text, String via, JsonObject death) {
		JsonObject e = new JsonObject();
		e.addProperty("id", id);
		e.addProperty("ts", System.currentTimeMillis());
		e.addProperty("kind", kind);
		if (uuid != null) e.addProperty("uuid", uuid.toString());
		if (name != null) e.addProperty("name", name);
		if (display != null) e.add("display", display);
		if (rich != null) e.add("rich", rich);
		e.addProperty("text", text);
		if (via != null) e.addProperty("via", via);
		if (death != null) e.add("death", death);
		synchronized (queue) {
			queue.addLast(e);
			while (queue.size() > MAX_QUEUE) {
				queue.removeFirst();
				dropped++;
			}
		}
	}

	// Send what's queued at the next tick rather than waiting out the batching delay (so a message
	// sent from the dashboard shows in its chat log quickly).
	void flushSoon() {
		lastFlush = 0;
	}

	void packAssets(Function<String, PackLooks.Asset> source) {
		packAssets = source;
	}

	// Called on the upload thread, with the players on the last list who were on another server of this network just before.
	void onMoved(Consumer<List<UUID>> to) {
		moved = to;
	}

	// Called on the upload thread, when the key stops being accepted.
	void onRefused(Runnable to) {
		onRefused = to;
	}

	// Called on the upload thread, every second while the config file has a setup code in place of a key.
	void onCode(Consumer<Config> to) {
		onCode = to;
	}

	boolean refused() {
		return refused;
	}

	// A key for this server (Setup): written in the config file, and used from the next tick. backend: null for what the file says.
	void link(String token, String backend) throws java.io.IOException {
		synchronized (configLock) {
			Config.link(configFile, token, backend);
			configModified = -1;
		}
		page = null; // the old page's, if it was linked to another one
		lastFlush = 0;
	}

	// Called from the server thread.
	void addGear(UUID player, JsonObject report) {
		synchronized (gear) {
			gear.remove(player);
			gear.put(player, report);
		}
	}

	// Called from the server thread.
	void addAdvancements(UUID player, JsonObject report) {
		synchronized (advancements) {
			advancements.remove(player);
			advancements.put(player, report);
		}
	}

	// Called from the server thread.
	void setAdvancementTree(JsonObject tree) {
		synchronized (advancements) {
			advancementTree = tree;
		}
	}

	// Called from the server thread.
	void setOnline(JsonObject report) {
		synchronized (this) {
			online = report;
		}
	}

	void start() {
		if (exec != null) return;
		loadPending();
		exec = Executors.newSingleThreadScheduledExecutor(r -> {
			Thread t = new Thread(r, "mcstats-chat-upload");
			t.setDaemon(true);
			return t;
		});
		exec.scheduleWithFixedDelay(this::tick, 1, 1, TimeUnit.SECONDS);
	}

	// One last try to send what's left (briefly, so shutdown isn't held up), then save the rest. Without flush (a
	// newer version taking over while the server runs, 2.15.0), it's all saved at once for that one to send.
	void stop(boolean flush) {
		if (exec == null) return;
		exec.shutdownNow();
		try {
			exec.awaitTermination(3, TimeUnit.SECONDS);
		} catch (InterruptedException ignored) {
			Thread.currentThread().interrupt();
		}
		exec = null;
		if (flush && config.ready()) {
			long deadline = System.currentTimeMillis() + 5_000;
			while (System.currentTimeMillis() < deadline && sendBatch(Duration.ofSeconds(4))) { }
			sendOnline(Duration.ofSeconds(3)); // "nobody's on" (OnlineReporter.stopping)
		}
		savePending();
	}

	private void tick() {
		try {
			reloadConfig();
			long now = System.currentTimeMillis();
			Consumer<Config> code = onCode;
			if (code != null && !config.ready() && !config.token().isEmpty()) code.accept(config);
			if (!config.ready() || now < nextAttempt) return;
			if (now - lastFlush < FLUSH_MS && size() < BATCH) return;
			lastFlush = now;
			while (sendBatch(Duration.ofSeconds(15))) { }
			if (now >= nextAttempt) sendOnline(Duration.ofSeconds(10));
			if (now >= nextAttempt) sendGear();
			if (now >= nextAttempt) sendAdvancements();
		} catch (Throwable t) {
			ChatLogMod.LOG.error("Chat upload failed unexpectedly", t);
		}
	}

	private int size() {
		synchronized (queue) {
			return queue.size();
		}
	}

	// Sends up to one batch. Returns true if it went through and more are waiting.
	private boolean sendBatch(Duration timeout) {
		List<JsonObject> batch;
		int lost;
		synchronized (queue) {
			batch = new ArrayList<>(Math.min(BATCH, queue.size()));
			for (JsonObject e : queue) {
				if (batch.size() == BATCH) break;
				batch.add(e);
			}
			lost = dropped;
			dropped = 0;
		}
		if (lost > 0) ChatLogMod.LOG.warn("Chat queue was full; the oldest {} messages were dropped", lost);
		if (batch.isEmpty()) return false;

		JsonArray events = new JsonArray();
		batch.forEach(events::add);
		JsonObject body = new JsonObject();
		body.add("events", events);

		Reply r = post(config.url(), body, timeout);
		if (r == null) return false;
		int status = r.status();
		String reply = r.body();
		if (status >= 200 && status < 300) {
			if (lastWarning != null) ChatLogMod.LOG.info("Chat log is reaching the dashboard again");
			else if (!connected) ChatLogMod.LOG.info("Chat log connected; messages are reaching the dashboard");
			connected = true;
			lastWarning = null;
			backoff = 0;
			remove(batch);
			return size() > 0;
		}
		if (status == 400 || status == 413) {
			// Retrying the same data won't help.
			ChatLogMod.LOG.error("Dashboard rejected {} chat messages (HTTP {}): {}", batch.size(), status, trim(reply));
			remove(batch);
			return size() > 0;
		}
		fail(why(status));
		return false;
	}

	private record Reply(int status, String body) {}

	// Where this server's pages are on the dashboard, as uploads say (X-MCS-Page, 2.7.1): what the tracking notice
	// and /mcstats page to when the web chat connection hasn't said, because web_chat=false never opens it. Null
	// until an upload has got in, or from a dashboard that doesn't say.
	String page() {
		return page;
	}

	// One POST with the token. Null if the dashboard couldn't be reached. X-MCS-Web-Chat (2.7.0) says whether
	// web_chat is on, so that with it off the dashboard can say web chat was turned off here, rather than that
	// the server isn't connected (with it off, the web chat connection is never opened). X-MCS-Record-Chat (2.31.0) says
	// whether record_chat is on: with it off the dashboard shows its Chat log page to the server's admins only.
	private Reply post(String url, JsonObject body, Duration timeout) {
		Config c = config;
		try {
			HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url))
					.timeout(timeout)
					.header("Content-Type", "application/json")
					.header("Authorization", "Bearer " + c.token())
					.header("User-Agent", userAgent)
					.header("X-MCS-Web-Chat", c.webChat() ? "on" : "off")
					.header("X-MCS-Record-Chat", c.recordChat() ? "on" : "off");
			// which server of a network this is (2.18.0); none on a single server
			if (!c.backend().isEmpty()) req.header("X-MCS-Backend", c.backend());
			req.POST(HttpRequest.BodyPublishers.ofString(body.toString(), StandardCharsets.UTF_8));
			HttpResponse<String> res = http.send(req.build(), HttpResponse.BodyHandlers.ofString());
			if (res.statusCode() >= 200 && res.statusCode() < 300) {
				String p = res.headers().firstValue("X-MCS-Page").orElse(null);
				if (WebChatLink.pageOk(p)) page = p;
				refused = false;
			} else if (res.statusCode() == 401 && !refused && c == config) { // (not an answer to a key that was replaced meanwhile)
				refused = true;
				Runnable tell = onRefused;
				if (tell != null) tell.run();
			}
			return new Reply(res.statusCode(), res.body());
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			return null;
		} catch (Exception e) {
			fail("couldn't reach the dashboard (" + e.getClass().getSimpleName()
					+ (e.getMessage() != null ? ": " + e.getMessage() : "") + ")");
			return null;
		}
	}

	// Sends the latest list of who's online to /api/ingest/online next to the chat url. An older
	// dashboard without that endpoint (404) is skipped quietly.
	private void sendOnline(Duration timeout) {
		JsonObject report;
		synchronized (this) {
			report = online;
		}
		if (report == null) return;
		Reply r = post(config.url().replaceFirst("/chat/?$", "/online"), report, timeout);
		if (r == null) return;
		boolean done = r.status() >= 200 && r.status() < 300;
		if (done) {
			noteLink(r.body());
			noteMoved(r.body());
		}
		if (done || r.status() == 400 || r.status() == 404 || r.status() == 413) {
			if (!done && r.status() != 404) ChatLogMod.LOG.error("Dashboard rejected the online list (HTTP {}): {}", r.status(), trim(r.body()));
			synchronized (this) {
				if (online == report) online = null; // unless a newer one came in meanwhile
			}
			return;
		}
		fail(why(r.status()));
	}

	// The online list's answer has "link": true or false from a dashboard that knows (older ones leave it out).
	private void noteLink(String body) {
		try {
			JsonElement link = JsonParser.parseString(body).getAsJsonObject().get("link");
			if (link == null || !link.isJsonPrimitive()) return;
			long now = System.currentTimeMillis();
			if (link.getAsBoolean()) {
				linkDownSince = 0;
			} else {
				if (linkDownSince == 0) linkDownSince = now;
				linkDownLast = now;
			}
		} catch (RuntimeException ignored) { } // not JSON: nothing to go on
	}

	// And on a network "moved": the players on the list who came from another of its servers (2.38.0).
	private void noteMoved(String body) {
		Consumer<List<UUID>> to = moved;
		if (to == null) return;
		try {
			JsonElement list = JsonParser.parseString(body).getAsJsonObject().get("moved");
			if (list == null || !list.isJsonArray()) return;
			List<UUID> ids = new ArrayList<>();
			for (JsonElement e : list.getAsJsonArray()) ids.add(UUID.fromString(e.getAsString()));
			to.accept(ids);
		} catch (RuntimeException ignored) { } // not JSON, or not ids: nobody is known to have moved
	}

	// How long, up to the dashboard's latest answer, it has said it doesn't have the web chat connection
	// without a break since `since` (0 if it hasn't, or said it has).
	long linkDownFor(long since) {
		long start = linkDownSince;
		if (start == 0) return 0;
		return Math.max(0, linkDownLast - Math.max(start, since));
	}

	// Sends every waiting gear report in one request, to /api/ingest/gear next to the chat url.
	// An older dashboard without that endpoint (404) is skipped quietly; the reports are dropped.
	private void sendGear() {
		JsonArray players = new JsonArray();
		List<UUID> ids = new ArrayList<>();
		synchronized (gear) {
			gear.forEach((id, report) -> {
				ids.add(id);
				players.add(report);
			});
		}
		if (players.isEmpty()) return;
		JsonObject body = new JsonObject();
		body.add("players", players);
		Reply r = post(config.url().replaceFirst("/chat/?$", "/gear"), body, Duration.ofSeconds(15));
		if (r == null) return;
		boolean done = r.status() >= 200 && r.status() < 300;
		if (done || r.status() == 400 || r.status() == 404 || r.status() == 413) {
			if (!done && r.status() != 404) ChatLogMod.LOG.error("Dashboard rejected gear (HTTP {}): {}", r.status(), trim(r.body()));
			synchronized (gear) {
				for (UUID id : ids) {
					JsonObject sent = players.get(ids.indexOf(id)).getAsJsonObject();
					if (gear.get(id) == sent) gear.remove(id); // unless a newer report came in meanwhile
				}
			}
			if (done) sendNeeded(r.body());
			return;
		}
		fail(why(r.status()));
	}

	// The gear answer's "need" (2.5.0): the pictures and models those reports' looks name that the dashboard
	// doesn't have yet. They go to /api/ingest/pack next to the chat url, as many to a request as fit in 4 MB.
	private void sendNeeded(String reply) {
		Function<String, PackLooks.Asset> source = packAssets;
		if (source == null) return;
		List<String> need = new ArrayList<>();
		try {
			JsonElement n = JsonParser.parseString(reply).getAsJsonObject().get("need");
			if (n == null || !n.isJsonArray()) return;
			for (JsonElement e : n.getAsJsonArray()) {
				if (need.size() >= 200) break;
				if (e.isJsonPrimitive() && SHA1.matcher(e.getAsString()).matches()) need.add(e.getAsString());
			}
		} catch (RuntimeException e) {
			return; // an older dashboard, or not JSON: nothing asked for
		}
		JsonArray batch = new JsonArray();
		long size = 0;
		Set<String> sent = new java.util.HashSet<>();
		for (String key : need) {
			if (sent.contains(key)) continue;
			// A 3D model goes up with the pack pictures its faces use, in the same request, so the dashboard never
			// has the model without them.
			List<JsonObject> group = new ArrayList<>();
			long groupSize = 0;
			PackLooks.Asset a = source.apply(key);
			if (a == null) continue;
			List<String> keys = new ArrayList<>(List.of(key));
			if (a.type().equals("json")) keys.addAll(modelTextures(a.data()));
			for (int i = 0; i < keys.size(); i++) {
				String k = keys.get(i);
				PackLooks.Asset asset = i == 0 ? a : source.apply(k);
				if (asset == null || (i > 0 && sent.contains(k))) continue;
				String data = Base64.getEncoder().encodeToString(asset.data());
				if (data.length() + 100 > MAX_PACK_BODY) continue;
				JsonObject o = new JsonObject();
				o.addProperty("key", k);
				o.addProperty("type", asset.type());
				o.addProperty("data", data);
				group.add(o);
				groupSize += data.length() + 100;
			}
			if (!batch.isEmpty() && size + groupSize > MAX_PACK_BODY) {
				if (!sendPack(batch)) return;
				batch = new JsonArray();
				size = 0;
			}
			for (JsonObject o : group) {
				// a group too big for one request on its own is split, rather than not sent at all
				int len = o.get("data").getAsString().length() + 100;
				if (!batch.isEmpty() && size + len > MAX_PACK_BODY) {
					if (!sendPack(batch)) return;
					batch = new JsonArray();
					size = 0;
				}
				batch.add(o);
				size += len;
				sent.add(o.get("key").getAsString());
			}
		}
		if (!batch.isEmpty()) sendPack(batch);
	}

	// The pack pictures (SHA-1 refs, not the game's own "mc:" ones) a model asset's faces use.
	private static Set<String> modelTextures(byte[] json) {
		Set<String> out = new java.util.LinkedHashSet<>();
		try {
			JsonObject model = JsonParser.parseString(new String(json, StandardCharsets.UTF_8)).getAsJsonObject();
			for (JsonElement el : model.getAsJsonArray("elements")) {
				JsonObject faces = el.getAsJsonObject().getAsJsonObject("faces");
				if (faces == null) continue;
				for (var face : faces.entrySet()) {
					JsonElement t = face.getValue().getAsJsonObject().get("texture");
					if (t != null && t.isJsonPrimitive() && SHA1.matcher(t.getAsString()).matches()) out.add(t.getAsString());
				}
			}
		} catch (RuntimeException ignored) { } // made by PackLooks, so always readable; nothing to add if not
		return out;
	}

	private boolean sendPack(JsonArray assets) {
		JsonObject body = new JsonObject();
		body.add("assets", assets);
		Reply r = post(config.url().replaceFirst("/chat/?$", "/pack"), body, Duration.ofSeconds(60));
		if (r == null) return false;
		if (r.status() >= 200 && r.status() < 300) return true;
		// 404: a dashboard without custom item looks yet; it won't ask again
		if (r.status() != 404) ChatLogMod.LOG.warn("Dashboard rejected custom item pictures (HTTP {}): {}", r.status(), trim(r.body()));
		return false;
	}

	// Sends the advancement tree (when it's new) and every waiting player's advancements in one
	// request, to /api/ingest/advancements next to the chat url. An older dashboard without that
	// endpoint (404) is skipped quietly.
	private void sendAdvancements() {
		JsonArray players = new JsonArray();
		List<UUID> ids = new ArrayList<>();
		JsonObject tree;
		synchronized (advancements) {
			tree = advancementTree;
			advancements.forEach((id, report) -> {
				if (ids.size() < 25) { // a full server's worth goes out over a few requests
					ids.add(id);
					players.add(report);
				}
			});
		}
		if (players.isEmpty() && tree == null) return;
		JsonObject body = new JsonObject();
		if (tree != null) body.add("tree", tree);
		body.add("players", players);
		Reply r = post(config.url().replaceFirst("/chat/?$", "/advancements"), body, Duration.ofSeconds(15));
		if (r == null) return;
		boolean done = r.status() >= 200 && r.status() < 300;
		if (done || r.status() == 400 || r.status() == 404 || r.status() == 413) {
			if (!done && r.status() != 404) ChatLogMod.LOG.error("Dashboard rejected advancements (HTTP {}): {}", r.status(), trim(r.body()));
			synchronized (advancements) {
				if (advancementTree == tree) advancementTree = null;
				for (int i = 0; i < ids.size(); i++) {
					if (advancements.get(ids.get(i)) == players.get(i).getAsJsonObject()) advancements.remove(ids.get(i));
				}
			}
			return;
		}
		fail(why(r.status()));
	}

	static String why(int status) {
		return switch (status) {
			case 401 -> "mcstats.live doesn't know this server's key (link it again with /mcstats setup and the code from its setup page)";
			case 503 -> "the dashboard isn't taking uploads right now; they're kept and sent again";
			case 404 -> "the url isn't right (HTTP 404); delete the url= line from the file and the mod uses mcstats.live's own";
			default -> "the dashboard answered HTTP " + status;
		};
	}

	private void remove(List<JsonObject> sent) {
		Set<JsonObject> ids = Collections.newSetFromMap(new IdentityHashMap<>());
		ids.addAll(sent);
		synchronized (queue) {
			while (!queue.isEmpty() && ids.contains(queue.peekFirst())) queue.removeFirst();
		}
	}

	private void fail(String why) {
		long now = System.currentTimeMillis();
		backoff = Math.min(MAX_BACKOFF_MS, Math.max(5_000, backoff * 2));
		nextAttempt = now + backoff;
		if (!why.equals(lastWarning) || now - lastWarningAt > REPEAT_WARNING_MS) {
			ChatLogMod.LOG.warn("Couldn't send chat: {}. {} messages waiting; retrying in {}s", why, size(), backoff / 1000);
			lastWarning = why;
			lastWarningAt = now;
		}
	}

	// held while the file is written by this mod, so that it's never read half written
	private final Object configLock = new Object();

	private void reloadConfig() {
		synchronized (configLock) {
			readConfig();
		}
	}

	private void readConfig() {
		try {
			long modified = Files.exists(configFile) ? Files.getLastModifiedTime(configFile).toMillis() : -1;
			if (modified == configModified && modified != -1) return;
			Config next = Config.load(configFile);
			configModified = Files.getLastModifiedTime(configFile).toMillis();
			if (next.ready() && !next.equals(config)) {
				ChatLogMod.LOG.info("Sending chat to {}", URI.create(next.url()).getHost());
				if (!next.recordChat()) ChatLogMod.LOG.info("Players' chat isn't recorded (record_chat=false); web chat is off too");
				nextAttempt = 0;
				backoff = 0;
				if (!next.token().equals(config.token())) refused = false;
			}
			config = next;
			configProblem = null;
		} catch (Exception e) {
			// tried again every second, so said once for each problem, not each try (2.35.1)
			String problem = e.getClass().getSimpleName() + ": " + e.getMessage();
			if (problem.equals(configProblem)) return;
			configProblem = problem;
			ChatLogMod.LOG.error("Couldn't read {} ({}). {} It's read again as soon as it's fixed.", configFile, problem,
					config.ready() ? "mcstats goes on with the settings it had." : "Nothing is sent to the dashboard until then.");
		}
	}
	private String configProblem; // why the config file couldn't be read, as last logged; null when it could

	private void loadPending() {
		if (!Files.exists(pendingFile)) return;
		try {
			JsonArray saved = JsonParser.parseString(Files.readString(pendingFile, StandardCharsets.UTF_8)).getAsJsonArray();
			synchronized (queue) {
				for (int i = saved.size() - 1; i >= 0; i--) {
					JsonElement e = saved.get(i);
					if (e.isJsonObject()) queue.addFirst(e.getAsJsonObject());
				}
			}
			Files.delete(pendingFile);
			ChatLogMod.LOG.info("Loaded {} unsent chat messages from the last run", saved.size());
		} catch (Exception e) {
			ChatLogMod.LOG.error("Couldn't read {}: {}", pendingFile, e.getMessage());
		}
	}

	private void savePending() {
		JsonArray rest = new JsonArray();
		synchronized (queue) {
			queue.forEach(rest::add);
		}
		if (rest.isEmpty()) return;
		try {
			Files.writeString(pendingFile, rest.toString(), StandardCharsets.UTF_8);
			ChatLogMod.LOG.info("Saved {} unsent chat messages; they'll be sent after the next start", rest.size());
		} catch (Exception e) {
			ChatLogMod.LOG.error("Couldn't save unsent chat messages: {}", e.getMessage());
		}
	}

	private static String trim(String s) {
		return s == null ? "" : s.length() > 200 ? s.substring(0, 200) + "…" : s;
	}
}
