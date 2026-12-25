package dev.mcserverstats.compat;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.mojang.authlib.properties.Property;
import com.mojang.authlib.properties.PropertyMap;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;

/**
 * Which skin a player head shows, for the dashboard to draw it as it looks in game: in gear (GearReporter) and in
 * Liveview's inventories (Stacks).
 */
public final class HeadSkins {
	// The texture's hash at the end of its textures.minecraft.net address.
	private static final Pattern SKIN_HASH = Pattern.compile("[0-9a-f]{16,80}");
	private static final Pattern OWNER = Pattern.compile("[A-Za-z0-9_]{1,16}");

	private HeadSkins() {
	}

	// A player head's skin, as the hash at the end of its texture address. null for anything else, or a head without one.
	public static String hash(ItemStack stack) {
		if (stack.getItem() != Items.PLAYER_HEAD) return null;
		JsonObject skin = skinOf(ItemData.headProperties(stack));
		return skin == null ? null : skin.get("hash").getAsString();
	}

	// The player a head with only a name is of: the dashboard looks the skin up by it, as the game does. Or null.
	public static String owner(ItemStack stack) {
		if (stack.getItem() != Items.PLAYER_HEAD) return null;
		String owner = ItemData.headName(stack);
		return owner != null && OWNER.matcher(owner).matches() ? owner : null;
	}

	// The skin in a profile's "textures" property (base64 JSON; textures.SKIN.url and its metadata.model) as
	// { hash, slim? }: the hash at the end of its textures.minecraft.net address, and whether it has 3-pixel arms.
	// null when there's none.
	public static JsonObject skinOf(PropertyMap properties) {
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
}
