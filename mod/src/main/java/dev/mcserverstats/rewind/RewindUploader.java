package dev.mcserverstats.rewind;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import dev.mcserverstats.compat.Compat;
import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.assets.AssetStore;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Sends flags and recordings to the dashboard (src/moderation/ingest.js there), one thing after another on a thread of its
 * own: what's written about a rewind has to be there before its parts are, and those before it's called done. Something
 * that couldn't be sent is tried a few times; a rewind the dashboard won't have isn't sent any more of.
 */
final class RewindUploader {
	/** Where and how: the dashboard's address up to {@code /api/ingest/}, and the same credentials as everything else. */
	record Target(String base, String token, String userAgent, String backend) {
	}

	private static final int TRIES = 4;
	/** Bytes waiting at most; past it (the dashboard out of reach for minutes) new parts are let go. */
	private static final long MAX_WAITING = 96L * 1024 * 1024;
	private static final Pattern NAME = Pattern.compile("[0-9a-f]{64}\\.(?:png|json)");

	private interface Job {
		/** Returns whether it's settled, one way or the other; false to try again. */
		boolean run() throws Exception;
	}

	private record Queued(String rewind, long bytes, Job job) {
	}

	private final Supplier<Target> target;
	private final Supplier<AssetStore> assets;
	private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
	private final ArrayDeque<Queued> queue = new ArrayDeque<>();
	private final Set<String> refused = ConcurrentHashMap.newKeySet();
	private long waiting;
	private boolean stopped;
	private boolean busy;
	private Thread thread;

	RewindUploader(Supplier<Target> target, Supplier<AssetStore> assets) {
		this.target = target;
		this.assets = assets;
	}

	boolean refused(String rewind) {
		return refused.contains(rewind);
	}

	void events(List<JsonObject> events) {
		JsonArray all = new JsonArray();
		events.forEach(all::add);
		JsonObject body = new JsonObject();
		body.add("events", all);
		byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
		add(new Queued(null, bytes.length, () -> {
			HttpResponse<String> res = post("moderation", "application/json", bytes);
			if (res.statusCode() == 200) {
				JsonElement answer = JsonParser.parseString(res.body());
				if (answer.isJsonObject() && answer.getAsJsonObject().has("refused")) {
					for (JsonElement id : answer.getAsJsonObject().getAsJsonArray("refused")) {
						refuse(id.getAsString());
					}
				}
			}
			return settled(res);
		}));
	}

	void part(String rewind, int n, byte[] bytes) {
		add(new Queued(rewind, bytes.length, () -> {
			HttpResponse<String> res = post("rewind/part?id=" + rewind + "&n=" + n, "application/octet-stream", bytes);
			if (res.statusCode() == 409 || res.statusCode() == 413) {
				refuse(rewind);
			}
			return settled(res);
		}));
	}

	/** What a rewind is drawn with: the dashboard says which of it it hasn't got, and is sent those. */
	void assets(String rewind, Set<String> named) {
		add(new Queued(rewind, 0, () -> {
			Set<String> names = new LinkedHashSet<>(named);
			AssetStore store = assets.get();
			if (store == null) {
				return true;
			}
			for (String name : named) { // the textures' own list names the item models, the font and so on
				AssetStore.Entry entry = name.endsWith(".json") ? store.get(name) : null;
				if (entry != null && entry.bytes().length < 8 * 1024 * 1024) {
					Matcher more = NAME.matcher(new String(entry.bytes(), StandardCharsets.UTF_8));
					while (more.find()) {
						names.add(more.group());
					}
				}
			}
			JsonObject ask = new JsonObject();
			ask.addProperty("id", rewind);
			JsonArray list = new JsonArray();
			names.forEach(list::add);
			ask.add("names", list);
			HttpResponse<String> res = post("rewind/needs", "application/json", ask.toString().getBytes(StandardCharsets.UTF_8));
			if (res.statusCode() == 200) {
				List<Queued> next = new ArrayList<>();
				for (JsonElement one : JsonParser.parseString(res.body()).getAsJsonObject().getAsJsonArray("missing")) {
					String name = one.getAsString();
					AssetStore.Entry entry = store.get(name);
					if (entry != null) {
						next.add(new Queued(rewind, 0, () -> settled(post("rewind/asset?name=" + URLEncoder.encode(name, StandardCharsets.UTF_8),
								"application/octet-stream", entry.bytes()))));
					}
				}
				synchronized (queue) { // before what's already waiting, which says the rewind is done
					for (int i = next.size() - 1; i >= 0; i--) {
						queue.addFirst(next.get(i));
					}
				}
			}
			return settled(res);
		}));
	}

	private void refuse(String rewind) {
		if (refused.size() > 1000) {
			refused.clear();
		}
		refused.add(rewind);
	}

	/** An answer that trying again won't change. */
	private static boolean settled(HttpResponse<?> res) {
		int status = res.statusCode();
		if (status == 404) {
			LogOnce.info("rewind-404", "The dashboard doesn't take rewinds yet");
		}
		return status < 500 && status != 429 && status != 408;
	}

	private HttpResponse<String> post(String path, String type, byte[] bytes) throws Exception {
		Target to = target.get();
		if (to == null) {
			throw new java.io.IOException("not set up");
		}
		HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(to.base + path)).timeout(Duration.ofSeconds(60))
				.header("Authorization", "Bearer " + to.token).header("User-Agent", to.userAgent).header("Content-Type", type)
				.POST(HttpRequest.BodyPublishers.ofByteArray(bytes));
		if (to.backend != null && !to.backend.isEmpty()) {
			request.header("X-MCS-Backend", to.backend);
		}
		return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
	}

	private void add(Queued next) {
		synchronized (queue) {
			if (stopped || waiting + next.bytes > MAX_WAITING) {
				return;
			}
			waiting += next.bytes;
			queue.addLast(next);
			if (thread == null) {
				thread = Compat.startThread("mcstats-rewind-upload", this::loop);
			}
			queue.notifyAll();
		}
	}

	private void loop() {
		while (true) {
			Queued next;
			synchronized (queue) {
				busy = false;
				queue.notifyAll();
				while (queue.isEmpty()) {
					if (stopped) {
						return;
					}
					try {
						queue.wait();
					} catch (InterruptedException stop) {
						return;
					}
				}
				next = queue.removeFirst();
				waiting -= next.bytes;
				busy = true;
			}
			if (next.rewind != null && refused.contains(next.rewind)) {
				continue;
			}
			for (int go = 1; go <= TRIES; go++) {
				try {
					if (next.job.run()) {
						break;
					}
				} catch (InterruptedException stop) {
					return;
				} catch (Exception thrown) {
					LogOnce.warn("rewind-upload", "A rewind couldn't be sent to the dashboard; trying again", thrown);
				}
				try {
					Thread.sleep(go * go * 1500L);
				} catch (InterruptedException stop) {
					return;
				}
			}
		}
	}

	/** Waits up to this long for what's queued to go, then stops. */
	void stop(long waitMs) {
		Thread was;
		synchronized (queue) {
			long until = System.currentTimeMillis() + waitMs;
			while ((!queue.isEmpty() || busy) && thread != null) {
				long left = until - System.currentTimeMillis();
				if (left <= 0) {
					break;
				}
				try {
					queue.wait(left);
				} catch (InterruptedException stop) {
					Thread.currentThread().interrupt();
					break;
				}
			}
			stopped = true;
			queue.clear();
			queue.notifyAll();
			was = thread;
		}
		if (was != null) {
			was.interrupt();
		}
	}
}
