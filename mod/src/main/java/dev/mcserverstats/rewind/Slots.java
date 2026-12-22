package dev.mcserverstats.rewind;

import dev.mcserverstats.liveview.mc.Stacks;
import dev.mcserverstats.liveview.snapshot.SlotSample;
import java.util.Arrays;
import java.util.List;
import java.util.function.IntFunction;
import java.util.function.IntUnaryOperator;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.Level;

/**
 * What's in a chest or an inventory, slot by slot, as it was last read. Telling whether a slot holds what it did costs next to
 * nothing; reading what an item says (its tooltip, line by line) can take longer than everything else a recording does in
 * a tick. So only the slots that have changed are read, and only for as long as there's time in this tick: the rest wait for
 * the next. Server thread only.
 */
final class Slots {
	enum Result {
		/** Nothing in it is new. */
		SAME,
		/** There wasn't time for all of what's new: look again. */
		MORE,
		/** Something is new, and all of it has been read. */
		NEW
	}

	private int[] prints = {};
	private SlotSample[] read = {};
	private int from;
	private boolean fresh;

	/**
	 * @param item   the stack in a slot
	 * @param number what the slot is called where it's shown
	 * @param same   whether a stack stays the same object for as long as nobody moves it, as in a player's inventory: then
	 *               one sword put in another's place is noticed too
	 * @param until  when to stop ({@link System#nanoTime}); one slot is read however late it is, so it always gets somewhere
	 */
	Result look(int size, IntFunction<ItemStack> item, IntUnaryOperator number, boolean same, Level level, Player player, long until) {
		if (size != read.length) {
			prints = new int[size];
			read = new SlotSample[size];
			from = 0;
			fresh = true;
		}
		boolean any = false;
		for (int n = 0; n < size; n++) {
			int i = (from + n) % size;
			ItemStack stack = item.apply(i);
			int print = stack.isEmpty() ? 0
					: (System.identityHashCode(stack.getItem()) * 31 + stack.getCount() * 7 + stack.getDamageValue()) * 31 + (same ? System.identityHashCode(stack) : 0);
			if (read[i] != null && prints[i] == print) {
				continue;
			}
			if (any && System.nanoTime() > until) {
				from = i;
				return Result.MORE;
			}
			read[i] = Stacks.slot(number.applyAsInt(i), stack, level, player);
			prints[i] = print;
			fresh = true;
			any |= !stack.isEmpty();
		}
		if (!fresh) {
			return Result.SAME;
		}
		fresh = false;
		return Result.NEW;
	}

	/** Every slot, once {@link #look} has said it's all there. */
	List<SlotSample> all() {
		return Arrays.asList(read.clone());
	}
}
