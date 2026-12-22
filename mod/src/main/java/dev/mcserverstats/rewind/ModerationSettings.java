package dev.mcserverstats.rewind;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import dev.mcserverstats.liveview.LogOnce;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import net.minecraft.server.level.ServerPlayer;

/**
 * What the dashboard says to record, for how long and who the staff are (Admin → Moderation and Roles there; the
 * {@code moderation} message on the web chat connection, src/moderation/plan.js forMod). Kept in
 * mcstats-moderation.json, so it holds after a restart before the dashboard has been heard from. Until it ever has been,
 * nothing is recorded.
 *
 * @param before    seconds of a rewind before the flag
 * @param after     and after it
 * @param max       the longest a rewind may be, in seconds, when flags keep coming
 * @param recordMax minutes staff may record a player for; 0 when this server can't
 * @param bytes     the most one may take up
 * @param atOnce    how many may be made at a time
 * @param flagWho   who may use /mcstats flag: all, staff or off
 * @param cooldown  seconds between one player's flags
 * @param tell      whether staff who are on hear of a flag
 * @param off       sources that make no rewind
 * @param patterns  lines in the console that are a flag (ConsoleWatch)
 */
record ModerationSettings(boolean on, int before, int after, int max, int recordMax, long bytes, int atOnce, String flagWho, int cooldown,
		boolean tell, Set<String> off, List<String> patterns, List<Staff> staff) {
	/** A mod or admin by name; by uuid too once the dashboard knows it, which then is what counts. */
	record Staff(String name, UUID uuid, boolean admin) {
		boolean is(ServerPlayer player) {
			return uuid != null ? uuid.equals(player.getUUID()) : name.equalsIgnoreCase(player.getScoreboardName());
		}
	}

	static final ModerationSettings OFF = new ModerationSettings(false, 5, 5, 10, 0, 12L * 1024 * 1024, 2, "off", 3600, false, Set.of(), List.of(), List.of());

	boolean staff(ServerPlayer player) {
		for (Staff one : staff) {
			if (one.is(player)) {
				return true;
			}
		}
		return false;
	}

	static ModerationSettings of(JsonObject m) {
		JsonObject flag = m.has("flag") && m.get("flag").isJsonObject() ? m.getAsJsonObject("flag") : new JsonObject();
		List<Staff> staff = new ArrayList<>();
		for (JsonElement one : list(m, "staff")) {
			if (!one.isJsonObject() || staff.size() >= 200) {
				continue;
			}
			JsonObject s = one.getAsJsonObject();
			UUID uuid = null;
			try {
				uuid = s.has("u") && s.get("u").isJsonPrimitive() ? UUID.fromString(s.get("u").getAsString()) : null;
			} catch (IllegalArgumentException ignored) {
				// by name, then
			}
			if (s.has("n")) {
				staff.add(new Staff(s.get("n").getAsString(), uuid, s.has("l") && "admin".equals(s.get("l").getAsString())));
			}
		}
		int before = number(m, "before", 5, 0, 120), after = number(m, "after", 5, 0, 120);
		return new ModerationSettings(m.has("on") && m.get("on").getAsBoolean(), before, after, number(m, "max", 10, 1, 120), number(m, "record_max", 0, 0, 15),
				number(m, "bytes", 12 * 1024 * 1024, 1024 * 1024, 128 * 1024 * 1024), number(m, "at_once", 2, 1, 8),
				flag.has("who") ? flag.get("who").getAsString() : "all", number(flag, "cooldown", 3600, 0, 86_400),
				!m.has("tell") || m.get("tell").getAsBoolean(), new HashSet<>(strings(m, "off", 40)), strings(m, "patterns", 5), List.copyOf(staff));
	}

	private static JsonArray list(JsonObject m, String key) {
		return m.has(key) && m.get(key).isJsonArray() ? m.getAsJsonArray(key) : new JsonArray();
	}

	private static List<String> strings(JsonObject m, String key, int max) {
		List<String> out = new ArrayList<>();
		for (JsonElement one : list(m, key)) {
			if (one.isJsonPrimitive() && out.size() < max) {
				out.add(one.getAsString().toLowerCase(Locale.ROOT).equals(one.getAsString()) || key.equals("patterns") ? one.getAsString() : one.getAsString().toLowerCase(Locale.ROOT));
			}
		}
		return out;
	}

	private static int number(JsonObject m, String key, int fallback, int min, int max) {
		try {
			return m.has(key) ? Math.max(min, Math.min(max, m.get(key).getAsInt())) : fallback;
		} catch (RuntimeException notANumber) {
			return fallback;
		}
	}

	static ModerationSettings load(Path file) {
		try {
			return Files.exists(file) ? of(JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8)).getAsJsonObject()) : OFF;
		} catch (IOException | RuntimeException thrown) {
			LogOnce.logger().warn("Couldn't read {}; rewinds are off until the dashboard says otherwise", file, thrown);
			return OFF;
		}
	}
}
