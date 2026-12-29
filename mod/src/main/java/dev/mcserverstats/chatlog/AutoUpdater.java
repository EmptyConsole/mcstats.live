package dev.mcserverstats.chatlog;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.DirectoryStream;
import java.nio.file.FileSystemException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.google.gson.JsonObject;

// Updates the mod by itself (2.14.0). When the dashboard says a newer mcstats is out (WebChatLink's "update"
// message, sent each time the web chat connection opens), it also names the jar for exactly this edition (Fabric,
// Paper or Forge) and this Minecraft version, with its SHA-256 and size, and the release's signature: { auto: { version, jar, sha256, size, sig } }.
// This checks the signature (ReleaseKeys, 2.35.0), so nothing the website says can make it install a jar that mcstats's own
// release key didn't sign, downloads that jar from the host the mod uploads to, checks it against the SHA-256, renames the running jar
// to <name>.jar.old and moves the new one into the same folder under its own name. Nothing is reloaded: the server
// goes on with the classes it has (on Linux and macOS a jar that's open stays readable after a rename) and the next
// start loads the new jar, which removes the .jar.old. Loaders only load files ending in .jar, so neither the .old
// nor a half-done download is ever loaded.
//
// The old jar is moved aside before the new one goes in, never after: if the server died between the two, it would
// start without mcstats, which is better than two copies of it, which stops Fabric and Forge from starting at all.
//
// Windows won't rename a jar that's in use, so there the new jar is left beside the old as <name>.jar.pending, and
// the dashboard and operators are told to swap them while the server is stopped.
//
// auto_update=false in the config file turns it off. What happens is told to the dashboard
// ({"type":"update_state","state","version","error"?,"note"?,"restart"?}, src/live/link.js) so Admin → Mod and commands
// can say it.
//
// From 2.15.0, once the jar is in place, `ready` (ChatLogMod.updateReady) has its core take over at once (Shell.live)
// or says why it waits for a restart. The jar in the folder and the version waiting are the shell's to keep
// (Shell.jar, Shell.staged), so a core that takes over, or a fresh one after a failed take-over, knows them.
final class AutoUpdater {
	// the mod's logger, by name rather than ChatLogMod.LOG, so this needs nothing of the game's (and can be tried alone)
	private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger("mcstats-chat");
	private static final Pattern JAR_PATH = Pattern.compile("/downloads/([A-Za-z0-9._+-]{1,120}\\.jar)");
	private static final Pattern SHA256 = Pattern.compile("[0-9a-f]{64}");
	private static final Pattern VERSION = Pattern.compile("(\\d+)\\.(\\d+)\\.(\\d+)");
	// this mod's own jars, as a release names them, and what an update leaves behind
	private static final Pattern OWN_JAR = Pattern.compile("mcstats-(?:fabric|chat|paper|forge)-[\\w.+-]+\\.jar");
	private static final Pattern LEFTOVER = Pattern.compile("mcstats-(?:fabric|chat|paper|forge)-[\\w.+-]+\\.jar\\.old|\\.mcstats-update-[\\w.+-]+\\.part");
	private static final long MAX_SIZE = 64L << 20;
	// after a failed try, the next offer (each reconnect brings one) waits this long
	private static final long RETRY_MS = 60L * 60 * 1000;

	// What the dashboard is told: { state, version, error, note, restart }. state is one of "off", "downloading",
	// "staged" (in place, waiting for a restart), "live" (taking over now), "failed", "manual" (src/live/link.js
	// AUTO_STATES). note: why a staged one waits for a restart; restart: "when_empty" when it restarts by itself.
	record State(String state, String version, String error, String note, String restart) {
		State(String state, String version, String error) {
			this(state, version, error, null, null);
		}

		JsonObject json() {
			JsonObject o = new JsonObject();
			o.addProperty("type", "update_state");
			o.addProperty("state", state);
			if (version != null) o.addProperty("version", version);
			if (error != null) o.addProperty("error", error);
			if (note != null) o.addProperty("note", note);
			if (restart != null) o.addProperty("restart", restart);
			return o;
		}
	}

	private final Supplier<Path> jar; // the mcstats jar in the mods folder now, or null when it can't be told (Shell.jar)
	private final String version; // this mod's version
	private final String edition; // "fabric", "paper" or "forge", as the jars are named
	private final String agent;
	private final Supplier<Config> config;
	private final BiConsumer<String, Path> placed; // a newer jar is in place (Shell.staged)
	private final Consumer<State> report; // sent up the web chat connection, when it's open
	private final Runnable failed; // it couldn't install a version after all, so operators need the download (ChatLogMod.tellOperators)
	private final Function<String, State> ready; // a new version is in place: start it now or say why not (ChatLogMod.updateReady)
	private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15))
			.followRedirects(HttpClient.Redirect.NEVER).build();
	private final ExecutorService exec = Executors.newSingleThreadExecutor(r -> {
		Thread t = new Thread(r, "mcstats-update");
		t.setDaemon(true);
		return t;
	});

	private volatile String staged; // the version put in place of this one, waiting for the restart
	private volatile State stagedState; // what was said about it
	private volatile String refused; // the version whose jar the website last offered wasn't signed; said once in the log
	private volatile String trying; // the version being downloaded now
	private volatile State last; // how the last try ended, while it waits to try again
	private volatile long lastAt;

	// staged: a newer version already in place (Shell.staged), as when this core took over from one that put it there.
	// tidy: whether to clear what earlier updates left in the jar's folder, which only the core the server started
	// with does (one that took over later would remove the jar the shell is still reading).
	AutoUpdater(String version, String edition, String agent, Supplier<Config> config, Supplier<Path> jar, String staged, boolean tidy,
			BiConsumer<String, Path> placed, Consumer<State> report, Runnable failed, Function<String, State> ready) {
		this.version = version;
		this.edition = edition;
		this.agent = agent;
		this.config = config;
		this.jar = jar;
		this.placed = placed;
		this.report = report;
		this.failed = failed;
		this.ready = ready;
		if (staged != null && newer(staged, version) == 1) this.staged = staged;
		if (tidy) tidy();
	}

	// The version waiting for the next restart, or null.
	String staged() {
		return staged;
	}

	// Whether that version's jar, as the website last offered it, wasn't signed by mcstats: operators aren't sent to
	// download it either (2.35.1).
	boolean refused(String v) {
		return v != null && v.equals(refused);
	}

	// Whether it's downloading that version now, so there's nothing for operators to do (2.35.1).
	boolean installing(String v) {
		return v != null && v.equals(trying);
	}

	// The dashboard's update message (WebChatLink, on its thread). base: the scheme, host and port the mod uploads to
	// ("https://mcstats.live"), which the jar is downloaded from too; null if the config's url can't be read.
	void offered(JsonObject m, String base) {
		if (!(m.has("auto") && m.get("auto").isJsonObject())) return; // an older dashboard, or no jar made for this server
		JsonObject a = m.getAsJsonObject("auto");
		String v = str(a, "version"), path = str(a, "jar"), sha = str(a, "sha256");
		long size = a.has("size") && a.get("size").isJsonPrimitive() ? a.get("size").getAsLong() : -1;
		Matcher file = JAR_PATH.matcher(path == null ? "" : path);
		if (v == null || !file.matches() || sha == null || !SHA256.matcher(sha).matches() || size <= 0 || size > MAX_SIZE) return;
		if (newer(v, version) != 1) return; // never back, nor to the same version
		if (!config.get().autoUpdate()) {
			report.accept(new State("off", v, null));
			return;
		}
		if (v.equals(staged)) {
			State st = stagedState;
			report.accept(st != null ? st : new State("staged", v, null));
			return;
		}
		// Signed by mcstats, and really this version for this edition: the name is part of what's signed, so an older
		// jar can't be passed off as a newer one.
		if (!file.group(1).startsWith("mcstats-" + edition + "-" + v + "+mc") || !ReleaseKeys.signed(file.group(1), size, sha, str(a, "sig"))) {
			if (!v.equals(refused)) LOG.error("Didn't update mcstats to {}: the jar the website offered isn't signed by mcstats. Nothing was downloaded.", v);
			refused = v;
			report.accept(new State("failed", v, "the jar it was offered isn't signed by mcstats, so it wasn't installed"));
			return;
		}
		refused = null;
		if (jar.get() == null) {
			report.accept(new State("manual", v, "it couldn't tell which jar file it was loaded from"));
			return;
		}
		if (base == null) return;
		if (v.equals(trying)) {
			report.accept(new State("downloading", v, null));
			return;
		}
		State l = last;
		if (l != null && v.equals(l.version()) && System.currentTimeMillis() - lastAt < RETRY_MS) {
			report.accept(l);
			return;
		}
		trying = v;
		report.accept(new State("downloading", v, null));
		try {
			exec.execute(() -> run(v, URI.create(base + path), file.group(1), sha, size));
		} catch (RuntimeException e) { // stopping
			trying = null;
		}
	}

	void stop() {
		exec.shutdown();
	}

	private void run(String v, URI url, String name, String sha, long size) {
		State end;
		Path target = null;
		try {
			Path from = jar.get();
			end = install(from, v, url, name, sha, size);
			if (end.state().equals("staged")) target = from.getParent().resolve(name);
		} catch (Exception e) {
			LOG.warn("Couldn't update mcstats to {}: {}", v, e.getMessage());
			end = new State("failed", v, plain(e));
		}
		if (target == null) {
			State before = last;
			last = end;
			lastAt = System.currentTimeMillis();
			trying = null;
			report.accept(end);
			// operators were told it's updating itself: once for each version, not after every try
			if (before == null || !v.equals(before.version())) failed.run();
			return;
		}
		staged = v;
		trying = null;
		last = null;
		placed.accept(v, target);
		State next;
		try {
			next = ready.apply(v);
		} catch (RuntimeException e) {
			LOG.warn("Couldn't start mcstats {} without a restart", v, e);
			next = new State("staged", v, null, "it couldn't start it without a restart", null);
		}
		if (next.state().equals("staged")) stagedState = next;
		report.accept(next);
	}

	private State install(Path jar, String v, URI url, String name, String sha, long size) throws IOException, InterruptedException {
		Path folder = jar.getParent();
		Path target = folder.resolve(name);
		if (target.equals(jar)) return new State("failed", v, "the new jar has the same name as the one running");
		if (!Files.isWritable(folder)) return new State("manual", v, "it can't write to the folder its jar is in (" + folder.getFileName() + ")");

		Path part = folder.resolve(".mcstats-update-" + v + ".part");
		try {
			download(url, part, sha, size);
			if (Files.exists(target)) {
				// a file of that name is there already (put there by hand, say): fine if it's the same jar
				if (!sha256(target).equals(sha)) throw new IOException(name + " is already in " + folder.getFileName() + " but isn't the released jar");
				Files.delete(part);
			}
			Path old = folder.resolve(jar.getFileName() + ".old");
			try {
				move(jar, old);
			} catch (FileSystemException e) {
				if (!System.getProperty("os.name", "").startsWith("Windows")) throw e;
				// Windows: a jar in use can't be renamed. Leave the new one beside it for the owner to swap.
				Path pending = folder.resolve(name + ".pending");
				if (Files.exists(part)) move(part, pending);
				LOG.warn("mcstats {} is downloaded, but this system won't let the running jar be replaced. With the server stopped, "
						+ "delete {} and rename {} to {}.", v, jar.getFileName(), pending.getFileName(), name);
				return new State("manual", v, "this system won't let a jar in use be replaced. " + v + " is downloaded as "
						+ pending.getFileName() + ": with the server stopped, delete " + jar.getFileName() + " and take .pending off the new one's name");
			}
			if (Files.exists(part)) {
				try {
					move(part, target);
				} catch (IOException e) {
					move(old, jar); // put the running one back, so the next start still has mcstats
					throw e;
				}
			}
			LOG.info("mcstats {} is downloaded and in place of {} (kept as {} until the next start)", v, jar.getFileName(), old.getFileName());
			return new State("staged", v, null);
		} finally {
			Files.deleteIfExists(part);
		}
	}

	// Downloads `url` to `to`, failing unless it's exactly `size` bytes with SHA-256 `sha`.
	private void download(URI url, Path to, String sha, long size) throws IOException, InterruptedException {
		HttpRequest req = HttpRequest.newBuilder(url).timeout(Duration.ofMinutes(5)).header("User-Agent", agent).GET().build();
		HttpResponse<InputStream> res = http.send(req, HttpResponse.BodyHandlers.ofInputStream());
		MessageDigest digest = sha256();
		long n = 0;
		try (InputStream in = res.body(); OutputStream out = Files.newOutputStream(to)) {
			if (res.statusCode() != 200) throw new IOException("the download answered HTTP " + res.statusCode());
			byte[] buf = new byte[64 * 1024];
			for (int r; (r = in.read(buf)) != -1; ) {
				n += r;
				if (n > size) throw new IOException("the download is bigger than it should be");
				digest.update(buf, 0, r);
				out.write(buf, 0, r);
			}
		}
		if (n != size) throw new IOException("the download stopped short (" + n + " of " + size + " bytes)");
		if (!HexFormat.of().formatHex(digest.digest()).equals(sha)) throw new IOException("the download isn't the released jar (its SHA-256 differs)");
	}

	private static void move(Path from, Path to) throws IOException {
		try {
			Files.move(from, to, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
		} catch (AtomicMoveNotSupportedException e) {
			Files.move(from, to, StandardCopyOption.REPLACE_EXISTING);
		}
	}

	// At start: removes what an earlier update left in the jar's folder (the jar it replaced, a download cut short),
	// and warns about another mcstats jar there, which would be loaded too.
	private void tidy() {
		Path jar = this.jar.get();
		if (jar == null) return;
		try (DirectoryStream<Path> files = Files.newDirectoryStream(jar.getParent())) {
			for (Path f : files) {
				String n = f.getFileName().toString();
				if (LEFTOVER.matcher(n).matches()) {
					try {
						Files.deleteIfExists(f);
					} catch (IOException e) {
						LOG.debug("Couldn't remove {}", f, e);
					}
				} else if (OWN_JAR.matcher(n).matches() && !f.toAbsolutePath().normalize().equals(jar)) {
					LOG.warn("There's another mcstats jar beside this one: {}. Remove it, so only {} is loaded.", n, jar.getFileName());
				}
			}
		} catch (IOException | RuntimeException e) {
			LOG.debug("Couldn't look through {}", jar.getParent(), e);
		}
	}

	private static String sha256(Path file) throws IOException {
		MessageDigest d = sha256();
		try (InputStream in = Files.newInputStream(file)) {
			byte[] buf = new byte[64 * 1024];
			for (int r; (r = in.read(buf)) != -1; ) d.update(buf, 0, r);
		}
		return HexFormat.of().formatHex(d.digest());
	}

	private static MessageDigest sha256() {
		try {
			return MessageDigest.getInstance("SHA-256");
		} catch (NoSuchAlgorithmException e) {
			throw new IllegalStateException(e); // every Java has it
		}
	}

	// 1 if a is newer than b, 0 if the same, -1 if older, 2 if either isn't a version ("dev").
	static int newer(String a, String b) {
		int[] x = parse(a), y = parse(b);
		if (x == null || y == null) return 2;
		for (int i = 0; i < 3; i++) if (x[i] != y[i]) return x[i] > y[i] ? 1 : -1;
		return 0;
	}

	private static int[] parse(String v) {
		Matcher m = VERSION.matcher(v == null ? "" : v);
		if (!m.lookingAt()) return null;
		return new int[] { Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)) };
	}

	private static String str(JsonObject o, String key) {
		return o.has(key) && o.get(key).isJsonPrimitive() ? o.get(key).getAsString() : null;
	}

	// An exception as a short line for the dashboard.
	private static String plain(Exception e) {
		String m = e instanceof java.net.http.HttpTimeoutException ? "the download timed out"
				: e instanceof java.net.ConnectException ? "it couldn't reach the website"
				: e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
		return m.length() > 280 ? m.substring(0, 280) : m;
	}
}
