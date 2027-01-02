package dev.mcserverstats.paper;

import java.io.File;
import java.io.IOException;
import java.io.StringReader;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import dev.mcserverstats.shell.Shell;
import net.minecraft.server.level.ServerPlayer;
import org.bukkit.Bukkit;
import org.bukkit.OfflinePlayer;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.Player;
import org.bukkit.plugin.Plugin;

// A player's RPG stats for their dashboard page (the gear report's "rpg"), read through PlaceholderAPI: MMOCore's
// level, class, attributes, professions, stats, bound skills, guild, party and quest, plus any placeholders the
// server owner adds in mcstats-rpg.properties. PlaceholderAPI is called by reflection, so the plugin needs none of
// these installed; without PlaceholderAPI there's simply no "rpg".
//
// Called from GearReporter on the server thread (where PlaceholderAPI expects to be), every 10 seconds for players
// whose report may be sent. It asks for everything in one PlaceholderAPI call (two when skills or MythicLib's stats
// need a second look), and which attributes, professions and classes exist is read from MMOCore's own files every
// few minutes, not every time. Only maximums go in (most health, mana…), never what a player has right now, which
// changes every second and would make every report differ.
final class RpgReader implements Function<ServerPlayer, JsonObject> {
	private static final String SEP = "\u001F";
	private static final long SETTINGS_CHECK_MS = 10_000;
	private static final long IDS_MS = 5 * 60_000;
	private static final int MAX_ATTRS = 24;
	private static final int MAX_PROFS = 32;
	private static final int MAX_STATS = 64;
	private static final int MAX_SKILLS = 12;
	private static final int MAX_PARTY = 8;
	private static final int MAX_EXTRAS = 16;
	private static final int MAX_MONEY = 6;
	// Collections (2.9.0): a plugin's per-item collections (Wystern Collections' %wysterncollections_<id>_level% and
	// the like), read at most once a minute for each player, since a server can have a hundred of them.
	private static final long COLLECTIONS_MS = 60_000;
	private static final int MAX_COLLECTION_CATEGORIES = 16;
	private static final int MAX_COLLECTIONS = 200;
	private static final Pattern COLLECTION_ID = Pattern.compile("[a-z0-9_]{1,48}");
	private static final String[] COLLECTION_FIELDS = { "level", "amount", "next", "levelpercent", "maxlevel" };
	private static final String[] COLLECTION_TOTALS = { "tiers", "started", "maxed", "total", "global_rank" };
	// Sky Banker (modrinth.com/mod/sky-banker): its bank's placeholders. It answers only for players who are online,
	// and writes numbers as "1,234,567" (whole, with the server's thousands separator).
	private static final String SKY_BANKER = "Sky_Banker";
	private static final String[] BANK_DETAILS = { "balance", "purse", "limit", "level", "account", "interest_timer", "next_upgrade_cost", "space_left", "progress" };
	// WysternKills (2.10.0): bounties, kill streaks and PvP kills, deaths and K/D from its placeholders, for the
	// dashboard's WysternCraft Combat extension. Asked only while PlaceholderAPI has its expansion.
	private static final String WYSTERN_KILLS = "wysternkills";
	private static final String[] PVP_FIELDS = { "bounty", "bounty_formatted", "bounty_short", "rank", "streak", "kills", "deaths", "kdr" };
	// WysternFishing (2.11.0): each player's catches, unique catches and sea creatures with where they rank, for the
	// dashboard's WysternCraft Fishing extension; and the plugin's own top ten of each, which are the same for everyone,
	// so they're read at most once a minute and go with one online player's report only (see fishing()).
	private static final String WYSTERN_FISHING = "wysternfishing";
	private static final String[] FISHING_KINDS = { "catches", "unique", "creatures" };
	private static final int FISHING_TOP = 10;
	private static final long FISHING_TOP_MS = 60_000;
	// WysternClasses (2.12.0): the class the plugin gives each player, %wysternclasses_class%, shown under their name on
	// the dashboard (the WysternCraft Classes extension, in place of MMOCore's class). Sent as "" when they have none, so
	// the dashboard knows the plugin is there and that they've no class now.
	private static final String WYSTERN_CLASSES = "wysternclasses";
	// Bolt (2.40.0; Refine Development's practice plugin): each player's Elo, wins, win streak and the rest from
	// %bolt_stats_<name>%, for the dashboard's Bolt Practice Stats extension. What it's sent as, and Bolt's name for it.
	private static final String BOLT = "bolt";
	private static final String[][] BOLT_STATS = { { "kills", "kills" }, { "wins", "wins" }, { "ranked_wins", "ranked-wins" },
			{ "winstreak", "winstreak" }, { "kdr", "kdr" }, { "tournament_wins", "tournament-wins" },
			{ "event_wins", "event-wins" }, { "elo", "globalelo" } };
	private static final List<String> DEFAULT_STATS = List.of("max_health", "max_mana", "max_stamina", "max_stellium",
			"health_regeneration", "mana_regeneration", "stamina_regeneration", "stellium_regeneration", "attack_damage",
			"attack_speed", "armor", "armor_toughness", "knockback_resistance", "movement_speed", "critical_strike_chance",
			"critical_strike_power", "skill_critical_strike_chance", "skill_critical_strike_power", "cooldown_reduction",
			"additional_experience", "physical_damage", "magic_damage", "projectile_damage", "weapon_damage", "skill_damage",
			"undead_damage", "pvp_damage", "pve_damage", "defense", "dodge_rating", "parry_rating", "block_power",
			"block_rating", "luck");
	// res: the four resources' maximums, from these stats
	private static final String[][] RESOURCES = { { "health", "max_health" }, { "mana", "max_mana" },
			{ "stamina", "max_stamina" }, { "stellium", "max_stellium" } };
	private static final String[][] POINTS = { { "skill", "skill_points" }, { "class", "class_points" },
			{ "attribute", "attribute_points" }, { "reallocation", "attribute_reallocation_points" },
			{ "skill_tree", "skill_tree_points_global" } };

	// Colour codes as plugins write them: §x§r§r§g§g§b§b, §a / &a, &#rrggbb, <#rrggbb>.
	private static final Pattern COLOUR = Pattern.compile(
			"[§&][xX](?:[§&][0-9a-fA-F]){6}|&#[0-9a-fA-F]{6}|<#[0-9a-fA-F]{6}>|[§&][0-9a-fk-orA-FK-OR]");
	private static final Pattern NUMBER = Pattern.compile("-?\\d[\\d,.]*");
	private static final Pattern THOUSANDS = Pattern.compile(",(\\d{3})(?!\\d)");
	private static final Pattern PLACEHOLDER = Pattern.compile("%[^%\\s]+%");
	private static final Pattern STAT_ID = Pattern.compile("[a-z0-9_]{1,48}");
	private static final Pattern ITEM_ID = Pattern.compile("[a-z0-9_]{1,48}");
	private static final String[] LEGACY = { "000000", "0000aa", "00aa00", "00aaaa", "aa0000", "aa00aa", "ffaa00", "aaaaaa",
			"555555", "5555ff", "55ff55", "55ffff", "ff5555", "ff55ff", "ffff55", "ffffff" };

	private static final String TEMPLATE = """
			# mcstats RPG stats: what each player's dashboard page shows from your RPG plugins, read through
			# PlaceholderAPI. This file was made because PlaceholderAPI is installed. Saved changes are picked up
			# within a few seconds; no restart needed.
			#
			# EVERYTHING SET HERE IS SHOWN TO EVERYONE WHO CAN SEE THE DASHBOARD (players' pages, and on a public
			# server anyone at all). Only add placeholders you'd show anybody: never %player_ip%, or anything else
			# private about a player or the server.

			# false to send no RPG stats at all.
			enabled=true

			# Where MMOCore keeps its files: its attributes.yml, professions/ and classes/ say which attributes,
			# professions and classes there are. Blank: plugins/MMOCore
			mmocore_folder=

			# The MMOCore (or MythicLib) stats to show, by id, separated by commas,
			# e.g. stats=max_health,max_mana,attack_damage,critical_strike_chance,defense
			# Blank: the usual ones (health, mana, stamina and stellium with their regeneration, damage of each kind,
			# attack speed, armor, defense, critical strikes, dodge, parry, block, cooldown reduction, speed, luck).
			stats=

			# How many of a player's bound skill slots to show (0 to 12).
			skill_slots=8

			# Up to 16 placeholders of your own, from any plugin PlaceholderAPI knows, each written as  Label|%placeholder%
			# e.g. extra_1=Coins|%vault_eco_balance_formatted%
			#      extra_2=Rank|%luckperms_primary_group_name%

			# Money (2.9.0): each player's money on their page, and money leaderboards on the dashboard.
			# auto: their balance (Vault's, through PlaceholderAPI's Vault expansion: /papi ecloud download Vault) and,
			# with Sky Banker installed, their bank (its account, level, limit, interest and next upgrade too).
			# off: no money at all.
			money=auto

			# Up to 6 more currencies of your own, each written as  Label|%placeholder%  (the placeholder should give a
			# number; "1,234.5", "1.2k" or "$1,234" are all read). Add |nototal after it to leave it out of the total
			# (for one that's already a sum, like a PlaceholderAPI Math expression).
			# e.g. money_1=Gems|%playerpoints_points%
			#      money_2=Net worth|%math_0_{vault_eco_balance}*2%|nototal

			# Collections (2.9.0): each player's collections on their page, and a collections leaderboard. They're
			# read from a collections plugin's placeholders, named <prefix>_<collection id>_<what>:
			#   %<prefix>_<id>_level%, _amount%, _next%, _levelpercent%, _maxlevel%, _name%, and %<prefix>_tiers%,
			#   _started%, _maxed%, _total%, _global_rank% for all of them (Wystern Collections' own names).
			collections_prefix=wysterncollections
			# Which collections there are, by category: collections_<category>=id,id,id (blank: none).
			# e.g. collections_mining=cobblestone,coal,iron_ingot,gold_ingot,diamond
			#      collections_farming=wheat,carrot,potato

			# WysternKills (2.10.0): each player's bounty, where it ranks, their kill streak and their PvP kills,
			# deaths and K/D, for the dashboard's Combat page (the WysternCraft Combat extension).
			# auto: sent whenever WysternKills' placeholders are there. off: never.
			wysternkills=auto

			# WysternFishing (2.11.0): each player's catches, unique catches and sea creatures, where they rank, and the
			# server's top fishers, for players' pages on the dashboard (the WysternCraft Fishing extension).
			# auto: sent whenever WysternFishing's placeholders are there. off: never.
			wysternfishing=auto

			# WysternClasses (2.12.0): each player's class, shown under their name on the dashboard (the WysternCraft
			# Classes extension), in place of MMOCore's class.
			# auto: sent whenever WysternClasses' placeholders are there. off: never.
			wysternclasses=auto

			# Bolt (2.40.0): each player's Elo, wins, win streak, kills and K/D, and the tournaments and events they've won,
			# for the dashboard's Combat page and players' pages (the Bolt Practice Stats extension).
			# auto: sent whenever Bolt's placeholders are there. off: never.
			bolt=auto
			""";

	private record Settings(boolean enabled, String mmocoreFolder, List<String> stats, int skillSlots, List<String[]> extras,
			boolean money, List<String[]> currencies, String collectionsPrefix, List<Map.Entry<String, List<String>>> collections,
			boolean wysternKills, boolean wysternFishing, boolean wysternClasses, boolean bolt) {
	}

	// A player's collections as last read, and when.
	private record Collected(JsonObject report, long at) {
	}

	private record Attribute(String id, String name, Integer max) {
	}

	private record Profession(String id, String name) {
	}

	private record PlayerClass(String icon, Integer max) {
	}

	private record Ids(List<Attribute> attributes, List<Profession> professions, Map<String, PlayerClass> classes) {
	}

	private final Path settingsFile;
	private final Path pluginsFolder;
	private Plugin papi;
	private Method setPlaceholders;
	// WysternFishing's top lists as last read, and when
	private JsonObject fishingTop;
	private long fishingTopAt;
	// PlaceholderAPI.isRegistered(identifier), where this PlaceholderAPI has it (null: assume every expansion is there)
	private Method isRegistered;
	private Settings settings;
	private long settingsModified = Long.MIN_VALUE;
	private long settingsCheckedAt;
	private Ids ids;
	private String idsFolder;
	private long idsAt;
	private final Set<String> said = new java.util.HashSet<>();
	private final Map<java.util.UUID, Collected> collected = new HashMap<>();
	// collections' display names, which don't change: read until each has one
	private final Map<String, String> collectionNames = new HashMap<>();

	RpgReader(Path dataFolder, Path pluginsFolder) {
		this.settingsFile = dataFolder.resolve("mcstats-rpg.properties");
		this.pluginsFolder = pluginsFolder;
	}

	@Override
	public JsonObject apply(ServerPlayer serverPlayer) {
		try {
			return read(serverPlayer);
		} catch (Throwable t) {
			note("read", "Couldn't read RPG stats through PlaceholderAPI: " + t);
			return null;
		}
	}

	private JsonObject read(ServerPlayer serverPlayer) throws Exception {
		if (!Bukkit.isPrimaryThread()) return null;
		Plugin placeholders = Bukkit.getPluginManager().getPlugin("PlaceholderAPI");
		if (placeholders == null || !placeholders.isEnabled()) return null;
		if (placeholders != papi) {
			Class<?> api = Class.forName("me.clip.placeholderapi.PlaceholderAPI", true, placeholders.getClass().getClassLoader());
			setPlaceholders = api.getMethod("setPlaceholders", OfflinePlayer.class, String.class);
			try {
				isRegistered = api.getMethod("isRegistered", String.class);
			} catch (NoSuchMethodException e) {
				isRegistered = null;
			}
			papi = placeholders;
		}
		Settings st = settings();
		if (st == null || !st.enabled()) return null;
		boolean mmocore = Bukkit.getPluginManager().isPluginEnabled("MMOCore");
		boolean vault = st.money() && Bukkit.getPluginManager().isPluginEnabled("Vault");
		boolean bank = st.money() && Bukkit.getPluginManager().isPluginEnabled(SKY_BANKER);
		boolean collections = !st.collections().isEmpty();
		boolean pvp = st.wysternKills() && expansion(WYSTERN_KILLS);
		boolean fishing = st.wysternFishing() && expansion(WYSTERN_FISHING);
		boolean classes = st.wysternClasses() && expansion(WYSTERN_CLASSES);
		boolean bolt = st.bolt() && expansion(BOLT);
		if (!mmocore && st.extras().isEmpty() && !vault && !bank && st.currencies().isEmpty() && !collections && !pvp && !fishing
				&& !classes && !bolt) return null;
		Player player = Bukkit.getPlayer(serverPlayer.getUUID());
		if (player == null) return null;

		Ids known = mmocore ? ids(st) : null;
		List<String> stats = new ArrayList<>(st.stats());
		for (String[] r : RESOURCES) {
			if (!stats.contains(r[1])) stats.add(r[1]);
		}

		// Everything in one go.
		Map<String, String> got = new HashMap<>();
		Set<String> ask = new LinkedHashSet<>();
		if (mmocore) {
			for (String p : List.of("level", "experience", "next_level", "level_percent", "class_id", "class", "mana_name",
					"guild_name", "guild_tag", "quest", "quest_progress", "quest_objective")) {
				ask.add(mm(p));
			}
			for (String[] p : POINTS) ask.add(mm(p[1]));
			for (int n = 1; n <= MAX_PARTY; n++) ask.add(mm("party_member_" + n));
			for (int n = 1; n <= st.skillSlots(); n++) {
				ask.add(mm("bound_" + n));
				ask.add(mm("id_bound_" + n));
			}
			for (Attribute a : known.attributes()) {
				ask.add(mm("attribute_" + a.id()));
				ask.add(mm("attribute_points_spent_" + a.id()));
			}
			for (Profession p : known.professions()) {
				ask.add(mm("profession_" + p.id()));
				ask.add(mm("profession_percent_" + p.id()));
				ask.add(mm("profession_experience_" + p.id()));
				ask.add(mm("profession_next_level_" + p.id()));
			}
			for (String s : stats) ask.add(mm("stat_" + s));
		}
		for (String[] e : st.extras()) ask.add(e[1]);
		if (vault) ask.add("%vault_eco_balance%");
		if (bank) for (String d : BANK_DETAILS) ask.add("%skybanker_" + d + "%");
		for (String[] c : st.currencies()) ask.add(c[1]);
		if (pvp) for (String f : PVP_FIELDS) ask.add(wk(f));
		if (fishing) {
			for (String k : FISHING_KINDS) {
				ask.add(wf(k));
				ask.add(wf("rank_" + k));
			}
		}
		if (classes) ask.add(wclass());
		if (bolt) for (String[] b : BOLT_STATS) ask.add(bolt(b[1]));
		resolve(player, ask, got);

		// A second go for what the first one decides: each bound skill's level, and MythicLib's value of a stat
		// MMOCore didn't know.
		Set<String> again = new LinkedHashSet<>();
		Map<Integer, String> skillIds = new LinkedHashMap<>();
		if (mmocore) {
			for (int n = 1; n <= st.skillSlots(); n++) {
				String name = value(got, mm("bound_" + n));
				String id = value(got, mm("id_bound_" + n));
				if (name == null || id == null || id.contains(SEP) || id.contains("%")) continue;
				skillIds.put(n, id);
				again.add(mm("skill_level_" + id));
			}
			for (String s : stats) {
				if (number(got, mm("stat_" + s)) == null) again.add("%mythiclib_stat_" + s + "%");
			}
		}
		if (!again.isEmpty()) resolve(player, again, got);

		JsonObject o = new JsonObject();
		o.addProperty("src", mmocore ? "mmocore" : "custom");
		if (mmocore) mmocore(o, got, known, st, stats, skillIds);

		JsonArray extra = new JsonArray();
		for (String[] e : st.extras()) {
			String v = value(got, e[1]);
			if (v == null) continue;
			JsonObject x = new JsonObject();
			x.addProperty("label", e[0]);
			x.addProperty("value", clip(v, 64));
			extra.add(x);
		}
		if (!extra.isEmpty()) o.add("extra", extra);

		JsonArray money = money(got, vault, bank, st);
		if (!money.isEmpty()) o.add("money", money);

		if (collections) {
			JsonObject c = collections(player, st);
			if (c != null) o.add("collections", c);
		}

		if (pvp) {
			JsonObject k = pvp(got);
			if (k != null) o.add("pvp", k);
		}

		if (fishing) {
			JsonObject f = fishing(player, got);
			if (f != null) o.add("fishing", f);
		}

		if (bolt) {
			JsonObject b = bolt(got);
			if (b != null) o.add("bolt", b);
		}

		// their WysternClasses class, without colours, or "" for none (value() also counts "None" as none). Nothing when
		// the placeholder came back as it was asked: the plugin isn't there after all (a PlaceholderAPI without
		// isRegistered says every expansion is), and "" would switch the dashboard's extension on for nothing.
		String classRaw = classes ? got.get(wclass()) : null;
		if (classRaw != null && !classRaw.equals(wclass())) {
			String c = value(got, wclass());
			o.addProperty("wysternclass", c == null ? "" : clip(c, 48));
		}
		return o.size() > 1 ? o : null;
	}

	// { catches, unique, creatures, rank: { catches?, unique?, creatures? }, top?: { catches: [[name, value]], … } }:
	// WysternFishing's numbers for the player, a rank left out where they're unranked (the plugin says "-"). top is the
	// plugin's own top ten of each, read at most once a minute; it goes only with the report of the online player whose
	// UUID sorts first, so it's sent once rather than with everyone's, and only when it changes (or that player leaves
	// and the next one carries it). Null when none of the player's placeholders gave a number.
	private JsonObject fishing(Player player, Map<String, String> got) throws Exception {
		JsonObject f = new JsonObject();
		JsonObject rank = new JsonObject();
		for (String k : FISHING_KINDS) {
			putNumber(f, k, number(got, wf(k)));
			String r = value(got, wf("rank_" + k));
			if (r != null && !r.equals("-")) putNumber(rank, k, number(got, wf("rank_" + k)));
		}
		if (f.size() == 0) return null;
		if (rank.size() != 0) f.add("rank", rank);
		java.util.UUID first = null;
		for (Player p : Bukkit.getOnlinePlayers()) {
			if (first == null || p.getUniqueId().compareTo(first) < 0) first = p.getUniqueId();
		}
		if (player.getUniqueId().equals(first)) {
			JsonObject top = fishingTop(player);
			if (top != null) f.add("top", top);
		}
		return f;
	}

	private JsonObject fishingTop(Player player) throws Exception {
		long now = System.currentTimeMillis();
		if (fishingTopAt != 0 && now - fishingTopAt < FISHING_TOP_MS) return fishingTop;
		fishingTopAt = now;
		Set<String> ask = new LinkedHashSet<>();
		for (String k : FISHING_KINDS) {
			for (int n = 1; n <= FISHING_TOP; n++) {
				ask.add(wf("top_" + k + "_" + n + "_name"));
				ask.add(wf("top_" + k + "_" + n + "_value"));
			}
		}
		Map<String, String> got = new HashMap<>();
		resolve(player, ask, got);
		JsonObject top = new JsonObject();
		for (String k : FISHING_KINDS) {
			JsonArray list = new JsonArray();
			for (int n = 1; n <= FISHING_TOP; n++) {
				String name = value(got, wf("top_" + k + "_" + n + "_name"));
				Number v = number(got, wf("top_" + k + "_" + n + "_value"));
				// the list ends at the first place nobody has (the plugin gives "-" or nothing)
				if (name == null || v == null || name.equals("-")) break;
				JsonArray row = new JsonArray();
				row.add(clip(name, 20));
				row.add(v);
				list.add(row);
			}
			if (!list.isEmpty()) top.add(k, list);
		}
		fishingTop = top.size() == 0 ? null : top;
		return fishingTop;
	}

	private static String wclass() {
		return "%" + WYSTERN_CLASSES + "_class%";
	}

	private static String wf(String identifier) {
		return "%" + WYSTERN_FISHING + "_" + identifier + "%";
	}

	// { bounty, bounty_text?, bounty_short?, rank?, streak, kills, deaths, kdr }: WysternKills' numbers for the
	// player. bounty_text and bounty_short are the bounty as the plugin writes it ("$5,000", "5K"), so the dashboard
	// shows the server's own currency. rank is left out when they have no bounty (the plugin says "-"). Null when
	// none of the placeholders gave a number (the expansion is there but doesn't know them).
	private static JsonObject pvp(Map<String, String> got) {
		Number bounty = money(got, wk("bounty"));
		Number kills = number(got, wk("kills"));
		Number deaths = number(got, wk("deaths"));
		if (bounty == null && kills == null && deaths == null) return null;
		JsonObject k = new JsonObject();
		putNumber(k, "bounty", bounty);
		String text = value(got, wk("bounty_formatted"));
		if (text != null) k.addProperty("bounty_text", clip(text, 32));
		String shortText = value(got, wk("bounty_short"));
		if (shortText != null) k.addProperty("bounty_short", clip(shortText, 16));
		String rank = value(got, wk("rank"));
		if (rank != null && !rank.equals("-")) putNumber(k, "rank", number(got, wk("rank")));
		putNumber(k, "streak", number(got, wk("streak")));
		putNumber(k, "kills", kills);
		putNumber(k, "deaths", deaths);
		putNumber(k, "kdr", number(got, wk("kdr")));
		return k;
	}

	// { kills, wins, ranked_wins, winstreak, kdr, tournament_wins, event_wins, elo }: Bolt's numbers for the player, one it
	// doesn't know left out. Null when none of them gave a number, so the dashboard's extension isn't switched on for nothing.
	private static JsonObject bolt(Map<String, String> got) {
		JsonObject b = new JsonObject();
		for (String[] s : BOLT_STATS) putNumber(b, s[0], number(got, bolt(s[1])));
		return b.size() == 0 ? null : b;
	}

	private static String bolt(String stat) {
		return "%" + BOLT + "_stats_" + stat + "%";
	}

	private static String wk(String identifier) {
		return "%" + WYSTERN_KILLS + "_" + identifier + "%";
	}

	// Whether PlaceholderAPI has this expansion (its plugin is installed and registered it). Without isRegistered,
	// the placeholders are simply asked for, and come back unresolved when it isn't there.
	private boolean expansion(String identifier) {
		if (isRegistered == null) return true;
		try {
			return Boolean.TRUE.equals(isRegistered.invoke(null, identifier));
		} catch (ReflectiveOperationException e) {
			return true;
		}
	}

	// { cats: [{ id, items: [{ id, name?, l (level), a (amount), n (next level's requirement), p (% of the way), m (max
	// level) }] }], tiers, started, maxed, total, rank }: the player's collections, read at most once a minute (kept in
	// between, so the report only changes when they're read again). A collection none of whose placeholders give a
	// number is left out.
	private JsonObject collections(Player player, Settings st) throws Exception {
		long now = System.currentTimeMillis();
		Collected had = collected.get(player.getUniqueId());
		if (had != null && now - had.at() < COLLECTIONS_MS) return had.report();
		String pre = "%" + st.collectionsPrefix() + "_";
		Set<String> ask = new LinkedHashSet<>();
		for (Map.Entry<String, List<String>> cat : st.collections()) {
			for (String id : cat.getValue()) {
				for (String f : COLLECTION_FIELDS) ask.add(pre + id + "_" + f + "%");
				if (!collectionNames.containsKey(id)) ask.add(pre + id + "_name%");
			}
		}
		for (String t : COLLECTION_TOTALS) ask.add(pre + t + "%");
		Map<String, String> got = new HashMap<>();
		resolve(player, ask, got);
		JsonArray cats = new JsonArray();
		for (Map.Entry<String, List<String>> cat : st.collections()) {
			JsonArray items = new JsonArray();
			for (String id : cat.getValue()) {
				Number level = number(got, pre + id + "_level%");
				Number amount = number(got, pre + id + "_amount%");
				if (level == null && amount == null) continue;
				String name = value(got, pre + id + "_name%");
				if (name != null) collectionNames.put(id, clip(name, 40));
				JsonObject it = new JsonObject();
				it.addProperty("id", id);
				if (collectionNames.containsKey(id)) it.addProperty("name", collectionNames.get(id));
				putNumber(it, "l", level);
				putNumber(it, "a", amount);
				putNumber(it, "n", number(got, pre + id + "_next%"));
				putNumber(it, "p", number(got, pre + id + "_levelpercent%"));
				putNumber(it, "m", number(got, pre + id + "_maxlevel%"));
				items.add(it);
			}
			if (items.isEmpty()) continue;
			JsonObject c = new JsonObject();
			c.addProperty("id", cat.getKey());
			c.add("items", items);
			cats.add(c);
		}
		JsonObject out = null;
		if (!cats.isEmpty()) {
			out = new JsonObject();
			out.add("cats", cats);
			putNumber(out, "tiers", number(got, pre + "tiers%"));
			putNumber(out, "started", number(got, pre + "started%"));
			putNumber(out, "maxed", number(got, pre + "maxed%"));
			putNumber(out, "total", number(got, pre + "total%"));
			putNumber(out, "rank", number(got, pre + "global_rank%"));
		}
		collected.put(player.getUniqueId(), new Collected(out, now));
		if (collected.size() > 500) collected.entrySet().removeIf((e) -> now - e.getValue().at() > COLLECTIONS_MS);
		return out;
	}

	// [{ id, name, v (the number), t (as the game writes it), total?: false, bank?: { ... } }]: their balance, their
	// Sky Banker bank, and the server owner's own currencies. A currency whose placeholder doesn't give a number is
	// left out, so a server without the Vault expansion simply has no balance.
	private JsonArray money(Map<String, String> got, boolean vault, boolean bank, Settings st) {
		JsonArray out = new JsonArray();
		Number balance = vault ? money(got, "%vault_eco_balance%") : null;
		String balanceText = vault ? value(got, "%vault_eco_balance%") : null;
		// Sky Banker's purse is the same Vault balance, read by the plugin itself: there even without the Vault expansion
		if (balance == null && bank) {
			balance = money(got, "%skybanker_purse%");
			balanceText = value(got, "%skybanker_purse%");
		}
		if (balance != null) out.add(currency("balance", "Balance", balance, balanceText, true));
		Number banked = bank ? money(got, "%skybanker_balance%") : null;
		if (banked != null) {
			JsonObject c = currency("bank", "Bank", banked, value(got, "%skybanker_balance%"), true);
			JsonObject d = new JsonObject();
			String account = value(got, "%skybanker_account%");
			if (account != null) d.addProperty("account", clip(account, 40));
			putNumber(d, "level", number(got, "%skybanker_level%"));
			putNumber(d, "limit", money(got, "%skybanker_limit%"));
			putNumber(d, "space", money(got, "%skybanker_space_left%"));
			putNumber(d, "progress", number(got, "%skybanker_progress%"));
			String timer = value(got, "%skybanker_interest_timer%");
			if (timer != null) d.addProperty("interest", clip(timer, 24));
			String upgrade = value(got, "%skybanker_next_upgrade_cost%");
			if (upgrade != null && upgrade.equalsIgnoreCase("max")) d.addProperty("max", true);
			else putNumber(d, "upgrade", money(got, "%skybanker_next_upgrade_cost%"));
			if (d.size() > 0) c.add("bank", d);
			out.add(c);
		}
		int n = 0;
		for (String[] cur : st.currencies()) {
			n++;
			Number v = money(got, cur[1]);
			if (v == null) continue;
			out.add(currency("c" + n, cur[0], v, value(got, cur[1]), !"nototal".equals(cur[2])));
		}
		return out;
	}

	private static JsonObject currency(String id, String name, Number v, String text, boolean total) {
		JsonObject c = new JsonObject();
		c.addProperty("id", id);
		c.addProperty("name", name);
		c.addProperty("v", v);
		if (text != null) c.addProperty("t", clip(text, 32));
		if (!total) c.addProperty("total", false);
		return c;
	}

	private void mmocore(JsonObject o, Map<String, String> got, Ids known, Settings st, List<String> stats, Map<Integer, String> skillIds) {
		putNumber(o, "level", number(got, mm("level")));
		putNumber(o, "exp", number(got, mm("experience")));
		putNumber(o, "next", number(got, mm("next_level")));
		putNumber(o, "pct", number(got, mm("level_percent")));

		String classId = value(got, mm("class_id"));
		if (classId != null) {
			JsonObject c = new JsonObject();
			String id = classId.toLowerCase(Locale.ROOT);
			c.addProperty("id", clip(id, 48));
			String raw = got.get(mm("class"));
			String name = value(got, mm("class"));
			if (name != null) c.addProperty("name", clip(name, 48));
			String colour = raw == null ? null : firstColour(raw);
			if (colour != null) c.addProperty("color", colour);
			PlayerClass pc = known.classes().get(id.replace('-', '_'));
			if (pc != null && pc.icon() != null) c.addProperty("icon", pc.icon());
			if (pc != null && pc.max() != null) c.addProperty("max", pc.max());
			o.add("class", c);
		}
		String mana = value(got, mm("mana_name"));
		if (mana != null) o.addProperty("mana_name", clip(mana, 32));

		Map<String, Number> statValues = new LinkedHashMap<>();
		for (String s : stats) {
			Number n = number(got, mm("stat_" + s));
			if (n == null) n = number(got, "%mythiclib_stat_" + s + "%");
			if (n != null) statValues.put(s, n);
		}
		JsonObject res = new JsonObject();
		for (String[] r : RESOURCES) putNumber(res, r[0], statValues.get(r[1]));
		if (res.size() != 0) o.add("res", res);

		JsonObject points = new JsonObject();
		for (String[] p : POINTS) putNumber(points, p[0], number(got, mm(p[1])));
		if (points.size() != 0) o.add("points", points);

		JsonArray attrs = new JsonArray();
		for (Attribute a : known.attributes()) {
			Number v = number(got, mm("attribute_" + a.id()));
			if (v == null) continue;
			JsonObject x = new JsonObject();
			x.addProperty("id", a.id());
			x.addProperty("name", a.name());
			x.addProperty("v", v);
			putNumber(x, "spent", number(got, mm("attribute_points_spent_" + a.id())));
			if (a.max() != null) x.addProperty("max", a.max());
			attrs.add(x);
		}
		if (!attrs.isEmpty()) o.add("attrs", attrs);

		JsonArray profs = new JsonArray();
		for (Profession p : known.professions()) {
			Number level = number(got, mm("profession_" + p.id()));
			if (level == null) continue;
			JsonObject x = new JsonObject();
			x.addProperty("id", p.id());
			x.addProperty("name", p.name());
			x.addProperty("level", level);
			putNumber(x, "pct", number(got, mm("profession_percent_" + p.id())));
			putNumber(x, "exp", number(got, mm("profession_experience_" + p.id())));
			putNumber(x, "next", number(got, mm("profession_next_level_" + p.id())));
			profs.add(x);
		}
		if (!profs.isEmpty()) o.add("profs", profs);

		JsonObject statsOut = new JsonObject();
		for (String s : st.stats()) {
			Number n = statValues.get(s);
			if (n != null) statsOut.addProperty(s, n);
		}
		if (statsOut.size() != 0) o.add("stats", statsOut);

		JsonArray skills = new JsonArray();
		for (Map.Entry<Integer, String> e : skillIds.entrySet()) {
			if (skills.size() >= MAX_SKILLS) break;
			JsonObject x = new JsonObject();
			x.addProperty("slot", e.getKey());
			x.addProperty("id", clip(e.getValue(), 48));
			x.addProperty("name", clip(value(got, mm("bound_" + e.getKey())), 48));
			putNumber(x, "level", number(got, mm("skill_level_" + e.getValue())));
			skills.add(x);
		}
		if (!skills.isEmpty()) o.add("skills", skills);

		String guild = value(got, mm("guild_name"));
		if (guild != null) {
			JsonObject g = new JsonObject();
			g.addProperty("name", clip(guild, 48));
			String tag = value(got, mm("guild_tag"));
			if (tag != null) g.addProperty("tag", clip(tag, 16));
			o.add("guild", g);
		}

		JsonArray party = new JsonArray();
		for (int n = 1; n <= MAX_PARTY; n++) {
			String member = value(got, mm("party_member_" + n));
			if (member == null) break;
			party.add(clip(member, 32));
		}
		if (!party.isEmpty()) o.add("party", party);

		String quest = value(got, mm("quest"));
		if (quest != null) {
			JsonObject q = new JsonObject();
			q.addProperty("name", clip(quest, 64));
			String progress = value(got, mm("quest_progress"));
			if (progress != null) q.addProperty("progress", clip(progress, 64));
			String objective = value(got, mm("quest_objective"));
			if (objective != null) q.addProperty("objective", clip(objective, 120));
			o.add("quest", q);
		}
	}

	/* ---------- PlaceholderAPI ---------- */

	// Fills got with each placeholder's text: one call with them all, separated by a character no placeholder
	// returns; if one did after all (the pieces don't add up), one call each.
	private void resolve(Player player, Set<String> ask, Map<String, String> got) throws Exception {
		if (ask.isEmpty()) return;
		List<String> list = new ArrayList<>(ask);
		String joined = (String) setPlaceholders.invoke(null, player, String.join(SEP, list));
		String[] parts = joined == null ? new String[0] : joined.split(SEP, -1);
		if (parts.length == list.size()) {
			for (int i = 0; i < parts.length; i++) got.put(list.get(i), parts[i]);
			return;
		}
		for (String p : list) got.put(p, (String) setPlaceholders.invoke(null, player, p));
	}

	private static String mm(String identifier) {
		return "%mmocore_" + identifier + "%";
	}

	// A placeholder's text without colours, or null when it didn't resolve (PlaceholderAPI hands the placeholder
	// back), is empty, or says "None".
	private static String value(Map<String, String> got, String placeholder) {
		String raw = got.get(placeholder);
		if (raw == null || raw.equals(placeholder) || PLACEHOLDER.matcher(raw).find()) return null;
		String text = strip(raw).trim();
		return text.isEmpty() || text.equalsIgnoreCase("none") ? null : text;
	}

	// The first number in a placeholder's text: "1,234.5" and "1.234,5"-style decimal commas both read right (a comma
	// followed by exactly three digits separates thousands; any other comma is a decimal point).
	private static Number number(Map<String, String> got, String placeholder) {
		return number(got, placeholder, false);
	}

	// Money also reads a short form's suffix ("1.2k", "3M"); other numbers don't, so "12m" of something stays 12.
	private static Number money(Map<String, String> got, String placeholder) {
		return number(got, placeholder, true);
	}

	private static Number number(Map<String, String> got, String placeholder, boolean suffixes) {
		String text = value(got, placeholder);
		if (text == null) return null;
		Matcher m = NUMBER.matcher(text);
		if (!m.find()) return null;
		String raw = m.group();
		// "1.000.000": dots between groups of three, and no comma, are thousands too (a German or Dutch server)
		if (raw.indexOf(',') < 0 && raw.matches("-?\\d{1,3}(\\.\\d{3}){2,}")) raw = raw.replace(".", "");
		String s = THOUSANDS.matcher(raw).replaceAll("$1").replace(',', '.');
		int dot = s.indexOf('.');
		if (dot >= 0) {
			int second = s.indexOf('.', dot + 1);
			if (second >= 0) s = s.substring(0, second);
		}
		while (s.endsWith(".")) s = s.substring(0, s.length() - 1);
		// "1.2k", "3M", "4.5B": a short form's suffix right after the number (a letter on its own, so "12 minutes"
		// or "5 mana" stay as they are)
		double scale = 1;
		int end = m.end();
		if (suffixes && end < text.length() && (end + 1 >= text.length() || !Character.isLetter(text.charAt(end + 1)))) {
			switch (Character.toLowerCase(text.charAt(end))) {
				case 'k' -> scale = 1e3;
				case 'm' -> scale = 1e6;
				case 'b' -> scale = 1e9;
				case 't' -> scale = 1e12;
				default -> { }
			}
		}
		try {
			double d = Double.parseDouble(s) * scale;
			if (!Double.isFinite(d)) return null;
			if (d == Math.rint(d) && Math.abs(d) < 1e15) return (long) d;
			return d;
		} catch (NumberFormatException e) {
			return null;
		}
	}

	private static void putNumber(JsonObject o, String key, Number n) {
		if (n != null) o.addProperty(key, n);
	}

	static String strip(String s) {
		return COLOUR.matcher(s).replaceAll("");
	}

	// The first colour in formatted text, as #rrggbb.
	static String firstColour(String s) {
		Matcher m = COLOUR.matcher(s);
		while (m.find()) {
			String c = m.group();
			if (c.length() >= 14 && (c.charAt(1) == 'x' || c.charAt(1) == 'X')) {
				StringBuilder hex = new StringBuilder("#");
				for (int i = 3; i < c.length(); i += 2) hex.append(c.charAt(i));
				return hex.toString().toLowerCase(Locale.ROOT);
			}
			if (c.startsWith("&#")) return "#" + c.substring(2).toLowerCase(Locale.ROOT);
			if (c.startsWith("<#")) return "#" + c.substring(2, 8).toLowerCase(Locale.ROOT);
			int legacy = Character.digit(Character.toLowerCase(c.charAt(1)), 16);
			if (legacy >= 0) return "#" + LEGACY[legacy];
			// a format code (bold, reset…): keep looking
		}
		return null;
	}

	/* ---------- settings and MMOCore's files ---------- */

	// mcstats-rpg.properties, made with its defaults the first time PlaceholderAPI is found, and read again when
	// it's saved.
	private Settings settings() {
		long now = System.currentTimeMillis();
		if (settings != null && now - settingsCheckedAt < SETTINGS_CHECK_MS) return settings;
		settingsCheckedAt = now;
		try {
			if (!Files.exists(settingsFile)) {
				Files.createDirectories(settingsFile.getParent());
				StringBuilder text = new StringBuilder(TEMPLATE);
				for (int i = 1; i <= MAX_EXTRAS; i++) text.append("extra_").append(i).append("=\n");
				text.append("\n");
				for (int i = 1; i <= MAX_MONEY; i++) text.append("money_").append(i).append("=\n");
				Files.writeString(settingsFile, text, StandardCharsets.UTF_8);
				Shell.LOG.info("PlaceholderAPI is installed: players' RPG stats go to the dashboard. Created {} to choose what's shown",
						settingsFile);
			}
			long modified = Files.getLastModifiedTime(settingsFile).toMillis();
			if (settings != null && modified == settingsModified) return settings;
			settingsModified = modified;
			settings = load(settingsFile);
		} catch (IOException e) {
			note("settings", "Couldn't read " + settingsFile + ": " + e.getMessage());
			if (settings == null) settings = new Settings(true, "", DEFAULT_STATS, 8, List.of(), true, List.of(), "wysterncollections", List.of(), true, true, true, true);
		}
		return settings;
	}

	private static Settings load(Path file) throws IOException {
		String text = Files.readString(file, StandardCharsets.UTF_8);
		if (text.startsWith("﻿")) text = text.substring(1);
		Properties p = new Properties();
		p.load(new StringReader(text));
		List<String> stats = new ArrayList<>();
		for (String s : p.getProperty("stats", "").split(",")) {
			String id = s.trim().toLowerCase(Locale.ROOT).replace('-', '_');
			if (STAT_ID.matcher(id).matches() && !stats.contains(id) && stats.size() < MAX_STATS) stats.add(id);
		}
		if (stats.isEmpty()) stats = DEFAULT_STATS;
		int slots = 8;
		try {
			slots = Math.max(0, Math.min(MAX_SKILLS, Integer.parseInt(p.getProperty("skill_slots", "8").trim())));
		} catch (NumberFormatException ignored) {
		}
		List<String[]> extras = new ArrayList<>();
		for (int i = 1; i <= MAX_EXTRAS; i++) {
			String line = p.getProperty("extra_" + i, "").trim();
			int bar = line.indexOf('|');
			if (bar <= 0) continue;
			String label = clip(strip(line.substring(0, bar)).trim(), 40);
			String placeholder = line.substring(bar + 1).trim();
			if (label.isEmpty() || placeholder.isEmpty() || placeholder.contains(SEP)) continue;
			extras.add(new String[] { label, placeholder });
		}
		// money: on unless it says off (a file from before 2.9.0 has no such line, and gets the automatic money)
		List<String[]> currencies = new ArrayList<>();
		for (int i = 1; i <= MAX_MONEY; i++) {
			String[] parts = p.getProperty("money_" + i, "").trim().split("\\|");
			if (parts.length < 2) continue;
			String label = clip(strip(parts[0]).trim(), 32);
			String placeholder = parts[1].trim();
			String flag = parts.length > 2 ? parts[2].trim().toLowerCase(Locale.ROOT) : "";
			if (label.isEmpty() || placeholder.isEmpty() || placeholder.contains(SEP)) continue;
			currencies.add(new String[] { label, placeholder, flag });
		}
		// collections: each collections_<category> line, in the order they're written (Properties forgets the order, so
		// the file's own lines are read for it)
		String prefix = p.getProperty("collections_prefix", "wysterncollections").trim().toLowerCase(Locale.ROOT);
		if (!COLLECTION_ID.matcher(prefix).matches()) prefix = "wysterncollections";
		List<Map.Entry<String, List<String>>> collections = new ArrayList<>();
		int count = 0;
		for (String line : text.split("\\R")) {
			String t = line.trim();
			if (!t.startsWith("collections_") || t.startsWith("collections_prefix")) continue;
			int eq = t.indexOf('=');
			if (eq < 0) continue;
			String cat = t.substring("collections_".length(), eq).trim().toLowerCase(Locale.ROOT);
			if (!COLLECTION_ID.matcher(cat).matches() || collections.size() >= MAX_COLLECTION_CATEGORIES) continue;
			List<String> ids = new ArrayList<>();
			for (String raw : p.getProperty("collections_" + cat, "").split(",")) {
				String id = raw.trim().toLowerCase(Locale.ROOT);
				if (COLLECTION_ID.matcher(id).matches() && !ids.contains(id) && count < MAX_COLLECTIONS) {
					ids.add(id);
					count++;
				}
			}
			if (!ids.isEmpty() && collections.stream().noneMatch((e) -> e.getKey().equals(cat))) collections.add(Map.entry(cat, List.copyOf(ids)));
		}
		return new Settings(!p.getProperty("enabled", "true").trim().equalsIgnoreCase("false"),
				p.getProperty("mmocore_folder", "").trim(), List.copyOf(stats), slots, List.copyOf(extras),
				!p.getProperty("money", "auto").trim().equalsIgnoreCase("off"), List.copyOf(currencies), prefix, List.copyOf(collections),
				// wysternkills: on unless it says off (a file from before 2.10.0 has no such line)
				!p.getProperty("wysternkills", "auto").trim().equalsIgnoreCase("off"),
				// wysternfishing: the same (from 2.11.0)
				!p.getProperty("wysternfishing", "auto").trim().equalsIgnoreCase("off"),
				// wysternclasses: the same (from 2.12.0)
				!p.getProperty("wysternclasses", "auto").trim().equalsIgnoreCase("off"),
				// bolt: the same (from 2.40.0)
				!p.getProperty("bolt", "auto").trim().equalsIgnoreCase("off"));
	}

	// Which attributes, professions and classes MMOCore has, from its files: attributes.yml's top-level keys,
	// professions/<id>.yml and classes/<id>.yml (ids as MMOCore makes them: lower case, "_" as "-").
	private Ids ids(Settings st) {
		long now = System.currentTimeMillis();
		String folderSetting = st.mmocoreFolder();
		if (ids != null && folderSetting.equals(idsFolder) && now - idsAt < IDS_MS) return ids;
		idsAt = now;
		idsFolder = folderSetting;
		Path folder = folderSetting.isEmpty() ? pluginsFolder.resolve("MMOCore") : Path.of(folderSetting);

		List<Attribute> attributes = new ArrayList<>();
		File attributesFile = folder.resolve("attributes.yml").toFile();
		if (attributesFile.isFile()) {
			YamlConfiguration yaml = YamlConfiguration.loadConfiguration(attributesFile);
			for (String key : yaml.getKeys(false)) {
				if (attributes.size() >= MAX_ATTRS) break;
				ConfigurationSection section = yaml.getConfigurationSection(key);
				if (section == null) continue;
				String id = key.toLowerCase(Locale.ROOT).replace('_', '-');
				String name = clip(strip(section.getString("name", key)).trim(), 48);
				Integer max = section.isInt("max-points") ? section.getInt("max-points") : null;
				attributes.add(new Attribute(id, name, max));
			}
		}

		List<Profession> professions = new ArrayList<>();
		for (File f : ymlFiles(folder.resolve("professions"))) {
			if (professions.size() >= MAX_PROFS) break;
			String id = stem(f).toLowerCase(Locale.ROOT).replace('_', '-');
			YamlConfiguration yaml = YamlConfiguration.loadConfiguration(f);
			professions.add(new Profession(id, clip(strip(yaml.getString("name", id)).trim(), 48)));
		}

		Map<String, PlayerClass> classes = new HashMap<>();
		for (File f : ymlFiles(folder.resolve("classes"))) {
			YamlConfiguration yaml = YamlConfiguration.loadConfiguration(f);
			String icon = yaml.getString("display.item");
			if (icon != null) {
				icon = icon.trim().toLowerCase(Locale.ROOT);
				if (icon.startsWith("minecraft:")) icon = icon.substring(10);
				int colon = icon.indexOf(':');
				if (colon >= 0) icon = icon.substring(0, colon);
				if (!ITEM_ID.matcher(icon).matches()) icon = null;
			}
			Integer max = yaml.isInt("max-level") ? yaml.getInt("max-level") : null;
			classes.put(stem(f).toLowerCase(Locale.ROOT).replace('-', '_'), new PlayerClass(icon, max));
		}
		if (attributes.isEmpty() && professions.isEmpty() && classes.isEmpty()) {
			note("ids " + folder, "MMOCore is on, but no attributes, professions or classes were found in " + folder
					+ " (set mmocore_folder in " + settingsFile.getFileName() + " if they're elsewhere)");
		}
		ids = new Ids(List.copyOf(attributes), List.copyOf(professions), Map.copyOf(classes));
		return ids;
	}

	private static List<File> ymlFiles(Path folder) {
		File[] files = folder.toFile().listFiles((dir, name) -> name.toLowerCase(Locale.ROOT).endsWith(".yml"));
		if (files == null) return List.of();
		Arrays.sort(files);
		return List.of(files);
	}

	private static String stem(File f) {
		String name = f.getName();
		return name.substring(0, name.length() - 4);
	}

	private static String clip(String s, int max) {
		return s == null ? "" : s.length() > max ? s.substring(0, max) : s;
	}

	private void note(String key, String message) {
		if (said.size() < 100 && said.add(key)) Shell.LOG.info(message);
	}
}
