package dev.mcserverstats.rewind;

import dev.mcserverstats.liveview.mc.ContainerSampler;
import dev.mcserverstats.liveview.mc.InventorySampler;
import dev.mcserverstats.liveview.snapshot.ContainerView;
import dev.mcserverstats.liveview.snapshot.InventorySample;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.Container;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.PlayerEnderChestContainer;

/**
 * What's in the inventories, ender chests and chests in recordings, read once for all the recordings they're in: when
 * several people are flagged in one fight, each is in the others' too, and so is everything around them. Server thread only.
 */
final class Contents {
	/** One look this lately, in ticks, does for another recording as well. */
	private static final int LATELY = 3;
	/** What nobody has looked at for this long, in ticks, is let go: someone recorded for minutes passes a lot of chests. */
	private static final int LONG_AGO = 1_200;

	/** Something with slots, as it was last read. */
	abstract static class Held<T> {
		final Slots slots = new Slots();
		int at;
		/** Whether there wasn't time to read all that's new. */
		boolean more;
		/** Goes up each time something in it is new; 0 until all of it has been read once. */
		int version;
		T last;

		void now(T next) {
			last = next;
			version++;
		}
	}

	static final class Pockets extends Held<InventorySample> {
	}

	static final class Chest extends Held<ContainerView> {
		/** 0 it's gone, 1 nobody has opened it yet, 2 it has {@link #slots}. */
		private int is = -1;
	}

	private record Place(String dimension, BlockPos pos) {
	}

	private final Map<UUID, Pockets> pockets = new HashMap<>();
	private final Map<Place, Chest> chests = new HashMap<>();
	private int tick;

	/** Once a tick. */
	void tick() {
		if (++tick % LONG_AGO == 0) {
			pockets.values().removeIf(one -> tick - one.at > LONG_AGO);
			chests.values().removeIf(one -> tick - one.at > LONG_AGO);
		}
	}

	private <T extends Held<?>> T fresh(T one) {
		one.at = tick - LATELY;
		return one;
	}

	/** Nobody's being recorded. */
	void clear() {
		if (!pockets.isEmpty() || !chests.isEmpty()) {
			pockets.clear();
			chests.clear();
		}
	}

	/** Whether it's time to look, and if so that somebody has. */
	private boolean due(Held<?> one) {
		if (one.at == tick || !one.more && tick - one.at < LATELY) {
			return false;
		}
		one.at = tick;
		return true;
	}

	Pockets inventory(ServerPlayer who, long until) {
		Pockets one = pockets.computeIfAbsent(who.getUUID(), key -> fresh(new Pockets()));
		if (!due(one)) {
			return one;
		}
		Inventory inventory = who.getInventory();
		PlayerEnderChestContainer ender = who.getEnderChestInventory();
		int own = inventory.getContainerSize(), more = ender == null ? 0 : Math.min(ender.getContainerSize(), 54);
		Slots.Result result = one.slots.look(own + more, i -> i < own ? inventory.getItem(i) : ender.getItem(i - own),
				i -> i < own ? i : InventorySampler.ENDER_BASE + i - own, true, who.level(), who, until);
		one.more = result == Slots.Result.MORE;
		if (result == Slots.Result.NEW) {
			one.now(new InventorySample(who.getUUID(), one.slots.all(), false));
		}
		return one;
	}

	/** The chest or the like at a place, for {@link #look}. */
	Chest chest(String dimension, BlockPos pos) {
		return chests.computeIfAbsent(new Place(dimension, pos), key -> fresh(new Chest()));
	}

	/** Returns whether it was looked into now and there wasn't time for all of it. */
	boolean look(Chest one, ServerLevel level, String dimension, BlockPos pos, long until) {
		if (!due(one)) {
			return false;
		}
		Container container = ContainerSampler.container(level, pos);
		// (reading a slot of loot nobody has found yet would have the game pick it there and then)
		int is = container == null ? 0 : ContainerSampler.unopened(level, pos) ? 1 : 2;
		Slots.Result result = is == 2 ? one.slots.look(ContainerSampler.size(container), container::getItem, i -> i, false, level, null, until) : Slots.Result.SAME;
		one.more = result == Slots.Result.MORE;
		if (one.more || one.is == is && result == Slots.Result.SAME) {
			return one.more;
		}
		one.is = is;
		one.now(is == 0 ? ContainerView.missing(dimension, pos.getX(), pos.getY(), pos.getZ())
				: ContainerSampler.view(level, dimension, pos, container, is == 2 ? one.slots.all() : List.of(), is == 1));
		return false;
	}
}
