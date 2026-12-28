package dev.mcserverstats.compat;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import com.mojang.authlib.properties.Property;
import com.mojang.authlib.properties.PropertyMap;

//#if MC >= 1.20.5
import net.minecraft.core.component.DataComponents;
//#endif
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.Level;

// What an item stack carries beyond its item and count (its name, lore, dye, trim, a head's skin, what's inside it,
// how a resource pack draws it), read and written the same way on every Minecraft version. From 1.20.5 these are
// data components; before that they were NBT tags on the stack. Everything that reads or sets them goes through
// here, so the rest of the mod never needs to know which; each method has its versions in //#if blocks.
public final class ItemData {
	private ItemData() {
	}

	/* ---------- name and lore ---------- */

	// The name it was renamed to (an anvil, a plugin), or null.
	public static Component customName(ItemStack stack) {
		if (stack == null || stack.isEmpty()) return null;
		//#if MC >= 1.20.5
		return stack.get(DataComponents.CUSTOM_NAME);
		//#else
		//$$ return stack.hasCustomHoverName() ? stack.getHoverName() : null;
		//#endif
	}

	// Whether it has lines of lore under its name.
	public static boolean hasLore(ItemStack stack) {
		//#if MC >= 1.20.5
		var lore = stack.get(DataComponents.LORE);
		return lore != null && !lore.lines().isEmpty();
		//#else
		//$$ CompoundTag display = stack.getTagElement("display");
		//$$ return display != null && display.contains("Lore", 9) && !display.getList("Lore", 8).isEmpty();
		//#endif
	}

	public static void setName(ItemStack stack, Component name) {
		//#if MC >= 1.20.5
		stack.set(DataComponents.CUSTOM_NAME, name);
		//#else
		//$$ stack.setHoverName(name);
		//#endif
	}

	public static void setLore(ItemStack stack, List<Component> lines) {
		//#if MC >= 1.20.5
		stack.set(DataComponents.LORE, new net.minecraft.world.item.component.ItemLore(lines));
		//#else
		//$$ net.minecraft.nbt.ListTag list = new net.minecraft.nbt.ListTag();
		//$$ for (Component line : lines) list.add(net.minecraft.nbt.StringTag.valueOf(Component.Serializer.toJson(line)));
		//$$ stack.getOrCreateTagElement("display").put("Lore", list);
		//#endif
	}

	/* ---------- how it's drawn in a menu ---------- */

	// Hides its own tooltip lines (attributes, enchantments, trim, dye, unbreakable), for a menu icon whose lines
	// are all the menu's.
	public static void hideOwnTooltip(ItemStack stack) {
		//#if MC >= 1.21.5
		stack.set(DataComponents.TOOLTIP_DISPLAY, net.minecraft.world.item.component.TooltipDisplay.DEFAULT
				.withHidden(DataComponents.ATTRIBUTE_MODIFIERS, true)
				.withHidden(DataComponents.ENCHANTMENTS, true)
				.withHidden(DataComponents.STORED_ENCHANTMENTS, true)
				.withHidden(DataComponents.TRIM, true)
				.withHidden(DataComponents.DYED_COLOR, true)
				.withHidden(DataComponents.UNBREAKABLE, true));
		//#elseif MC >= 1.20.5
		//$$ stack.set(DataComponents.ATTRIBUTE_MODIFIERS, stack.getOrDefault(DataComponents.ATTRIBUTE_MODIFIERS,
		//$$ 		net.minecraft.world.item.component.ItemAttributeModifiers.EMPTY).withTooltip(false));
		//$$ var enchantments = stack.get(DataComponents.ENCHANTMENTS);
		//$$ if (enchantments != null) stack.set(DataComponents.ENCHANTMENTS, enchantments.withTooltip(false));
		//$$ var trim = stack.get(DataComponents.TRIM);
		//$$ if (trim != null) stack.set(DataComponents.TRIM, trim.withTooltip(false));
		//$$ var dyed = stack.get(DataComponents.DYED_COLOR);
		//$$ if (dyed != null) stack.set(DataComponents.DYED_COLOR, dyed.withTooltip(false));
		//$$ stack.set(DataComponents.HIDE_ADDITIONAL_TOOLTIP, net.minecraft.util.Unit.INSTANCE);
		//#else
		//$$ for (ItemStack.TooltipPart part : new ItemStack.TooltipPart[] {ItemStack.TooltipPart.MODIFIERS,
		//$$ 		ItemStack.TooltipPart.ENCHANTMENTS, ItemStack.TooltipPart.UPGRADES, ItemStack.TooltipPart.DYE,
		//$$ 		ItemStack.TooltipPart.UNBREAKABLE, ItemStack.TooltipPart.ADDITIONAL}) {
		//$$ 	stack.hideTooltipPart(part);
		//$$ }
		//#endif
	}

	// No tooltip at all (a menu's filler panes). Before 1.20.5 there's no such thing: the pane is named " ".
	public static void hideTooltip(ItemStack stack) {
		//#if MC >= 26.4
		// (the first is whether long lines are split, which is on for every item)
		stack.set(DataComponents.TOOLTIP_DISPLAY, new net.minecraft.world.item.component.TooltipDisplay(true, true, new java.util.LinkedHashSet<>()));
		//#elseif MC >= 1.21.5
		//$$ stack.set(DataComponents.TOOLTIP_DISPLAY, new net.minecraft.world.item.component.TooltipDisplay(true, new java.util.LinkedHashSet<>()));
		//#elseif MC >= 1.20.5
		//$$ stack.set(DataComponents.HIDE_TOOLTIP, net.minecraft.util.Unit.INSTANCE);
		//#else
		//$$ stack.setHoverName(Component.literal(" "));
		//$$ hideOwnTooltip(stack);
		//#endif
	}

	// Drawn with the enchantment glint.
	public static void glint(ItemStack stack) {
		//#if MC >= 1.20.5
		stack.set(DataComponents.ENCHANTMENT_GLINT_OVERRIDE, true);
		//#else
		//$$ // an empty enchantment list draws the glint and lists nothing
		//$$ stack.getOrCreateTag().put("Enchantments", new net.minecraft.nbt.ListTag());
		//#endif
	}

	/* ---------- data other mods and plugins keep on it ---------- */

	// The custom data plugins and data packs put on items (MMOItems' tags, Egg SMP's egg), or null. Before 1.20.5
	// that's the stack's whole tag.
	public static CompoundTag customData(ItemStack stack) {
		//#if MC >= 1.20.5
		var data = stack.get(DataComponents.CUSTOM_DATA);
		return data == null ? null : data.copyTag();
		//#else
		//$$ return stack.getTag();
		//#endif
	}

	// A string tag's value, or "" when it isn't there.
	public static String string(CompoundTag tag, String key) {
		//#if MC >= 1.21.5
		return tag.getString(key).orElse("");
		//#else
		//$$ return tag.getString(key);
		//#endif
	}

	// Whether the tag has a compound under this key.
	public static boolean hasCompound(CompoundTag tag, String key) {
		//#if MC >= 1.21.5
		return tag.getCompound(key).isPresent();
		//#else
		//$$ return tag.contains(key, 10);
		//#endif
	}

	/* ---------- colors ---------- */

	// Its dye (leather armor, a wolf armor), as 0xRRGGBB, or -1.
	public static int dye(ItemStack stack) {
		if (stack == null || stack.isEmpty()) return -1;
		//#if MC >= 1.20.5
		var dyed = stack.get(DataComponents.DYED_COLOR);
		return dyed == null ? -1 : dyed.rgb() & 0xFFFFFF;
		//#else
		//$$ return stack.getItem() instanceof net.minecraft.world.item.DyeableLeatherItem dyeable && dyeable.hasCustomColor(stack)
		//$$ 		? dyeable.getColor(stack) & 0xFFFFFF : -1;
		//#endif
	}

	// A potion's (or tipped arrow's) color as 0xRRGGBB, or -1 when it has no potion.
	public static int potionColor(ItemStack stack) {
		if (stack == null || stack.isEmpty()) return -1;
		//#if MC >= 1.20.5
		var potion = stack.get(DataComponents.POTION_CONTENTS);
		return potion == null ? -1 : potion.getColor() & 0xFFFFFF;
		//#else
		//$$ CompoundTag tag = stack.getTag();
		//$$ if (tag == null || !(tag.contains("Potion") || tag.contains("CustomPotionEffects") || tag.contains("CustomPotionColor"))) return -1;
		//$$ return net.minecraft.world.item.alchemy.PotionUtils.getColor(stack) & 0xFFFFFF;
		//#endif
	}

	/* ---------- armor ---------- */

	// The equipment asset its armor layers are drawn from ("minecraft:diamond"), or null when it isn't armor.
	// Before 1.21.2 that's the armor material's name.
	public static String equipmentAsset(ItemStack stack) {
		if (stack == null || stack.isEmpty()) return null;
		//#if MC >= 1.21.4
		var eq = stack.get(DataComponents.EQUIPPABLE);
		return eq == null ? null : eq.assetId().map(k -> k.identifier().toString()).orElse(null);
		//#elseif MC >= 1.21.2
		//$$ var eq = stack.get(DataComponents.EQUIPPABLE);
		//$$ return eq == null ? null : eq.model().map(Object::toString).orElse(null);
		//#elseif MC >= 1.20.5
		//$$ if (!(stack.getItem() instanceof net.minecraft.world.item.ArmorItem armor)) return null;
		//$$ return armor.getMaterial().unwrapKey().map(k -> k.location().toString()).orElse(null);
		//#else
		//$$ if (!(stack.getItem() instanceof net.minecraft.world.item.ArmorItem armor)) return null;
		//$$ String name = armor.getMaterial().getName();
		//$$ return name.contains(":") ? name : "minecraft:" + name;
		//#endif
	}

	// The slot it's worn in ("head", "chest", …) when it's equippable, or null.
	public static String equipSlot(ItemStack stack) {
		//#if MC >= 1.21.2
		var eq = stack.get(DataComponents.EQUIPPABLE);
		return eq == null ? null : eq.slot().getName();
		//#else
		//$$ return stack.getItem() instanceof net.minecraft.world.item.Equipable eq ? eq.getEquipmentSlot().getName() : null;
		//#endif
	}

	// Its armor trim as { pattern, palette } (the palette the game draws on this armor, which can be a darker one for
	// armor of the trim's own material), or null.
	public static com.google.gson.JsonObject trim(ItemStack stack, net.minecraft.core.RegistryAccess registries) {
		//#if MC >= 1.20.5
		var trim = stack.get(DataComponents.TRIM);
		//#elseif MC >= 1.20.2
		//$$ var trim = registries == null ? null : net.minecraft.world.item.armortrim.ArmorTrim.getTrim(registries, stack, true).orElse(null);
		//#else
		//$$ var trim = registries == null ? null : net.minecraft.world.item.armortrim.ArmorTrim.getTrim(registries, stack).orElse(null);
		//#endif
		if (trim == null) return null;
		com.google.gson.JsonObject t = new com.google.gson.JsonObject();
		t.addProperty("pattern", shortId(trim.pattern().value().assetId().toString()));
		var material = trim.material().value();
		//#if MC >= 26.3
		//$$ // 26.3: a material has one palette, no longer a darker one for armor of the same material
		//$$ String palette = material.paletteId().getPath();
		//#elseif MC >= 1.21.5
		var asset = stack.get(DataComponents.EQUIPPABLE) == null ? Optional.<net.minecraft.resources.ResourceKey<net.minecraft.world.item.equipment.EquipmentAsset>>empty()
				: stack.get(DataComponents.EQUIPPABLE).assetId();
		String palette = asset.isPresent() ? material.assets().assetId(asset.get()).suffix()
				: trim.material().unwrapKey().map(k -> shortId(k.identifier().toString())).orElse("");
		//#elseif MC >= 1.21.4
		//$$ var eq = stack.get(DataComponents.EQUIPPABLE);
		//$$ var asset = eq == null ? null : eq.assetId().orElse(null);
		//$$ String palette = asset == null ? material.assetName() : material.overrideArmorAssets().getOrDefault(asset, material.assetName());
		//#elseif MC >= 1.21.2
		//$$ var eq = stack.get(DataComponents.EQUIPPABLE);
		//$$ var asset = eq == null ? null : eq.model().orElse(null);
		//$$ String palette = asset == null ? material.assetName() : material.overrideArmorMaterials().getOrDefault(asset, material.assetName());
		//#elseif MC >= 1.20.5
		//$$ String palette = stack.getItem() instanceof net.minecraft.world.item.ArmorItem armor
		//$$ 		? material.overrideArmorMaterials().getOrDefault(armor.getMaterial(), material.assetName()) : material.assetName();
		//#else
		//$$ String palette = stack.getItem() instanceof net.minecraft.world.item.ArmorItem armor
		//$$ 		&& armor.getMaterial() instanceof net.minecraft.world.item.ArmorMaterials vanilla
		//$$ 		? material.overrideArmorMaterials().getOrDefault(vanilla, material.assetName()) : material.assetName();
		//#endif
		t.addProperty("palette", palette);
		return t;
	}

	/* ---------- how a resource pack draws it ---------- */

	// The item model it's drawn with when that's not its own (1.21.2's item_model), or null.
	public static Identifier itemModel(ItemStack stack) {
		//#if MC >= 1.21.2
		return stack.get(DataComponents.ITEM_MODEL);
		//#else
		//$$ return null;
		//#endif
	}

	// Its custom_model_data: the numbers, flags and strings a pack picks a model by (before 1.21.4 it was one number).
	public record ModelData(List<Float> floats, List<Boolean> flags, List<String> strings) {
		static final ModelData NONE = new ModelData(List.of(), List.of(), List.of());
	}

	public static ModelData modelData(ItemStack stack) {
		//#if MC >= 1.21.4
		var cmd = stack.get(DataComponents.CUSTOM_MODEL_DATA);
		if (cmd == null) return ModelData.NONE;
		return new ModelData(List.copyOf(cmd.floats().subList(0, Math.min(16, cmd.floats().size()))),
				List.copyOf(cmd.flags().subList(0, Math.min(16, cmd.flags().size()))),
				List.copyOf(cmd.strings().subList(0, Math.min(16, cmd.strings().size()))));
		//#elseif MC >= 1.20.5
		//$$ var cmd = stack.get(DataComponents.CUSTOM_MODEL_DATA);
		//$$ return cmd == null ? ModelData.NONE : new ModelData(List.of((float) cmd.value()), List.of(), List.of());
		//#else
		//$$ CompoundTag tag = stack.getTag();
		//$$ return tag == null || !tag.contains("CustomModelData", 99) ? ModelData.NONE
		//$$ 		: new ModelData(List.of((float) tag.getInt("CustomModelData")), List.of(), List.of());
		//#endif
	}

	/* ---------- player heads ---------- */

	// A player head's profile properties (its "textures"), or null.
	public static PropertyMap headProperties(ItemStack stack) {
		//#if MC >= 1.21.9
		var profile = stack.get(DataComponents.PROFILE);
		return profile == null ? null : profile.partialProfile().properties();
		//#elseif MC >= 1.20.5
		//$$ var profile = stack.get(DataComponents.PROFILE);
		//$$ return profile == null ? null : profile.properties();
		//#else
		//$$ CompoundTag tag = stack.getTag();
		//$$ if (tag == null || !tag.contains("SkullOwner", 10)) return null;
		//$$ var profile = net.minecraft.nbt.NbtUtils.readGameProfile(tag.getCompound("SkullOwner"));
		//$$ return profile == null ? null : profile.getProperties();
		//#endif
	}

	// The name a player head carries (its player's, when it was given for a name or comes from an offline-mode server,
	// with no skin in it: the game then looks the skin up by that name), or null.
	public static String headName(ItemStack stack) {
		//#if MC >= 1.20.5
		var profile = stack.get(DataComponents.PROFILE);
		return profile == null ? null : profile.name().orElse(null);
		//#else
		//$$ CompoundTag tag = stack.getTag();
		//$$ if (tag == null) return null;
		//$$ if (tag.contains("SkullOwner", 8)) return tag.getString("SkullOwner");
		//$$ if (!tag.contains("SkullOwner", 10)) return null;
		//$$ var profile = net.minecraft.nbt.NbtUtils.readGameProfile(tag.getCompound("SkullOwner"));
		//$$ return profile == null ? null : profile.getName();
		//#endif
	}

	// A game profile's properties (a record's accessor from authlib 7, Minecraft 1.21.9), or null.
	public static PropertyMap properties(com.mojang.authlib.GameProfile profile) {
		//#if MC >= 1.21.9
		return profile == null ? null : profile.properties();
		//#else
		//$$ return profile == null ? null : profile.getProperties();
		//#endif
	}

	// A property's value (a record from authlib 5, Minecraft 1.20.2).
	public static String value(Property property) {
		//#if MC >= 1.20.2
		return property.value();
		//#else
		//$$ return property.getValue();
		//#endif
	}

	// A player head showing this player: their own profile when they're online, else looked up by the game.
	public static ItemStack head(java.util.UUID uuid, ServerPlayer online) {
		ItemStack head = new ItemStack(net.minecraft.world.item.Items.PLAYER_HEAD);
		//#if MC >= 1.21.9
		head.set(DataComponents.PROFILE, online != null
				? net.minecraft.world.item.component.ResolvableProfile.createResolved(online.getGameProfile())
				: net.minecraft.world.item.component.ResolvableProfile.createUnresolved(uuid));
		//#elseif MC >= 1.20.5
		//$$ head.set(DataComponents.PROFILE, online != null
		//$$ 		? new net.minecraft.world.item.component.ResolvableProfile(online.getGameProfile())
		//$$ 		: new net.minecraft.world.item.component.ResolvableProfile(Optional.empty(), Optional.of(uuid), new PropertyMap()));
		//#else
		//$$ com.mojang.authlib.GameProfile profile = online != null ? online.getGameProfile() : new com.mojang.authlib.GameProfile(uuid, "");
		//$$ head.getOrCreateTag().put("SkullOwner", net.minecraft.nbt.NbtUtils.writeGameProfile(new CompoundTag(), profile));
		//#endif
		return head;
	}

	/* ---------- what's inside it ---------- */

	// A shulker box's (or other container item's) slots, empty ones included; null when it isn't one.
	public static List<ItemStack> containerItems(ItemStack stack) {
		//#if MC >= 1.20.5
		var container = stack.get(DataComponents.CONTAINER);
		if (container == null) return null;
		//#if MC >= 26.3
		//$$ return container.itemCopies().toList();
		//#elseif MC >= 26.1
		return container.allItemsCopyStream().toList();
		//#else
		//$$ return container.stream().toList();
		//#endif
		//#else
		//$$ CompoundTag tag = net.minecraft.world.item.BlockItem.getBlockEntityData(stack);
		//$$ if (tag == null || !tag.contains("Items", 9)) return null;
		//$$ net.minecraft.core.NonNullList<ItemStack> items = net.minecraft.core.NonNullList.withSize(27, ItemStack.EMPTY);
		//$$ net.minecraft.world.ContainerHelper.loadAllItems(tag, items);
		//$$ return items;
		//#endif
	}

	// A bundle's contents, or null when it isn't one.
	public static List<ItemStack> bundleItems(ItemStack stack) {
		//#if MC >= 1.20.5
		var bundle = stack.get(DataComponents.BUNDLE_CONTENTS);
		if (bundle == null) return null;
		//#if MC >= 26.3
		//$$ return bundle.itemCopies().toList();
		//#else
		return bundle.itemCopyStream().toList();
		//#endif
		//#else
		//$$ if (!(stack.getItem() instanceof net.minecraft.world.item.BundleItem)) return null;
		//$$ CompoundTag tag = stack.getTag();
		//$$ List<ItemStack> out = new ArrayList<>();
		//$$ if (tag != null && tag.contains("Items", 9)) {
		//$$ 	net.minecraft.nbt.ListTag list = tag.getList("Items", 10);
		//$$ 	for (int i = 0; i < list.size(); i++) out.add(ItemStack.of(list.getCompound(i)));
		//$$ }
		//$$ return out;
		//#endif
	}

	/* ---------- comparing and tooltips ---------- */

	// The same item with the same data (count aside).
	public static boolean same(ItemStack a, ItemStack b) {
		//#if MC >= 1.20.5
		return ItemStack.isSameItemSameComponents(a, b);
		//#else
		//$$ return ItemStack.isSameItemSameTags(a, b);
		//#endif
	}

	// A hash of its item and data (count aside), equal for stacks that are the same().
	public static int hash(ItemStack stack) {
		//#if MC >= 1.20.5
		return ItemStack.hashItemAndComponents(stack);
		//#else
		//$$ return java.util.Objects.hash(stack.getItem(), stack.getTag());
		//#endif
	}

	// Its tooltip lines as the game shows them (name, enchantments, lore, attributes…).
	public static List<Component> tooltip(ItemStack stack, Level level, Player player) {
		//#if MC >= 1.20.5
		return stack.getTooltipLines(level == null ? net.minecraft.world.item.Item.TooltipContext.EMPTY
				: net.minecraft.world.item.Item.TooltipContext.of(level), player, net.minecraft.world.item.TooltipFlag.NORMAL);
		//#else
		//$$ return stack.getTooltipLines(player, net.minecraft.world.item.TooltipFlag.NORMAL);
		//#endif
	}

	// The same, outside any world (an item in a chat message, in a player's hands): server may be null.
	public static List<Component> tooltip(ItemStack stack, net.minecraft.server.MinecraftServer server) {
		//#if MC >= 1.20.5
		return stack.getTooltipLines(server == null ? net.minecraft.world.item.Item.TooltipContext.EMPTY
				: net.minecraft.world.item.Item.TooltipContext.of(server.registryAccess()), null, net.minecraft.world.item.TooltipFlag.NORMAL);
		//#else
		//$$ return stack.getTooltipLines(null, net.minecraft.world.item.TooltipFlag.NORMAL);
		//#endif
	}

	// "minecraft:diamond_sword" -> "diamond_sword"; other namespaces stay.
	public static String shortId(String id) {
		return id.startsWith("minecraft:") ? id.substring(10) : id;
	}

	public static String id(ItemStack stack) {
		return BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
	}
}
