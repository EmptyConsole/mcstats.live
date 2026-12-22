package dev.mcserverstats.chatlog;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.FileTime;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;

import dev.mcserverstats.compat.ItemData;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.item.ItemStack;

// Custom items' and armor's looks, from the resource pack the server gives players (server.properties, the
// resource_pack setting, or Nexo's, Oraxen's or ItemsAdder's generated pack), so the 3D model on the dashboard
// shows a custom sword or chestplate as players see it rather than as the plain item underneath.
//
// GearReporter asks on the server thread with look(stack), which only ever reads a map: an item's look is worked
// out on this class's own thread the first time it's seen (the pack is downloaded, opened and read there), and the
// report simply has no look until then. The pictures and models a look names go by their SHA-1; their bytes are
// kept in memory (at most 64 MB, re-read from the pack when pushed out) until the dashboard asks for them
// (Uploader, /api/ingest/pack).
//
// Everything is worked out from strings (the item's id, item_model, custom_model_data, equippable asset), the
// way the game's client reads a pack: items/ definitions, models and their parents, textures, equipment.
final class PackLooks {
	private static final long RECHECK_MS = 6 * 60 * 60_000L;
	private static final long RECHECK_NONE_MS = 5 * 60_000L;
	private static final long MAX_PACK_BYTES = 512L * 1024 * 1024;
	private static final int MAX_PNG = 1024 * 1024;
	private static final int MAX_MODEL_ASSET = 256 * 1024;
	private static final int MAX_JSON_READ = 2 * 1024 * 1024;
	private static final int MAX_ELEMENTS = 512;
	private static final long MAX_KEPT_BYTES = 64L * 1024 * 1024;
	private static final int MAX_LOOKS = 4096;
	private static final int MAX_HOPS = 16;
	private static final List<String> PLUGIN_PACKS = List.of(
			"plugins/Nexo/pack/pack.zip", "plugins/Oraxen/pack/pack.zip", "plugins/ItemsAdder/output/generated.zip");
	private static final Set<String> ARMOR_SLOTS = Set.of("head", "chest", "legs", "feet");
	private static final Pattern NAMESPACE = Pattern.compile("[a-z0-9_.-]+");
	private static final Pattern PATH = Pattern.compile("[a-z0-9_./-]+");
	private static final String[] FACES = { "down", "up", "north", "south", "west", "east" };

	// The bytes of a picture or model the dashboard may ask for: type "png" or "json".
	record Asset(String type, byte[] data) {
	}

	// What decides how an item looks, as plain strings: its id, its item_model, its custom_model_data, and its
	// equippable asset with the slot it's worn in.
	record Sig(String item, String model, List<Float> floats, List<Boolean> flags, List<String> strings, String asset, String slot) {
	}

	private final Path cacheDir;
	private final Supplier<Config> config;
	private final String userAgent;
	private final ScheduledExecutorService exec;
	private final Map<Sig, Optional<JsonObject>> looks = new ConcurrentHashMap<>();
	private final Set<Sig> pending = ConcurrentHashMap.newKeySet();
	// Where each kept picture is in the pack, and which item each model came from, to get them back once pushed out.
	private final Map<String, String> pngPaths = new ConcurrentHashMap<>();
	private final Map<String, Sig> modelSigs = new ConcurrentHashMap<>();
	private final Map<String, Asset> kept = new LinkedHashMap<>(64, 0.75f, true);
	private long keptBytes;
	private final Set<String> said = ConcurrentHashMap.newKeySet();

	// Only touched on this class's thread.
	private List<Pack> packs = List.of();
	private final Map<String, String> fileShas = new HashMap<>();
	private final Map<String, Optional<JsonObject>> jsonCache = new HashMap<>();
	private String fingerprint = "";
	private long checkedAt;
	private String checkedSetting;

	private volatile boolean ready;
	private volatile boolean none;
	private volatile boolean closed;
	private volatile String serverPackUrl = "";
	private volatile String serverPackHash = "";

	PackLooks(Path cacheDir, Supplier<Config> config, String userAgent) {
		this.cacheDir = cacheDir;
		this.config = config;
		this.userAgent = userAgent;
		ScheduledThreadPoolExecutor e = new ScheduledThreadPoolExecutor(1, r -> {
			Thread t = new Thread(r, "mcstats-pack");
			t.setDaemon(true);
			t.setPriority(Thread.MIN_PRIORITY);
			return t;
		});
		e.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
		exec = e;
	}

	// Once the server is up: its server.properties pack, then a look at the packs every minute (each one is only
	// downloaded again after 6 hours, or when server.properties names a new hash).
	void started(MinecraftServer server) {
		try {
			server.getServerResourcePack().ifPresent(info -> {
				serverPackUrl = info.url() == null ? "" : info.url().trim();
				serverPackHash = info.hash() == null ? "" : info.hash().trim().toLowerCase(Locale.ROOT);
			});
		} catch (RuntimeException e) {
			ChatLogMod.LOG.debug("Couldn't read the server's resource pack", e);
		}
		exec.scheduleWithFixedDelay(this::maybeRefresh, 5, 60, TimeUnit.SECONDS);
	}

	void stop() {
		closed = true;
		exec.shutdownNow();
		try {
			exec.awaitTermination(3, TimeUnit.SECONDS);
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
		closeAll(packs);
		packs = List.of();
	}

	/* ---------- the server thread ---------- */

	// The item's look from the pack, or null: when the pack leaves it as the game draws it, when there's no pack,
	// and while it's still being worked out.
	// Shared between everyone asking, so it's never to be changed.
	JsonObject look(ItemStack stack) {
		return closed || !ready || none ? null : look(sig(stack));
	}

	// The same, for an item whose sig is already known.
	JsonObject look(Sig sig) {
		if (closed || !ready || none) return null;
		Optional<JsonObject> done = looks.get(sig);
		if (done != null) return done.orElse(null);
		if (pending.size() < 256 && pending.add(sig)) {
			try {
				exec.execute(() -> {
					try {
						if (looks.size() >= MAX_LOOKS) looks.clear();
						looks.put(sig, resolve(sig));
					} finally {
						pending.remove(sig);
					}
				});
			} catch (RuntimeException e) {
				pending.remove(sig); // shutting down
			}
		}
		return null;
	}

	static Sig sig(ItemStack stack) {
		String item = BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
		Identifier model = ItemData.itemModel(stack);
		ItemData.ModelData cmd = ItemData.modelData(stack);
		String slot = ItemData.equipSlot(stack);
		String asset = slot == null ? null : ItemData.equipmentAsset(stack);
		return new Sig(item, model == null ? null : model.toString(), cmd.floats(), cmd.flags(), cmd.strings(), asset, slot);
	}

	/* ---------- the upload thread ---------- */

	// The bytes behind a SHA-1 one of the looks named, for the dashboard (null if it isn't one of them any more).
	Asset asset(String sha) {
		synchronized (kept) {
			Asset a = kept.get(sha);
			if (a != null) return a;
		}
		if (closed) return null;
		try {
			Future<Asset> f = exec.submit(() -> {
				String path = pngPaths.get(sha);
				if (path != null) {
					byte[] bytes = read(path, MAX_PNG);
					if (bytes != null && sha1(bytes).equals(sha)) {
						keep("png", bytes, path);
						return new Asset("png", bytes);
					}
				}
				Sig sig = modelSigs.get(sha);
				if (sig != null) {
					looks.put(sig, resolve(sig)); // makes the model again, the same as before
					synchronized (kept) {
						return kept.get(sha);
					}
				}
				return null;
			});
			return f.get(30, TimeUnit.SECONDS);
		} catch (Exception e) {
			return null;
		}
	}

	/* ---------- finding and opening the packs (this class's thread) ---------- */

	private void maybeRefresh() {
		try {
			String setting = config.get().resourcePack();
			long now = System.currentTimeMillis();
			long gap = none ? RECHECK_NONE_MS : RECHECK_MS;
			if (setting.equals(checkedSetting) && now - checkedAt < gap) return;
			checkedSetting = setting;
			checkedAt = now;
			refresh(setting);
		} catch (Throwable t) {
			note("refresh", "Couldn't read the resource pack for custom item looks: " + t);
		} finally {
			ready = true;
		}
	}

	private void refresh(String setting) {
		List<String> sources = new ArrayList<>();
		if (!setting.isBlank()) {
			for (String part : setting.split(",")) {
				if (!part.isBlank()) sources.add(part.trim());
			}
		} else if (!serverPackUrl.isEmpty()) {
			sources.add(serverPackUrl);
		}
		for (String p : PLUGIN_PACKS) {
			if (Files.isRegularFile(Path.of(p))) sources.add(p);
		}

		List<Pack> opened = new ArrayList<>();
		StringBuilder fp = new StringBuilder();
		boolean folders = false;
		for (String source : sources) {
			try {
				Pack p = open(source, source.equals(serverPackUrl) ? serverPackHash : "");
				opened.add(p);
				fp.append(source).append('=').append(p.fingerprint()).append('\n');
				folders |= p instanceof DirPack;
			} catch (Exception e) {
				note("open " + source, "Custom item looks: couldn't use the resource pack " + source + " (" + e.getMessage() + ")");
			}
		}
		none = opened.isEmpty();
		// The same packs as before: keep the looks (a folder can change inside without its name changing, so it's
		// read again each time).
		if (fp.toString().equals(fingerprint) && !folders) {
			closeAll(opened);
			return;
		}
		List<Pack> old = packs;
		packs = opened;
		fingerprint = fp.toString();
		fileShas.clear();
		jsonCache.clear();
		pngPaths.clear();
		modelSigs.clear();
		closeAll(old);
		if (!opened.isEmpty() && said.add("packs " + fingerprint)) {
			ChatLogMod.LOG.info("Custom item looks come from {} resource pack{}", opened.size(), opened.size() == 1 ? "" : "s");
		}
		// Work out every item seen so far again, swapping each one in as it's done, so reports never lose a look
		// in between (which would send them twice for nothing).
		for (Sig sig : new ArrayList<>(looks.keySet())) {
			if (closed) return;
			looks.put(sig, resolve(sig));
		}
	}

	private Pack open(String source, String expectedSha1) throws IOException, InterruptedException {
		String lower = source.toLowerCase(Locale.ROOT);
		if (lower.startsWith("http://") || lower.startsWith("https://")) {
			Path zip = download(source, expectedSha1);
			return new ZipPack(new ZipFile(zip.toFile()), Files.readString(sidecar(zip), StandardCharsets.US_ASCII).trim());
		}
		Path path = Path.of(source);
		if (Files.isDirectory(path)) return new DirPack(path.toAbsolutePath().normalize());
		if (!Files.isRegularFile(path)) throw new IOException("not found");
		if (Files.size(path) > MAX_PACK_BYTES) throw new IOException("larger than 512 MB");
		return new ZipPack(new ZipFile(path.toFile()), Files.size(path) + "@" + Files.getLastModifiedTime(path).toMillis());
	}

	// The pack at a web address, kept in the cache folder; downloaded again only after 6 hours (or when
	// server.properties names a hash the kept copy doesn't have), and swapped in only when it changed.
	private Path download(String url, String expectedSha1) throws IOException, InterruptedException {
		Files.createDirectories(cacheDir);
		Path zip = cacheDir.resolve(sha1(url.getBytes(StandardCharsets.UTF_8)).substring(0, 16) + ".zip");
		Path side = sidecar(zip);
		String keptSha = Files.isRegularFile(side) && Files.isRegularFile(zip)
				? Files.readString(side, StandardCharsets.US_ASCII).trim() : "";
		if (!keptSha.isEmpty()) {
			boolean fresh = System.currentTimeMillis() - Files.getLastModifiedTime(side).toMillis() < RECHECK_MS;
			if (expectedSha1.isEmpty() ? fresh : expectedSha1.equals(keptSha)) return zip;
		}
		Path part = cacheDir.resolve(zip.getFileName() + ".part");
		try {
			HttpClient http = HttpClient.newBuilder()
					.connectTimeout(Duration.ofSeconds(15))
					.followRedirects(HttpClient.Redirect.NORMAL)
					.build();
			HttpRequest request = HttpRequest.newBuilder(URI.create(url))
					.timeout(Duration.ofMinutes(10))
					.header("User-Agent", userAgent)
					.GET().build();
			HttpResponse<InputStream> response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
			MessageDigest digest = sha1Digest();
			long total = 0;
			try (InputStream in = response.body(); OutputStream out = Files.newOutputStream(part)) {
				if (response.statusCode() != 200) throw new IOException("HTTP " + response.statusCode());
				byte[] buffer = new byte[64 * 1024];
				int n;
				while ((n = in.read(buffer)) >= 0) {
					total += n;
					if (total > MAX_PACK_BYTES) throw new IOException("larger than 512 MB");
					digest.update(buffer, 0, n);
					out.write(buffer, 0, n);
				}
			}
			String sha = HexFormat.of().formatHex(digest.digest());
			if (sha.equals(keptSha)) {
				Files.deleteIfExists(part);
				Files.setLastModifiedTime(side, FileTime.fromMillis(System.currentTimeMillis()));
			} else {
				Files.move(part, zip, StandardCopyOption.REPLACE_EXISTING);
				Files.writeString(side, sha + "\n", StandardCharsets.US_ASCII);
				ChatLogMod.LOG.info("Downloaded the resource pack for custom item looks ({} KB)", total / 1024);
			}
			return zip;
		} catch (IOException e) {
			Files.deleteIfExists(part);
			if (!keptSha.isEmpty()) {
				note("stale " + url, "Custom item looks: couldn't download the resource pack again (" + e.getMessage()
						+ "); using the copy from before");
				return zip;
			}
			throw e;
		}
	}

	private static Path sidecar(Path zip) {
		return zip.resolveSibling(zip.getFileName() + ".sha1");
	}

	private static void closeAll(List<Pack> list) {
		for (Pack p : list) {
			try {
				p.close();
			} catch (IOException ignored) {
			}
		}
	}

	/* ---------- working out a look (this class's thread) ---------- */

	private Optional<JsonObject> resolve(Sig s) {
		try {
			JsonObject look = new JsonObject();
			String model = chooseModel(s.model() != null ? s.model() : s.item(), s);
			if (model != null) model(model, s, look);
			if (s.asset() != null && s.slot() != null && ARMOR_SLOTS.contains(s.slot())) wear(s, look);
			return look.size() == 0 ? Optional.empty() : Optional.of(look);
		} catch (Exception | StackOverflowError e) {
			note("resolve " + s.item(), "Custom item looks: couldn't read how " + s.item() + " looks (" + e + ")");
			return Optional.empty();
		}
	}

	// Step 1: the item's items/ definition picks a model (by its custom_model_data); without one, the model of the
	// same name, with the overrides packs made before items/ definitions existed.
	private String chooseModel(String itemModel, Sig s) {
		String[] id = id(itemModel);
		if (id == null) return null;
		JsonObject definition = json("assets/" + id[0] + "/items/" + id[1] + ".json");
		if (definition != null) return select(definition.get("model"), s, 0);
		String base = id[0] + ":item/" + id[1];
		JsonObject legacy = json(modelPath(base));
		if (legacy == null) return null;
		String over = legacyOverride(legacy, s);
		return over != null ? over : base;
	}

	private String select(JsonElement e, Sig s, int depth) {
		if (depth > MAX_HOPS || e == null || !e.isJsonObject()) return null;
		JsonObject o = e.getAsJsonObject();
		String type = bare(str(o, "type"));
		boolean cmd = "custom_model_data".equals(bare(str(o, "property")));
		int index = (int) num(o, "index", 0);
		JsonElement fallback = o.get("fallback");
		switch (type) {
			case "model":
				return str(o, "model");
			case "range_dispatch": {
				if (!cmd || index < 0 || index >= s.floats().size() || s.floats().get(index) == null) return select(fallback, s, depth + 1);
				double value = s.floats().get(index) * num(o, "scale", 1);
				JsonElement best = null;
				double bestAt = Double.NEGATIVE_INFINITY;
				for (JsonElement entry : array(o, "entries")) {
					if (!entry.isJsonObject()) continue;
					double t = num(entry.getAsJsonObject(), "threshold", Double.NaN);
					if (t <= value && t >= bestAt) {
						best = entry.getAsJsonObject().get("model");
						bestAt = t;
					}
				}
				return select(best != null ? best : fallback, s, depth + 1);
			}
			case "select": {
				JsonArray cases = array(o, "cases");
				if (cmd) {
					String value = index >= 0 && index < s.strings().size() ? s.strings().get(index) : null;
					if (value != null) {
						for (JsonElement c : cases) {
							if (c.isJsonObject() && matches(c.getAsJsonObject().get("when"), value)) {
								return select(c.getAsJsonObject().get("model"), s, depth + 1);
							}
						}
					}
					return select(fallback, s, depth + 1);
				}
				if (fallback != null) return select(fallback, s, depth + 1);
				return !cases.isEmpty() && cases.get(0).isJsonObject() ? select(cases.get(0).getAsJsonObject().get("model"), s, depth + 1) : null;
			}
			case "condition": {
				boolean flag = cmd && index >= 0 && index < s.flags().size() && Boolean.TRUE.equals(s.flags().get(index));
				return select(o.get(flag ? "on_true" : "on_false"), s, depth + 1);
			}
			case "composite": {
				String first = null;
				for (JsonElement m : array(o, "models")) {
					String r = select(m, s, depth + 1);
					if (r == null) continue;
					if (json(modelPath(r)) != null) return r;
					if (first == null) first = r;
				}
				return first;
			}
			default:
				return null; // special (heads, shields, chests…), empty, bundle contents: nothing to draw from
		}
	}

	private static boolean matches(JsonElement when, String value) {
		if (when == null) return false;
		if (when.isJsonArray()) {
			for (JsonElement w : when.getAsJsonArray()) {
				if (w.isJsonPrimitive() && value.equals(w.getAsString())) return true;
			}
			return false;
		}
		return when.isJsonPrimitive() && value.equals(when.getAsString());
	}

	// Step 2: overrides with predicate.custom_model_data: the highest one up to the item's first number.
	private static String legacyOverride(JsonObject model, Sig s) {
		if (s.floats().isEmpty() || s.floats().get(0) == null) return null;
		double value = s.floats().get(0);
		String best = null;
		double bestAt = Double.NEGATIVE_INFINITY;
		for (JsonElement e : array(model, "overrides")) {
			if (!e.isJsonObject()) continue;
			JsonObject predicate = e.getAsJsonObject().getAsJsonObject("predicate");
			if (predicate == null || predicate.size() != 1) continue;
			double t = num(predicate, "custom_model_data", Double.NaN);
			String m = str(e.getAsJsonObject(), "model");
			if (m != null && t <= value && t >= bestAt) {
				best = m;
				bestAt = t;
			}
		}
		return best;
	}

	// Step 3: a model and its parents. A 3D model (elements) becomes a json asset; a flat one its layers.
	private void model(String modelId, Sig s, JsonObject look) {
		Map<String, String> textures = new HashMap<>();
		JsonArray elements = null;
		JsonObject display = new JsonObject();
		String hand = null;
		boolean found = false;
		String current = modelId;
		for (int hop = 0; current != null && hop <= MAX_HOPS; hop++) {
			String[] id = id(current);
			if (id == null) break;
			if (hand == null) hand = hand(id[0] + ":" + id[1]);
			JsonObject m = json(modelPath(current));
			if (m == null) break; // a parent outside the pack (the game's own) ends the chain
			found = true;
			JsonObject tex = m.getAsJsonObject("textures");
			if (tex != null) {
				for (Map.Entry<String, JsonElement> t : tex.entrySet()) {
					String v = textureName(t.getValue());
					if (v != null) textures.putIfAbsent(t.getKey(), v);
				}
			}
			if (elements == null && m.get("elements") instanceof JsonArray els) elements = els;
			if (m.get("display") instanceof JsonObject d) {
				for (Map.Entry<String, JsonElement> t : d.entrySet()) {
					if (!display.has(t.getKey()) && t.getValue() instanceof JsonObject transform) {
						JsonObject clean = transform(transform);
						if (clean.size() != 0) display.add(t.getKey(), clean);
					}
				}
			}
			current = str(m, "parent");
		}
		if (!found) return;

		if (elements != null && !elements.isEmpty()) {
			JsonObject asset = modelAsset(elements, textures, display);
			if (asset != null) {
				byte[] bytes = asset.toString().getBytes(StandardCharsets.UTF_8);
				if (bytes.length <= MAX_MODEL_ASSET) {
					String sha = keep("json", bytes, null);
					modelSigs.put(sha, s);
					look.addProperty("model", sha);
					if (display.size() != 0) look.add("display", display);
				}
			}
			return;
		}
		JsonArray layers = new JsonArray();
		for (int i = 0; i < 16; i++) {
			String v = textures.get("layer" + i);
			if (v == null) break;
			String ref = texture(v, textures);
			if (ref != null) layers.add(ref);
		}
		if (layers.isEmpty()) return;
		look.add("layers", layers);
		look.addProperty("hand", hand != null ? hand : "generated");
		if (display.size() != 0) look.add("display", display);
	}

	// How a flat item is held, from the game's own parent models.
	private static String hand(String id) {
		return switch (id) {
			case "minecraft:item/generated", "minecraft:builtin/generated" -> "generated";
			case "minecraft:item/handheld_rod" -> "rod";
			default -> id.startsWith("minecraft:item/handheld") ? "handheld" : null;
		};
	}

	private JsonObject modelAsset(JsonArray elements, Map<String, String> textures, JsonObject display) {
		JsonArray out = new JsonArray();
		for (JsonElement e : elements) {
			if (out.size() >= MAX_ELEMENTS) break;
			if (!(e instanceof JsonObject el)) continue;
			double[] from = numbers(el.get("from"), 3);
			double[] to = numbers(el.get("to"), 3);
			if (from == null || to == null || !(el.get("faces") instanceof JsonObject faces)) continue;
			JsonObject outFaces = new JsonObject();
			for (String dir : FACES) {
				if (!(faces.get(dir) instanceof JsonObject face)) continue;
				String raw = str(face, "texture");
				String ref = raw == null ? null : texture(raw, textures);
				if (ref == null) continue;
				JsonObject f = new JsonObject();
				double[] uv = numbers(face.get("uv"), 4);
				f.add("uv", numberArray(uv != null ? uv : defaultUv(dir, from, to)));
				f.addProperty("texture", ref);
				double rotation = num(face, "rotation", 0);
				if (rotation != 0) f.addProperty("rotation", rotation);
				outFaces.add(dir, f);
			}
			if (outFaces.size() == 0) continue;
			JsonObject o = new JsonObject();
			o.add("from", numberArray(from));
			o.add("to", numberArray(to));
			if (el.get("rotation") instanceof JsonObject rot) {
				JsonObject r = new JsonObject();
				for (Map.Entry<String, JsonElement> t : rot.entrySet()) {
					JsonElement v = t.getValue();
					if (t.getKey().equals("origin")) {
						double[] origin = numbers(v, 3);
						if (origin != null) r.add("origin", numberArray(origin));
					} else if (v instanceof JsonPrimitive p && (p.isNumber() || p.isBoolean() || t.getKey().equals("axis"))) {
						r.add(t.getKey(), p);
					}
				}
				o.add("rotation", r);
			}
			o.add("faces", outFaces);
			out.add(o);
		}
		if (out.isEmpty()) return null;
		JsonObject asset = new JsonObject();
		asset.add("elements", out);
		if (display.size() != 0) asset.add("display", display);
		return asset;
	}

	// The game's uv for a face that doesn't give one: the element's box seen from that side.
	private static double[] defaultUv(String dir, double[] from, double[] to) {
		return switch (dir) {
			case "down" -> new double[] { from[0], 16 - to[2], to[0], 16 - from[2] };
			case "up" -> new double[] { from[0], from[2], to[0], to[2] };
			case "north" -> new double[] { 16 - to[0], 16 - to[1], 16 - from[0], 16 - from[1] };
			case "south" -> new double[] { from[0], 16 - to[1], to[0], 16 - from[1] };
			case "west" -> new double[] { from[2], 16 - to[1], to[2], 16 - from[1] };
			default -> new double[] { 16 - to[2], 16 - to[1], 16 - from[2], 16 - from[1] }; // east
		};
	}

	// A display transform with only its three triples, each three numbers.
	private static JsonObject transform(JsonObject t) {
		JsonObject out = new JsonObject();
		for (String key : new String[] { "rotation", "translation", "scale" }) {
			double[] v = numbers(t.get(key), 3);
			if (v != null) out.add(key, numberArray(v));
		}
		return out;
	}

	// Step 4: "#name" followed through the model's textures; a picture in the pack is kept and named by its
	// SHA-1, one of the game's own is "mc:<path>", and anything else can't be drawn (null).
	private String texture(String name, Map<String, String> textures) {
		String ref = name;
		for (int i = 0; ref != null && ref.startsWith("#") && i < MAX_HOPS; i++) ref = textures.get(ref.substring(1));
		if (ref == null || ref.startsWith("#")) return null;
		if (ref.endsWith(".png")) ref = ref.substring(0, ref.length() - 4);
		String[] id = id(ref);
		if (id == null) return null;
		String sha = keepFile("assets/" + id[0] + "/textures/" + id[1] + ".png");
		if (sha != null) return sha;
		return id[0].equals("minecraft") ? "mc:" + id[1] : null;
	}

	// Step 5: armor's textures for its slot from its equipment asset, bottom first.
	private void wear(Sig s, JsonObject look) {
		String[] asset = id(s.asset());
		if (asset == null) return;
		String layer = s.slot().equals("legs") ? "humanoid_leggings" : "humanoid";
		JsonArray out = new JsonArray();
		JsonObject equipment = json("assets/" + asset[0] + "/equipment/" + asset[1] + ".json");
		if (equipment != null) {
			JsonObject layers = equipment.getAsJsonObject("layers");
			if (layers == null) return;
			String used = layer;
			JsonArray list = layers.get(layer) instanceof JsonArray a ? a : null;
			if (list == null && s.slot().equals("chest") && layers.get("wings") instanceof JsonArray wings) {
				list = wings;
				used = "wings";
			}
			if (list == null) return;
			for (JsonElement e : list) {
				if (!(e instanceof JsonObject entry)) continue;
				String[] t = id(str(entry, "texture"));
				if (t == null) continue;
				String sha = keepFile("assets/" + t[0] + "/textures/entity/equipment/" + used + "/" + t[1] + ".png");
				String ref = sha != null ? sha : t[0].equals("minecraft") ? "mc:entity/equipment/" + used + "/" + t[1] : null;
				if (ref == null) continue;
				JsonObject w = new JsonObject();
				w.addProperty("layer", used);
				w.addProperty("tex", ref);
				if (entry.has("dyeable")) w.addProperty("dye", true);
				out.add(w);
			}
		} else if (asset[0].equals("minecraft")) {
			// The game's own armor, with only its picture replaced by the pack: the game names those pictures after
			// the asset (leather adds an undyed overlay on top).
			String used = asset[1].equals("elytra") ? "wings" : layer;
			List<String> names = asset[1].equals("leather") ? List.of("leather", "leather_overlay") : List.of(asset[1]);
			boolean fromPack = false;
			for (String name : names) {
				String sha = keepFile("assets/minecraft/textures/entity/equipment/" + used + "/" + name + ".png");
				fromPack |= sha != null;
				JsonObject w = new JsonObject();
				w.addProperty("layer", used);
				w.addProperty("tex", sha != null ? sha : "mc:entity/equipment/" + used + "/" + name);
				if (name.equals("leather")) w.addProperty("dye", true);
				out.add(w);
			}
			if (!fromPack) return;
		}
		if (!out.isEmpty()) look.add("wear", out);
	}

	/* ---------- reading the packs ---------- */

	// A file from the first pack that has it, or null.
	private byte[] read(String path, int max) throws IOException {
		for (Pack p : packs) {
			byte[] b = p.read(path, max);
			if (b != null) return b;
		}
		return null;
	}

	private JsonObject json(String path) {
		if (path == null) return null;
		Optional<JsonObject> cached = jsonCache.get(path);
		if (cached != null) return cached.orElse(null);
		JsonObject o = null;
		try {
			byte[] b = read(path, MAX_JSON_READ);
			if (b != null) {
				String text = new String(b, StandardCharsets.UTF_8);
				if (text.startsWith("﻿")) text = text.substring(1);
				if (JsonParser.parseString(text) instanceof JsonObject obj) o = obj;
			}
		} catch (Exception e) {
			note("json " + path, "Custom item looks: couldn't read " + path + " in the resource pack (" + e.getMessage() + ")");
		}
		if (jsonCache.size() > 8192) jsonCache.clear();
		jsonCache.put(path, Optional.ofNullable(o));
		return o;
	}

	// A picture in the pack, kept for the dashboard; its SHA-1, or null when no pack has it (or it's too big).
	private String keepFile(String path) {
		String known = fileShas.get(path);
		if (known != null) return known.isEmpty() ? null : known;
		String sha = null;
		try {
			byte[] b = read(path, MAX_PNG);
			if (b != null) sha = keep("png", b, path);
		} catch (IOException e) {
			note("png " + path, "Custom item looks: couldn't read " + path + " in the resource pack (" + e.getMessage() + ")");
		}
		if (fileShas.size() > 16384) fileShas.clear();
		fileShas.put(path, sha == null ? "" : sha);
		return sha;
	}

	private String keep(String type, byte[] bytes, String path) {
		String sha = sha1(bytes);
		if (path != null) pngPaths.put(sha, path);
		synchronized (kept) {
			if (kept.put(sha, new Asset(type, bytes)) == null) keptBytes += bytes.length;
			Iterator<Map.Entry<String, Asset>> it = kept.entrySet().iterator();
			while (keptBytes > MAX_KEPT_BYTES && it.hasNext()) {
				Map.Entry<String, Asset> eldest = it.next();
				if (eldest.getKey().equals(sha)) continue;
				keptBytes -= eldest.getValue().data().length;
				it.remove();
			}
		}
		return sha;
	}

	private interface Pack extends Closeable {
		// The file at that path, or null if the pack hasn't it or it's bigger than max.
		byte[] read(String path, int max) throws IOException;

		// Changes when the pack does.
		String fingerprint();
	}

	private record ZipPack(ZipFile zip, String fingerprint) implements Pack {
		@Override
		public byte[] read(String path, int max) throws IOException {
			ZipEntry e = zip.getEntry(path);
			if (e == null || e.isDirectory() || e.getSize() > max) return null;
			try (InputStream in = zip.getInputStream(e)) {
				byte[] b = in.readNBytes(max + 1);
				return b.length > max ? null : b;
			}
		}

		@Override
		public void close() throws IOException {
			zip.close();
		}
	}

	private record DirPack(Path root) implements Pack {
		@Override
		public byte[] read(String path, int max) throws IOException {
			Path f = root.resolve(path).normalize();
			if (!f.startsWith(root) || !Files.isRegularFile(f) || Files.size(f) > max) return null;
			return Files.readAllBytes(f);
		}

		@Override
		public String fingerprint() {
			return "folder";
		}

		@Override
		public void close() {
		}
	}

	/* ---------- small helpers ---------- */

	// "ns:path" (or "path", the game's namespace) as { ns, path }, or null when it isn't a valid name.
	private static String[] id(String s) {
		if (s == null || s.isEmpty()) return null;
		int colon = s.indexOf(':');
		String ns = colon < 0 ? "minecraft" : s.substring(0, colon);
		String path = colon < 0 ? s : s.substring(colon + 1);
		if (!NAMESPACE.matcher(ns).matches() || !PATH.matcher(path).matches() || path.contains("..") || path.startsWith("/")) return null;
		return new String[] { ns, path };
	}

	private static String modelPath(String model) {
		String[] id = id(model);
		return id == null ? null : "assets/" + id[0] + "/models/" + id[1] + ".json";
	}

	// A model's texture value: a name, or (newer packs) { "sprite": name, … }.
	private static String textureName(JsonElement v) {
		if (v instanceof JsonPrimitive p && p.isString()) return p.getAsString();
		if (v instanceof JsonObject o) return str(o, "sprite");
		return null;
	}

	private static String bare(String type) {
		return type == null ? "" : type.startsWith("minecraft:") ? type.substring(10) : type;
	}

	private static String str(JsonObject o, String key) {
		JsonElement e = o.get(key);
		return e instanceof JsonPrimitive p && p.isString() ? p.getAsString() : null;
	}

	private static double num(JsonObject o, String key, double otherwise) {
		JsonElement e = o.get(key);
		return e instanceof JsonPrimitive p && p.isNumber() ? p.getAsDouble() : otherwise;
	}

	private static JsonArray array(JsonObject o, String key) {
		return o.get(key) instanceof JsonArray a ? a : new JsonArray();
	}

	private static double[] numbers(JsonElement e, int n) {
		if (!(e instanceof JsonArray a) || a.size() != n) return null;
		double[] out = new double[n];
		for (int i = 0; i < n; i++) {
			if (!(a.get(i) instanceof JsonPrimitive p) || !p.isNumber()) return null;
			out[i] = p.getAsDouble();
			if (!Double.isFinite(out[i])) return null;
		}
		return out;
	}

	private static JsonArray numberArray(double[] v) {
		JsonArray a = new JsonArray();
		for (double d : v) {
			if (d == Math.rint(d) && Math.abs(d) < 1e9) a.add((long) d);
			else a.add(d);
		}
		return a;
	}

	private void note(String key, String message) {
		if (said.size() < 500 && said.add(key)) ChatLogMod.LOG.info(message);
	}

	static String sha1(byte[] bytes) {
		return HexFormat.of().formatHex(sha1Digest().digest(bytes));
	}

	private static MessageDigest sha1Digest() {
		try {
			return MessageDigest.getInstance("SHA-1");
		} catch (NoSuchAlgorithmException e) {
			throw new IllegalStateException("JDK has no SHA-1", e);
		}
	}
}
