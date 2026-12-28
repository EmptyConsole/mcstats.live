package dev.mcserverstats.paper;

import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.List;

import dev.mcserverstats.shell.Shell;
import dev.mcserverstats.shell.WhisperSuggestions;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.mojang.brigadier.CommandDispatcher;

//#if MC >= 1.20.6
import io.papermc.paper.plugin.lifecycle.event.types.LifecycleEvents;
//#endif
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.server.MinecraftServer;
import org.bukkit.Bukkit;
import org.bukkit.craftbukkit.entity.CraftPlayer;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

// The Paper plugin: the same mcstats as the Fabric mod (the core, Shell.core()), started from Paper's plugin life
// cycle and fed Bukkit's events (PaperEvents). Part of the shell (2.15.0): it never names one of the core's classes,
// so a newer core can take over while the server runs. What the Fabric mod's mixins do comes from
// Bukkit's events too, or from watching what the server sends players (NetworkTap); the one thing Paper can't
// do without a mixin, keeping mobs near a Liveview camera from despawning, is left out.
//
// The shared code calls the game directly, as on Fabric. That ties each jar to the Minecraft versions it was built
// for (its mcstats.json): on any other, it says which to download and stays off.
public final class PaperPlugin extends JavaPlugin {
	private boolean on; // mcstats is running (not on a jar for another Minecraft version)
	private PaperEvents events;
	private NetworkTap tap;
	private boolean started;

	@Override
	public void onEnable() {
		String minecraft = Bukkit.getMinecraftVersion();
		String built = builtFor();
		if (built != null && !runsOn(built, minecraft)) {
			getSLF4JLogger().error("This mcstats jar is for Paper {}, but this server runs {}. Download the one for {} from your dashboard "
					+ "(Admin, or the mod page), put it in plugins/ in place of this one, and restart; if there's none for {}, update Paper "
					+ "to a version there is one for. mcstats stays off until then.",
					built.replace(">=", "").replace(" <=", " to ").replace(" <", " up to "), minecraft, minecraft, minecraft);
			getServer().getPluginManager().disablePlugin(this);
			return;
		}
		String folder = "plugins/" + getDataFolder().getName() + "/";
		// the jar in plugins/, for updating itself (2.14.0); were Paper running a remapped copy, it would be the one
		// of the same name in plugins/ that counts
		java.nio.file.Path jar = getFile().toPath();
		if (jar.getParent() != null && jar.getParent().getFileName() != null && jar.getParent().getFileName().toString().startsWith(".")) {
			jar = getDataFolder().toPath().getParent().resolve(jar.getFileName());
		}
		// Paper has no mods that add blocks, so Liveview's textures are the game's own (no mod roots).
		Shell.platform("Paper", folder, "plugins/", getDataFolder().toPath(), getPluginMeta().getVersion(), minecraft, jar);
		// Players' RPG stats (MMOCore and the owner's own placeholders), when PlaceholderAPI is installed (2.5.0).
		Shell.rpg(new RpgReader(getDataFolder().toPath(), getDataFolder().getParentFile().toPath()));
		// auto_restart=when_empty (2.15.0): Paper's own restart, which runs spigot.yml's restart-script when there is
		// one, and otherwise stops the server
		Shell.restarter(s -> Bukkit.spigot().restart());
		Shell.start();
		on = true;

		MinecraftServer server = MinecraftServer.getServer();
		Shell.core().starting(server);
		tap = new NetworkTap();
		events = new PaperEvents(this, tap);
		getServer().getPluginManager().registerEvents(events, this);

		// The commands are built at start and again on /minecraft:reload; Paper hands over the game's own dispatcher,
		// whose sources are the game's CommandSourceStack, so /mcstats and /liveview are registered as on Fabric.
		//#if MC >= 1.20.6
		try {
			getLifecycleManager().registerEventHandler(LifecycleEvents.COMMANDS, event -> {
				@SuppressWarnings("unchecked")
				CommandDispatcher<CommandSourceStack> dispatcher = (CommandDispatcher<CommandSourceStack>) (Object) event.registrar().getDispatcher();
				Shell.registerCommands(dispatcher);
			});
		} catch (NoSuchFieldError | NoClassDefFoundError e) {
			// Paper 1.20.5, which this jar also runs on, came just before the command event
			vanillaCommands = true;
			vanillaCommands(server);
		}
		//#else
		//$$ // Before Paper 1.20.6 there's no command event: they go straight into the game's own dispatcher, which Paper
		//$$ // turns into Bukkit commands once the plugins are on (and again after a reload, PaperEvents.reloaded).
		//$$ vanillaCommands = true;
		//$$ vanillaCommands(server);
		//#endif

		// The scheduler runs its first task on the server's first tick, once it's up ("Done"), the moment Fabric
		// calls SERVER_STARTED. Enabled later (a plugin manager), that's the next tick.
		Bukkit.getScheduler().runTask(this, () -> {
			started = true;
			events.started();
			Shell.core().started(server);
			whisperSuggestions(server);
			for (Player p : Bukkit.getOnlinePlayers()) tap.attach(((CraftPlayer) p).getHandle());
		});
		Shell.LOG.info("mcstats {} for Paper {} is on; its files are in {}", getPluginMeta().getVersion(), minecraft, folder);
	}

	@Override
	public void onDisable() {
		if (!on) return;
		MinecraftServer server = MinecraftServer.getServer();
		try {
			if (tap != null) tap.detachAll();
		} catch (RuntimeException e) {
			Shell.LOG.debug("Couldn't stop watching what players are sent", e);
		}
		// Paper turns plugins off as it stops, before it saves the worlds: stopping and stopped together.
		if (started) {
			Shell.core().stopping(server);
			Shell.core().stopped(server);
		}
		on = false;
		started = false;
		Shell.rpg(null);
	}

	// /msg's name suggestions get the players who are on the dashboard, as CommandsMixin does on Fabric. Paper's
	// lifecycle event hands plugins a copy of the command tree that can only be added to, so this changes the
	// game's own one once it's built: at start and after each /minecraft:reload (PaperEvents), then sends players
	// the new tree.
	void whisperSuggestions(MinecraftServer server) {
		WhisperSuggestions.apply(dev.mcserverstats.shell.CommandTree.of(server.getCommands()));
		for (net.minecraft.server.level.ServerPlayer p : server.getPlayerList().getPlayers()) server.getCommands().sendCommands(p);
	}

	// Whether the commands go into the game's own dispatcher (Paper before 1.20.6), so again after each reload.
	boolean vanillaCommands;

	void vanillaCommands(MinecraftServer server) {
		//#if MC >= 1.20.5 && MC < 1.21
		//$$ // the 1.20.6 jar on Paper 1.20.5: the field is there at run time, but not in 1.20.6's own code
		//$$ try {
		//$$ 	Object commands = MinecraftServer.class.getField("vanillaCommandDispatcher").get(server);
		//$$ 	Shell.registerCommands(((net.minecraft.commands.Commands) commands).getDispatcher());
		//$$ } catch (ReflectiveOperationException | RuntimeException e) {
		//$$ 	Shell.LOG.error("Couldn't add the /mcstats and /liveview commands", e);
		//$$ }
		//#elseif MC < 1.20.5
		//$$ try {
		//$$ 	Shell.registerCommands(server.vanillaCommandDispatcher.getDispatcher());
		//$$ } catch (RuntimeException e) {
		//$$ 	Shell.LOG.error("Couldn't add the /mcstats and /liveview commands", e);
		//$$ }
		//#endif
	}

	boolean isStarted() {
		return started;
	}

	// Whether a version is in a jar's range, written as fabric.mod.json writes one: "1.21.4", ">=1.21.6 <=1.21.8",
	// "~26.2" (26.2 and its patches). Versions compare part by part, so 26.1 is after 1.21.11.
	static boolean runsOn(String range, String version) {
		for (String term : range.trim().split("\\s+")) {
			if (term.isEmpty()) continue;
			String op = term.replaceAll("^([<>=~]*).*$", "$1");
			String v = term.substring(op.length());
			int c = compare(version, v);
			boolean ok = switch (op) {
				case ">=" -> c >= 0;
				case ">" -> c > 0;
				case "<=" -> c <= 0;
				case "<" -> c < 0;
				case "~" -> c >= 0 && sameMinor(version, v);
				default -> c == 0;
			};
			if (!ok) return false;
		}
		return true;
	}

	private static int compare(String a, String b) {
		String[] x = a.split("\\."), y = b.split("\\.");
		for (int i = 0; i < Math.max(x.length, y.length); i++) {
			int d = Integer.compare(part(x, i), part(y, i));
			if (d != 0) return d;
		}
		return 0;
	}

	private static boolean sameMinor(String a, String b) {
		String[] x = a.split("\\."), y = b.split("\\.");
		return part(x, 0) == part(y, 0) && part(x, 1) == part(y, 1);
	}

	private static int part(String[] parts, int i) {
		if (i >= parts.length) return 0;
		try {
			return Integer.parseInt(parts[i].replaceAll("\\D.*$", ""));
		} catch (NumberFormatException e) {
			return 0;
		}
	}

	// The Minecraft versions this jar runs on, from its mcstats.json.
	private String builtFor() {
		try (InputStream in = getResource("mcstats.json")) {
			if (in == null) return null;
			JsonObject meta = JsonParser.parseReader(new InputStreamReader(in, StandardCharsets.UTF_8)).getAsJsonObject();
			return meta.has("minecraft") ? meta.get("minecraft").getAsString() : null;
		} catch (Exception e) {
			return null;
		}
	}
}
