package dev.mcserverstats.chatlog;

import java.net.SocketAddress;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import net.minecraft.server.level.ServerPlayer;

// The address each player typed to reach the server ("play.example.net"), for the dashboard's join addresses
// (2.19.0): OnlineReporter sends it with each player, and the dashboard counts players by it, so an owner can see
// which address (an ad's, a server list's) brings people in.
//
// On Paper the game keeps it (the player's virtual host). On Fabric and Forge only the handshake has it: a mixin
// (HandshakeMixin) hands it over as each connection starts, on a network thread, and it waits here, under the
// address the connection comes from, until that player is on. Ones nobody claims go after a few minutes.
final class JoinHosts {
	private static final long KEEP_MS = 5 * 60_000;
	private static final int MAX = 2_000;

	private record Noted(String host, long at) {}

	private static final Map<SocketAddress, Noted> waiting = new ConcurrentHashMap<>();

	private JoinHosts() {
	}

	static void note(SocketAddress from, String host) {
		String h = clean(host);
		if (from == null || h == null) return;
		long now = System.currentTimeMillis();
		if (waiting.size() >= MAX) waiting.values().removeIf((n) -> now - n.at() > KEEP_MS);
		if (waiting.size() < MAX) waiting.put(from, new Noted(h, now));
	}

	// The address this player typed, or null when it isn't known.
	static String of(ServerPlayer p) {
		try {
			//#if PAPER
			//$$ java.net.InetSocketAddress v = p.getBukkitEntity().getVirtualHost();
			//$$ return v == null ? null : clean(v.getHostString());
			//#else
			Noted n = waiting.remove(p.connection.getRemoteAddress());
			return n == null || System.currentTimeMillis() - n.at() > KEEP_MS ? null : n.host();
			//#endif
		} catch (RuntimeException e) {
			return null;
		}
	}

	// As the dashboard keeps it: what comes before any "\0" (Forge and BungeeCord add their own after one), lower
	// case, without a port or a trailing dot; null if that leaves nothing sensible.
	static String clean(String host) {
		if (host == null) return null;
		int nul = host.indexOf('\0');
		String h = (nul >= 0 ? host.substring(0, nul) : host).trim().toLowerCase(java.util.Locale.ROOT);
		if (h.endsWith(".")) h = h.substring(0, h.length() - 1);
		return h.isEmpty() || h.length() > 100 ? null : h;
	}
}
