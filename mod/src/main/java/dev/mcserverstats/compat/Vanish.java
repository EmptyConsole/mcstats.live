package dev.mcserverstats.compat;

import net.minecraft.server.level.ServerPlayer;

// Whether a player is vanished: on the server, but hidden from the other players by a plugin (2.33.0). EssentialsX's
// /vanish, SuperVanish, PremiumVanish and others all say so the same way, with a "vanished" mark on the player, so that
// other plugins can tell. Only the Paper plugin has such plugins beside it: on Fabric and Forge nobody is ever vanished.
//
// The website doesn't count vanished players or show them to anyone but the server's admins, and mcstats's own
// commands and menus don't tell players they're on. Called on the server thread.
public final class Vanish {
	private Vanish() {
	}

	// Whether players can be vanished here at all.
	//#if PAPER
	//$$ public static final boolean POSSIBLE = true;
	//#else
	public static final boolean POSSIBLE = false;
	//#endif

	public static boolean on(ServerPlayer player) {
		//#if PAPER
		//$$ for (org.bukkit.metadata.MetadataValue mark : player.getBukkitEntity().getMetadata("vanished")) {
		//$$ 	if (mark.asBoolean()) return true;
		//$$ }
		//#endif
		return false;
	}
}
