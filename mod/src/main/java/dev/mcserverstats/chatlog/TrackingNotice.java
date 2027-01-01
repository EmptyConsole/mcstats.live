package dev.mcserverstats.chatlog;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

import net.minecraft.ChatFormatting;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.stats.Stats;

// Lets players know this server's stats are tracked by mcstats, with a link to the server's page: each player hears
// it 5 seconds after they join (2.25.1; a minute after from 2.20.0, two seconds before that), and
// everyone on hears it every 15 minutes the server is up, unless notice_every_15_minutes=false (2.20.0). The one after
// joining can't be turned off, but notice_first_join_only=true (2.24.0) sends it only on a player's first join, and on a
// network it's only for joining the network, not for going from one of its servers to another (2.38.0). Only once the dashboard has said where the server's page is: the web chat connection's
// hello, or any upload that got in (2.7.1; before that a server with web_chat=false never sent it). Until then
// there's nothing to link to, and nothing is being tracked. The one for everyone goes in the chat log as a server
// message (2.9.1), since everyone on saw it, even with system_messages=false (2.9.2); the one after a join doesn't,
// since only the player who joined saw it.
final class TrackingNotice {
	private static final long EVERY_MS = 15L * 60 * 1000;
	// one that couldn't go out within this long of its time (nobody on, so the server was paused) is skipped
	private static final long LATE_MS = 30_000;
	// after a join, just behind the join message and whatever else greets them
	private static final long AFTER_JOIN_NANOS = 5L * 1_000_000_000L;
	// the same time in ticks, as the game counts time played
	private static final int AFTER_JOIN_TICKS = 5 * 20;

	private final Supplier<String> page; // the server's dashboard page, ending in "/", or null
	private final BiConsumer<Component, Runnable> unlogged;
	private final BiConsumer<String, Component> logged; // into the chat log, as sent to everyone on, under this id
	private final BooleanSupplier repeat; // notice_every_15_minutes in the config file
	private final BooleanSupplier firstJoinOnly; // notice_first_join_only in the config file
	// The one for everyone goes by the clock, not by when the server started, so a network's servers all send it at once
	// (2.38.0): time is cut into 15-minute rounds, starting at a moment worked out from the page's address, which is the
	// same on all of them and spreads different networks out. round: the one it was last looked at in, for roundPage.
	private String roundPage;
	private long round;
	private final List<Pending> joins = new ArrayList<>();

	// players the dashboard says came from another of the network's servers, and when it said so (System.nanoTime()). It's
	// the answer to the list of who's on, which goes out a second or two after they join. When there's no answer before
	// the notice is due, it's sent. Written by the upload thread.
	private final Map<UUID, Long> moved = new ConcurrentHashMap<>();
	private static final long MOVED_KEPT_NANOS = 60L * 1_000_000_000L;

	// due: System.nanoTime(). first: they hadn't played long enough before this join to have heard it
	private record Pending(UUID player, long due, boolean first) {}

	TrackingNotice(Supplier<String> page, BiConsumer<Component, Runnable> unlogged, BiConsumer<String, Component> logged,
			BooleanSupplier repeat, BooleanSupplier firstJoinOnly) {
		this.page = page;
		this.unlogged = unlogged;
		this.logged = logged;
		this.repeat = repeat;
		this.firstJoinOnly = firstJoinOnly;
	}

	// Server thread: the server is up; the first one for everyone is when the next round starts.
	void started() {
		roundPage = null;
		joins.clear();
	}

	// Server thread: a player joined. They hear it in 5 seconds, if they're still on.
	void joined(ServerPlayer player) {
		if (joins.size() < 500) joins.add(new Pending(player.getUUID(), System.nanoTime() + AFTER_JOIN_NANOS, isFirst(player)));
	}

	// Upload thread: these players are on this server now and were on another of the network's just before.
	void moved(List<UUID> players) {
		long now = System.nanoTime();
		moved.values().removeIf(at -> now - at > MOVED_KEPT_NANOS);
		for (UUID id : players) moved.put(id, now);
	}

	// Whether they came from another of the network's servers on this join, rather than an earlier one.
	private boolean changedServers(Pending j) {
		Long at = moved.get(j.player());
		return at != null && at - (j.due() - AFTER_JOIN_NANOS) >= 0;
	}

	// Whether this counts as a player's first join, by the time played in the game's own statistics, which are kept with
	// the world: so nobody who already plays here is taken for new when the setting is switched on, and there's no list
	// to keep. Someone who left before those 5 seconds were up hasn't heard it yet, so their next join still counts.
	private static boolean isFirst(ServerPlayer player) {
		return player.getStats().getValue(Stats.CUSTOM, Stats.PLAY_TIME) < AFTER_JOIN_TICKS;
	}

	// Server thread, the end of every tick.
	void tick(MinecraftServer s) {
		long now = System.nanoTime();
		if (!joins.isEmpty()) {
			for (Iterator<Pending> it = joins.iterator(); it.hasNext(); ) {
				Pending j = it.next();
				if (now - j.due() < 0) continue;
				it.remove();
				if (firstJoinOnly.getAsBoolean() && !j.first()) continue;
				if (changedServers(j)) continue;
				ServerPlayer p = s.getPlayerList().getPlayer(j.player());
				Component msg = message();
				if (p != null && msg != null) unlogged.accept(msg, () -> p.sendSystemMessage(msg));
			}
		}
		if (newRound()) {
			// (rounds go by with it off, so switching it back on doesn't send one at once)
			if (!repeat.getAsBoolean()) return;
			Component msg = message();
			List<ServerPlayer> online = s.getPlayerList().getPlayers();
			if (msg != null && !online.isEmpty()) {
				// sent unlogged, so each player's copy isn't picked up one by one, then logged once
				unlogged.accept(msg, () -> {
					for (ServerPlayer p : List.copyOf(online)) p.sendSystemMessage(msg);
				});
				logged.accept("notice-" + round, msg);
			}
		}
	}

	// Whether a round has just started. Not for the one going on when the server starts or first hears its page's address.
	private boolean newRound() {
		String url = page.get();
		if (url == null) return false;
		long ms = System.currentTimeMillis() - Math.floorMod((long) url.hashCode(), EVERY_MS);
		long at = Math.floorDiv(ms, EVERY_MS);
		if (!url.equals(roundPage)) {
			roundPage = url;
			round = at;
			return false;
		}
		// (a clock set back a little mustn't send the same one twice)
		if (at == round || at == round - 1) return false;
		boolean next = at > round;
		round = at;
		return next && Math.floorMod(ms, EVERY_MS) < LATE_MS;
	}

	// "[mcstats.live] This server's stats are tracked by mcstats.live. See them at https://mcstats.live/<server>/", and on
	// a second line "Link your own server at mcstats.live" (2.9.3; it opens https://mcstats.live/), both links clickable; null
	// while the page isn't known.
	Component message() {
		String url = page.get();
		if (url == null) return null;
		MutableComponent link = clickable(url);
		return Component.empty()
				.append(Component.literal("[mcstats.live] ").withStyle(ChatFormatting.GRAY))
				.append(Component.literal("This server's stats are tracked by mcstats.live. See them at ").withStyle(ChatFormatting.GREEN))
				.append(link)
				.append(Component.literal("\nLink your own server at ").withStyle(ChatFormatting.GREEN))
				.append(clickable("mcstats.live", SITE));
	}

	// the site's own front page, where anyone can link a server of their own
	private static final String SITE = "https://mcstats.live/";

	// A link that opens in the browser when clicked, showing the address itself.
	private static MutableComponent clickable(String url) {
		return clickable(url, url);
	}

	// The same, showing `label` (a shorter "mcstats.live") but opening `url`.
	private static MutableComponent clickable(String label, String url) {
		try {
			java.net.URI uri = java.net.URI.create(url);
			return Component.literal(label).withStyle(st -> st.withColor(ChatFormatting.AQUA).withUnderlined(true)
					.withClickEvent(dev.mcserverstats.compat.Compat.openUrl(uri))
					.withHoverEvent(dev.mcserverstats.compat.Compat.showText(Component.literal("Click to open in your browser"))));
		} catch (IllegalArgumentException e) {
			return Component.literal(label).withStyle(ChatFormatting.AQUA);
		}
	}
}
