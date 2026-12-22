package dev.mcserverstats.liveview.mc;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.state.BlockState;

/** The game's things by name. Each name is made once and kept: these are asked for thousands of times a second. */
public final class Ids {
	private static final Map<Object, String> NAMES = new ConcurrentHashMap<>();

	private Ids() {
	}

	// VERIFIED by compiling against minecraft-merged-a8e9c7b123-26.2.jar: ItemStack.isEmpty/getItem/getCount, BuiltInRegistries.ITEM.getKey,
	// Identifier.toString.
	public static String item(ItemStack stack) {
		if (stack == null || stack.isEmpty()) {
			return "minecraft:air";
		}
		return NAMES.computeIfAbsent(stack.getItem(), item -> {
			Identifier id = BuiltInRegistries.ITEM.getKey(stack.getItem());
			return id == null ? "minecraft:air" : id.toString();
		});
	}

	public static int count(ItemStack stack) {
		if (stack == null || stack.isEmpty()) {
			return 0;
		}
		return stack.getCount();
	}

	public static String customName(ItemStack stack) {
		if (stack == null || stack.isEmpty()) {
			return null;
		}
		// VERIFIED by javap on minecraft-merged-a8e9c7b123-26.2.jar: the deprecated ItemStack.getCustomName() is get(DataComponents.CUSTOM_NAME)
		// with a written-book-title fallback. Only a rename (the CUSTOM_NAME component) counts as a custom name here.
		// DataComponents.CUSTOM_NAME is DataComponentType<Component>; get comes from DataComponentHolder.
		Component name = dev.mcserverstats.compat.ItemData.customName(stack);
		if (name == null) {
			return null;
		}
		String text = name.getString();
		return text == null || text.isBlank() ? null : text;
	}

	// VERIFIED by compiling against minecraft-merged-a8e9c7b123-26.2.jar: BlockState.getBlock, BlockBehaviour.BlockStateBase.isAir,
	// BuiltInRegistries.BLOCK.getKey.
	public static String block(BlockState state) {
		if (state == null || state.isAir()) {
			return "minecraft:air";
		}
		return NAMES.computeIfAbsent(state.getBlock(), block -> {
			Identifier id = BuiltInRegistries.BLOCK.getKey(state.getBlock());
			return id == null ? "minecraft:air" : id.toString();
		});
	}

	public static String entityType(Entity entity) {
		if (entity == null) {
			return "";
		}
		return NAMES.computeIfAbsent(entity.getType(), type -> {
			Identifier id = BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType());
			return id == null ? "" : id.toString();
		});
	}

	public static String dimension(net.minecraft.world.level.Level level) {
		if (level == null) {
			return "";
		}
		return NAMES.computeIfAbsent(level.dimension(), key -> level.dimension().identifier().toString());
	}
}
