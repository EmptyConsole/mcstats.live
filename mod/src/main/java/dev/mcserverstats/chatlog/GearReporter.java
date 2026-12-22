package dev.mcserverstats.chatlog;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.mojang.authlib.properties.Property;
import com.mojang.authlib.properties.PropertyMap;

import dev.mcserverstats.compat.ItemData;
import dev.mcserverstats.compat.Platform;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;

import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.scores.Objective;
//#if MC >= 1.20.3
import net.minecraft.world.scores.ReadOnlyScoreInfo;
//#endif
import net.minecraft.world.scores.Scoreboard;

// What each online player is wearing and carrying, for the 3D model on their dashboard page:
// armor (with trims and dye), both hands, the weapons, tools and eggs in their inventory, and
// their Egg SMP egg's type, level and energy; on Paper with PlaceholderAPI, their RPG stats (Platform.rpg).
// Checked every ten seconds or so on the server thread, a player at a time (Rounds); a player's report is only sent
// when it changed, and at most once a minute, so the dashboard's database sees few writes.
//
// Reading an item is the slow part (its tooltip above all), and most items are the same as ten seconds ago, so each
// is kept with what was made of it (Drawn) and only read again once the stack itself has changed.
final class GearReporter {
	private static final int CHECK_TICKS = 10 * 20;
	// The server thread's time this may take, averaged over the ticks: 1% of a tick.
	private static final long BUDGET_NANOS = 500_000L;
	private static final long MIN_GAP_MS = 60_000;
	// PlaceholderAPI is the slowest of all (hundreds of placeholders, each another plugin's code), so a player's RPG
	// stats are read at most this often.
	private static final long RPG_MS = 30_000;
	// How long a player who left is remembered, so coming straight back doesn't send the same report again.
	private static final long FORGET_MS = 10 * 60_000;
	private static final int MAX_ITEMS = 40;
	// Weapons and tools worth showing in a hand; everything else in the inventory is left out. Sticks and rods
	// are in it because RPG plugins (MMOItems) make staffs and wands out of them.
	private static final Pattern WEAPON = Pattern.compile(
			"mace|trident|bow|crossbow|fishing_rod|stick|blaze_rod|breeze_rod|.*_(sword|axe|pickaxe|shovel|spear|hoe)");
	// MMOItems' item types that aren't held like a weapon or tool; any other MMOItems item counts as one.
	private static final Set<String> MMO_NOT_HELD = Set.of(
			"ARMOR", "CONSUMABLE", "MATERIAL", "MISCELLANEOUS", "GEM_STONE", "SKIN", "BLOCK", "ACCESSORY");
	// A player head's skin: the texture's hash at the end of its textures.minecraft.net address.
	private static final Pattern SKIN_HASH = Pattern.compile("[0-9a-f]{16,80}");
	// A name a player head may carry: a Mojang account's.
	private static final Pattern OWNER = Pattern.compile("[A-Za-z0-9_]{1,16}");

	// Where custom items' looks come from (the server's resource pack); set by ChatLogMod, null until then.
	static volatile PackLooks looks;

	// An item as it was last read, and its part of the report. None of the JSON here is changed once it's made: the
	// reports waiting to be sent share it.
	private static final class Drawn {
		final ItemStack stack; // a copy: the game changes the real one in place
		final boolean worn;
		final boolean listed; // a weapon, a tool or an egg: it's in "items"
		private JsonObject plain; // without its look from the resource pack, which can come later
		private PackLooks.Sig sig;
		private JsonObject look;
		private JsonObject whole;

		Drawn(ItemStack real, boolean worn) {
			this.stack = real.copy();
			this.worn = worn;
			this.listed = !worn && listed(stack);
		}

		JsonObject json() {
			if (plain == null) {
				plain = plain(stack, worn);
				whole = plain;
			}
			PackLooks pack = looks;
			if (pack == null) return whole;
			if (sig == null) sig = PackLooks.sig(stack);
			JsonObject now = pack.look(sig);
			if (now != look) {
				look = now;
				whole = withLook(plain, now);
			}
			return whole;
		}
	}

	// What's remembered of a player between looks. The first SLOTS_ARMOR places are their inventory's own slots.
	private static final int SLOTS_ARMOR = 60;
	private static final int SLOTS_OFFHAND = 64;
	private static final int SLOTS_MAINHAND = 65;

	private static final class Seen {
		final Drawn[] items = new Drawn[66];
		String skinFrom;
		JsonObject skin;
		JsonObject rpg;
		long rpgAt;
		JsonObject sent;
		long sentAt;
		long onAt;
	}

	private final Uploader uploader;
	private final ProfileStore profiles;
	private final Map<UUID, Seen> seen = new HashMap<>();
	private final Rounds rounds = new Rounds(CHECK_TICKS, BUDGET_NANOS);

	GearReporter(Uploader uploader, ProfileStore profiles) {
		this.uploader = uploader;
		this.profiles = profiles;
		// a player changed how they're shown (/mcstats): send their report within a second, not the next minute
		profiles.onChange(id -> {
			Seen s = seen.get(id);
			if (s != null) s.sentAt = 0;
			rounds.soon(id, 20);
		});
	}

	// Called at the end of every server tick.
	void tick(MinecraftServer server) {
		rounds.tick(server, this::check, this::forgetLeavers);
	}

	// A player joined: look at them in a few seconds, once whatever else sets up their inventory has.
	void joined(ServerPlayer player) {
		rounds.soon(player.getUUID(), 5 * 20);
	}

	// Data packs were reloaded, which can change what an item's tooltip says: read every item again.
	void readAgain() {
		for (Seen s : seen.values()) java.util.Arrays.fill(s.items, null);
	}

	private void forgetLeavers(Set<UUID> online) {
		long now = System.currentTimeMillis();
		seen.entrySet().removeIf(e -> {
			if (online.contains(e.getKey())) e.getValue().onAt = now;
			return now - e.getValue().onAt > FORGET_MS;
		});
	}

	private void check(ServerPlayer player) {
		UUID id = player.getUUID();
		long now = System.currentTimeMillis();
		Seen s = seen.computeIfAbsent(id, u -> new Seen());
		s.onAt = now;
		if (now - s.sentAt < MIN_GAP_MS) return;
		JsonObject gear;
		try {
			gear = report(player, s, now);
			// what they picked to be shown with (/mcstats view → Your Profile), if anything
			ProfileStore.Display display = profiles.get(id);
			if (!display.isEmpty()) gear.add("display", display.toJson());
		} catch (RuntimeException e) {
			ChatLogMod.LOG.debug("Couldn't read {}'s gear", player.getScoreboardName(), e);
			return;
		}
		// (what didn't change is the very same JSON as last time, so this is quick)
		if (gear.equals(s.sent)) return;
		s.sent = gear;
		s.sentAt = now;
		JsonObject report = new JsonObject();
		for (Map.Entry<String, JsonElement> e : gear.entrySet()) report.add(e.getKey(), e.getValue());
		report.addProperty("uuid", id.toString());
		report.addProperty("name", player.getScoreboardName());
		report.addProperty("ts", now);
		uploader.addGear(id, report);
	}

	private static JsonObject report(ServerPlayer player, Seen s, long now) {
		JsonObject out = new JsonObject();
		JsonObject armor = new JsonObject();
		put(armor, "head", s, SLOTS_ARMOR, player.getItemBySlot(EquipmentSlot.HEAD), true);
		put(armor, "chest", s, SLOTS_ARMOR + 1, player.getItemBySlot(EquipmentSlot.CHEST), true);
		put(armor, "legs", s, SLOTS_ARMOR + 2, player.getItemBySlot(EquipmentSlot.LEGS), true);
		put(armor, "feet", s, SLOTS_ARMOR + 3, player.getItemBySlot(EquipmentSlot.FEET), true);
		out.add("armor", armor);
		var main = dev.mcserverstats.compat.Compat.mainItems(player.getInventory());
		// what's in their hand is one of the inventory's slots, so it's read once for both
		ItemStack held = player.getMainHandItem();
		int slot = dev.mcserverstats.compat.Compat.selectedSlot(player.getInventory());
		boolean own = slot >= 0 && slot < main.size() && slot < SLOTS_ARMOR && main.get(slot) == held;
		put(out, "mainhand", s, own ? slot : SLOTS_MAINHAND, held, false);
		put(out, "offhand", s, SLOTS_OFFHAND, player.getOffhandItem(), false);

		JsonArray items = new JsonArray();
		for (int i = 0; i < main.size() && i < SLOTS_ARMOR; i++) {
			if (items.size() >= MAX_ITEMS) break;
			ItemStack stack = main.get(i);
			if (stack.isEmpty()) {
				s.items[i] = null;
				continue;
			}
			Drawn d = drawn(s, i, stack, false);
			if (d.listed) items.add(d.json());
		}
		out.add("items", items);

		// The skin the server gives them, from their own game profile: what other players see, a skin plugin's
		// included. The dashboard's 3D model wears it; an offline-mode server's players have none at Mojang to look up.
		JsonObject skin = skin(player, s);
		if (skin != null) out.add("skin", skin);

		JsonObject egg = eggState(player);
		if (egg != null) out.add("egg", egg);

		// RPG stats (Paper with PlaceholderAPI): only maximums and totals, which change now and then, so the
		// report still only differs when something about the player really changed.
		Function<ServerPlayer, JsonObject> rpg = Platform.rpg();
		if (rpg != null) {
			if (now - s.rpgAt >= RPG_MS) {
				s.rpgAt = now;
				s.rpg = rpg.apply(player);
			}
			if (s.rpg != null && s.rpg.size() != 0) out.add("rpg", s.rpg);
		}
		return out;
	}

	private static Drawn drawn(Seen s, int slot, ItemStack stack, boolean worn) {
		Drawn d = s.items[slot];
		if (d == null || d.worn != worn || !ItemStack.matches(d.stack, stack)) {
			d = new Drawn(stack, worn);
			s.items[slot] = d;
		}
		return d;
	}

	private static JsonObject skin(ServerPlayer player, Seen s) {
		PropertyMap properties = ItemData.properties(player.getGameProfile());
		String from = null;
		if (properties != null) {
			for (Property p : properties.get("textures")) {
				String value = ItemData.value(p);
				from = from == null ? value : from + '\n' + value;
			}
		}
		if (from == null || !from.equals(s.skinFrom)) {
			s.skinFrom = from;
			s.skin = skinOf(properties);
		}
		return s.skin;
	}

	// Egg SMP keeps each player's egg in scoreboard objectives: which egg (egg.type, its number in
	// the egg mod), its level (egg.tier, 1 or 2) and its energy (egg.energy, 0 to 5). Read by name,
	// so nothing here depends on that mod; without it there's simply nothing to report.
	private static JsonObject eggState(ServerPlayer player) {
		Scoreboard board = player.level().getScoreboard();
		Integer type = score(board, player, "egg.type");
		if (type == null || type <= 0) return null;
		JsonObject egg = new JsonObject();
		egg.addProperty("type", type);
		Integer tier = score(board, player, "egg.tier");
		if (tier != null) egg.addProperty("tier", tier);
		Integer energy = score(board, player, "egg.energy");
		if (energy != null) egg.addProperty("energy", energy);
		return egg;
	}

	private static Integer score(Scoreboard board, ServerPlayer player, String objective) {
		Objective o = board.getObjective(objective);
		if (o == null) return null;
		//#if MC >= 1.20.3
		ReadOnlyScoreInfo info = board.getPlayerScoreInfo(player, o);
		return info == null ? null : info.value();
		//#else
		//$$ String name = player.getScoreboardName();
		//$$ return board.hasPlayerScore(name, o) ? board.getOrCreatePlayerScore(name, o).getScore() : null;
		//#endif
	}

	private static void put(JsonObject into, String key, Seen s, int slot, ItemStack stack, boolean worn) {
		if (stack.isEmpty()) s.items[slot] = null;
		else into.add(key, drawn(s, slot, stack, worn).json());
	}

	// One item on its own, read there and then (the /mcstats menus).
	static JsonObject item(ItemStack stack) {
		PackLooks pack = looks;
		return withLook(plain(stack, false), pack == null ? null : pack.look(stack));
	}

	// How the server's resource pack draws it goes last, once that's been worked out in the background; until then
	// it's left out, and the report that first has it differs, so it's sent.
	private static JsonObject withLook(JsonObject plain, JsonObject look) {
		if (look == null) return plain;
		JsonObject o = new JsonObject();
		for (Map.Entry<String, JsonElement> e : plain.entrySet()) o.add(e.getKey(), e.getValue());
		o.add("look", look);
		return o;
	}

	// Whether it's one of the things in an inventory worth showing in a hand.
	private static boolean listed(ItemStack stack) {
		if (WEAPON.matcher(short_(id(stack))).matches()) return true;
		CompoundTag tag = ItemData.customData(stack);
		return tag != null && (isEgg(tag) || mmoHeld(tag));
	}

	// { id, n?, glint?, model?, egg?, name?, tip?, mmo?, skull?, skullName?, asset?, trim?: { pattern, palette }, dye? },
	// and look? from withLook. worn: it's in an armor slot, which always gets its tooltip.
	private static JsonObject plain(ItemStack stack, boolean worn) {
		JsonObject o = new JsonObject();
		String id = id(stack);
		CompoundTag tag = ItemData.customData(stack);
		o.addProperty("id", short_(id));
		if (stack.getCount() > 1) o.addProperty("n", stack.getCount());
		if (stack.hasFoil()) o.addProperty("glint", true);

		// Items that look like something else (Egg SMP's eggs are echo shards drawn as spawn eggs).
		var model = ItemData.itemModel(stack);
		if (model != null && !model.toString().equals(id)) o.addProperty("model", short_(model.toString()));
		if (isEgg(tag)) o.addProperty("egg", true);
		Component name = ItemData.customName(stack);
		if (name != null) o.addProperty("name", clip(name.getString(), 50));
		JsonObject mmo = mmo(tag);
		// The tooltip as the game shows it (its name in its colors, enchantments, attributes, lore), the same as
		// for a weapon in a death message: for weapons and tools, what's worn, and anything named, with lore or
		// made by MMOItems (whose stats are all in the lore). Not for plain eggs.
		if (worn || WEAPON.matcher(short_(id)).matches() || name != null || mmo != null || ItemData.hasLore(stack)) {
			JsonArray tip = ChatLogMod.tooltip(stack);
			if (tip != null) o.add("tip", tip);
		}
		if (mmo != null) o.add("mmo", mmo);
		String skull = skull(stack);
		if (skull != null) o.addProperty("skull", skull);
		else if (stack.getItem() == Items.PLAYER_HEAD) {
			// a head with only its player's name: the dashboard looks the skin up by it, as the game does
			String owner = ItemData.headName(stack);
			if (owner != null && OWNER.matcher(owner).matches()) o.addProperty("skullName", owner);
		}

		// Armor: which texture set it wears, its trim (pattern and the palette for this armor), its dye.
		String asset = ItemData.equipmentAsset(stack);
		if (asset != null) o.addProperty("asset", short_(asset));
		JsonObject trim = ItemData.trim(stack, ChatLogMod.registries());
		if (trim != null) o.add("trim", trim);
		int dye = ItemData.dye(stack);
		if (dye != -1) o.addProperty("dye", dye);
		return o;
	}

	// MMOItems marks its items with their type, id and tier in custom_data: MMOITEMS_ITEM_TYPE, MMOITEMS_ITEM_ID,
	// MMOITEMS_TIER. Read by name, so nothing here depends on that plugin.
	private static JsonObject mmo(CompoundTag tag) {
		if (tag == null) return null;
		String type = ItemData.string(tag, "MMOITEMS_ITEM_TYPE");
		String itemId = ItemData.string(tag, "MMOITEMS_ITEM_ID");
		if (type.isEmpty() || itemId.isEmpty()) return null;
		JsonObject o = new JsonObject();
		o.addProperty("type", clip(type, 40));
		o.addProperty("id", clip(itemId, 64));
		String tier = ItemData.string(tag, "MMOITEMS_TIER");
		if (!tier.isEmpty()) o.addProperty("tier", clip(tier, 40));
		return o;
	}

	// An MMOItems item of a kind that's held (a weapon, a tool, a staff), not worn or used up.
	private static boolean mmoHeld(CompoundTag tag) {
		JsonObject mmo = mmo(tag);
		return mmo != null && !MMO_NOT_HELD.contains(mmo.get("type").getAsString());
	}

	// A player head's skin, as the hash at the end of its texture address, so the dashboard can draw the head as it
	// looks in game.
	private static String skull(ItemStack stack) {
		if (stack.getItem() != Items.PLAYER_HEAD) return null;
		JsonObject skin = skinOf(ItemData.headProperties(stack));
		return skin == null ? null : skin.get("hash").getAsString();
	}

	// The skin in a profile's "textures" property (base64 JSON; textures.SKIN.url and its metadata.model) as
	// { hash, slim? }: the hash at the end of its textures.minecraft.net address, and whether it has 3-pixel arms.
	// null when there's none.
	private static JsonObject skinOf(PropertyMap properties) {
		if (properties == null) return null;
		try {
			for (Property p : properties.get("textures")) {
				String json = new String(Base64.getDecoder().decode(ItemData.value(p).trim()), StandardCharsets.UTF_8);
				JsonObject skin = JsonParser.parseString(json).getAsJsonObject().getAsJsonObject("textures").getAsJsonObject("SKIN");
				if (skin == null || !skin.has("url")) continue;
				String url = skin.get("url").getAsString();
				String hash = url.substring(url.lastIndexOf('/') + 1).toLowerCase(java.util.Locale.ROOT);
				Matcher m = SKIN_HASH.matcher(hash);
				if (!m.matches()) continue;
				JsonObject out = new JsonObject();
				out.addProperty("hash", hash);
				JsonObject meta = skin.has("metadata") && skin.get("metadata").isJsonObject() ? skin.getAsJsonObject("metadata") : null;
				if (meta != null && meta.has("model") && "slim".equals(meta.get("model").getAsString())) out.addProperty("slim", true);
				return out;
			}
		} catch (RuntimeException e) {
			// a damaged or unusual texture property: no skin, as before
		}
		return null;
	}

	private static String id(ItemStack stack) {
		return BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
	}

	// Egg SMP marks its egg items with custom_data { egg: { … } }.
	private static boolean isEgg(CompoundTag tag) {
		return tag != null && ItemData.hasCompound(tag, "egg");
	}

	// "minecraft:diamond_sword" -> "diamond_sword"; other namespaces stay.
	private static String short_(String id) {
		return id.startsWith("minecraft:") ? id.substring(10) : id;
	}

	private static String clip(String s, int max) {
		return s.length() > max ? s.substring(0, max) : s;
	}
}
