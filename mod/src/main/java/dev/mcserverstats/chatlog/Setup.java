package dev.mcserverstats.chatlog;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.regex.Pattern;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import dev.mcserverstats.compat.Compat;
import net.minecraft.ChatFormatting;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;

// Linking this Minecraft server to its page on mcstats.live (2.39.0): /mcstats setup <code>, and telling whoever runs the
// server to do it until it's done.
//
// The code is on the page's setup page. It's sent to /api/ingest/setup, next to the chat url, which answers with a key for
// this server; the key goes in the config file's token= line, as if it had been typed there. A code written in that
// line instead (by someone who can edit the file but not type commands) is swapped for a key the same way.
//
// While the server isn't linked, or mcstats.live stops accepting its key (the page was deleted, say), the console says what
// to do at each start and operators are told as they join.
final class Setup {
	// what the dashboard's codes are made of (src/accounts/linking.js there)
	private static final Pattern CODE = Pattern.compile("[BCDFGHJKLMNPQRSTVWXZ2-9]{8}");
	private static final Pattern KEY = Pattern.compile("[A-Za-z0-9_-]{20,200}");
	// a code in the file that couldn't be tried because mcstats.live wasn't reached is tried again after this long
	private static final long RETRY_MS = 60_000;

	private final Uploader uploader;
	private final String agent;
	private final Supplier<MinecraftServer> server;
	private final Supplier<String> page;
	private final BiConsumer<Component, Runnable> unlogged;
	private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
	private final AtomicBoolean busy = new AtomicBoolean();
	// the code in the config file that was last tried, and when to try it again (never, once it was refused)
	private volatile String tried;
	private volatile long tryAgain;

	Setup(Uploader uploader, String agent, Supplier<MinecraftServer> server, Supplier<String> page, BiConsumer<Component, Runnable> unlogged) {
		this.uploader = uploader;
		this.agent = agent;
		this.server = server;
		this.page = page;
		this.unlogged = unlogged;
		uploader.onCode(this::codeInFile);
		uploader.onRefused(this::refused);
	}

	// "k7pm 2qxr" or "K7PM-2QXR" as K7PM2QXR; null when it isn't a code.
	static String code(String typed) {
		String c = typed.replaceAll("[\\s-]+", "").toUpperCase(java.util.Locale.ROOT);
		return CODE.matcher(c).matches() ? c : null;
	}

	// Has a key, and mcstats.live hasn't said it doesn't know it.
	private boolean linked() {
		return uploader.config().ready() && !uploader.refused();
	}

	/* ---------- the command ---------- */

	// /mcstats setup, with nothing after it: how things stand. Server thread, as is run().
	void status(Consumer<Component> say) {
		if (!linked()) {
			say.accept(prompt());
			return;
		}
		String at = page.get();
		MutableComponent m = Component.literal("This server is linked to mcstats.live. ").withStyle(ChatFormatting.GREEN);
		if (at != null) m.append(Component.literal("Its page: ").withStyle(ChatFormatting.GRAY)).append(link(at));
		say.accept(m);
	}

	// /mcstats setup <code> [name]. console: typed there, not in game. say and no: how to answer, on the server thread.
	void run(String typed, boolean console, Consumer<Component> say, Consumer<String> no) {
		// (a code typed with a space in place of its dash is still one code)
		String[] words = typed.strip().split("\\s+");
		int used = words.length > 1 && code(words[0]) == null && code(words[0] + words[1]) != null ? 2 : 1;
		String code = code(used == 2 ? words[0] + words[1] : words[0]);
		if (code == null) {
			no.accept("That isn't a setup code. Copy the whole command from your server's setup page: " + site() + "/new");
			return;
		}
		if (words.length > used + 1) {
			no.accept("A server's name on a network is one word, like survival: /mcstats setup " + shown(code) + " survival");
			return;
		}
		String name = words.length > used ? words[used].toLowerCase(java.util.Locale.ROOT) : uploader.config().backend();
		// An operator in game can link a server that isn't yet, but not move one that is to a page of their own.
		if (!console && linked()) {
			no.accept("This server is already linked to mcstats.live. To link it again or to another page, run the command in the server console.");
			return;
		}
		if (!busy.compareAndSet(false, true)) {
			no.accept("Still linking; give it a few seconds.");
			return;
		}
		say.accept(Component.literal("Linking this server to mcstats.live…").withStyle(ChatFormatting.GRAY));
		redeem(code, name, r -> {
			MinecraftServer s = server.get();
			if (s == null) return;
			s.execute(() -> {
				if (r.problem() != null) no.accept(r.problem());
				else say.accept(done(r));
			});
		});
	}

	/* ---------- the code for a key ---------- */

	// problem: why it didn't work, in words for whoever typed it; null when it did. again: worth another try with the same code.
	private record Result(String name, String page, String problem, boolean again) {
		static Result no(String why, boolean again) {
			return new Result(null, null, why, again);
		}
	}

	// Sends the code and puts the key that comes back in the config file. then: on another thread. busy is set by the caller.
	private void redeem(String code, String backend, Consumer<Result> then) {
		Config c = uploader.config();
		JsonObject body = new JsonObject();
		body.addProperty("code", code);
		if (!backend.isEmpty()) body.addProperty("backend", backend);
		try {
			HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(c.url().replaceFirst("/chat/?$", "/setup")))
					.timeout(Duration.ofSeconds(20))
					.header("Content-Type", "application/json")
					.header("User-Agent", agent);
			if (c.ready()) req.header("Authorization", "Bearer " + c.token()); // the key this one replaces
			http.sendAsync(req.POST(HttpRequest.BodyPublishers.ofString(body.toString(), StandardCharsets.UTF_8)).build(), HttpResponse.BodyHandlers.ofString())
					.handle((res, error) -> error != null
							? Result.no("Couldn't reach mcstats.live. Check that this server can connect to the internet, then run the command again.", true)
							: answer(res.statusCode(), res.body()))
					.exceptionally(e -> {
						ChatLogMod.LOG.error("Couldn't link this server", e);
						return Result.no("Linking didn't work; the server log says why.", false);
					})
					.thenAccept(r -> {
						busy.set(false);
						then.accept(r);
					});
		} catch (RuntimeException e) { // a url= line that isn't an address
			busy.set(false);
			then.accept(Result.no("The url= line in mcstats-chat.properties isn't an address. Delete that line and run the command again.", false));
		}
	}

	private Result answer(int status, String body) {
		JsonObject o;
		try {
			o = JsonParser.parseString(body).getAsJsonObject();
		} catch (RuntimeException e) {
			o = new JsonObject();
		}
		if (status != 200) {
			String why = text(o, "error");
			return Result.no(why != null ? why : "mcstats.live answered HTTP " + status + ". Try again in a few minutes.", status >= 500 || status == 429);
		}
		String key = text(o, "key"), at = text(o, "page"), name = text(o, "name"), backend = text(o, "backend");
		if (key == null || !KEY.matcher(key).matches()) return Result.no("mcstats.live's answer made no sense. Try again in a few minutes.", true);
		try {
			uploader.link(key, backend);
		} catch (java.io.IOException e) {
			ChatLogMod.LOG.error("Couldn't write the config file", e);
			return Result.no("Couldn't save the key in mcstats-chat.properties (" + e.getClass().getSimpleName()
					+ "). Let the server write to that file, then run the command again; the code still works.", false);
		}
		return new Result(name == null ? "your page" : name, WebChatLink.pageOk(at) ? at : null, null, false);
	}

	private static String text(JsonObject o, String key) {
		if (!o.has(key) || !o.get(key).isJsonPrimitive()) return null;
		String v = WebChatLink.clean(o.get(key).getAsString());
		return v.isEmpty() ? null : v;
	}

	// Upload thread, every second while the config file's token= is a setup code.
	private void codeInFile(Config c) {
		String code = code(c.token());
		long now = System.currentTimeMillis();
		if (code == null || code.equals(tried) && now < tryAgain || !busy.compareAndSet(false, true)) return;
		tried = code;
		tryAgain = Long.MAX_VALUE;
		redeem(code, c.backend(), r -> {
			if (r.problem() == null) {
				ChatLogMod.LOG.info("Linked to {} on mcstats.live with the setup code in the config file; the key is there in its place. {}", r.name(), r.page() == null ? "" : r.page());
				return;
			}
			ChatLogMod.LOG.warn("The setup code in the config file didn't work: {}", r.problem());
			if (r.again()) tryAgain = System.currentTimeMillis() + RETRY_MS;
		});
	}

	/* ---------- telling whoever runs the server ---------- */

	// The server is up.
	void started() {
		if (!uploader.config().ready() && code(uploader.config().token()) == null) warn("This server isn't linked to mcstats.live yet, so no stats are recorded.");
	}

	// Upload thread: mcstats.live has just said it doesn't know this server's key.
	private void refused() {
		warn("mcstats.live doesn't accept this server's key any more, so no stats are recorded.");
		MinecraftServer s = server.get();
		if (s != null) s.execute(() -> {
			for (ServerPlayer p : s.getPlayerList().getPlayers()) joined(p);
		});
	}

	// An operator joined, or the key was just refused.
	void joined(ServerPlayer p) {
		if (linked() || !Compat.admins().test(p.createCommandSourceStack())) return;
		Component m = prompt();
		unlogged.accept(m, () -> p.sendSystemMessage(m));
	}

	private void warn(String what) {
		String bar = "=".repeat(72);
		ChatLogMod.LOG.warn(bar);
		ChatLogMod.LOG.warn("  {}", what);
		ChatLogMod.LOG.warn("  1. Get your setup command (free): {}/new", site());
		ChatLogMod.LOG.warn("  2. Run it in this console:        mcstats setup ABCD-1234");
		ChatLogMod.LOG.warn(bar);
	}

	// The same, for an operator in game: click for the page, then click to start typing.
	private Component prompt() {
		String site = site();
		return Component.empty()
				.append(Component.literal("[mcstats] ").withStyle(ChatFormatting.GRAY))
				.append(Component.literal(uploader.refused() ? "mcstats.live doesn't accept this server's key any more, so no stats are recorded."
						: "This server isn't linked to mcstats.live yet, so no stats are recorded.").withStyle(ChatFormatting.YELLOW))
				.append(Component.literal("\n  1. Get your setup command: ").withStyle(ChatFormatting.GRAY)).append(link(site + "/new"))
				.append(Component.literal("\n  2. Run it here: ").withStyle(ChatFormatting.GRAY))
				.append(Component.literal("/mcstats setup <code>").withStyle(s -> s.withColor(ChatFormatting.AQUA).withClickEvent(Compat.suggestCommand("/mcstats setup "))));
	}

	private static Component done(Result r) {
		MutableComponent m = Component.literal("This server is linked to " + r.name() + " on mcstats.live. ").withStyle(ChatFormatting.GREEN)
				.append(Component.literal("Stats start showing up in a few seconds.").withStyle(ChatFormatting.GRAY));
		return r.page() == null ? m : m.append(Component.literal(" ")).append(link(r.page()));
	}

	private static Component link(String url) {
		return Component.literal(url).withStyle(s -> s.withColor(ChatFormatting.AQUA).withUnderlined(true).withClickEvent(Compat.openUrl(URI.create(url))));
	}

	private static String shown(String code) {
		return code.substring(0, 4) + "-" + code.substring(4);
	}

	// "https://mcstats.live", or wherever the file's url= line points
	private String site() {
		try {
			URI u = URI.create(uploader.config().url());
			if (u.getScheme() != null && u.getHost() != null) return u.getScheme() + "://" + u.getHost() + (u.getPort() < 0 ? "" : ":" + u.getPort());
		} catch (IllegalArgumentException e) {
			// not an address: the usual one
		}
		return "https://mcstats.live";
	}
}
