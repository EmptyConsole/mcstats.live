package dev.mcserverstats.chatlog;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

// LuckPerms groups (2.9.0), for the dashboard: each online player's primary group, and the server's groups (their
// display name, weight and the colour of their prefix), sent with the list of who's online. The dashboard can then
// colour names by group and use the groups as teams.
//
// Read through LuckPerms' API by reflection, so nothing here needs LuckPerms to build or run: without it (or before
// it has loaded) there are simply no groups. The same on Fabric, Paper and Forge, since the API is the same.
//
// From 2.28.0 also, for the Moderation page (rewind/Rewinds.java): every group a flagged player was put in, and what each
// group may do.
public final class Groups {
	private static final long CATALOG_MS = 60_000;
	private static final Pattern COLOUR = Pattern.compile("(?i)§x(§[0-9a-f]){6}|&#[0-9a-f]{6}|<#[0-9a-f]{6}>|[§&][0-9a-f]|<(black|dark_blue|dark_green|dark_aqua|dark_red|dark_purple|gold|gray|grey|dark_gray|dark_grey|blue|green|aqua|red|light_purple|yellow|white)>");
	private static final String[] LEGACY = { "000000", "0000aa", "00aa00", "00aaaa", "aa0000", "aa00aa", "ffaa00", "aaaaaa",
			"555555", "5555ff", "55ff55", "55ffff", "ff5555", "ff55ff", "ffff55", "ffffff" };
	private static final Map<String, Integer> NAMED = Map.ofEntries(Map.entry("black", 0), Map.entry("dark_blue", 1),
			Map.entry("dark_green", 2), Map.entry("dark_aqua", 3), Map.entry("dark_red", 4), Map.entry("dark_purple", 5),
			Map.entry("gold", 6), Map.entry("gray", 7), Map.entry("grey", 7), Map.entry("dark_gray", 8), Map.entry("dark_grey", 8),
			Map.entry("blue", 9), Map.entry("green", 10), Map.entry("aqua", 11), Map.entry("red", 12), Map.entry("light_purple", 13),
			Map.entry("yellow", 14), Map.entry("white", 15));

	private static boolean missing; // LuckPerms isn't there: stop looking until a restart
	private static volatile Object api; // set last, once every method below is
	private static Method getUserManager, getUser, getPrimaryGroup, getGroupManager, getLoadedGroups, groupName, groupDisplayName,
			groupWeight, groupCachedData, cachedMeta, metaPrefix;
	// for permissions (2.28.0); all null if this LuckPerms doesn't have them
	private static Method getNodes, queryOptions, inheritedGroups, nodeValue, nodeExpired, nodeContexts, contextSet, contextKey, contextValue,
			inheritedName, permission;
	private static Object permissionType, inheritanceType;
	private static JsonArray catalog;
	private static long catalogAt;

	private Groups() {
	}

	// The player's primary group's name (lower case), or null.
	static String primary(UUID player) {
		if (!ready()) return null;
		try {
			Object users = getUserManager.invoke(api);
			Object user = getUser.invoke(users, player);
			if (user == null) return null;
			String g = (String) getPrimaryGroup.invoke(user);
			return g == null || g.isBlank() ? null : g.toLowerCase(Locale.ROOT);
		} catch (ReflectiveOperationException | RuntimeException e) {
			return null;
		}
	}

	// The groups a player was put in and that count for them now, their primary one first; empty without LuckPerms. Groups that
	// come only through another group aren't among them.
	public static List<String> of(UUID player) {
		List<String> out = new ArrayList<>();
		String primary = primary(player);
		if (primary == null) return out;
		out.add(primary);
		if (getNodes == null) return out;
		try {
			Object user = getUser.invoke(getUserManager.invoke(api), player);
			if (user == null) return out;
			Set<String> counting = new HashSet<>();
			for (Object g : (Collection<?>) inheritedGroups.invoke(user, queryOptions.invoke(user))) counting.add(((String) groupName.invoke(g)).toLowerCase(Locale.ROOT));
			for (String name : parents(user)) if (counting.contains(name) && !out.contains(name) && out.size() < 12) out.add(name);
		} catch (ReflectiveOperationException | RuntimeException e) {
			ChatLogMod.LOG.debug("Couldn't read a player's LuckPerms groups", e);
		}
		return out;
	}

	private static Set<String> parents(Object holder) throws ReflectiveOperationException {
		Set<String> out = new TreeSet<>();
		for (Object node : (Collection<?>) getNodes.invoke(holder, inheritanceType)) {
			if ((Boolean) nodeValue.invoke(node) && !(Boolean) nodeExpired.invoke(node)) out.add(((String) inheritedName.invoke(node)).toLowerCase(Locale.ROOT));
		}
		return out;
	}

	private static final int MAX_PERMS = 500; // of one group
	private static final int MAX_CHARS = 150_000; // of all of them together, so it's never too big to be taken

	// What each group may do: [{ id, parents?, perms: [{ p, no?, in? }], more? }], its own permissions only, in order, so the
	// same permissions always read the same. no: denied; in: where it counts ("world=nether"); more: how many were left out.
	// Null without LuckPerms, or before it has been found (by the calls above, on the server's thread). Any thread:
	// LuckPerms' API may be read from all of them.
	public static JsonArray permissions() {
		if (api == null || getNodes == null) return null;
		try {
			JsonArray out = new JsonArray();
			int chars = 0;
			List<Object> groups = new ArrayList<>((Collection<?>) getLoadedGroups.invoke(getGroupManager.invoke(api)));
			List<String> names = new ArrayList<>();
			for (Object g : groups) names.add((String) groupName.invoke(g));
			for (String name : new TreeSet<>(names)) {
				if (out.size() >= 64) break;
				Object g = groups.get(names.indexOf(name));
				JsonObject o = new JsonObject();
				o.addProperty("id", name.toLowerCase(Locale.ROOT));
				JsonArray parents = new JsonArray();
				for (String p : parents(g)) parents.add(p);
				if (!parents.isEmpty()) o.add("parents", parents);
				TreeSet<String> lines = new TreeSet<>(); // permission, tab, where it counts, tab, whether it's denied
				for (Object node : (Collection<?>) getNodes.invoke(g, permissionType)) {
					if ((Boolean) nodeExpired.invoke(node)) continue;
					TreeSet<String> where = new TreeSet<>();
					for (Object c : (Collection<?>) contextSet.invoke(nodeContexts.invoke(node))) where.add(contextKey.invoke(c) + "=" + contextValue.invoke(c));
					lines.add(clip((String) permission.invoke(node), 200).replace('\t', ' ') + "\t" + clip(String.join(", ", where), 120).replace('\t', ' ')
							+ "\t" + ((Boolean) nodeValue.invoke(node) ? "" : "no"));
				}
				JsonArray perms = new JsonArray();
				for (String line : lines) {
					if (perms.size() >= MAX_PERMS || chars >= MAX_CHARS) break;
					String[] part = line.split("\t", -1);
					JsonObject one = new JsonObject();
					one.addProperty("p", part[0]);
					if (!part[2].isEmpty()) one.addProperty("no", true);
					if (!part[1].isEmpty()) one.addProperty("in", part[1]);
					perms.add(one);
					chars += line.length() + 24;
				}
				o.add("perms", perms);
				if (lines.size() > perms.size()) o.addProperty("more", lines.size() - perms.size());
				out.add(o);
			}
			return out;
		} catch (ReflectiveOperationException | RuntimeException e) {
			ChatLogMod.LOG.debug("Couldn't read what LuckPerms' groups may do", e);
			return null;
		}
	}

	// [{ id, name?, weight?, color? }]: the server's groups, read again at most once a minute; null without LuckPerms.
	static JsonArray catalog() {
		if (!ready()) return null;
		long now = System.currentTimeMillis();
		if (catalog != null && now - catalogAt < CATALOG_MS) return catalog;
		JsonArray out = new JsonArray();
		try {
			Collection<?> groups = (Collection<?>) getLoadedGroups.invoke(getGroupManager.invoke(api));
			for (Object g : groups) {
				if (out.size() >= 64) break;
				JsonObject o = new JsonObject();
				o.addProperty("id", ((String) groupName.invoke(g)).toLowerCase(Locale.ROOT));
				String display = (String) groupDisplayName.invoke(g);
				if (display != null && !display.isBlank()) o.addProperty("name", clip(strip(display), 32));
				OptionalInt weight = (OptionalInt) groupWeight.invoke(g);
				if (weight.isPresent()) o.addProperty("weight", weight.getAsInt());
				String prefix = (String) metaPrefix.invoke(cachedMeta.invoke(groupCachedData.invoke(g)));
				String colour = prefix == null ? null : colour(prefix);
				if (colour != null) o.addProperty("color", colour);
				if (prefix != null && !strip(prefix).isBlank()) o.addProperty("prefix", clip(strip(prefix), 24));
				out.add(o);
			}
		} catch (ReflectiveOperationException | RuntimeException e) {
			ChatLogMod.LOG.debug("Couldn't read LuckPerms' groups", e);
		}
		catalog = out;
		catalogAt = now;
		return out;
	}

	// LuckPerms' API, found once it has loaded (its provider throws until then).
	private static boolean ready() {
		if (missing) return false;
		if (api != null) return true;
		try {
			// the mod's own class loader sees LuckPerms on Fabric and Paper (a soft dependency there); Forge keeps each mod
			// apart, so there the thread's loader is asked too
			ClassLoader loader = Groups.class.getClassLoader();
			Class<?> provider;
			try {
				provider = Class.forName("net.luckperms.api.LuckPermsProvider", true, loader);
			} catch (ClassNotFoundException e) {
				loader = Thread.currentThread().getContextClassLoader();
				provider = Class.forName("net.luckperms.api.LuckPermsProvider", true, loader);
			}
			Object lp = provider.getMethod("get").invoke(null);
			Class<?> luckPerms = Class.forName("net.luckperms.api.LuckPerms", true, loader);
			Class<?> userManager = Class.forName("net.luckperms.api.model.user.UserManager", true, loader);
			Class<?> user = Class.forName("net.luckperms.api.model.user.User", true, loader);
			Class<?> groupManager = Class.forName("net.luckperms.api.model.group.GroupManager", true, loader);
			Class<?> group = Class.forName("net.luckperms.api.model.group.Group", true, loader);
			Class<?> holder = Class.forName("net.luckperms.api.model.PermissionHolder", true, loader);
			Class<?> cached = Class.forName("net.luckperms.api.cacheddata.CachedDataManager", true, loader);
			Class<?> meta = Class.forName("net.luckperms.api.cacheddata.CachedMetaData", true, loader);
			getUserManager = luckPerms.getMethod("getUserManager");
			getUser = userManager.getMethod("getUser", UUID.class);
			getPrimaryGroup = user.getMethod("getPrimaryGroup");
			getGroupManager = luckPerms.getMethod("getGroupManager");
			getLoadedGroups = groupManager.getMethod("getLoadedGroups");
			groupName = group.getMethod("getName");
			groupDisplayName = group.getMethod("getDisplayName");
			groupWeight = group.getMethod("getWeight");
			groupCachedData = holder.getMethod("getCachedData");
			cachedMeta = cached.getMethod("getMetaData");
			metaPrefix = meta.getMethod("getPrefix");
			findPermissions(holder, loader);
			api = lp;
			ChatLogMod.LOG.info("LuckPerms is installed: players' groups go to the dashboard");
			return true;
		} catch (ClassNotFoundException | NoClassDefFoundError e) {
			missing = true;
			return false;
		} catch (ReflectiveOperationException | RuntimeException e) {
			return false; // LuckPerms hasn't finished loading: try again next time
		}
	}

	// The rest of the API, for permissions. An old LuckPerms without some of it still has its groups shown.
	private static void findPermissions(Class<?> holder, ClassLoader loader) {
		try {
			Class<?> type = Class.forName("net.luckperms.api.node.NodeType", true, loader);
			Class<?> node = Class.forName("net.luckperms.api.node.Node", true, loader);
			Class<?> context = Class.forName("net.luckperms.api.context.Context", true, loader);
			permissionType = type.getField("PERMISSION").get(null);
			inheritanceType = type.getField("INHERITANCE").get(null);
			queryOptions = holder.getMethod("getQueryOptions");
			inheritedGroups = holder.getMethod("getInheritedGroups", Class.forName("net.luckperms.api.query.QueryOptions", true, loader));
			nodeValue = node.getMethod("getValue");
			nodeExpired = node.getMethod("hasExpired");
			nodeContexts = node.getMethod("getContexts");
			contextSet = Class.forName("net.luckperms.api.context.ContextSet", true, loader).getMethod("toSet");
			contextKey = context.getMethod("getKey");
			contextValue = context.getMethod("getValue");
			inheritedName = Class.forName("net.luckperms.api.node.types.InheritanceNode", true, loader).getMethod("getGroupName");
			permission = Class.forName("net.luckperms.api.node.types.PermissionNode", true, loader).getMethod("getPermission");
			getNodes = holder.getMethod("getNodes", type); // (last: it says the rest are there)
		} catch (ReflectiveOperationException | LinkageError | RuntimeException e) {
			ChatLogMod.LOG.debug("This LuckPerms doesn't say what its groups may do", e);
		}
	}

	// The first colour in a prefix, as #rrggbb: "§c[Admin] ", "&#ff8800VIP", "<gold>[Mod]" all have one.
	static String colour(String s) {
		Matcher m = COLOUR.matcher(s);
		if (!m.find()) return null;
		String c = m.group();
		if (c.length() >= 14 && (c.charAt(1) == 'x' || c.charAt(1) == 'X')) {
			StringBuilder hex = new StringBuilder("#");
			for (int i = 3; i < c.length(); i += 2) hex.append(c.charAt(i));
			return hex.toString().toLowerCase(Locale.ROOT);
		}
		if (c.startsWith("&#")) return "#" + c.substring(2).toLowerCase(Locale.ROOT);
		if (c.startsWith("<#")) return "#" + c.substring(2, 8).toLowerCase(Locale.ROOT);
		if (c.startsWith("<")) return "#" + LEGACY[NAMED.get(c.substring(1, c.length() - 1).toLowerCase(Locale.ROOT))];
		return "#" + LEGACY[Character.digit(Character.toLowerCase(c.charAt(1)), 16)];
	}

	private static String strip(String s) {
		return s.replaceAll("(?i)§x(§[0-9a-f]){6}|&#[0-9a-f]{6}|<[^>]{1,24}>|[§&][0-9a-fk-or]", "").trim();
	}

	private static String clip(String s, int max) {
		return s.length() > max ? s.substring(0, max) : s;
	}

}
