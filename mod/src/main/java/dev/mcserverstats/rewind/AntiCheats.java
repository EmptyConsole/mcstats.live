package dev.mcserverstats.rewind;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.shell.Shell;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Hears from the server's anticheat when it flags someone. None of them is needed to build or run mcstats: each is found
 * by name and spoken to by reflection, so an anticheat that changes something only stops being heard from (the log
 * says so once).
 *
 * <p>Three ways in:
 * <ul>
 * <li>On Paper most of them fire a Bukkit event of their own for each flag. {@link #EVENTS} says which, and what to call on
 * it to learn who, for what and how bad.
 * <li>Some have an event system of their own instead: Grim (on Fabric too), Karhu, Kauri, NoCheatPlus, Polar, TotemGuard,
 * and Praxic on Fabric. Each has a few lines below.
 * <li>For any other, on any platform: its config can run {@code mcstats flag <player> <what for>} from the console when it
 * punishes someone, and ConsoleWatch reads its lines in the console.
 * </ul>
 *
 * <p>Where an anticheat tells a passing suspicion apart from what it alerts staff to, it's the alert that counts: Grim,
 * for one, counts dozens of harmless flags on a laggy player before it says anything. The passing ones are only taken for
 * someone being recorded already, as more to go on.
 */
final class AntiCheats {
	/** @param alert whether this is worth a rewind by itself, or only one more thing about someone being recorded */
	interface Flagged {
		void flag(UUID player, String name, String source, String sourceName, String check, String detail, double vl, boolean alert);
	}

	/**
	 * One that fires a Bukkit event. What to call on the event is a path of method names ("getCheck.getName"), several to
	 * try in turn ("a|b"), or put together ("a+b"); a leading ! means the flag doesn't count when it says yes.
	 *
	 * @param plugins the names its plugin goes by, lower case
	 */
	private record Event(String id, String name, String plugins, String type, String player, String check, String detail, String vl, String unless) {
	}

	private static final List<Event> EVENTS = List.of(
			new Event("vulcan", "Vulcan", "vulcan", "me.frep.vulcan.api.event.VulcanFlagEvent", "getPlayer", "getCheck.getDisplayName|getCheck.getName+getCheck.getDisplayType|getCheck.getType", "getInfo", "getCheck.getVl", ""),
			new Event("matrix", "Matrix", "matrix", "me.rerere.matrix.api.events.PlayerViolationEvent", "getPlayer", "getHackType", "getMessage", "getViolations", ""),
			new Event("spartan", "Spartan", "spartan,spartansyn", "me.vagdedes.spartan.api.PlayerViolationEvent", "getPlayer", "getHackType", "getMessage", "getViolation|getViolations", ""),
			new Event("spartan", "Spartan", "spartan,spartansyn", "ai.idealistic.spartan.api.PlayerViolationEvent", "getPlayer", "getHackType", "getMessage", "getViolation|getViolations", ""),
			new Event("vacan", "Vacan", "vacan", "ai.idealistic.vacan.api.PlayerViolationEvent", "getPlayer", "getHackType", "getMessage", "getViolation|getViolations", ""),
			new Event("themis", "Themis", "themis", "com.gmail.olexorus.themis.api.ViolationEvent", "getPlayer", "getType.getCheckName|getType.getDescription|getType", "", "", ""),
			new Event("intave", "Intave", "intave", "de.jpx3.intave.access.check.event.IntaveViolationEvent", "player", "checkName|check", "details|message", "violationLevelAfterViolation", ""),
			new Event("lightanticheat", "LightAntiCheat", "lightanticheat,lac", "me.vekster.lightanticheat.api.event.LACViolationEvent", "getPlayer", "getCheckName", "", "", ""),
			new Event("negativity", "Negativity", "negativity", "com.elikill58.negativity.spigot.listeners.PlayerCheatAlertEvent", "getPlayer", "getCheat.getName|getCheat.getKey", "", "getReliability", ""),
			new Event("verus", "Verus", "verus", "me.levansj01.verus.api.events.ViolationEvent", "getPlayer", "getCheck.getType+getCheck.getSubType", "", "getViolations|getVl", ""),
			new Event("sparky", "Sparky", "sparky,sparkyac", "ac.sparky.api.events.SparkyViolationEvent", "getPlayer", "getCheckType|getCheckName", "", "getViolations|getVl", ""),
			new Event("anticheataddition", "AntiCheatAddition", "anticheataddition", "de.photon.anticheataddition.events.ViolationEvent", "getPlayer", "getModuleId", "", "getVl", ""),
			new Event("anticheatreloaded", "AntiCheatReloaded", "anticheatreloaded", "com.rammelkast.anticheatreloaded.api.event.CheckFailEvent", "getUser.getPlayer", "getCheck.getName", "", "getViolations", ""),
			new Event("godseye", "GodsEye", "godseye", "godseye.GodsEyePlayerViolationEvent", "getPlayer", "getDetection", "", "getViolationCount", ""),
			new Event("antihaxerman", "AntiHaxerman", "antihaxerman", "me.tecnio.antihaxerman.api.impl.AHMFlagEvent", "getPlayer", "getCheck", "", "", ""),
			new Event("astro", "AstroAC", "astroac", "cc.astroac.api.event.impl.AstroFlagEvent", "getPlayer", "getCheck", "", "", ""),
			new Event("flappy", "FlappyAnticheat", "flappyanticheat", "com.justdoom.flappyanticheat.customevents.FlagEvent", "getFlaggedPlayer", "getCheck", "", "", ""),
			new Event("gladiator", "Gladiator", "gladiator", "me.justindevb.gladiator.events.ViolationEvent", "getPlayer", "getCheckName+getCheckType", "", "", "isExperimental"),
			new Event("reflex", "Reflex", "reflex", "rip.reflex.api.event.ReflexCheckEvent", "getPlayer", "getCheat", "", "", "getResult.isCheckPassed"),
			new Event("soaroma", "SoaromaSAC", "soaromasac", "me.korbsti.soaromaac.api.SoaromaFlagEvent", "getFlaggedPlayer", "getCheckFlagged", "", "", ""));

	private final Flagged flagged;
	/** The ones listened to, by id: what they're called. */
	private final Map<String, String> found = new LinkedHashMap<>();
	private final List<Runnable> undo = new ArrayList<>();
	/** Off once this core has handed over to a newer one: some of them can't be told to stop calling. */
	private volatile boolean listening = true;

	AntiCheats(Flagged flagged) {
		this.flagged = flagged;
	}

	Map<String, String> found() {
		return found;
	}

	void stop() {
		listening = false;
		for (Runnable one : undo) {
			try {
				one.run();
			} catch (Throwable ignored) {
				// it has gone already
			}
		}
		undo.clear();
		found.clear();
	}

	/** Server thread: listens to every anticheat there is that isn't listened to yet. Returns whether there was a new one. */
	boolean look() {
		int had = found.size();
		//#if PAPER
		//$$ events();
		//#endif
		with("grim", "Grim", new String[] {"grimac"}, this::grim);
		//#if PAPER
		//$$ with("karhu", "Karhu", new String[] {"karhuapi", "karhu", "karhuloader"}, this::karhu);
		//$$ with("kauri", "Kauri", new String[] {"kauri"}, this::kauri);
		//$$ with("nocheatplus", "NoCheatPlus", new String[] {"nocheatplus"}, this::noCheatPlus);
		//$$ with("polar", "Polar", new String[] {"polar", "polarloader"}, this::polar);
		//$$ with("totemguard", "TotemGuard", new String[] {"totemguard"}, this::totemGuard);
		//#else
		with("praxic", "Praxic", new String[] {"praxic"}, this::praxic);
		//#endif
		return found.size() > had;
	}

	private interface Hook {
		/** Starts listening. Throws ClassNotFoundException when it isn't there after all, or isn't a version that's known. */
		void listen(ClassLoader loader) throws Exception;
	}

	private void with(String id, String name, String[] plugins, Hook hook) {
		if (found.containsKey(id)) {
			return;
		}
		ClassLoader loader = loader(plugins);
		if (loader == null) {
			return;
		}
		try {
			hook.listen(loader);
			listen(id, name);
		} catch (ClassNotFoundException | IllegalStateException notYet) {
			LogOnce.logger().debug("{} is here but can't be listened to yet", name, notYet);
		} catch (Throwable thrown) {
			LogOnce.warn("anticheat-" + id, "mcstats couldn't listen to " + name + ", so its flags make no rewinds. Its config can run \"mcstats flag <player> <check>\" instead", thrown);
		}
	}

	private void listen(String id, String name) {
		found.put(id, name);
		LogOnce.logger().info("Rewinds: listening to {}. Players it flags are recorded for the Moderation page", name);
	}

	/** Where a plugin's or a mod's classes are; null when it isn't on the server. */
	private static ClassLoader loader(String[] names) {
		//#if PAPER
		//$$ for (org.bukkit.plugin.Plugin plugin : org.bukkit.Bukkit.getPluginManager().getPlugins()) {
		//$$ 	if (plugin.isEnabled() && Arrays.asList(names).contains(plugin.getName().toLowerCase(java.util.Locale.ROOT))) {
		//$$ 		return plugin.getClass().getClassLoader();
		//$$ 	}
		//$$ }
		//$$ return null;
		//#else
		for (Map.Entry<String, java.nio.file.Path> mod : Shell.modRoots()) {
			if (Arrays.asList(names).contains(mod.getKey().toLowerCase(java.util.Locale.ROOT))) {
				return Shell.class.getClassLoader(); // every mod's classes are in the one loader
			}
		}
		return null;
		//#endif
	}

	private void tell(Object player, String id, String name, String check, String detail, double vl, boolean alert) {
		if (!listening || player == null) {
			return;
		}
		UUID uuid = player instanceof UUID known ? known : (Object) first(player, "getUniqueId|getUuid|getUUID|uuid") instanceof UUID it ? it : null;
		Object called = first(player, "getName|username|getScoreboardName|name");
		if (uuid != null || called != null) {
			flagged.flag(uuid, called == null ? null : String.valueOf(called), id, name, clean(check, 80), clean(detail, 300), vl, alert);
		}
	}

	/* ---------- the ones that fire a Bukkit event ---------- */

	//#if PAPER
	//$$ @SuppressWarnings("unchecked")
	//$$ private void events() {
	//$$ 	org.bukkit.plugin.Plugin mcstats = org.bukkit.plugin.java.JavaPlugin.getProvidingPlugin(Shell.class);
	//$$ 	for (Event one : EVENTS) {
	//$$ 		ClassLoader loader = found.containsKey(one.id) ? null : loader(one.plugins.split(","));
	//$$ 		if (loader == null) {
	//$$ 			continue;
	//$$ 		}
	//$$ 		try {
	//$$ 			Class<?> type = Class.forName(one.type, true, loader);
	//$$ 			org.bukkit.event.Listener listener = new org.bukkit.event.Listener() {};
	//$$ 			org.bukkit.Bukkit.getPluginManager().registerEvent((Class<? extends org.bukkit.event.Event>) type, listener, org.bukkit.event.EventPriority.MONITOR,
	//$$ 					(ignored, event) -> {
	//$$ 						if (type.isInstance(event)) {
	//$$ 							heard(one, event);
	//$$ 						}
	//$$ 					}, mcstats, true);
	//$$ 			undo.add(() -> org.bukkit.event.HandlerList.unregisterAll(listener));
	//$$ 			listen(one.id, one.name);
	//$$ 		} catch (ClassNotFoundException anotherVersion) {
	//$$ 			LogOnce.logger().debug("{} doesn't have {}", one.name, one.type);
	//$$ 		} catch (Throwable thrown) {
	//$$ 			LogOnce.warn("anticheat-" + one.id, "mcstats couldn't listen to " + one.name + ", so its flags make no rewinds. Its config can run \"mcstats flag <player> <check>\" instead", thrown);
	//$$ 		}
	//$$ 	}
	//$$ }
	//#endif

	private void heard(Event one, Object event) {
		try {
			if (!one.unless.isEmpty() && Boolean.TRUE.equals(first(event, one.unless))) {
				return;
			}
			tell(first(event, one.player), one.id, one.name, joined(event, one.check), string(first(event, one.detail)), number(first(event, one.vl)), true);
		} catch (Throwable thrown) {
			LogOnce.warn("anticheat-event-" + one.id, "mcstats couldn't read a flag from " + one.name, thrown);
		}
	}

	/* ---------- the ones with a way of their own ---------- */

	/**
	 * Grim: its event bus takes a plugin (Paper) or a mod's id (Fabric) and a listener. CommandExecuteEvent is a line of its
	 * punishments.yml being carried out, "[alert]" among them, which is when staff would hear of it; FlagEvent is every
	 * single flag, most of which come to nothing. "[log]" is its own diary, written at the first flag of anything, and
	 * "[proxy]" only passes an alert on, so neither is one. Both come on its own threads.
	 */
	private void grim(ClassLoader loader) throws Exception {
		Object api = call(null, Class.forName("ac.grim.grimac.api.GrimAPIProvider", true, loader).getMethod("get"));
		Object bus = first(api, "getEventBus");
		Class<?> listener = Class.forName("ac.grim.grimac.api.event.GrimEventListener", true, loader);
		//#if PAPER
		//$$ Object context = org.bukkit.plugin.java.JavaPlugin.getProvidingPlugin(Shell.class);
		//#else
		Object context = "mcstats_chat";
		//#endif
		Method plugins = method(api.getClass(), "getGrimPlugin", 1);
		Object plugin = plugins == null ? context : call(api, plugins, context);
		for (String type : new String[] {"CommandExecuteEvent", "FlagEvent"}) {
			boolean alert = type.equals("CommandExecuteEvent");
			Class<?> event = Class.forName("ac.grim.grimac.api.event.events." + type, true, loader);
			Object heard = proxy(listener, (name, args) -> {
				String command = alert && name.equals("handle") ? string(first(args[0], "getCommand")).strip().toLowerCase(java.util.Locale.ROOT) : "";
				if (name.equals("handle") && !command.startsWith("[log]") && !command.startsWith("[proxy]") && !Boolean.TRUE.equals(first(args[0], "isCancelled"))) {
					Object check = first(args[0], "getCheck");
					tell(first(args[0], "getUser|getPlayer"), "grim", "Grim", string(first(check, "getCheckName")), string(first(args[0], "getVerbose")),
							number(first(check, "getViolations")), alert);
				}
				return null;
			});
			Method subscribe = null;
			for (Method one : methods(bus.getClass())) {
				if (one.getName().equals("subscribe") && one.getParameterCount() == 3 && one.getParameterTypes()[0].isInstance(plugin)) {
					subscribe = one;
				}
			}
			if (subscribe == null) {
				throw new ClassNotFoundException("Grim's event bus has changed");
			}
			call(bus, subscribe, plugin, event, heard);
		}
		undo.add(() -> {
			for (Method one : methods(bus.getClass())) {
				if (one.getName().equals("unregisterAllListeners") && one.getParameterCount() == 1 && one.getParameterTypes()[0].isInstance(plugin)) {
					call(bus, one, plugin);
					return;
				}
			}
		});
	}

	//#if PAPER
	//$$ private void karhu(ClassLoader loader) throws Exception {
	//$$ 	Object registry = call(null, Class.forName("me.liwk.karhu.api.KarhuAPI", true, loader).getMethod("getEventRegistry"));
	//$$ 	if (registry == null) {
	//$$ 		throw new IllegalStateException("not started yet");
	//$$ 	}
	//$$ 	Class<?> alert = Class.forName("me.liwk.karhu.api.event.impl.KarhuAlertEvent", true, loader);
	//$$ 	Object listener = proxy(Class.forName("me.liwk.karhu.api.event.KarhuListener", true, loader), (name, args) -> {
	//$$ 		if (name.equals("onEvent") && alert.isInstance(args[0])) {
	//$$ 			tell(first(args[0], "getPlayer"), "karhu", "Karhu", string(first(args[0], "getCheck.getName")), string(first(args[0], "getDebug.getDebug|getCheck.getDesc")),
	//$$ 					number(first(args[0], "getViolations")), true);
	//$$ 		}
	//$$ 		return null;
	//$$ 	});
	//$$ 	call(registry, method(registry.getClass(), "addListener", 1), listener);
	//$$ 	undo.add(() -> call(registry, method(registry.getClass(), "removeListener", 1), listener));
	//$$ }
	//$$
	//$$ private void kauri(ClassLoader loader) throws Exception {
	//$$ 	Object api = Class.forName("dev.brighten.api.KauriAPI", true, loader).getField("INSTANCE").get(null);
	//$$ 	if (api == null) {
	//$$ 		throw new IllegalStateException("not started yet");
	//$$ 	}
	//$$ 	Object listener = proxy(Class.forName("dev.brighten.api.event.KauriEvent", true, loader), (name, args) -> {
	//$$ 		if (name.equals("onFlag")) {
	//$$ 			tell(args[0], "kauri", "Kauri", string(first(args[1], "getName")), string(args[2]), number(first(args[1], "getVl")), true);
	//$$ 		}
	//$$ 		return null;
	//$$ 	});
	//$$ 	Object mcstats = org.bukkit.plugin.java.JavaPlugin.getProvidingPlugin(Shell.class);
	//$$ 	call(api, method(api.getClass(), "registerEvent", 2), mcstats, listener);
	//$$ 	undo.add(() -> call(api, method(api.getClass(), "unregisterEvents", 1), mcstats));
	//$$ }
	//$$
	//$$ /** NoCheatPlus fails checks all the time and mostly just cancels a move; the ones it logs are the ones its owner cares about. */
	//$$ private void noCheatPlus(ClassLoader loader) throws Exception {
	//$$ 	Class<?> manager = Class.forName("fr.neatmonster.nocheatplus.hooks.NCPHookManager", true, loader);
	//$$ 	Class<?> hook = Class.forName("fr.neatmonster.nocheatplus.hooks.NCPHook", true, loader);
	//$$ 	Class<?> checks = Class.forName("fr.neatmonster.nocheatplus.checks.CheckType", true, loader);
	//$$ 	Object all = checks.getField("ALL").get(null);
	//$$ 	Object listener = proxy(hook, (name, args) -> switch (name) {
	//$$ 		case "getHookName" -> "mcstats";
	//$$ 		case "getHookVersion" -> "1.0";
	//$$ 		case "onCheckFailure" -> {
	//$$ 			tell(args[1], "nocheatplus", "NoCheatPlus", string(args[0]), "", number(first(args[2], "getTotalVl")), Boolean.TRUE.equals(first(args[2], "hasLogAction")));
	//$$ 			yield false; // never lets anyone off
	//$$ 		}
	//$$ 		default -> null;
	//$$ 	});
	//$$ 	call(null, manager.getMethod("addHook", checks, hook), all, listener);
	//$$ 	undo.add(() -> {
	//$$ 		try {
	//$$ 			call(null, manager.getMethod("removeHook", hook), listener);
	//$$ 		} catch (NoSuchMethodException gone) {
	//$$ 			// it stays, and says nothing (listening)
	//$$ 		}
	//$$ 	});
	//$$ }
	//$$
	//$$ private void polar(ClassLoader loader) throws Exception {
	//$$ 	Object held = call(null, Class.forName("top.polar.api.PolarApiAccessor", true, loader).getMethod("access"));
	//$$ 	Object api = held instanceof java.lang.ref.Reference<?> reference ? reference.get() : held;
	//$$ 	if (api == null) {
	//$$ 		throw new IllegalStateException("not started yet");
	//$$ 	}
	//$$ 	Object repository = first(api, "events.repository");
	//$$ 	for (String type : new String[] {"DetectionAlertEvent", "CloudDetectionEvent"}) {
	//$$ 		java.util.function.Consumer<Object> heard = event -> {
	//$$ 			if (!Boolean.TRUE.equals(first(event, "cancelled"))) {
	//$$ 				tell(first(event, "user"), "polar", "Polar", string(first(event, "check.name|cloudCheckType.name")), string(first(event, "details")),
	//$$ 						number(first(event, "check.violationLevel")), true);
	//$$ 			}
	//$$ 		};
	//$$ 		Class<?> event = Class.forName("top.polar.api.user.event." + type, true, loader);
	//$$ 		Method two = method(repository.getClass(), "registerListener", 2);
	//$$ 		if (two != null) {
	//$$ 			call(repository, two, event, heard);
	//$$ 		} else {
	//$$ 			Object last = Class.forName("top.polar.api.event.listener.ListenerPriority", true, loader).getField("RUN_LAST").get(null);
	//$$ 			call(repository, method(repository.getClass(), "registerListener", 3), event, heard, last);
	//$$ 		}
	//$$ 	}
	//$$ }
	//$$
	//$$ private void totemGuard(ClassLoader loader) throws Exception {
	//$$ 	Object api = call(null, Class.forName("com.deathmotion.totemguard.api.TotemGuard", true, loader).getMethod("get"));
	//$$ 	Object bus = first(api, "getEventBus");
	//$$ 	Object mcstats = org.bukkit.plugin.java.JavaPlugin.getProvidingPlugin(Shell.class);
	//$$ 	java.util.function.Consumer<Object> heard = event -> tell(first(event, "getUser"), "totemguard", "TotemGuard", string(first(event, "getCheck.getName")),
	//$$ 			string(first(event, "getDebug")), number(first(event, "getCheck.getViolations")), true);
	//$$ 	call(bus, method(bus.getClass(), "subscribe", 3), Class.forName("com.deathmotion.totemguard.api.event.events.TGUserFlagEvent", true, loader), mcstats, heard);
	//$$ 	undo.add(() -> call(bus, method(bus.getClass(), "unregisterAll", 1), mcstats));
	//$$ }
	//#else
	/** Praxic: one of Fabric API's events, whose listeners can't be taken off again (so an old one just says nothing). */
	private void praxic(ClassLoader loader) throws Exception {
		Object event = Class.forName("com.jrxmod.praxic.api.PraxicViolationEvent", true, loader).getField("EVENT").get(null);
		Object listener = proxy(Class.forName("com.jrxmod.praxic.api.PraxicViolationEvent$Listener", true, loader), (name, args) -> {
			if (name.equals("onViolation")) {
				net.minecraft.server.level.ServerPlayer player = (net.minecraft.server.level.ServerPlayer) args[0];
				if (listening) {
					flagged.flag(player.getUUID(), player.getScoreboardName(), "praxic", "Praxic", clean(string(args[1]), 80), clean(string(args[3]), 300), number(args[2]), true);
				}
				return false; // what Praxic does about it is its own business
			}
			return null;
		});
		call(event, method(event.getClass(), "register", 1), listener);
	}
	//#endif

	/* ---------- reflection ---------- */

	private interface Heard {
		Object call(String method, Object[] args);
	}

	private static Object proxy(Class<?> type, Heard heard) {
		InvocationHandler handler = (self, method, args) -> {
			switch (method.getName()) {
				case "equals" -> {
					return self == args[0];
				}
				case "hashCode" -> {
					return System.identityHashCode(self);
				}
				case "toString" -> {
					return "mcstats";
				}
				default -> {
				}
			}
			try {
				Object answer = heard.call(method.getName(), args);
				return answer != null ? answer : nothing(method.getReturnType());
			} catch (Throwable thrown) {
				LogOnce.warn("anticheat-heard-" + type.getName(), "mcstats couldn't read a flag from an anticheat (" + type.getName() + "), so it may make no rewinds. Its config can run \"mcstats flag <player> <check>\" instead", thrown);
				return nothing(method.getReturnType());
			}
		};
		return Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[] {type}, handler);
	}

	/** What to answer with when there's nothing to say: no, or (Kauri's results) one that changes nothing. */
	private static Object nothing(Class<?> type) {
		if (type == boolean.class) {
			return false;
		}
		if (type.isPrimitive() && type != void.class) {
			return 0;
		}
		try {
			Object builder = type.getMethod("builder").invoke(null);
			Method cancelled = method(builder.getClass(), "cancelled", 1);
			return first(cancelled == null ? builder : call(builder, cancelled, false), "build");
		} catch (ReflectiveOperationException | RuntimeException noBuilder) {
			return null;
		}
	}

	private static Object call(Object on, Method method, Object... args) {
		try {
			method.setAccessible(true);
			return method.invoke(on, args);
		} catch (java.lang.reflect.InvocationTargetException thrown) {
			throw thrown.getCause() instanceof RuntimeException cause ? cause : new IllegalArgumentException(thrown.getCause());
		} catch (ReflectiveOperationException thrown) {
			throw new IllegalArgumentException(thrown);
		}
	}

	/**
	 * A class's public methods. Java won't say any of them when one mentions a class that isn't there, as Grim's own player
	 * does without ViaVersion on the server; then it's those of the interfaces it's known by, which is the anticheat's API.
	 */
	private static List<Method> methods(Class<?> type) {
		try {
			return Arrays.asList(type.getMethods());
		} catch (LinkageError incomplete) {
			List<Method> known = new ArrayList<>();
			for (Class<?> one = type; one != null; one = one.getSuperclass()) {
				for (Class<?> api : one.getInterfaces()) {
					known.addAll(methods(api));
				}
			}
			return known;
		}
	}

	private static Method method(Class<?> type, String name, int args) {
		for (Method one : methods(type)) {
			if (one.getName().equals(name) && one.getParameterCount() == args && !one.isBridge()) {
				return one;
			}
		}
		return null;
	}

	/** A class's getters by name, once looked up: flags can come by the dozen. */
	private static final Map<Class<?>, Map<String, Object>> GETTERS = new ConcurrentHashMap<>();
	private static final Object NONE = new Object();

	private static Object get(Object on, String name) {
		Object getter = GETTERS.computeIfAbsent(on.getClass(), type -> new ConcurrentHashMap<>()).computeIfAbsent(name, key -> {
			for (Class<?> type = on.getClass(); type != null; type = type.getSuperclass()) {
				List<Class<?>> all = new ArrayList<>(Arrays.asList(type.getInterfaces()));
				all.add(0, type);
				for (Class<?> one : all) { // (its interface's own when the class itself can't be reached)
					try {
						Method method = one.getMethod(key);
						if (!Modifier.isStatic(method.getModifiers()) && method.getReturnType() != void.class) {
							method.setAccessible(true);
							return method;
						}
					} catch (NoSuchMethodException | RuntimeException | LinkageError next) {
						// the next one (a LinkageError: see methods)
					}
				}
			}
			return NONE;
		});
		if (getter == NONE) {
			return null;
		}
		try {
			return ((Method) getter).invoke(on);
		} catch (ReflectiveOperationException | RuntimeException | LinkageError thrown) {
			return null;
		}
	}

	/** The first of several paths ("getCheck.getName|getName") that leads to something. */
	static Object first(Object from, String paths) {
		if (from == null || paths.isEmpty()) {
			return null;
		}
		for (String path : paths.split("\\|")) {
			Object at = from;
			for (String step : path.split("\\.")) {
				at = at == null ? null : get(at, step);
			}
			if (at != null) {
				return at;
			}
		}
		return null;
	}

	private static String joined(Object from, String paths) {
		StringBuilder out = new StringBuilder();
		for (String path : paths.split("\\+")) {
			String next = string(first(from, path));
			if (!next.isEmpty()) {
				out.append(out.length() > 0 ? " " : "").append(next);
			}
		}
		return out.toString();
	}

	private static String string(Object value) {
		return value == null ? "" : value instanceof Enum<?> one ? one.name() : String.valueOf(value);
	}

	private static double number(Object value) {
		if (value instanceof Number n) {
			return n.doubleValue();
		}
		try {
			return value == null ? Double.NaN : Double.parseDouble(String.valueOf(value));
		} catch (NumberFormatException e) {
			return Double.NaN;
		}
	}

	static String clean(String text, int max) {
		if (text == null) {
			return "";
		}
		String out = text.replaceAll("[§&][0-9a-fk-orA-FK-OR]", "").replaceAll("<[a-z_#0-9:/]{1,40}>", "").replaceAll("[\\p{Cntrl}\\s]+", " ").strip();
		return out.length() > max ? out.substring(0, max) : out;
	}
}
