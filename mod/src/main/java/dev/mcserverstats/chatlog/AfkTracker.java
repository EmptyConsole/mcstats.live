package dev.mcserverstats.chatlog;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import dev.mcserverstats.compat.Compat;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.item.ItemStack;

// Who's away from their keyboard (2.17.0), for the dashboard's active and AFK time. A player is AFK once they
// have given the game no input for afk_after_minutes (5 unless the config file says otherwise); OnlineReporter
// sends how long each AFK player has been idle with its list of who's online.
//
// "Input" is something only a person at the keyboard or mouse does, read off the player once a second:
//   - the camera turning (the mouse moved). On a mount or in a boat only looking up or down counts, since the
//     vehicle turns the rider with it; and while spectating through another creature's eyes neither does;
//   - the selected hotbar slot changing, or the stack held on the cursor in an open inventory or chest;
//   - a key being pressed or let go: sneak on every version, and from 1.21.2 (where the game tells the server
//     which keys are down) forward, back, left, right, jump and sprint too;
//   - a chat message or a command.
// What deliberately doesn't count is what the usual ways of staying on while away produce: being moved (a water
// stream, pistons, a minecart, another player pushing), a key or mouse button held down by a weight (the keys that
// are down never change), and clicking in place (an auto-clicker at a mob grinder or a fishing rod: swings, attacks
// and item uses, with the camera dead still). The game's own idle timer counts all of those as activity, which is
// why it isn't used here.
//
// Nothing here changes the game: nobody is kicked, moved or told anything. Used from the server thread only.
final class AfkTracker {
	// What was read off a player at the last look, and when they last did something.
	private static final class Seen {
		float yaw, pitch;
		int slot, cursor;
		boolean sneaking;
		Object keys;
		long activeAt;
	}

	private final Map<UUID, Seen> seen = new HashMap<>();

	// Looks at everyone online (once a second).
	void sample(List<ServerPlayer> players, long now) {
		Set<UUID> on = new HashSet<>();
		for (ServerPlayer p : players) {
			on.add(p.getUUID());
			Seen s = seen.get(p.getUUID());
			boolean fresh = s == null;
			if (fresh) {
				s = new Seen();
				seen.put(p.getUUID(), s);
			}
			float yaw = p.getYRot(), pitch = p.getXRot();
			int slot = Compat.selectedSlot(p.getInventory());
			ItemStack held = p.containerMenu.getCarried();
			int cursor = held.isEmpty() ? 0 : 31 * System.identityHashCode(held.getItem()) + held.getCount();
			boolean sneaking = p.isShiftKeyDown();
			Object keys = keysDown(p);
			// through another creature's eyes the camera is that creature's; on a mount the vehicle turns the rider
			boolean own = p.getCamera() == p;
			boolean looked = own && (pitch != s.pitch || (!p.isPassenger() && yaw != s.yaw));
			boolean did = looked || slot != s.slot || cursor != s.cursor || sneaking != s.sneaking
					|| (keys != null && !keys.equals(s.keys));
			if (fresh || did) s.activeAt = now; // joining counts: they just pressed Join
			s.yaw = yaw;
			s.pitch = pitch;
			s.slot = slot;
			s.cursor = cursor;
			s.sneaking = sneaking;
			s.keys = keys;
		}
		seen.keySet().retainAll(on);
	}

	// The movement keys the player's game says are down (compared as a whole), or null before 1.21.2.
	private static Object keysDown(ServerPlayer p) {
		//#if MC >= 1.21.2
		return p.getLastClientInput();
		//#else
		//$$ return null;
		//#endif
	}

	// They said something or ran a command.
	void active(UUID player, long now) {
		Seen s = seen.get(player);
		if (s != null) s.activeAt = now;
	}

	// How long since they last did anything, in milliseconds (0 for someone not looked at yet).
	long idle(UUID player, long now) {
		Seen s = seen.get(player);
		return s == null ? 0 : Math.max(0, now - s.activeAt);
	}

	void clear() {
		seen.clear();
	}
}
