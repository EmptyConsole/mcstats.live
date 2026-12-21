package dev.mcserverstats.chatlog;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.UUID;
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
// it a minute after they join (2.20.0; two seconds after before that), and
// everyone on hears it every 15 minutes the server is up, unless notice_every_15_minutes=false (2.20.0). The one after
// joining can't be turned off, but notice_first_join_only=true (2.24.0) sends it only on a player's first join. Only once the dashboard has said where the server's page is: the web chat connection's
// hello, or any upload that got in (2.7.1; before that a server with web_chat=false never sent it). Until then
// there's nothing to link to, and nothing is being tracked. The one for everyone goes in the chat log as a server
// message (2.9.1), since everyone on saw it, even with system_messages=false (2.9.2); the one after a join doesn't,
// since only the player who joined saw it.
final class TrackingNotice {
	private static final long EVERY_NANOS = 15L * 60 * 1_000_000_000L;
	// after a join, once they've settled in, rather than among the join message and whatever else greets them
	private static final long AFTER_JOIN_NANOS = 60L * 1_000_000_000L;
	// the same minute in ticks, as the game counts time played
	private static final int AFTER_JOIN_TICKS = 60 * 20;

	private final Supplier<String> page; // the server's dashboard page, ending in "/", or null
	private final BiConsumer<Component, Runnable> unlogged;
	private final BiConsumer<MinecraftServer, Component> logged; // into the chat log, as sent to everyone on
	private final BooleanSupplier repeat; // notice_every_15_minutes in the config file
	private final BooleanSupplier firstJoinOnly; // notice_first_join_only in the config file
	private long next; // System.nanoTime() of the next one for everyone
	private final List<Pending> joins = new ArrayList<>();

	// due: System.nanoTime(). first: they hadn't played long enough before this join to have heard it
	private record Pending(UUID player, long due, boolean first) {}

	TrackingNotice(Supplier<String> page, BiConsumer<Component, Runnable> unlogged, BiConsumer<MinecraftServer, Component> logged,
			BooleanSupplier repeat, BooleanSupplier firstJoinOnly) {
		this.page = page;
		this.unlogged = unlogged;
		this.logged = logged;
		this.repeat = repeat;
		this.firstJoinOnly = firstJoinOnly;
	}

	// Server thread: the server is up; the first one for everyone is 15 minutes from now.
	void started() {
		next = System.nanoTime() + EVERY_NANOS;
		joins.clear();
	}

	// Server thread: a player joined. They hear it a minute from now, if they're still on.
	void joined(ServerPlayer player) {
		if (joins.size() < 500) joins.add(new Pending(player.getUUID(), System.nanoTime() + AFTER_JOIN_NANOS, isFirst(player)));
	}

	// Whether this counts as a player's first join, by the time played in the game's own statistics, which are kept with
	// the world: so nobody who already plays here is taken for new when the setting is switched on, and there's no list
	// to keep. Someone who left before their minute was up hasn't heard it yet, so their next join still counts.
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
				ServerPlayer p = s.getPlayerList().getPlayer(j.player());
				Component msg = message();
				if (p != null && msg != null) unlogged.accept(msg, () -> p.sendSystemMessage(msg));
			}
		}
		if (now - next >= 0) {
			// the clock runs on with it off, so switching it back on doesn't send one at once
			next = now + EVERY_NANOS;
			if (!repeat.getAsBoolean()) return;
			Component msg = message();
			List<ServerPlayer> online = s.getPlayerList().getPlayers();
			if (msg != null && !online.isEmpty()) {
				// sent unlogged, so each player's copy isn't picked up one by one, then logged once
				unlogged.accept(msg, () -> {
					for (ServerPlayer p : List.copyOf(online)) p.sendSystemMessage(msg);
				});
				logged.accept(s, msg);
			}
		}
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
