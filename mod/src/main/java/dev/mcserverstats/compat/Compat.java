package dev.mcserverstats.compat;

import java.net.URI;
import java.util.UUID;
import java.util.function.Predicate;

import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.HoverEvent;
import net.minecraft.network.chat.Style;
import net.minecraft.world.item.ItemStack;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;

// The few things that differ between Minecraft versions and are used in more than one place, each written
// once with the preprocessor (target.gradle) instead of at every caller. Differences used once stay where
// they're used, in //#if blocks; plain renames are in versions/renames.txt.
public final class Compat {
	private Compat() {
	}

	// Operators (permission level 3), as a command's .requires(...) or a check on any source.
	public static Predicate<CommandSourceStack> admins() {
		//#if MC >= 26.4
		return Commands.hasPermission(net.minecraft.commands.CommandPermissionLevels.LEVEL_ADMINS);
		//#elseif MC >= 1.21.6
		//$$ return Commands.hasPermission(Commands.LEVEL_ADMINS);
		//#else
		//$$ return source -> source.hasPermission(Commands.LEVEL_ADMINS);
		//#endif
	}

	// When a command is there to be used, for its .requires(...): while `on` says so, by whoever `who` lets (null for the
	// console). From 26.4 the game only takes checks of its own kind on Fabric and Forge, and those are told a source's
	// permissions but not whose they are. `who` can't be asked there, so the command shows for everyone and has to
	// check for itself when it's run.
	public static Predicate<CommandSourceStack> when(java.util.function.BooleanSupplier on, Predicate<ServerPlayer> who) {
		//#if MC >= 26.4 && !PAPER
		return new net.minecraft.server.permissions.PermissionProviderCheck<>(new net.minecraft.server.permissions.PermissionCheck() {
			@Override
			public boolean check(net.minecraft.server.permissions.PermissionSet permissions) {
				return on.getAsBoolean();
			}

			// (how a check is saved in a data pack, which this one never is)
			@Override
			public com.mojang.serialization.MapCodec<? extends net.minecraft.server.permissions.PermissionCheck> codec() {
				return com.mojang.serialization.MapCodec.unit(this);
			}
		});
		//#else
		//$$ return source -> on.getAsBoolean() && who.test(source.getPlayer());
		//#endif
	}

	// An argument's suggestions, worked out on the server from who's typing (null for the console).
	public static com.mojang.brigadier.suggestion.SuggestionProvider<CommandSourceStack> suggest(
			java.util.function.BiFunction<net.minecraft.server.MinecraftServer, ServerPlayer, java.util.stream.Stream<String>> words) {
		//#if MC >= 26.4
		return net.minecraft.commands.suggestions.SuggestionProviders.serverOnly((server, c, b) -> net.minecraft.commands.suggestions.SuggestionContext.suggest(
				words.apply(server, c.getSource().entity() instanceof ServerPlayer p ? p : null), b));
		//#else
		//$$ return (c, b) -> net.minecraft.commands.SharedSuggestionProvider.suggest(words.apply(c.getSource().getServer(), c.getSource().getPlayer()), b);
		//#endif
	}

	// The world a player is in (before 1.21.6 ServerPlayer.level() was typed as Level).
	public static ServerLevel level(ServerPlayer player) {
		//#if MC >= 1.21.6
		return player.level();
		//#else
		//$$ return player.serverLevel();
		//#endif
	}

	// Where a world keeps its chunks. Up to 1.21.11 Paper gives every world a folder of its own beside the main one (world_nether/DIM-1,
	// world_the_end/DIM1, and a plugin's worlds by their names), so there it's the world that knows; from 26.1 they're all in the
	// main world's folder, as in the game itself. (VERIFIED by javap on Paper 1.20.1 to 26.3: LevelStorageAccess.getDimensionPath.)
	public static java.nio.file.Path regionFolder(ServerLevel level) {
		//#if PAPER && MC < 1.21.4
		//$$ return level.convertable.getDimensionPath(level.dimension()).resolve("region");
		//#elseif PAPER && MC < 26.1
		//$$ return level.levelStorageAccess.getDimensionPath(level.dimension()).resolve("region");
		//#else
		return net.minecraft.world.level.dimension.DimensionType.getStorageFolder(level.dimension(),
				level.getServer().getWorldPath(net.minecraft.world.level.storage.LevelResource.ROOT)).resolve("region");
		//#endif
	}

	// The lowest and highest chunk section a world has, both inclusive (before 1.21.2 the highest was exclusive).
	public static int minSectionY(net.minecraft.world.level.LevelHeightAccessor level) {
		//#if MC >= 1.21.2
		return level.getMinSectionY();
		//#else
		//$$ return level.getMinSection();
		//#endif
	}

	public static int maxSectionY(net.minecraft.world.level.LevelHeightAccessor level) {
		//#if MC >= 1.21.2
		return level.getMaxSectionY();
		//#else
		//$$ return level.getMaxSection() - 1;
		//#endif
	}

	// Whether a container's loot table hasn't been rolled yet, asked without rolling it (reading any slot would).
	public static boolean lootUndecided(net.minecraft.world.level.block.entity.BlockEntity entity) {
		//#if MC >= 1.20.3
		return entity instanceof net.minecraft.world.RandomizableContainer loot && loot.getLootTable() != null;
		//#else
		//$$ // before 1.20.3 the table was a protected field, but what the block would save says the same
		//$$ return entity instanceof net.minecraft.world.level.block.entity.RandomizableContainerBlockEntity && entity.saveWithoutMetadata().contains("LootTable");
		//#endif
	}

	/* ---------- threads (virtual from Java 21, which Minecraft needs from 1.20.5; plain daemon threads before) ---------- */

	// An executor that starts a thread for each task.
	public static java.util.concurrent.ExecutorService taskExecutor(String name) {
		//#if MC >= 1.20.5
		return java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor();
		//#else
		//$$ java.util.concurrent.atomic.AtomicInteger n = new java.util.concurrent.atomic.AtomicInteger();
		//$$ return java.util.concurrent.Executors.newCachedThreadPool(r -> {
		//$$ 	Thread t = new Thread(r, name + "-" + n.incrementAndGet());
		//$$ 	t.setDaemon(true);
		//$$ 	return t;
		//$$ });
		//#endif
	}

	public static Thread startThread(String name, Runnable task) {
		//#if MC >= 1.20.5
		return Thread.ofVirtual().name(name).start(task);
		//#else
		//$$ Thread t = new Thread(task, name);
		//$$ t.setDaemon(true);
		//$$ t.start();
		//$$ return t;
		//#endif
	}

	/* ---------- players' inventories and equipment ---------- */

	// The slot a player would wear this in (its armor slot, or a hand).
	public static net.minecraft.world.entity.EquipmentSlot wornSlot(ServerPlayer player, ItemStack stack) {
		//#if MC >= 1.21
		return player.getEquipmentSlotForItem(stack);
		//#else
		//$$ return net.minecraft.world.entity.LivingEntity.getEquipmentSlotForItem(stack);
		//#endif
	}

	// Whether the player can wear it in that slot.
	public static boolean canWear(ServerPlayer player, ItemStack stack, net.minecraft.world.entity.EquipmentSlot slot) {
		//#if MC >= 1.21.2
		return player.isEquippableInSlot(stack, slot);
		//#else
		//$$ return wornSlot(player, stack) == slot;
		//#endif
	}

	// A player's armor slot (head, chest, legs, feet), not a hand or an animal's body.
	public static boolean isArmorSlot(net.minecraft.world.entity.EquipmentSlot slot) {
		//#if MC >= 1.21
		return slot.getType() == net.minecraft.world.entity.EquipmentSlot.Type.HUMANOID_ARMOR;
		//#else
		//$$ return slot.getType() == net.minecraft.world.entity.EquipmentSlot.Type.ARMOR;
		//#endif
	}

	// The most of this item that fits in one of the container's slots.
	public static int maxStack(net.minecraft.world.Container box, ItemStack stack) {
		//#if MC >= 1.20.5
		return box.getMaxStackSize(stack);
		//#else
		//$$ return Math.min(box.getMaxStackSize(), stack.getMaxStackSize());
		//#endif
	}

	public static net.minecraft.world.level.GameType gameMode(ServerPlayer player) {
		//#if MC >= 1.21.5
		return player.gameMode();
		//#else
		//$$ return player.gameMode.getGameModeForPlayer();
		//#endif
	}

	public static ItemStack selectedItem(net.minecraft.world.entity.player.Inventory inventory) {
		//#if MC >= 1.21.5
		return inventory.getSelectedItem();
		//#else
		//$$ return inventory.getSelected();
		//#endif
	}

	public static int selectedSlot(net.minecraft.world.entity.player.Inventory inventory) {
		//#if MC >= 1.21.5
		return inventory.getSelectedSlot();
		//#else
		//$$ return inventory.selected;
		//#endif
	}

	// The 36 hotbar and main inventory slots (not armor or the off hand).
	public static java.util.List<ItemStack> mainItems(net.minecraft.world.entity.player.Inventory inventory) {
		//#if MC >= 1.21.5
		return inventory.getNonEquipmentItems();
		//#else
		//$$ return inventory.items;
		//#endif
	}

	/* ---------- chat click and hover events (records from 1.21.5, one class with an action before) ---------- */

	public static ClickEvent suggestCommand(String command) {
		//#if MC >= 1.21.5
		return new ClickEvent.SuggestCommand(command);
		//#else
		//$$ return new ClickEvent(ClickEvent.Action.SUGGEST_COMMAND, command);
		//#endif
	}

	public static ClickEvent openUrl(URI uri) {
		//#if MC >= 1.21.5
		return new ClickEvent.OpenUrl(uri);
		//#else
		//$$ return new ClickEvent(ClickEvent.Action.OPEN_URL, uri.toString());
		//#endif
	}

	public static ClickEvent copyToClipboard(String text) {
		//#if MC >= 1.21.5
		return new ClickEvent.CopyToClipboard(text);
		//#else
		//$$ return new ClickEvent(ClickEvent.Action.COPY_TO_CLIPBOARD, text);
		//#endif
	}

	public static HoverEvent showText(Component text) {
		//#if MC >= 1.21.5
		return new HoverEvent.ShowText(text);
		//#else
		//$$ return new HoverEvent(HoverEvent.Action.SHOW_TEXT, text);
		//#endif
	}

	// The entity a piece of text stands for (a name in a message carries it as its hover), or null.
	public static HoverEvent.EntityTooltipInfo hoverEntity(Style style) {
		if (style == null) return null;
		//#if MC >= 1.21.5
		return style.getHoverEvent() instanceof HoverEvent.ShowEntity show ? show.entity() : null;
		//#else
		//$$ HoverEvent hover = style.getHoverEvent();
		//$$ return hover == null ? null : hover.getValue(HoverEvent.Action.SHOW_ENTITY);
		//#endif
	}

	public static UUID uuid(HoverEvent.EntityTooltipInfo info) {
		//#if MC >= 1.21.5
		return info.uuid;
		//#else
		//$$ return info.id;
		//#endif
	}

	// The item a piece of text shows when hovered (an item's name in a death message), or null.
	public static ItemStack hoverItem(Style style) {
		if (style == null) return null;
		//#if MC >= 26.1
		return style.getHoverEvent() instanceof HoverEvent.ShowItem show ? show.item().create() : null;
		//#elseif MC >= 1.21.5
		//$$ return style.getHoverEvent() instanceof HoverEvent.ShowItem show ? show.item() : null;
		//#else
		//$$ HoverEvent hover = style.getHoverEvent();
		//$$ HoverEvent.ItemStackInfo info = hover == null ? null : hover.getValue(HoverEvent.Action.SHOW_ITEM);
		//$$ return info == null ? null : info.getItemStack();
		//#endif
	}

	/* ---------- a player's connection ---------- */

	public static int latency(ServerPlayer player) {
		//#if MC >= 1.20.2
		return player.connection == null ? 0 : player.connection.latency();
		//#else
		//$$ return player.latency;
		//#endif
	}

	// What their client calls itself ("vanilla", "fabric", …). Only Paper keeps it; null elsewhere.
	public static String brand(ServerPlayer player) {
		//#if PAPER
		//$$ return player.getBukkitEntity().getClientBrandName();
		//#else
		return null;
		//#endif
	}
}
