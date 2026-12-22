package dev.mcserverstats.rewind;

import dev.mcserverstats.liveview.LogOnce;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.core.LogEvent;
import org.apache.logging.log4j.core.Logger;
import org.apache.logging.log4j.core.appender.AbstractAppender;
import org.apache.logging.log4j.core.config.Property;
import org.apache.logging.log4j.message.Message;

/**
 * Reads what the server logs, for two kinds of flag:
 *
 * <ul>
 * <li>The game's own: every server checks how fast its players move and whether they hang in the air, and says so in the
 * console ("Steve moved too quickly!"). It's the only anticheat many servers have. One such line can be lag, so it takes
 * several in a short while ({@link #QUICK}).
 * <li>Any anticheat mcstats doesn't know that prints its alerts: the server's admins give the line as it looks, with
 * {player}, {check} and {vl} where those go (Admin → Moderation).
 * </ul>
 *
 * <p>Called for every line logged, on whichever thread logged it, so a line that's neither costs a look at its first
 * letters. It never logs anything itself, or it would hear that too.
 */
final class ConsoleWatch extends AbstractAppender {
	/** This many of the game's "moved too quickly" and "moved wrongly" within {@link #QUICK_MS} are a flag. */
	private static final int QUICK = 6;
	private static final long QUICK_MS = 10_000;
	private static final int MAX_LINE = 400;

	record Line(Pattern pattern, String must, boolean check, boolean vl) {
	}

	private final AntiCheats.Flagged flagged;
	private volatile List<Line> lines = List.of();
	private volatile boolean vanilla = true;
	/** The times of someone's last such lines, by name; only the logging thread of the moment writes, one at a time. */
	private final java.util.Map<String, long[]> quick = new java.util.concurrent.ConcurrentHashMap<>();

	ConsoleWatch(AntiCheats.Flagged flagged) {
		super("mcstats-rewinds", null, null, true, Property.EMPTY_ARRAY);
		this.flagged = flagged;
	}

	void begin() {
		try {
			start();
			((Logger) LogManager.getRootLogger()).addAppender(this);
		} catch (Throwable thrown) {
			LogOnce.warn("console-watch", "mcstats couldn't listen to the console, so the game's own flags make no rewinds", thrown);
		}
	}

	void end() {
		try {
			((Logger) LogManager.getRootLogger()).removeAppender(this);
			stop();
		} catch (Throwable ignored) {
			// it wasn't there
		}
	}

	/** @param patterns lines as the admins gave them */
	void look(boolean vanillaToo, List<String> patterns) {
		vanilla = vanillaToo;
		List<Line> next = new ArrayList<>();
		for (String pattern : patterns) {
			Line line = line(pattern);
			if (line != null) {
				next.add(line);
			}
		}
		lines = List.copyOf(next);
	}

	/** A log's own time and thread, which an admin may have copied with the line: "[12:00:00 INFO]: ", "[12:00:00] [main/INFO] (Mod) ". */
	private static final Pattern STAMP = Pattern.compile("^\\s*\\[[0-9:.]{5,12}[^\\]]{0,40}](?:\\s*\\[[^\\]]{1,60}/[A-Z]+])?(?:\\s*\\([^)]{1,40}\\))?\\s*:?\\s*");
	/** What may come before it: tags in brackets, as "[Matrix] ". Nothing else, or a player could type such a line in chat ("<Alex> Steve
	 * failed Reach") and have someone recorded. */
	private static final String TAGS = "^[\\s»|:-]*(?:[\\[(][^\\])]{1,40}[\\])][\\s»|:-]*)*";

	/** The line as a pattern that can only match it, from its start: what's between the names is taken letter for letter. */
	static Line line(String given) {
		String text = STAMP.matcher(given).replaceFirst("");
		StringBuilder out = new StringBuilder(TAGS);
		String must = "";
		Matcher holes = Pattern.compile("\\{(player|check|vl)}").matcher(text);
		int at = 0;
		boolean check = false, vl = false, player = false;
		while (holes.find()) {
			String between = text.substring(at, holes.start());
			must = between.strip().length() > must.length() ? between.strip() : must;
			out.append(Pattern.quote(between));
			switch (holes.group(1)) {
				case "player" -> {
					out.append("(?<player>[A-Za-z0-9_.]{1,20})");
					player = true;
				}
				case "check" -> {
					// up to the next thing that's said, or the end of the line
					out.append(holes.end() == text.length() ? "(?<check>.{1,80})" : "(?<check>.{1,80}?)");
					check = true;
				}
				default -> {
					out.append("(?<vl>[0-9]{1,6}(?:\\.[0-9]{1,4})?)");
					vl = true;
				}
			}
			at = holes.end();
		}
		String rest = text.substring(at);
		must = rest.strip().length() > must.length() ? rest.strip() : must;
		out.append(Pattern.quote(rest));
		return player && must.length() >= 3 ? new Line(Pattern.compile(out.toString()), must, check, vl) : null;
	}

	@Override
	public void append(LogEvent event) {
		try {
			Message message = event.getMessage();
			String format = message == null ? null : message.getFormat();
			if (format == null) {
				return;
			}
			if (vanilla && format.startsWith("{} ") && (format.startsWith("moved ", 3) || format.startsWith("was kicked for floating", 3) || format.startsWith("(vehicle of {}) moved", 3))) {
				game(format, message.getParameters());
				return;
			}
			List<Line> looking = lines;
			// (what players say on Paper is logged from its chat threads, however a plugin lays it out)
			if (!looking.isEmpty() && !String.valueOf(event.getThreadName()).startsWith("Async Chat Thread")) {
				given(looking, message.getFormattedMessage());
			}
		} catch (Throwable ignored) {
			// (nothing may be logged from here)
		}
	}

	/** The game's own: "{} moved too quickly! {},{},{}", "{} moved wrongly!", "{} was kicked for floating too long!". */
	private void game(String format, Object[] parameters) {
		boolean vehicle = format.startsWith("(vehicle", 3);
		int at = vehicle ? 1 : 0;
		if (parameters == null || parameters.length <= at || parameters[at] == null) {
			return;
		}
		String name = String.valueOf(parameters[at]);
		if (format.contains("floating")) {
			flagged.flag(null, name, "vanilla", "Minecraft", "Flying", format.contains("vehicle") ? "Kept a vehicle in the air too long" : "Stayed in the air too long", Double.NaN, true);
			return;
		}
		long now = System.currentTimeMillis();
		long[] times = quick.computeIfAbsent(name, key -> new long[QUICK]);
		boolean many;
		synchronized (times) {
			System.arraycopy(times, 1, times, 0, QUICK - 1);
			times[QUICK - 1] = now;
			many = now - times[0] <= QUICK_MS;
		}
		if (quick.size() > 500) {
			quick.values().removeIf(old -> now - old[QUICK - 1] > QUICK_MS);
		}
		boolean fast = format.contains("quickly");
		flagged.flag(null, name, "vanilla", "Minecraft", (vehicle ? "Vehicle moved " : "Moved ") + (fast ? "too quickly" : "wrongly"),
				fast ? "The game set them back for moving faster than it allows" : "The game set them back for being somewhere they couldn’t have got to", Double.NaN, many);
	}

	private void given(List<Line> looking, String text) {
		if (text == null || text.length() > MAX_LINE) {
			return;
		}
		String plain = null;
		for (Line line : looking) {
			if (!text.contains(line.must)) {
				continue;
			}
			plain = plain == null ? text.replaceAll("\u001B\\[[0-9;]*m|§.", "") : plain;
			Matcher found = line.pattern.matcher(plain);
			if (found.find()) {
				double vl = line.vl ? Double.parseDouble(found.group("vl")) : Double.NaN;
				flagged.flag(null, found.group("player"), "console", "Console", AntiCheats.clean(line.check ? found.group("check") : "", 80), AntiCheats.clean(plain, 300), vl, true);
				return;
			}
		}
	}
}
