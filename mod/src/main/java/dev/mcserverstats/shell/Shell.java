package dev.mcserverstats.shell;

import java.lang.reflect.Field;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;

import com.google.gson.JsonObject;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.tree.CommandNode;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

// The part of mcstats that stays as it started until the server restarts (2.15.0): this package, the entry points
// (FabricEntry, PaperPlugin, ForgeEntry), the Paper and Forge event code and the mixins. All of it reaches the rest,
// the core, only through Shell.core() (the Core interface), so a newer core can take over while the server runs:
// AutoUpdater puts a newer jar in place, then Shell.live loads that jar's core (CoreLoader), stops the running one
// and starts the new one, on the server thread.
//
// The core is everything else in the jar, started through CORE_MAIN. The shell never names one of the core's
// classes (scripts/mod-info.mjs --check makes sure), or the core it started with would be linked into it for good.
//
// A core can only take over from a shell it was built for: CORE_MAIN's SHELL_API has to equal API. A release that
// changes anything here bumps API (mod-info --check says when), and its jar starts with the next restart instead,
// which auto_restart=when_empty can do by itself.
public final class Shell {
	private Shell() {
	}

	// What the core can count on from this package. Bump it with any change here the core depends on.
	public static final int API = 1;
	public static final Logger LOG = LoggerFactory.getLogger("mcstats-chat");
	// The core's way in: a public class with a public no-argument constructor that implements Core, and a
	// `public static final int SHELL_API`.
	static final String CORE_MAIN = "dev.mcserverstats.chatlog.CoreMain";
	static final Core NONE = new Core() {};

	/* ---------- what the entry point says, before start() ---------- */

	private static volatile String platform = "Fabric";
	private static volatile String configFolder = "config/";
	private static volatile String jarFolder = "mods/";
	private static volatile Path dir;
	private static volatile String version = "dev";
	private static volatile String minecraft = "unknown";
	private static volatile Supplier<List<Map.Entry<String, Path>>> modRoots = List::of;
	private static volatile Function<ServerPlayer, JsonObject> rpg;
	private static volatile Consumer<MinecraftServer> restart = s -> s.halt(false);

	// name: "Fabric", "Paper" or "Forge". configFolder and jarFolder as a server owner finds them ("config/" and
	// "mods/"); dir: the same config folder as a path. version: this jar's mod version; minecraft: the game's. jar:
	// the jar this was loaded from, or null when it can't be told (a folder, in development).
	public static void platform(String name, String configFolder, String jarFolder, Path dir, String version, String minecraft, Path jar) {
		Shell.platform = name;
		Shell.configFolder = configFolder;
		Shell.jarFolder = jarFolder;
		Shell.dir = dir;
		Shell.version = version;
		Shell.minecraft = minecraft;
		Shell.jar = jar != null && java.nio.file.Files.isRegularFile(jar) && jar.getFileName().toString().endsWith(".jar")
				? jar.toAbsolutePath().normalize() : null;
		coreVersion = version;
	}

	// The root of each installed mod's files ({ mod id, root }), where Liveview finds modded blocks' textures.
	public static void modRoots(Supplier<List<Map.Entry<String, Path>>> roots) {
		modRoots = roots == null ? List::of : roots;
	}

	// A player's RPG stats for their gear report, read on the server thread (the Paper plugin's PlaceholderAPI).
	public static void rpg(Function<ServerPlayer, JsonObject> reader) {
		rpg = reader;
	}

	// How to restart the server for an update (auto_restart=when_empty), on the server thread: stopping it, for
	// whatever runs it to start it again. Paper's own restart runs its restart-script when it has one.
	public static void restarter(Consumer<MinecraftServer> r) {
		if (r != null) restart = r;
	}

	public static String platform() {
		return platform;
	}

	public static String configFolder() {
		return configFolder;
	}

	public static String jarFolder() {
		return jarFolder;
	}

	public static Path dir() {
		return dir;
	}

	public static String minecraft() {
		return minecraft;
	}

	public static List<Map.Entry<String, Path>> modRoots() {
		return modRoots.get();
	}

	public static Function<ServerPlayer, JsonObject> rpg() {
		return rpg;
	}

	/* ---------- the jar, and an update waiting for a restart ---------- */

	private static volatile Path jar; // the mcstats jar in the mods folder now: the one started from, or a newer one put in place since
	private static volatile String staged; // the version that jar is, when it's newer than the one the server started with

	public static Path jar() {
		return jar;
	}

	// The version waiting for the next restart in jar(), or null.
	public static String staged() {
		return staged;
	}

	// A newer jar was put in place of jar() (AutoUpdater).
	public static void staged(String version, Path file) {
		staged = version;
		jar = file.toAbsolutePath().normalize();
	}

	// Whether the shell (the mixins, the event code) is the version the server started with and the update
	// waiting needs a restart for that, as opposed to only the core being newer.
	public static boolean restartPending() {
		String s = staged;
		return s != null && !s.equals(version);
	}

	/* ---------- the running core ---------- */

	private static volatile Core core = NONE;
	private static volatile String coreVersion = "dev";
	private static volatile boolean bundled = true; // the core came with the shell's own jar
	// the commands the running core added, so a newer one can take them away (Brigadier itself can't)
	private static final Set<String> owned = ConcurrentHashMap.newKeySet();

	public static Core core() {
		return core;
	}

	// The version of the running core: the jar's at start, a newer one's once it has taken over.
	public static String coreVersion() {
		return coreVersion;
	}

	// Whether the running core is the one the server started with (only that one tidies the jar's folder).
	public static boolean bundled() {
		return bundled;
	}

	// Starts the core that came in this jar. If it can't start, mcstats is off and says why.
	public static Core start() {
		try {
			Class<?> main = Class.forName(CORE_MAIN, true, Shell.class.getClassLoader());
			core = (Core) main.getConstructor().newInstance();
		} catch (Throwable t) {
			LOG.error("mcstats couldn't start", t);
			core = NONE;
		}
		return core;
	}

	// The running core's /mcstats and /liveview, added to `dispatcher`; the ones that weren't there before are noted
	// as its own.
	public static void registerCommands(CommandDispatcher<CommandSourceStack> dispatcher) {
		Set<String> before = new HashSet<>();
		for (CommandNode<CommandSourceStack> n : dispatcher.getRoot().getChildren()) before.add(n.getName());
		try {
			core.registerCommands(dispatcher);
		} catch (RuntimeException e) {
			LOG.error("Couldn't add the /mcstats and /liveview commands", e);
		}
		for (CommandNode<CommandSourceStack> n : dispatcher.getRoot().getChildren()) {
			if (!before.contains(n.getName())) owned.add(n.getName());
		}
	}

	/* ---------- a newer core taking over ---------- */

	// Loads the core in `file` (a newer jar AutoUpdater put in place) and has it take over from the running one, on
	// the server thread, soon. Null when that's under way; otherwise why it can't be, as a short sentence, and the
	// update waits for a restart.
	public static String live(MinecraftServer server, Path file, String version) {
		CoreLoader loader;
		Class<?> main;
		try {
			loader = new CoreLoader(file, Shell.class.getClassLoader());
		} catch (Exception e) {
			LOG.warn("Couldn't open {} to start it without a restart", file.getFileName(), e);
			return "it couldn't open the new jar";
		}
		try {
			main = Class.forName(CORE_MAIN, true, loader);
			int api = main.getField("SHELL_API").getInt(null);
			if (api != API) {
				loader.close();
				LOG.info("mcstats {} changes how mcstats hooks into the game (shell {} → {}), so it starts with the next restart", version, API, api);
				return "this update changes how mcstats hooks into the game, so it needs a restart";
			}
			if (!Core.class.isAssignableFrom(main)) throw new IllegalStateException(CORE_MAIN + " isn't a Core");
		} catch (Throwable t) {
			loader.close();
			LOG.warn("Couldn't load mcstats {} without a restart", version, t);
			return "it couldn't load the new version while the server runs";
		}
		server.execute(() -> swap(server, main, file, version));
		return null;
	}

	// Server thread: the running core stops and the new one starts. If the new one fails to, a fresh copy of the
	// one that was running takes over again, so mcstats stays on, and the new version waits for the restart.
	private static void swap(MinecraftServer server, Class<?> main, Path file, String version) {
		Core old = core;
		String oldVersion = coreVersion;
		boolean oldBundled = bundled;
		LOG.info("Starting mcstats {} in place of {}, without a restart", version, oldVersion);
		detach(server, old);
		coreVersion = version;
		bundled = false;
		Core next = null;
		try {
			next = (Core) main.getConstructor().newInstance();
			core = next;
			next.attach(server);
			registerCommands(CommandTree.of(server.getCommands()));
			LOG.info("mcstats {} is running", version);
		} catch (Throwable t) {
			LOG.error("mcstats {} couldn't start while the server runs; going on with {} until the next restart, which starts {}", version, oldVersion, version, t);
			if (next != null) detach(server, next);
			coreVersion = oldVersion;
			bundled = oldBundled;
			try {
				Core again = old.getClass().getConstructor().newInstance();
				core = again;
				again.attach(server);
				registerCommands(CommandTree.of(server.getCommands()));
			} catch (Throwable t2) {
				LOG.error("mcstats is off until the next restart", t2);
				core = NONE;
			}
		}
		CommandTree.changed(server.getCommands());
		for (ServerPlayer p : server.getPlayerList().getPlayers()) server.getCommands().sendCommands(p);
	}

	private static void detach(MinecraftServer server, Core c) {
		try {
			c.detach(server);
		} catch (Throwable t) {
			LOG.warn("mcstats {} didn't stop cleanly", coreVersion, t);
		}
		core = NONE;
		removeCommands(CommandTree.of(server.getCommands()));
	}

	// Takes the running core's commands out of the game's tree (Brigadier can add a child but not take one away).
	@SuppressWarnings("unchecked")
	private static void removeCommands(CommandDispatcher<CommandSourceStack> dispatcher) {
		Set<String> names = new LinkedHashSet<>(owned);
		owned.clear();
		if (names.isEmpty()) return;
		//#if MC >= 26.4 && PAPER
		//$$ // (Paper's root has to be asked, as it takes them out of the trees made from it too)
		//$$ for (String n : names) dispatcher.getRoot().removeCommand(n);
		//#else
		try {
			for (String field : new String[] { "children", "literals", "arguments" }) {
				Field f = CommandNode.class.getDeclaredField(field);
				f.setAccessible(true);
				Map<String, ?> map = (Map<String, ?>) f.get(dispatcher.getRoot());
				for (String n : names) map.remove(n);
			}
		} catch (ReflectiveOperationException | RuntimeException e) {
			LOG.warn("Couldn't take the old /mcstats and /liveview away; the new ones are added over them", e);
		}
		//#endif
	}

	// Server thread: restarts the server for the update waiting (auto_restart=when_empty).
	public static void restart(MinecraftServer server) {
		restart.accept(server);
	}

	/* ---------- for the shell's own code ---------- */

	private static final Set<String> warned = ConcurrentHashMap.newKeySet();

	// A warning logged once per key until the server restarts, for something that would otherwise fill the log.
	public static void warnOnce(String key, String message, Throwable t) {
		if (warned.size() < 200 && warned.add(key)) LOG.warn(message, t);
	}
}
