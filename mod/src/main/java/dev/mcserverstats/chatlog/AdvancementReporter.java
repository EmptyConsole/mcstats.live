package dev.mcserverstats.chatlog;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import net.minecraft.advancements.Advancement;
//#if MC >= 1.20.2
import net.minecraft.advancements.AdvancementHolder;
//#endif
import net.minecraft.advancements.AdvancementProgress;
import net.minecraft.advancements.CriterionProgress;
import net.minecraft.advancements.DisplayInfo;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.PlayerAdvancements;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.item.ItemStack;
//#if MC >= 26.1
import net.minecraft.world.item.ItemStackTemplate;
//#endif

// Advancements, for the tree on each player's dashboard page.
//
// The tree itself (every advancement the advancements screen can show: its title, description,
// icon, frame, parent and where the game places it on the screen) is sent when the server starts
// and again after a data pack reload, so advancements added by data packs are included.
//
// Each online player's progress (which they have and when they got each, and for the ones they're
// partway through, which criteria are done) is checked every fifteen seconds or so on the server thread, a
// player at a time (Rounds), and sent only when it changed, at most twice a minute per player.
final class AdvancementReporter {
	private static final int CHECK_TICKS = 15 * 20;
	// The server thread's time this may take, averaged over the ticks: half a percent of a tick.
	private static final long BUDGET_NANOS = 250_000L;
	// How long a player who left is remembered, so coming straight back doesn't send the same report again.
	private static final long FORGET_MS = 10 * 60_000;
	private static final long MIN_GAP_MS = 30_000;
	private static final int MAX_CRITERIA = 120;

	private final Uploader uploader;
	private final Map<UUID, Seen> seen = new HashMap<>();
	private final Rounds rounds = new Rounds(CHECK_TICKS, BUDGET_NANOS);
	// The advancements the screen can show, found once for each time the data packs are loaded (shownOf: the
	// server's advancements they came from, a new object after every reload).
	private List<AdvancementHolder> shown;
	private Object shownOf;

	// What's remembered of a player between looks.
	private static final class Seen {
		JsonObject sent;
		long sentAt;
		long onAt;
	}

	AdvancementReporter(Uploader uploader) {
		this.uploader = uploader;
	}

	// The whole tree, as { ts, list: [{ id, parent?, title, desc, icon: { id, model?, glint? },
	// frame (task, goal or challenge), x, y, hidden?, bg? (a tab's background texture), of }] }.
	// x and y are the game's own layout: columns and rows, as the advancements screen draws them.
	void sendTree(MinecraftServer server) {
		try {
			JsonArray list = new JsonArray();
			for (AdvancementHolder holder : server.getAdvancements().getAllAdvancements()) {
				Advancement a = value(holder);
				DisplayInfo d = display(a);
				if (d == null) continue; // recipe unlocks and other advancements the screen never shows
				JsonObject o = new JsonObject();
				o.addProperty("id", short_(id(holder)));
				String parent = parent(a);
				if (parent != null) o.addProperty("parent", short_(parent));
				//#if MC >= 26.3
				//$$ // 26.3: DisplayInfo is a record, and where it sits on the screen is kept on the tree's node
				//$$ o.addProperty("title", clip(d.title().getString(), 80));
				//$$ o.addProperty("desc", clip(d.description().getString(), 300));
				//$$ o.add("icon", icon(d.icon()));
				//$$ o.addProperty("frame", d.type().getSerializedName());
				//$$ net.minecraft.advancements.AdvancementNode node = server.getAdvancements().tree().get(holder);
				//$$ o.addProperty("x", node == null ? 0 : node.x());
				//$$ o.addProperty("y", node == null ? 0 : node.y());
				//$$ if (d.hidden()) o.addProperty("hidden", true);
				//$$ d.background().ifPresent(bg -> o.addProperty("bg", short_(bg.id().toString())));
				//#else
				o.addProperty("title", clip(d.getTitle().getString(), 80));
				o.addProperty("desc", clip(d.getDescription().getString(), 300));
				o.add("icon", icon(d.getIcon()));
				//#if MC >= 1.20.3
				o.addProperty("frame", d.getType().getSerializedName());
				//#else
				//$$ o.addProperty("frame", d.getFrame().getName());
				//#endif
				o.addProperty("x", d.getX());
				o.addProperty("y", d.getY());
				if (d.isHidden()) o.addProperty("hidden", true);
				//#if MC >= 1.21.5
				d.getBackground().ifPresent(bg -> o.addProperty("bg", short_(bg.id().toString())));
				//#elseif MC >= 1.20.3
				//$$ d.getBackground().ifPresent(bg -> o.addProperty("bg", short_(bg.toString())));
				//#else
				//$$ if (d.getBackground() != null) o.addProperty("bg", short_(d.getBackground().toString()));
				//#endif
				//#endif
				o.addProperty("of", requirements(a));
				list.add(o);
			}
			JsonObject tree = new JsonObject();
			tree.addProperty("ts", System.currentTimeMillis());
			tree.add("list", list);
			uploader.setAdvancementTree(tree);
			for (Seen s : seen.values()) s.sent = null; // a reload can change what counts; report everyone again
		} catch (RuntimeException e) {
			ChatLogMod.LOG.warn("Couldn't read the advancement tree", e);
		}
	}

	// Called at the end of every server tick.
	void tick(MinecraftServer server) {
		rounds.tick(server, player -> check(server, player), this::forgetLeavers);
	}

	private void forgetLeavers(java.util.Set<UUID> online) {
		long now = System.currentTimeMillis();
		seen.entrySet().removeIf(e -> {
			if (online.contains(e.getKey())) e.getValue().onAt = now;
			return now - e.getValue().onAt > FORGET_MS;
		});
	}

	private void check(MinecraftServer server, ServerPlayer player) {
		UUID id = player.getUUID();
		long now = System.currentTimeMillis();
		Seen s = seen.computeIfAbsent(id, u -> new Seen());
		s.onAt = now;
		if (now - s.sentAt < MIN_GAP_MS) return;
		if (shown == null || shownOf != server.getAdvancements()) {
			shown = server.getAdvancements().getAllAdvancements().stream()
					.filter(h -> display(value(h)) != null).toList();
			shownOf = server.getAdvancements();
		}
		JsonObject report;
		try {
			report = report(player, shown);
		} catch (RuntimeException e) {
			ChatLogMod.LOG.debug("Couldn't read {}'s advancements", player.getScoreboardName(), e);
			return;
		}
		if (report.equals(s.sent)) return;
		s.sent = report;
		s.sentAt = now;
		JsonObject out = new JsonObject();
		out.add("done", report.get("done"));
		out.add("part", report.get("part"));
		out.addProperty("uuid", id.toString());
		out.addProperty("name", player.getScoreboardName());
		out.addProperty("ts", now);
		uploader.addAdvancements(id, out);
	}

	// { done: { id: unix seconds it was completed }, part: { id: { n, of, got: [criteria done] } } }
	// n of `of` is how far along it is, counted the way the game's progress bar counts it.
	private static JsonObject report(ServerPlayer player, List<AdvancementHolder> shown) {
		PlayerAdvancements mine = player.getAdvancements();
		JsonObject done = new JsonObject();
		JsonObject part = new JsonObject();
		for (AdvancementHolder holder : shown) {
			AdvancementProgress p = mine.getOrStartProgress(holder);
			if (!p.hasProgress()) continue;
			String id = short_(id(holder));
			Instant last = null;
			JsonArray got = new JsonArray();
			for (String name : p.getCompletedCriteria()) {
				CriterionProgress c = p.getCriterion(name);
				//#if MC >= 1.20.2
				Instant at = c == null ? null : c.getObtained();
				//#else
				//$$ Instant at = c == null || c.getObtained() == null ? null : c.getObtained().toInstant();
				//#endif
				if (at != null && (last == null || at.isAfter(last))) last = at;
				if (got.size() < MAX_CRITERIA) got.add(clip(name, 64));
			}
			if (p.isDone()) {
				done.addProperty(id, last == null ? 0 : last.getEpochSecond());
			} else {
				JsonObject o = new JsonObject();
				java.util.Set<String> have = new java.util.HashSet<>();
				p.getCompletedCriteria().forEach(have::add);
				o.addProperty("n", done(value(holder), have));
				o.addProperty("of", requirements(value(holder)));
				o.add("got", got);
				part.add(id, o);
			}
		}
		JsonObject out = new JsonObject();
		out.add("done", done);
		out.add("part", part);
		return out;
	}

	// { id, model? (when it's drawn as another item), glint? }
	//#if MC >= 26.1
	private static JsonObject icon(ItemStackTemplate template) {
		JsonObject o = new JsonObject();
		ItemStack stack = template.create();
	//#else
	//$$ private static JsonObject icon(ItemStack stack) {
	//$$ 	JsonObject o = new JsonObject();
	//#endif
		String id = BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
		o.addProperty("id", short_(id));
		Identifier model = dev.mcserverstats.compat.ItemData.itemModel(stack);
		if (model != null && !model.toString().equals(id)) o.addProperty("model", short_(model.toString()));
		if (stack.hasFoil()) o.addProperty("glint", true);
		return o;
	}

	/* ---------- advancements on every version (1.20.2 put each in a holder with its id) ---------- */

	private static Advancement value(AdvancementHolder holder) {
		//#if MC >= 1.20.2
		return holder.value();
		//#else
		//$$ return holder;
		//#endif
	}

	private static String id(AdvancementHolder holder) {
		//#if MC >= 1.20.2
		return holder.id().toString();
		//#else
		//$$ return holder.getId().toString();
		//#endif
	}

	private static DisplayInfo display(Advancement a) {
		//#if MC >= 1.20.2
		return a.display().orElse(null);
		//#else
		//$$ return a.getDisplay();
		//#endif
	}

	private static String parent(Advancement a) {
		//#if MC >= 1.20.2
		return a.parent().map(Object::toString).orElse(null);
		//#else
		//$$ return a.getParent() == null ? null : a.getParent().getId().toString();
		//#endif
	}

	// How many requirements it has (each is met by any one of its criteria).
	private static int requirements(Advancement a) {
		//#if MC >= 1.20.2
		return a.requirements().size();
		//#else
		//$$ return a.getRequirements().length;
		//#endif
	}

	// How many of its requirements these criteria meet, the way the game's progress bar counts.
	private static int done(Advancement a, java.util.Set<String> have) {
		//#if MC >= 1.20.2
		return a.requirements().count(have::contains);
		//#else
		//$$ int n = 0;
		//$$ for (String[] any : a.getRequirements()) {
		//$$ 	for (String c : any) {
		//$$ 		if (have.contains(c)) {
		//$$ 			n++;
		//$$ 			break;
		//$$ 		}
		//$$ 	}
		//$$ }
		//$$ return n;
		//#endif
	}

	// "minecraft:story/root" -> "story/root"; other namespaces stay.
	private static String short_(String id) {
		return id.startsWith("minecraft:") ? id.substring(10) : id;
	}

	private static String clip(String s, int max) {
		return s.length() > max ? s.substring(0, max) : s;
	}
}
