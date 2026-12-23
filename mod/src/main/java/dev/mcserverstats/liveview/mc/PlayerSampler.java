package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.snapshot.Interest;
import dev.mcserverstats.liveview.snapshot.PlayerFrame;
import dev.mcserverstats.liveview.snapshot.PlayerSample;
import com.mojang.authlib.GameProfile;
import com.mojang.authlib.properties.Property;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.food.FoodData;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.GameType;

/**
 * Everyone on the server. Players someone is looking at (near a camera, or picked on the page) are read every time;
 * the rest only once every {@code farEvery} times, a few of them each time, which is all their place in the player
 * list and on the map needs. In the ticks between, only where those near a camera are is read (2.27.0): that's five numbers, and
 * it's what makes them move smoothly on the page.
 */
public final class PlayerSampler {
	/** Each player as last read, to use again until they're due. Server thread only. */
	private static Map<UUID, PlayerSample> last = Map.of();
	private static int turn;
	/** Whether {@link #last} says who's hidden; a demo must never be shown a sample from before anyone looked. */
	private static boolean lastHidden;

	private PlayerSampler() {
	}

	/** Server thread, when nobody's watching: nothing is kept. */
	public static void clearCaches() {
		last = Map.of();
	}

	// VERIFIED by compiling against minecraft-merged-a8e9c7b123-26.2.jar (listed in DESIGN.md "Sampler names"): MinecraftServer.getPlayerList, PlayerList.getPlayers, Entity.getX/getY/getZ/getYRot/getXRot/getUUID,
	// Player.getPlainTextName, ServerPlayer.level, Level.dimension, ResourceKey.identifier, Identifier.toString,
	// LivingEntity.getHealth/getMaxHealth, Player.getFoodData, FoodData.getFoodLevel/getSaturationLevel,
	// ServerPlayer.gameMode, GameType.getName, Player.getInventory, Inventory.getSelectedSlot/getSelectedItem/getItem.
	/**
	 * @param hidden also work out who others aren't meant to see, which only a home page demo needs
	 * @param near   how many blocks from a camera a player counts as looked at
	 * @param full   false to read only where those players are, for a tick in between
	 */
	public static Optional<PlayerFrame> sample(MinecraftServer server, boolean hidden, Interest watched, double near, int farEvery, boolean full) {
		List<ServerPlayer> players;
		try {
			players = List.copyOf(server.getPlayerList().getPlayers());
		} catch (Throwable thrown) {
			LogOnce.warn("player-list", "Liveview could not read the player list", thrown);
			return Optional.empty();
		}
		List<PlayerSample> samples = new ArrayList<>(players.size());
		Map<UUID, PlayerSample> now = new HashMap<>();
		long at = PlayerFrame.clock();
		int i = full ? turn++ : turn;
		if (hidden && !lastHidden) {
			last = Map.of();
		}
		lastHidden = hidden;
		for (ServerPlayer player : players) {
			try {
				i++;
				UUID uuid = player.getUUID();
				String dimension = Ids.dimension(player.level());
				PlayerSample was = last.get(uuid);
				if (was != null && was.dimension().equals(dimension) && (!full || i % farEvery != 0)) {
					boolean seen = watched.followed().contains(uuid) || watched.near(dimension, player.getX(), player.getZ(), near);
					if (!seen || !full) {
						PlayerSample same = seen ? was.moved(player.getX(), player.getY(), player.getZ(), player.getYRot(), player.getXRot()) : was;
						samples.add(same);
						now.put(uuid, same);
						continue;
					}
				}
				String name = player.getPlainTextName();
				Inventory inventory = player.getInventory();
				FoodData food = player.getFoodData();
				GameType mode = dev.mcserverstats.compat.Compat.gameMode(player);
				ItemStack held = dev.mcserverstats.compat.Compat.selectedItem(inventory);
				PlayerSample sample = new PlayerSample(
						uuid,
						name == null ? "" : name,
						dimension,
						player.getX(),
						player.getY(),
						player.getZ(),
						player.getYRot(),
						player.getXRot(),
						(double) player.getHealth(),
						(double) player.getMaxHealth(),
						food == null ? 0 : food.getFoodLevel(),
						food == null ? 0.0f : food.getSaturationLevel(),
						mode == null ? "" : mode.getName(),
						dev.mcserverstats.compat.Compat.selectedSlot(inventory),
						Ids.item(held),
						List.of(
								Ids.item(inventory.getItem(36)),
								Ids.item(inventory.getItem(37)),
								Ids.item(inventory.getItem(38)),
								Ids.item(inventory.getItem(39))),
						texturesProperty(player),
						null,
						null,
						Looks.of(player),
						hidden && concealed(player, players));
				samples.add(sample);
				now.put(uuid, sample);
			} catch (Throwable thrown) {
				LogOnce.warn("player-read", "Liveview could not read a player", thrown);
			}
		}
		last = now;
		return Optional.of(new PlayerFrame(samples, at, full));
	}

	/**
	 * Whether a player is one others aren't meant to see: a spectator, someone invisible, or (on Paper) someone a vanish
	 * plugin hides. Plugins say so with a "vanished" mark or by hiding the player from the others, so both are asked.
	 * When it can't be told, the player counts as hidden.
	 */
	private static boolean concealed(ServerPlayer player, List<ServerPlayer> players) {
		try {
			if (player.isSpectator() || player.isInvisible()) {
				return true;
			}
			//#if PAPER
			//$$ org.bukkit.entity.Player bukkit = player.getBukkitEntity();
			//$$ for (org.bukkit.metadata.MetadataValue mark : bukkit.getMetadata("vanished")) {
			//$$ 	if (mark.asBoolean()) {
			//$$ 		return true;
			//$$ 	}
			//$$ }
			//$$ for (ServerPlayer other : players) {
			//$$ 	if (other != player && !other.getBukkitEntity().canSee(bukkit)) {
			//$$ 		return true;
			//$$ 	}
			//$$ }
			//#endif
			return false;
		} catch (Throwable thrown) {
			LogOnce.warn("player-concealed", "Liveview could not tell whether a player is hidden, so the demo leaves them out", thrown);
			return true;
		}
	}

	// Player.getGameProfile() returns the authlib 9.0.75 record GameProfile(id, name, properties); PropertyMap is a
	// Guava multimap of Property(name, value, signature). VERIFIED by javap in Phase 4. Only the raw string is copied;
	// decoding and the download happen on a worker.
	private static String texturesProperty(ServerPlayer player) {
		try {
			GameProfile profile = player.getGameProfile();
			//#if MC >= 1.21.9
			var properties = profile == null ? null : profile.properties();
			//#else
			//$$ var properties = profile == null ? null : profile.getProperties();
			//#endif
			if (properties == null) {
				return null;
			}
			for (Property property : properties.get("textures")) {
				String value = property == null ? null : dev.mcserverstats.compat.ItemData.value(property);
				if (value != null && !value.isBlank()) {
					return value;
				}
			}
		} catch (Throwable thrown) {
			LogOnce.warn("player-skin-property", "Liveview could not read a player's textures property", thrown);
		}
		return null;
	}
}
