package dev.mcserverstats.liveview.mc;

import java.util.List;
import java.util.Map;
import java.util.WeakHashMap;
import net.minecraft.network.chat.Component;
import net.minecraft.network.syncher.SynchedEntityData;
import net.minecraft.world.entity.Display;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.state.BlockState;

/**
 * What a text, item or block display shows and how (2.29.0), read on the server thread.
 *
 * <p>The game keeps all of it in the entity's synced data and its getters are private, so it's read from the values the
 * server sends to players: {@code SynchedEntityData.getNonDefaultValues()} (public, null when everything is as it
 * starts), each with the number it has in the protocol. VERIFIED by javap on the 1.20.1 to 26.4.1 jars: {@code Entity}
 * has 0 to 7; {@code Display} goes on with when the interpolation starts and how long it takes, from 1.20.2 how long
 * moving takes, then translation, scale, left and right rotation, billboard, brightness, view range, shadow radius and
 * strength, width, height and glow color; and then what each kind has of its own. A value that isn't of the type
 * expected is left at its default.
 */
final class Displays {
	//#if MC >= 1.20.2
	private static final int FIRST = 11;
	//#else
	//$$ private static final int FIRST = 10;
	//#endif
	private static final int OWN = FIRST + 12;
	private static final String[] CONTEXTS = {"none", "thirdperson_lefthand", "thirdperson_righthand", "firstperson_lefthand",
			"firstperson_righthand", "head", "gui", "ground", "fixed", "on_shelf"};
	private static final int MAX_TEXT = 8192;

	/** Text as JSON, by the display showing it: a component is only read again once it's another one. */
	private static final Map<Display, Text> TEXTS = new WeakHashMap<>();

	private record Text(Component component, String json) {
	}

	/**
	 * @param json  {@code {"b":billboard,"d":interpolation ticks,"m":[translation 3, left rotation 4, scale 3, right rotation 4]}}
	 *              with, for text, {@code "text":[[text, rgb, flags]...],"w":line width,"bg":argb,"o":opacity,"f":flags}, and
	 *              for an item, {@code "ctx"}: the display context it's drawn in
	 * @param item  what an item display shows, or null
	 * @param block the state a block display shows, or null
	 * @param light the brightness it's given instead of what's around it (sky in the high nibble, block in the low), or -1
	 */
	record Shown(String json, ItemStack item, String block, int light) {
	}

	private Displays() {
	}

	static Shown read(Display entity) {
		Object[] v = new Object[OWN + 5];
		List<SynchedEntityData.DataValue<?>> set = entity.getEntityData().getNonDefaultValues();
		if (set != null) {
			for (SynchedEntityData.DataValue<?> value : set) {
				if (value.id() >= 0 && value.id() < v.length) {
					v[value.id()] = value.value();
				}
			}
		}
		StringBuilder out = new StringBuilder("{\"b\":").append(number(v[FIRST + 4], 0).intValue())
				.append(",\"d\":").append(number(v[9], 0).intValue()).append(",\"m\":[");
		vector(out, v[FIRST], 0f);
		quaternion(out.append(','), v[FIRST + 2]);
		vector(out.append(','), v[FIRST + 1], 1f);
		quaternion(out.append(','), v[FIRST + 3]);
		out.append(']');
		ItemStack item = null;
		String block = null;
		if (entity instanceof Display.TextDisplay) {
			out.append(",\"text\":").append(text(entity, v[OWN] instanceof Component c ? c : Component.empty()))
					.append(",\"w\":").append(number(v[OWN + 1], 200).intValue())
					.append(",\"bg\":").append(number(v[OWN + 2], 0x40000000).intValue())
					.append(",\"o\":").append(number(v[OWN + 3], -1).intValue() & 255)
					.append(",\"f\":").append(number(v[OWN + 4], 0).intValue());
		} else if (entity instanceof Display.ItemDisplay) {
			item = v[OWN] instanceof ItemStack stack ? stack : ItemStack.EMPTY;
			int context = number(v[OWN + 1], 0).intValue();
			out.append(",\"ctx\":\"").append(CONTEXTS[context >= 0 && context < CONTEXTS.length ? context : 0]).append('"');
		} else if (entity instanceof Display.BlockDisplay) {
			block = v[OWN] instanceof BlockState state && !state.isAir() ? TerrainSampler.name(state) : "minecraft:air";
		}
		// Brightness.pack: block light << 4 | sky light << 20
		int bright = number(v[FIRST + 5], -1).intValue();
		return new Shown(out.append('}').toString(), item, block, bright < 0 ? -1 : (bright >> 20 & 15) << 4 | (bright >> 4 & 15));
	}

	private static String text(Display entity, Component component) {
		Text had = TEXTS.get(entity);
		if (had == null || had.component != component) {
			String json = Stacks.line(component);
			had = new Text(component, json.length() > MAX_TEXT ? "[]" : json);
			TEXTS.put(entity, had);
		}
		return had.json;
	}

	private static Number number(Object value, int otherwise) {
		return value instanceof Number n ? n : otherwise;
	}

	// (from 26.1 these are read-only views, Vector3fc and Quaternionfc, which the older classes are too)
	private static void vector(StringBuilder out, Object value, float otherwise) {
		if (value instanceof org.joml.Vector3fc t) {
			round(round(round(out, t.x()).append(','), t.y()).append(','), t.z());
		} else {
			round(round(round(out, otherwise).append(','), otherwise).append(','), otherwise);
		}
	}

	private static void quaternion(StringBuilder out, Object value) {
		if (value instanceof org.joml.Quaternionfc q) {
			round(round(round(round(out, q.x()).append(','), q.y()).append(','), q.z()).append(','), q.w());
		} else {
			out.append("0,0,0,1");
		}
	}

	private static StringBuilder round(StringBuilder out, float value) {
		return out.append(Float.isFinite(value) ? Math.round(value * 10000f) / 10000f : 0f);
	}
}
