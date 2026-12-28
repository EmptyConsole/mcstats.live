package dev.mcserverstats.liveview;

import dev.mcserverstats.liveview.mc.ActionHooks;
import dev.mcserverstats.liveview.mc.Arrivals;
import dev.mcserverstats.liveview.mc.CommandRunner;
import dev.mcserverstats.liveview.mc.EntitySampler;
import dev.mcserverstats.liveview.mc.InventorySampler;
import dev.mcserverstats.liveview.mc.LiveviewCommands;
import dev.mcserverstats.liveview.hub.TerrainHub;
import dev.mcserverstats.liveview.keys.KeyStore;
import dev.mcserverstats.liveview.relay.RelayLink;
import dev.mcserverstats.liveview.mc.ParticleTap;
import dev.mcserverstats.liveview.mc.CameraChunks;
import dev.mcserverstats.liveview.mc.ContainerSampler;
import dev.mcserverstats.liveview.hub.PlayerHub;
import dev.mcserverstats.liveview.mc.PlayerSampler;
import dev.mcserverstats.liveview.mc.Portals;
import dev.mcserverstats.liveview.mc.ServerChecks;
import dev.mcserverstats.liveview.mc.TerrainSampler;
import dev.mcserverstats.liveview.snapshot.ActionEvent;
import dev.mcserverstats.liveview.snapshot.BlockTouch;
import dev.mcserverstats.liveview.snapshot.Interest;
import dev.mcserverstats.liveview.snapshot.InventorySample;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Supplier;
import com.mojang.brigadier.CommandDispatcher;
import java.nio.file.Path;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.server.MinecraftServer;

/**
 * Liveview: lets dashboard admins watch the world from the dashboard's Liveview tab, and (with a second key) run
 * commands and move items. The mcstats mod (ChatLogMod) creates one of these and calls its methods from the
 * platform's events; {@link #actions()} takes the events Liveview's feed is built from.
 *
 * <p>Each start of the server gets a fresh {@link LiveviewRuntime} (created in {@link #starting}, dropped in
 * {@link #stopping}). Every method reads the current one through {@link #runtime} and does nothing while it is null.
 */
public final class LiveviewMod {
	/** What terrain may take of one tick: copying sections for viewers, and looking for ones that have changed. */
	private static final long COPY_NANOS = 1_200_000L;
	private static final long LOOK_NANOS = 300_000L;
	/** Players nobody is near are read once in this many times, so about once a second. */
	private static final int FAR_PLAYERS_EVERY = 10;

	private final Supplier<LiveSettings> settings;
	private final Supplier<RelayLink.Target> target;
	private final Runnable infoChanged;
	private volatile LiveviewRuntime runtime;
	private final ActionHooks actions = new ActionHooks(this::onAction, this::onTouch, new Watching());
	private final Controls controls = new Controls();
	private int settingsTick;

	/**
	 * @param settings    the current settings, read from the mod's properties file
	 * @param target      where the dashboard's relay is, or null while the mod isn't set up
	 * @param infoChanged run whenever {@link #info()} would say something new, so it can be sent to the dashboard
	 */
	public LiveviewMod(Supplier<LiveSettings> settings, Supplier<RelayLink.Target> target, Runnable infoChanged) {
		this.settings = settings;
		this.target = target;
		this.infoChanged = infoChanged;
	}

	/** The current run of it, or null before the server has started and once it's stopping. */
	public LiveviewRuntime runtime() {
		return runtime;
	}

	/** Everything the action feed hears, for the rewinds' tape; null for nobody. Set before {@link ActionHooks#taped}. */
	private volatile Consumer<ActionEvent> tape;

	public void tape(Consumer<ActionEvent> next) {
		tape = next;
		actions.taped(next != null);
	}

	/** What the dashboard is told about Liveview here, as a JSON message; null before the server has started. */
	public String info() {
		LiveviewRuntime current = runtime;
		return current == null ? null : current.info();
	}

	/** The dashboard has someone who wants to watch. */
	public void requestRelay() {
		LiveviewRuntime current = runtime;
		if (current != null) {
			current.requestRelay();
		}
	}

	/** Checks a key typed on the dashboard; see {@link LiveviewRuntime#verify}. */
	public void verify(String level, String key, String who, Consumer<LiveviewRuntime.Verified> done) {
		LiveviewRuntime current = runtime;
		if (current == null) {
			done.accept(new LiveviewRuntime.Verified(false, "off", null));
			return;
		}
		current.verify(level, key, who, done);
	}

	/** The events Liveview's action feed is built from; the platform passes them on. */
	public ActionHooks actions() {
		return actions;
	}

	public void registerCommands(CommandDispatcher<CommandSourceStack> dispatcher) {
		try {
			LiveviewCommands.register(dispatcher, controls, this::watchers);
		} catch (Throwable thrown) {
			LogOnce.warn("commands", "Liveview failed to register commands", thrown);
		}
	}

	public void starting(MinecraftServer server) {
		try {
			actions.reset();
			runtime = new LiveviewRuntime(settings, target, infoChanged);
		} catch (Throwable thrown) {
			LogOnce.warn("create", "Liveview failed to prepare for a server start", thrown);
		}
	}

	/** @param configDir where the keys file and the texture cache go */
	public void started(MinecraftServer server, Path configDir) {
		try {
			LiveviewRuntime current = runtime;
			if (current == null) {
				current = new LiveviewRuntime(settings, target, infoChanged);
				runtime = current;
			}
			current.start(configDir, new CommandRunner(server));
			current.setDimensions(ServerChecks.dimensions(server));
			current.setSpawn(ServerChecks.spawn(server));
		} catch (Throwable thrown) {
			LogOnce.warn("start", "Liveview failed to start", thrown);
		}
	}

	public void stopping(MinecraftServer server) {
		LiveviewRuntime current = runtime;
		runtime = null;
		ParticleTap.sink(null, Interest.NONE);
		try {
			if (current != null) {
				current.stop();
			}
		} catch (Throwable thrown) {
			LogOnce.warn("stop", "Liveview failed to stop", thrown);
		}
		try {
			actions.reset();
			TerrainSampler.clearCaches();
			CameraChunks.clearCaches();
			Portals.clear();
			Arrivals.clear();
			PlayerSampler.clearCaches();
			EntitySampler.clearCaches();
		} catch (Throwable thrown) {
			LogOnce.warn("stop-caches", "Liveview failed to clear its per-world caches", thrown);
		}
		// Let the next start log its own first failures.
		LogOnce.reset();
	}

	/** Whether someone is looking at the world right now (the Paper plugin only copies particles then). */
	public boolean watched() {
		LiveviewRuntime current = runtime;
		return current != null && current.hasViewers() && current.interest().anyoneSees();
	}

	/**
	 * The end of every server tick. Everything read off the game for Liveview is read here, and only what's near a
	 * viewer's camera ({@link Interest}). When ticks take longer than they should, whatever the reason, Liveview does
	 * less of it: the game comes first.
	 */
	public void tick(MinecraftServer server) {
		LiveviewRuntime runtime = this.runtime;
		if (runtime == null) {
			return;
		}
		try {
			ParticleTap.endTick();
			if (++settingsTick >= 20) {
				settingsTick = 0;
				runtime.checkSettings();
			}
			if (!runtime.hasViewers()) {
				if (runtime.resetTick()) { // the last one has just left
					ParticleTap.sink(null, Interest.NONE);
					runtime.clearEntityShed();
					if (!actions.taped()) {
						actions.reset();
					}
					TerrainSampler.nobody();
					CameraChunks.nobody();
					PlayerSampler.clearCaches();
					EntitySampler.clearCaches();
				}
				if (actions.taped()) {
					actions.onEndTick(server);
				}
				return;
			}
			Interest watched = runtime.interest();
			boolean looking = watched.anyoneSees();
			ParticleTap.sink(looking ? runtime::onParticle : null, watched);
			runtime.flushParticles();
			int tick = runtime.advanceTick();
			if (tick == 1) {
				ServerChecks.onFirstViewer(server);
			}
			if (tick == 1 || tick % 20 == 0) {
				runtime.setTickNanos(ServerChecks.averageTickNanos(server));
				runtime.setSky(ServerChecks.sky(server));
				runtime.setSpawn(ServerChecks.spawn(server));
				runtime.setDimensions(ServerChecks.dimensions(server));
			}
			boolean behind = runtime.behind();
			try {
				actions.onEndTick(server);
			} catch (Throwable thrown) {
				LogOnce.warn("place-tick", "Liveview failed a block_place check", thrown);
			}
			// everything about them every other tick, and in the ones between where those near a camera are (when ticks are slow, half that)
			boolean full = tick % (behind ? 4 : 2) == 0;
			if (full || ((looking || !watched.followed().isEmpty()) && (!behind || tick % 2 == 0))) {
				try {
					PlayerSampler.sample(server, runtime.hasDemos(), watched, runtime.watchedBlocks(), behind ? FAR_PLAYERS_EVERY / 2 : FAR_PLAYERS_EVERY, full)
							.ifPresent(runtime::onSamples);
				} catch (Throwable thrown) {
					LogOnce.warn("player-tick", "Liveview failed a player sample", thrown);
				}
			}
			// view.entity-hz sets the base rate; load-shed skips one sample on top of that when queues are full.
			if (looking && tick % (runtime.entityInterval() * (behind ? 2 : 1)) == 0) {
				try {
					if (runtime.consumeEntitySkip()) {
						runtime.armEntityThrottled();
					} else {
						boolean throttled = runtime.consumeEntityThrottled();
						EntitySampler.sample(server, runtime.entityRadius(), watched.cameras())
								.ifPresent(frame -> runtime.onEntities(frame.withThrottled(throttled)));
						if (runtime.entityQueuesFull()) {
							runtime.armEntitySkip();
						}
					}
				} catch (Throwable thrown) {
					LogOnce.warn("entity-tick", "Liveview failed an entity sample", thrown);
				}
			}
			try {
				if (tick % CameraChunks.REFRESH_TICKS == 3) {
					CameraChunks.refresh(server, watched.cameras(), runtime.cameraChunkRadius(), behind).forEach(runtime::demoChunksPending);
				}
				CameraChunks.load();
			} catch (Throwable thrown) {
				LogOnce.warn("camera-chunk-tick", "Liveview failed to load chunks around a camera", thrown);
			}
			Portals.tick(server, runtime.takeFlights()); // (looks after its own errors)
			Arrivals.tick(server, runtime.takeVisits()); // (so does this)
			if (runtime.containerDue()) {
				try {
					for (PlayerHub.ContainerWatch watch : runtime.containerWatches()) {
						runtime.onContainer(watch.viewerId(), ContainerSampler.read(server, watch.dimension(), watch.x(), watch.y(), watch.z()));
					}
				} catch (Throwable thrown) {
					LogOnce.warn("container-tick", "Liveview failed a container read", thrown);
				}
			}
			if (runtime.inventoryDue()) {
				try {
					Set<UUID> wanted = watched.followed();
					if (!wanted.isEmpty()) {
						List<InventorySample> samples = InventorySampler.sample(server, wanted);
						runtime.onInventories(samples);
					}
				} catch (Throwable thrown) {
					LogOnce.warn("inventory-tick", "Liveview failed an inventory sample", thrown);
				}
			}
			try {
				TerrainHub terrain = runtime.terrain();
				TerrainHub.Plan plan = terrain == null ? null : terrain.takePlan();
				if (plan != null) {
					if (!plan.columns().isEmpty()) {
						terrain.onColumns(TerrainSampler.columns(server, plan.columns()));
					}
					if (!plan.copy().isEmpty()) {
						terrain.onBatch(TerrainSampler.snapshot(server, plan.copy(), behind ? COPY_NANOS / 4 : COPY_NANOS));
					}
					if (!plan.look().isEmpty() || plan.all() != null) {
						terrain.changed(TerrainSampler.changed(server, plan.look(), plan.all(), behind ? LOOK_NANOS / 4 : LOOK_NANOS));
					}
				}
			} catch (Throwable thrown) {
				LogOnce.warn("terrain-tick", "Liveview failed a terrain copy", thrown);
			}
		} catch (Throwable thrown) {
			LogOnce.warn("tick", "Liveview tick failed", thrown);
		}
	}

	private void onAction(ActionEvent event) {
		LiveviewRuntime current = runtime;
		// record_chat=false (2.16.0): players' chat, /say and /me aren't shown to viewers either, nor kept in a rewind
		if (current == null || ("chat".equals(event.kind()) && !settings.get().chat())) {
			return;
		}
		Consumer<ActionEvent> kept = tape;
		if (kept != null) {
			kept.accept(event);
		}
		if (current.hasViewers()) {
			current.onAction(event);
		}
	}

	/** What the action feed asks before it looks at anything. */
	private final class Watching implements ActionHooks.Watched {
		@Override
		public boolean here(String dimension, double x, double z, UUID actor) {
			LiveviewRuntime current = runtime;
			if (current == null || !current.hasViewers()) {
				return false;
			}
			Interest watched = current.interest();
			return watched.drawn(dimension, x, z, current.watchedBlocks()) || (actor != null && watched.followed().contains(actor));
		}

		@Override
		public boolean anyone() {
			LiveviewRuntime current = runtime;
			return current != null && current.hasAdmins();
		}
	}

	private void onTouch(BlockTouch touch) {
		LiveviewRuntime current = runtime;
		if (current != null) {
			current.onTouch(touch);
		}
	}

	private List<RelayLink.Watcher> watchers() {
		LiveviewRuntime current = runtime;
		return current == null ? List.of() : current.watchers();
	}

	/** Commands are registered with this stable object; it forwards to whichever runtime is current. */
	private final class Controls implements KeyController {
		@Override
		public void resetKey(KeyStore.Level level, Consumer<Result> done) {
			LiveviewRuntime current = runtime;
			if (current == null) {
				done.accept(Result.failed("Liveview is not running on this server."));
				return;
			}
			current.resetKey(level, done);
		}

		@Override
		public java.util.Map<String, KeyStore.Level> accessList() {
			LiveviewRuntime current = runtime;
			return current == null ? java.util.Map.of() : current.accessList();
		}

		@Override
		public void setAccess(String account, KeyStore.Level level, Consumer<String> done) {
			LiveviewRuntime current = runtime;
			if (current == null) {
				done.accept("Liveview is not running on this server.");
				return;
			}
			current.setAccess(account, level, done);
		}
	}
}
