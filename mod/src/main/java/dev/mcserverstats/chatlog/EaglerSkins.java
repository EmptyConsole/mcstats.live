package dev.mcserverstats.chatlog;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.zip.CRC32;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;

import com.google.gson.JsonObject;

import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;

// The skins Eaglercraft players wear, for their 3D model and head on the dashboard. Eaglercraft's server plugin
// (EaglercraftXServer) keeps them to itself: they're one of its built-in skins or a picture the player uploaded, never in
// the game profile the other skins are read from (HeadSkins). Only the Paper plugin has it beside it or on a proxy in front.
//
// Where the plugin is decides how they're asked for:
//   - on this Minecraft server: from its API (EaglerXServerAPI);
//   - on the proxy, with EaglerXBackendRPC on this server: from that one's API, which is the proxy's only listener here;
//   - on the proxy alone: with the proxy's own plugin messages, the few of them it takes (below).
// The proxy answers only with enable_backend_rpc_api on in its settings. With it on it says a player is ready on the "ready"
// channel, and nothing is ever sent to a proxy that didn't, so one without Eaglercraft sees nothing of this.
//
// A skin is { own: <SHA-1 of its picture>, slim? } or { preset: <number> } in the gear report (GearReporter); the dashboard
// asks for a picture it doesn't have, as for a resource pack's (Uploader.sendNeeded, asset below).
final class EaglerSkins {
	// A 64×64 skin as Eaglercraft sends it, three bytes a pixel: blue, green, and red in 7 bits under one bit of opacity.
	private static final int SIDE = 64;
	private static final int PIXELS = SIDE * SIDE * 3;
	private static final int PRESETS = 29; // the built-in ones, numbered from 0
	private static final int MAX_PICTURES = 512; // only those not uploaded yet are needed, so this is plenty

	/* ---------- the proxy's messages: EaglercraftXServer's "backend RPC", version 2 ---------- */

	static final String READY = "eagler:1-8-ready"; // proxy → here: { 1 for an Eaglercraft player, … }
	static final String RPC = "eagler:1-8-rpc";
	static final byte[] HELLO = { 0, 0, 1, 0, 2 }; // packet 0: the versions we speak, as a count and each of them
	static final byte[] ASK_SKIN = { 2, 0, 0, 0, 1, 4 }; // packet 2: request number 1, for the skin (4)
	private static final int HELLO_EAGLER = 4; // the answer to HELLO for an Eaglercraft player
	// The answers to ASK_SKIN, each with its number first. There's no goodbye in this version: the proxy forgets a player's server
	// when they leave it, and says they're ready again at the next.
	private static final int ANSWER_BYTES = 2; // a length, and the skin they uploaded: 2, the model, the pixels
	private static final int ANSWER_NUMBER = 3; // a built-in one's, or -1 for none
	// A client could send "ready" itself where no proxy stops it. It would only get asked about its own skin, this seldom.
	private static final long ASK_AGAIN_MS = 5_000;

	private static final class Asked {
		final long at;
		boolean greeted, done;

		Asked(long at) {
			this.at = at;
		}
	}

	private final Map<UUID, JsonObject> skins = new ConcurrentHashMap<>();
	private final Map<UUID, Asked> asked = new ConcurrentHashMap<>();
	private final Map<String, byte[]> pictures = new LinkedHashMap<>() {
		@Override
		protected boolean removeEldestEntry(Map.Entry<String, byte[]> eldest) {
			return size() > MAX_PICTURES;
		}
	};
	private final Consumer<UUID> onChange; // called on the server thread

	EaglerSkins(Consumer<UUID> onChange) {
		this.onChange = onChange;
	}

	// The skin a player wears in Eaglercraft, or null. On the server thread.
	JsonObject of(ServerPlayer player) {
		//#if PAPER
		//$$ if (api != null) readApi(player);
		//#endif
		return skins.get(player.getUUID());
	}

	// A skin's picture, when the dashboard asks for it (on the upload thread), or null for one that isn't ours.
	PackLooks.Asset asset(String sha) {
		synchronized (pictures) {
			byte[] png = pictures.get(sha);
			return png == null ? null : new PackLooks.Asset("png", png);
		}
	}

	private void wears(UUID id, JsonObject skin) {
		JsonObject before = skin == null ? skins.remove(id) : skins.put(id, skin);
		if (skin == null ? before != null : !skin.equals(before)) onChange.accept(id);
	}

	// Whoever left is forgotten, now and then.
	void forgetLeavers(java.util.Set<UUID> online) {
		skins.keySet().retainAll(online);
		asked.keySet().retainAll(online);
	}

	/* ---------- what the proxy says ---------- */

	// The proxy says a player is ready: what to send back, or null for nothing.
	byte[] ready(UUID id, byte[] data, long now) {
		if (data.length == 0) return null;
		if (data[0] == 0) { // on the Java game this time
			asked.remove(id);
			wears(id, null);
			return null;
		}
		Asked last = asked.get(id);
		if (last != null && now - last.at < ASK_AGAIN_MS) return null;
		asked.put(id, new Asked(now));
		return HELLO;
	}

	// The proxy's answer, to HELLO and then to ASK_SKIN: what to send back, or null for nothing.
	byte[] answered(UUID id, byte[] data) {
		Asked a = asked.get(id);
		if (a == null || a.done || data.length == 0) return null;
		if (!a.greeted) {
			a.greeted = data[0] == HELLO_EAGLER; // (else it's off there, or an older plugin)
			return a.greeted ? ASK_SKIN : null;
		}
		a.done = true;
		ByteBuffer in = ByteBuffer.wrap(data, 1, data.length - 1);
		if (in.remaining() < 6 || in.getInt() != 1) return null;
		JsonObject skin = null;
		if (data[0] == ANSWER_NUMBER && in.remaining() == 4) skin = preset(in.getInt());
		else if (data[0] == ANSWER_BYTES && (in.getShort() & 0xFFFF) == 2 + PIXELS && in.remaining() == 2 + PIXELS && in.get() == 2) {
			boolean slim = (in.get() & 0x7F) == 1;
			byte[] pixels = new byte[PIXELS];
			in.get(pixels);
			skin = own(pixels, slim);
		}
		if (skin != null) wears(id, skin);
		return null;
	}

	private static JsonObject preset(int number) {
		if (number < 0 || number >= PRESETS) return null;
		JsonObject out = new JsonObject();
		out.addProperty("preset", number);
		return out;
	}

	private JsonObject own(byte[] pixels, boolean slim) {
		byte[] png = png(pixels);
		String sha = PackLooks.sha1(png);
		synchronized (pictures) {
			pictures.put(sha, png);
		}
		JsonObject out = new JsonObject();
		out.addProperty("own", sha);
		if (slim) out.addProperty("slim", true);
		return out;
	}

	// The pixels as a PNG. Written here rather than with ImageIO, so the same skin is always the same bytes and SHA-1.
	static byte[] png(byte[] pixels) {
		byte[] rows = new byte[SIDE * (1 + SIDE * 4)];
		for (int y = 0, in = 0, out = 0; y < SIDE; y++) {
			out++; // (each row starts with how it's filtered: 0, not at all)
			for (int x = 0; x < SIDE; x++, in += 3) {
				int red = pixels[in + 2] & 0x7F;
				rows[out++] = (byte) (red << 1 | red >> 6);
				rows[out++] = pixels[in + 1];
				rows[out++] = pixels[in];
				rows[out++] = (byte) (pixels[in + 2] < 0 ? 255 : 0);
			}
		}
		try {
			ByteArrayOutputStream packed = new ByteArrayOutputStream();
			Deflater deflater = new Deflater(Deflater.BEST_COMPRESSION);
			try (DeflaterOutputStream z = new DeflaterOutputStream(packed, deflater)) {
				z.write(rows);
			} finally {
				deflater.end();
			}
			ByteArrayOutputStream bytes = new ByteArrayOutputStream();
			DataOutputStream file = new DataOutputStream(bytes);
			file.writeLong(0x89504E470D0A1A0AL);
			chunk(file, "IHDR", ByteBuffer.allocate(13).putInt(SIDE).putInt(SIDE).put((byte) 8).put((byte) 6).array());
			chunk(file, "IDAT", packed.toByteArray());
			chunk(file, "IEND", new byte[0]);
			return bytes.toByteArray();
		} catch (IOException e) {
			throw new java.io.UncheckedIOException(e); // (they're all in memory)
		}
	}

	private static void chunk(DataOutputStream file, String type, byte[] data) throws IOException {
		byte[] name = type.getBytes(StandardCharsets.US_ASCII);
		CRC32 crc = new CRC32();
		crc.update(name);
		crc.update(data);
		file.writeInt(data.length);
		file.write(name);
		file.write(data);
		file.writeInt((int) crc.getValue());
	}

	/* ---------- on Paper: the plugin messages and the plugins' APIs ---------- */

	//#if PAPER
	//$$ private org.bukkit.plugin.Plugin mcstats;
	//$$ private Object api; // EaglerXServerAPI's or EaglerXBackendRPC's, when one of them is on this server
	//$$ private boolean remote; // it's EaglerXBackendRPC's
	//$$ private MinecraftServer server;
	//$$ private boolean told;
	//$$ // what each player's skin was read from, so the same one isn't read twice (the API keeps giving the same object)
	//$$ private final Map<org.bukkit.entity.Player, Object> readFrom = java.util.Collections.synchronizedMap(new java.util.WeakHashMap<>());
	//#endif

	void start(MinecraftServer s) {
		//#if PAPER
		//$$ server = s;
		//$$ mcstats = org.bukkit.Bukkit.getPluginManager().getPlugin("mcstats");
		//$$ if (mcstats == null) return;
		//$$ api = api("EaglercraftXServer", "net.lax1dude.eaglercraft.backend.server.api.bukkit.EaglerXServerAPI");
		//$$ if (api == null) {
		//$$ 	api = api("EaglercraftXBackendRPC", "net.lax1dude.eaglercraft.backend.rpc.api.bukkit.EaglerXBackendRPC");
		//$$ 	remote = api != null;
		//$$ }
		//$$ if (api != null) return;
		//$$ var messages = org.bukkit.Bukkit.getMessenger();
		//$$ messages.registerOutgoingPluginChannel(mcstats, RPC);
		//$$ messages.registerIncomingPluginChannel(mcstats, READY, (channel, player, data) -> send(player, ready(player.getUniqueId(), data, System.currentTimeMillis())));
		//$$ messages.registerIncomingPluginChannel(mcstats, RPC, (channel, player, data) -> send(player, answered(player.getUniqueId(), data)));
		//#endif
	}

	void stop() {
		//#if PAPER
		//$$ api = null;
		//$$ if (mcstats == null) return;
		//$$ var messages = org.bukkit.Bukkit.getMessenger();
		//$$ messages.unregisterIncomingPluginChannel(mcstats, READY);
		//$$ messages.unregisterIncomingPluginChannel(mcstats, RPC);
		//$$ messages.unregisterOutgoingPluginChannel(mcstats, RPC);
		//#endif
	}

	//#if PAPER
	//$$ private void send(org.bukkit.entity.Player player, byte[] data) {
	//$$ 	if (data == null) return;
	//$$ 	// (Paper only sends on channels the client said it listens on, and here it's the proxy that listens)
	//$$ 	((org.bukkit.craftbukkit.entity.CraftPlayer) player).addChannel(RPC);
	//$$ 	player.sendPluginMessage(mcstats, RPC, data);
	//$$ }
	//$$
	//$$ // A plugin's API, by its class's instance(), or null when it isn't on this server.
	//$$ private Object api(String plugin, String type) {
	//$$ 	org.bukkit.plugin.Plugin p = org.bukkit.Bukkit.getPluginManager().getPlugin(plugin);
	//$$ 	if (p == null || !p.isEnabled()) return null;
	//$$ 	try {
	//$$ 		return Class.forName(type, true, p.getClass().getClassLoader()).getMethod("instance").invoke(null);
	//$$ 	} catch (ReflectiveOperationException | LinkageError e) {
	//$$ 		failed(e);
	//$$ 		return null;
	//$$ 	}
	//$$ }
	//$$
	//$$ private void failed(Throwable e) {
	//$$ 	if (told) return;
	//$$ 	told = true;
	//$$ 	ChatLogMod.LOG.warn("Couldn't read Eaglercraft players' skins from its plugin, so the dashboard looks theirs up by name: {}", e.toString());
	//$$ }
	//$$
	//$$ // Both plugins' APIs give a player whose skin is the same kind of object; EaglerXBackendRPC's has to ask the proxy for it.
	//$$ private void readApi(ServerPlayer player) {
	//$$ 	org.bukkit.entity.Player p = player.getBukkitEntity();
	//$$ 	try {
	//$$ 		Object of = call(api, "getPlayer", Object.class, p);
	//$$ 		if (of == null) return;
	//$$ 		if (call(of, "asEaglerPlayer") == null) {
	//$$ 			skins.remove(player.getUUID());
	//$$ 			return;
	//$$ 		}
	//$$ 		if (!remote) {
	//$$ 			take(p, call(call(of, "getSkinManager"), "getPlayerSkinIfLoaded"), false);
	//$$ 			return;
	//$$ 		}
	//$$ 		if (readFrom.putIfAbsent(p, "asked") != null) return;
	//$$ 		// (an error on the way, such as the proxy's setting being off, leaves them without one until they're next on)
	//$$ 		then(call(call(of, "getHandle"), "openFuture"), rpc -> then(call(rpc, "getPlayerSkin"), skin -> server.execute(() -> {
	//$$ 			try {
	//$$ 				take(p, skin, true);
	//$$ 			} catch (ReflectiveOperationException | RuntimeException e) {
	//$$ 				failed(e);
	//$$ 			}
	//$$ 		})));
	//$$ 	} catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
	//$$ 		failed(e);
	//$$ 	}
	//$$ }
	//$$
	//$$ private void take(org.bukkit.entity.Player p, Object skin, boolean tell) throws ReflectiveOperationException {
	//$$ 	if (skin == null || readFrom.put(p, skin) == skin) return;
	//$$ 	JsonObject read = null;
	//$$ 	if ((boolean) call(skin, "isSkinPreset")) read = preset((int) call(skin, "getPresetSkinId"));
	//$$ 	else if ((boolean) call(skin, "isSkinCustom")) {
	//$$ 		byte[] pixels = (byte[]) call(skin, "getCustomSkinPixels_eagler");
	//$$ 		if (pixels.length == PIXELS) read = own(pixels, "ALEX".equals(call(skin, "getCustomSkinModelId").toString()));
	//$$ 	}
	//$$ 	if (read == null) return;
	//$$ 	if (tell) wears(p.getUniqueId(), read);
	//$$ 	else skins.put(p.getUniqueId(), read);
	//$$ }
	//$$
	//$$ private interface Next {
	//$$ 	void with(Object value) throws ReflectiveOperationException;
	//$$ }
	//$$
	//$$ private void then(Object future, Next next) throws ReflectiveOperationException {
	//$$ 	Runnable done = () -> {
	//$$ 		try {
	//$$ 			Object value = ((java.util.concurrent.Future<?>) future).get();
	//$$ 			if (value != null) next.with(value);
	//$$ 		} catch (java.util.concurrent.ExecutionException | java.util.concurrent.CancellationException | InterruptedException e) {
	//$$ 			ChatLogMod.LOG.debug("The proxy didn't give a player's Eaglercraft skin", e);
	//$$ 		} catch (ReflectiveOperationException | RuntimeException e) {
	//$$ 			failed(e);
	//$$ 		}
	//$$ 	};
	//$$ 	java.util.concurrent.Executor here = Runnable::run;
	//$$ 	for (java.lang.reflect.Method m : future.getClass().getMethods()) {
	//$$ 		if (!m.getName().equals("addListener") || m.getParameterCount() != 2) continue;
	//$$ 		method(future.getClass(), "addListener", Runnable.class, java.util.concurrent.Executor.class).invoke(future, done, here);
	//$$ 		return;
	//$$ 	}
	//$$ 	throw new NoSuchMethodException("addListener");
	//$$ }
	//$$
	//$$ private static Object call(Object on, String name) throws ReflectiveOperationException {
	//$$ 	return method(on.getClass(), name).invoke(on);
	//$$ }
	//$$
	//$$ private static Object call(Object on, String name, Class<?> takes, Object with) throws ReflectiveOperationException {
	//$$ 	return method(on.getClass(), name, takes).invoke(on, with);
	//$$ }
	//$$
	//$$ // A method as one of the API's public interfaces has it: the classes behind them aren't all public.
	//$$ private static java.lang.reflect.Method method(Class<?> of, String name, Class<?>... takes) throws NoSuchMethodException {
	//$$ 	for (Class<?> c = of; c != null; c = c.getSuperclass()) {
	//$$ 		for (Class<?> i : c.getInterfaces()) {
	//$$ 			try {
	//$$ 				return i.getMethod(name, takes); // (its own parents' too)
	//$$ 			} catch (NoSuchMethodException next) {
	//$$ 				// another of them
	//$$ 			}
	//$$ 		}
	//$$ 	}
	//$$ 	throw new NoSuchMethodException(of.getName() + "." + name);
	//$$ }
	//#endif
}
