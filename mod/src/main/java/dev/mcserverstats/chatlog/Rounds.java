package dev.mcserverstats.chatlog;

import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

import dev.mcserverstats.liveview.mc.ServerChecks;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;

// Work that has to be done for every player now and then on the server thread (reading their gear, their
// advancements), a player at a time instead of everyone in the same tick. Until 2.25.0 those checks ran for
// everyone at once, so a busy server froze for a moment every ten seconds: 40 players with an RPG plugin's
// placeholders came to 100 ms, two whole ticks.
//
// A round goes through everyone online once, spread evenly over roundTicks. It also keeps to a budget: the time
// each player takes is paid back at budgetNanos a tick before the next one is looked at, so on a server where a look
// is slow, or with very many players, rounds take longer rather than ticks. While the server is behind (its average
// tick is over 50 ms) the budget is a quarter of that.
//
// Used from the server thread only.
final class Rounds {
	private static final long BEHIND_NANOS = 50_000_000L;

	private final int roundTicks;
	private final long budgetNanos;
	private final ArrayDeque<UUID> left = new ArrayDeque<>();
	// players to look at out of turn, and the tick to do it at
	private final Map<UUID, Long> soon = new LinkedHashMap<>();
	private long tick;
	private long roundFrom = Long.MIN_VALUE;
	private int roundSize;
	private long credit;

	Rounds(int roundTicks, long budgetNanos) {
		this.roundTicks = roundTicks;
		this.budgetNanos = budgetNanos;
	}

	// Looks at this player out of turn, once this many ticks have passed.
	void soon(UUID player, int ticks) {
		soon.put(player, tick + ticks);
	}

	// Called every tick. each: the work for one player. round: told who's online as each round starts, to forget
	// the players who left.
	void tick(MinecraftServer server, Consumer<ServerPlayer> each, Consumer<Set<UUID>> round) {
		tick++;
		long earned = ServerChecks.averageTickNanos(server) > BEHIND_NANOS ? budgetNanos / 4 : budgetNanos;
		credit = Math.min(budgetNanos, credit + earned);
		if (left.isEmpty() && (roundFrom == Long.MIN_VALUE || tick - roundFrom >= roundTicks)) {
			Set<UUID> online = new HashSet<>();
			for (ServerPlayer p : server.getPlayerList().getPlayers()) {
				left.add(p.getUUID());
				online.add(p.getUUID());
			}
			roundSize = left.size();
			roundFrom = tick;
			round.accept(online);
		}
		if (credit <= 0) return;
		if (!soon.isEmpty()) {
			for (Iterator<Map.Entry<UUID, Long>> it = soon.entrySet().iterator(); it.hasNext() && credit > 0; ) {
				Map.Entry<UUID, Long> e = it.next();
				if (e.getValue() > tick) continue;
				it.remove();
				look(server, e.getKey(), each);
			}
		}
		// as many as should be done by now for the round to end on time
		long due = Math.min(roundSize, (roundSize * (tick - roundFrom + 1) + roundTicks - 1) / roundTicks);
		while (credit > 0 && !left.isEmpty() && roundSize - left.size() < due) look(server, left.poll(), each);
	}

	private void look(MinecraftServer server, UUID id, Consumer<ServerPlayer> each) {
		ServerPlayer player = server.getPlayerList().getPlayer(id);
		if (player == null) return; // they left since the round started
		long from = System.nanoTime();
		try {
			each.accept(player);
		} finally {
			credit -= System.nanoTime() - from;
		}
	}
}
