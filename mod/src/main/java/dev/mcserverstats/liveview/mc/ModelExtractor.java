package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import org.joml.Vector3fc;

/**
 * Reads Minecraft's own entity geometry out of the client jar.
 *
 * <p>Entity models are Java code ({@code createBodyLayer()} methods), not resource files. The client's
 * {@code LayerDefinitions.createRoots()} returns every model as plain data: a tree of {@code PartDefinition}s, each
 * with a {@code PartPose} and a list of {@code CubeDefinition}s, plus the texture size in a {@code MaterialDefinition}.
 * A dedicated server has none of those classes, so {@link ClientClasses} loads them from the SHA-1-checked client jar, which
 * before 26.1 is obfuscated and takes Mojang's published mappings to read. In single-player the client classes are
 * already loaded and come from the parent. Nothing from the jar or the mappings is bundled in the mod.
 *
 * <p>Versions before 26.1 also kept some of a mob's shape outside its model; {@link OldModels} puts it back.
 *
 * <p>VERIFIED by javap on the 26.2 merged jar, and by running this exact path against the 26.2 server jar plus its bundled
 * libraries (358 layers once {@code Bootstrap} has run, which it has on a running server):
 * {@code LayerDefinitions.createRoots()} returns {@code Map<ModelLayerLocation, LayerDefinition>};
 * {@code LayerDefinition} fields {@code mesh} (MeshDefinition) and {@code material} (MaterialDefinition: {@code xTexSize},
 * {@code yTexSize}); {@code MeshDefinition.getRoot()}; {@code PartDefinition} fields {@code cubes}, {@code partPose},
 * {@code children}; {@code CubeDefinition} fields {@code origin}/{@code dimensions} (joml {@code Vector3fc}),
 * {@code grow} (CubeDeformation: {@code growX/Y/Z}), {@code mirror}, {@code texCoord}/{@code texScale} (UVPair record
 * {@code u()}, {@code v()}), {@code visibleFaces} (Set of Direction); {@code PartPose} record accessors x, y, z, xRot,
 * yRot, zRot, xScale, yScale, zScale. Before 1.21.2 PartPose has no scale. Only reflection is used, so the mod has no
 * compile-time link to client classes.
 */
public final class ModelExtractor {
	private static final Map<String, String> ALIASES = Map.ofEntries(
			Map.entry("minecraft:pufferfish", "minecraft:pufferfish_small"),
			Map.entry("minecraft:tropical_fish", "minecraft:tropical_fish_small"),
			Map.entry("minecraft:camel_husk", "minecraft:camel"),
			Map.entry("minecraft:killer_bunny", "minecraft:rabbit"),
			Map.entry("minecraft:mannequin", "minecraft:player"),
			Map.entry("minecraft:spectral_arrow", "minecraft:arrow"),
			Map.entry("minecraft:breeze_wind_charge", "minecraft:wind_charge"),
			Map.entry("minecraft:boat", "minecraft:boat/oak"),
			Map.entry("minecraft:chest_boat", "minecraft:chest_boat/oak"),
			Map.entry("minecraft:bamboo_raft", "minecraft:boat/bamboo"),
			Map.entry("minecraft:bamboo_chest_raft", "minecraft:chest_boat/bamboo"));

	/** Fish with more than one model: what {@link Looks} calls the ones that aren't the main one, and their layers. */
	private static final Map<String, Map<String, String>> FISH = Map.of(
			"minecraft:tropical_fish", Map.of("large", "minecraft:tropical_fish_large"),
			"minecraft:salmon", Map.of("small", "minecraft:salmon_small", "large", "minecraft:salmon_large"),
			"minecraft:pufferfish", Map.of("medium", "minecraft:pufferfish_medium", "big", "minecraft:pufferfish_big"));

	/** Vanilla's humanoid armor layers, in Liveview's slot order: head, chest, legs, feet. */
	private static final String[] ARMOR_PIECES = {"#helmet", "#chestplate", "#leggings", "#boots"};

	private static final Set<String> SPECIAL_ITEM_LAYERS = Set.of(
			"chest", "double_chest_left", "double_chest_right", "shulker_box", "shield", "trident", "conduit", "decorated_pot_base", "decorated_pot_sides", "bell",
			"player_head", "skeleton_skull", "wither_skeleton_skull", "zombie_head", "creeper_head", "piglin_head", "dragon_skull");

	private ModelExtractor() {
	}

	/** Mojang's mappings for the client jar, fetched only when they turn out to be needed. */
	public interface Mappings {
		Path get() throws Exception;
	}

	/** Returns the models JSON (see {@code mod/PROTOCOL.md}, "Rendering additions"), or null if extraction failed. */
	public static byte[] extract(Path clientJar, Mappings mappings) {
		try {
			boolean obfuscated = ClientClasses.isObfuscated(clientJar);
			Path names = obfuscated ? mappings.get() : null;
			long start = System.nanoTime();
			ClassLoader server = ModelExtractor.class.getClassLoader();
			Map<String, ModelTree> layers;
			try (ClientClasses client = obfuscated ? ClientClasses.obfuscated(clientJar, names, server) : ClientClasses.named(clientJar, server)) {
				layers = read(client);
			}
			if (obfuscated) {
				OldModels.finish(layers);
			}
			Map<String, String[]> entities = mapEntities(layers.keySet());
			Set<String> wanted = new TreeSet<>(Set.of("minecraft:player#main", "minecraft:player_slim#main", "minecraft:player#cape"));
			for (String piece : ARMOR_PIECES) {
				for (String player : new String[] {"minecraft:player", "minecraft:player_slim"}) {
					if (layers.containsKey(player + piece)) {
						wanted.add(player + piece);
					}
				}
			}
			// Climate variants with their own geometry: cold_pig, warm_cow, cold_chicken and so on (PigVariant.ModelType etc.).
			Map<String, Map<String, String>> variantLayers = new LinkedHashMap<>();
			for (Map.Entry<String, String[]> entry : entities.entrySet()) {
				String main = entry.getValue()[0];
				int colon = main.indexOf(':');
				String ns = main.substring(0, colon + 1);
				String path = main.substring(colon + 1, main.length() - "#main".length());
				for (String climate : new String[] {"cold", "warm"}) {
					String key = ns + climate + "_" + path + "#main";
					if (layers.containsKey(key)) {
						variantLayers.computeIfAbsent(entry.getKey(), k -> new LinkedHashMap<>()).put(climate, key);
						wanted.add(key);
						String baby = ns + climate + "_" + path + "_baby#main";
						if (layers.containsKey(baby)) {
							variantLayers.get(entry.getKey()).put(climate + "_baby", baby);
							wanted.add(baby);
						}
					}
				}
			}
			for (Map.Entry<String, Map<String, String>> fish : FISH.entrySet()) {
				// (sorted, so that the same jar always makes the same file)
				for (Map.Entry<String, String> size : new TreeMap<>(fish.getValue()).entrySet()) {
					String key = size.getValue() + "#main";
					if (entities.containsKey(fish.getKey()) && layers.containsKey(key)) {
						variantLayers.computeIfAbsent(fish.getKey(), k -> new LinkedHashMap<>()).put(size.getKey(), key);
						wanted.add(key);
						wanted.add(size.getValue() + "#pattern");
					}
				}
			}
			Map<String, String[]> armorLayers = new LinkedHashMap<>();
			Map<String, String[]> babyArmorLayers = new LinkedHashMap<>();
			for (Map.Entry<String, String[]> entry : entities.entrySet()) {
				String[] pieces = armorPieces(entry.getValue()[0], layers, wanted);
				if (pieces != null) {
					armorLayers.put(entry.getKey(), pieces);
				}
				String[] babyPieces = entry.getValue()[1] != null ? armorPieces(entry.getValue()[1], layers, wanted) : null;
				if (babyPieces != null) {
					babyArmorLayers.put(entry.getKey(), babyPieces);
				}
			}
			for (String[] pair : entities.values()) {
				wanted.add(pair[0]);
				if (pair[1] != null) {
					wanted.add(pair[1]);
				}
				for (int i = 2; i < pair.length; i++) {
					wanted.add(pair[i]);
				}
				wanted.addAll(babyOverlays(pair, layers));
			}
			// Item special renderers (chests, shulker boxes, heads, shields, tridents, conduits, decorated pots, bells)
			// draw these block-entity layers in inventories and hands.
			for (String key : layers.keySet()) {
				String path = key.substring(key.indexOf(':') + 1, key.indexOf('#') < 0 ? key.length() : key.indexOf('#'));
				if (SPECIAL_ITEM_LAYERS.contains(path)) {
					wanted.add(key);
				}
			}
			StringBuilder out = new StringBuilder(256 * 1024);
			out.append("{\"layers\":{");
			boolean first = true;
			int written = 0;
			for (String key : wanted) {
				ModelTree layer = layers.get(key);
				if (layer == null) {
					continue;
				}
				if (!first) {
					out.append(',');
				}
				first = false;
				string(out, key);
				out.append(':');
				layer.write(out);
				written++;
			}
			out.append("},\"entities\":{");
			first = true;
			for (Map.Entry<String, String[]> entry : entities.entrySet()) {
				if (!first) {
					out.append(',');
				}
				first = false;
				string(out, entry.getKey());
				out.append(":{\"main\":");
				string(out, entry.getValue()[0]);
				if (entry.getValue()[1] != null) {
					out.append(",\"baby\":");
					string(out, entry.getValue()[1]);
					if (obfuscated) {
						out.append(",\"babyWearsAdult\":true");
					}
				}
				Map<String, String> climates = variantLayers.get(entry.getKey());
				if (climates != null) {
					out.append(",\"variants\":{");
					boolean firstClimate = true;
					for (Map.Entry<String, String> climate : climates.entrySet()) {
						if (!firstClimate) {
							out.append(',');
						}
						firstClimate = false;
						string(out, climate.getKey());
						out.append(':');
						string(out, climate.getValue());
					}
					out.append('}');
				}
				armorJson(out, "armor", armorLayers.get(entry.getKey()));
				armorJson(out, "babyArmor", babyArmorLayers.get(entry.getKey()));
				if (entry.getValue().length > 2) {
					out.append(",\"overlays\":[");
					for (int i = 2; i < entry.getValue().length; i++) {
						if (i > 2) {
							out.append(',');
						}
						string(out, entry.getValue()[i]);
					}
					out.append(']');
				}
				List<String> babyOverlays = babyOverlays(entry.getValue(), layers);
				if (!babyOverlays.isEmpty()) {
					out.append(",\"babyOverlays\":[");
					for (int i = 0; i < babyOverlays.size(); i++) {
						if (i > 0) {
							out.append(',');
						}
						string(out, babyOverlays.get(i));
					}
					out.append(']');
				}
				out.append('}');
			}
			out.append("},\"player\":{\"wide\":\"minecraft:player#main\",\"slim\":\"minecraft:player_slim#main\",\"cape\":\"minecraft:player#cape\"");
			for (String player : new String[] {"wide", "slim"}) {
				String base = player.equals("wide") ? "minecraft:player" : "minecraft:player_slim";
				out.append(",\"").append(player).append("Armor\":[");
				for (int i = 0; i < ARMOR_PIECES.length; i++) {
					if (i > 0) {
						out.append(',');
					}
					if (layers.containsKey(base + ARMOR_PIECES[i])) {
						string(out, base + ARMOR_PIECES[i]);
					} else {
						out.append("null");
					}
				}
				out.append(']');
			}
			out.append("}}");
			LogOnce.logger().info(
					"Liveview read {} entity models ({} mob types) from the client jar in {} ms",
					written,
					entities.size(),
					(System.nanoTime() - start) / 1_000_000L);
			return out.toString().getBytes(StandardCharsets.UTF_8);
		} catch (Throwable thrown) {
			LogOnce.warn("model-extract", "Liveview could not read entity models from the client jar; mobs stay boxes", thrown);
			return null;
		}
	}

	/** The armor layers that go with a mob's main (or baby) layer, in slot order, and adds them to those wanted; null if it wears none. */
	private static String[] armorPieces(String main, Map<String, ModelTree> layers, Set<String> wanted) {
		String base = main.substring(0, main.length() - "#main".length());
		String[] pieces = new String[ARMOR_PIECES.length];
		boolean any = false;
		for (int i = 0; i < ARMOR_PIECES.length; i++) {
			if (layers.containsKey(base + ARMOR_PIECES[i])) {
				pieces[i] = base + ARMOR_PIECES[i];
				wanted.add(pieces[i]);
				any = true;
			}
		}
		return any ? pieces : null;
	}

	private static void armorJson(StringBuilder out, String name, String[] pieces) {
		if (pieces == null) {
			return;
		}
		out.append(",\"").append(name).append("\":[");
		for (int i = 0; i < pieces.length; i++) {
			if (i > 0) {
				out.append(',');
			}
			if (pieces[i] == null) {
				out.append("null");
			} else {
				string(out, pieces[i]);
			}
		}
		out.append(']');
	}

	/** Entity type id -> {main layer, baby layer or null}, by name, then by the alias table. */
	private static Map<String, String[]> mapEntities(Collection<String> layerKeys) {
		Set<String> keys = Set.copyOf(layerKeys);
		Map<String, String[]> out = new LinkedHashMap<>();
		for (Identifier id : BuiltInRegistries.ENTITY_TYPE.keySet()) {
			String type = id.toString();
			String base = ALIASES.getOrDefault(type, type);
			// (before 1.21.2 there was one boat and one chest_boat, whatever the wood: those are aliases)
			if (!ALIASES.containsKey(type) && (type.endsWith("_boat") || type.endsWith("_raft"))) {
				String wood = id.getPath().replace("_chest_boat", "").replace("_chest_raft", "").replace("_boat", "").replace("_raft", "");
				base = id.getNamespace() + ":" + (id.getPath().contains("chest") ? "chest_boat/" : "boat/") + wood;
			}
			String main = base + "#main";
			if (!keys.contains(main)) {
				continue;
			}
			// (a small sulfur cube is its baby)
			String baby = base + (type.equals("minecraft:sulfur_cube") ? "_small" : "_baby") + "#main";
			// Layers vanilla draws on top of the body with their own texture: sheep wool (its fur, before 1.21.2), slime gel, the
			// clothing overlay of drowned, strays, bogged and parched, what's inside a sulfur cube, and a tropical fish's pattern.
			List<String> layers = new java.util.ArrayList<>(List.of(main));
			layers.add(keys.contains(baby) ? baby : null);
			for (String overlay : new String[] {"#wool", "#fur", "#outer", "#inner", "#pattern"}) {
				if (keys.contains(base + overlay)) {
					layers.add(base + overlay);
				}
			}
			out.put(type, layers.toArray(String[]::new));
		}
		return out;
	}

	/** What a baby with a model of its own wears over it: a lamb its wool, a small drowned its clothes. */
	private static List<String> babyOverlays(String[] entity, Map<String, ModelTree> layers) {
		List<String> out = new java.util.ArrayList<>();
		for (int i = 2; entity[1] != null && i < entity.length; i++) {
			String baby = entity[1].replace("#main", entity[i].substring(entity[i].indexOf('#')));
			if (layers.containsKey(baby)) {
				out.add(baby);
			}
		}
		return out;
	}

	/** Every model the client has, by layer ({@code minecraft:pig#main}). */
	private static Map<String, ModelTree> read(ClientClasses client) throws ReflectiveOperationException {
		Reflect reflect = new Reflect(client);
		Map<String, ModelTree> layers = new TreeMap<>();
		for (Map.Entry<?, ?> entry : ((Map<?, ?>) client.method("net.minecraft.client.model.geom.LayerDefinitions", "createRoots").invoke(null)).entrySet()) {
			String key = entry.getKey().toString();
			try {
				layers.put(key, reflect.layer(entry.getValue()));
			} catch (ReflectiveOperationException | RuntimeException e) {
				LogOnce.warn("model-layer-" + key, "Liveview could not read model layer " + key + "; that mob stays a box", e);
			}
		}
		return layers;
	}

	/** Reflection over the client model classes, resolved once. */
	private static final class Reflect {
		private static final String GEOMETRY = "net.minecraft.client.model.geom.";
		private static final String BUILDERS = GEOMETRY + "builders.";
		private static final String[] POSE = {"x", "y", "z", "xRot", "yRot", "zRot", "xScale", "yScale", "zScale"};
		private final Field mesh;
		private final Field material;
		private final Field texW;
		private final Field texH;
		private final Method getRoot;
		private final Field cubes;
		private final Field partPose;
		private final Field children;
		private final Field origin;
		private final Field dimensions;
		private final Field grow;
		private final Field mirror;
		private final Field texCoord;
		private final Field texScale;
		private final Field visibleFaces;
		private final Field growX;
		private final Field growY;
		private final Field growZ;
		private final Field u;
		private final Field v;
		private final Map<String, Field> pose = new HashMap<>();

		Reflect(ClientClasses client) throws ReflectiveOperationException {
			mesh = field(client, BUILDERS + "LayerDefinition", "mesh");
			material = field(client, BUILDERS + "LayerDefinition", "material");
			texW = field(client, BUILDERS + "MaterialDefinition", "xTexSize");
			texH = field(client, BUILDERS + "MaterialDefinition", "yTexSize");
			getRoot = client.method(BUILDERS + "MeshDefinition", "getRoot");
			cubes = field(client, BUILDERS + "PartDefinition", "cubes");
			partPose = field(client, BUILDERS + "PartDefinition", "partPose");
			children = field(client, BUILDERS + "PartDefinition", "children");
			origin = field(client, BUILDERS + "CubeDefinition", "origin");
			dimensions = field(client, BUILDERS + "CubeDefinition", "dimensions");
			grow = field(client, BUILDERS + "CubeDefinition", "grow");
			mirror = field(client, BUILDERS + "CubeDefinition", "mirror");
			texCoord = field(client, BUILDERS + "CubeDefinition", "texCoord");
			texScale = field(client, BUILDERS + "CubeDefinition", "texScale");
			visibleFaces = field(client, BUILDERS + "CubeDefinition", "visibleFaces");
			growX = field(client, BUILDERS + "CubeDeformation", "growX");
			growY = field(client, BUILDERS + "CubeDeformation", "growY");
			growZ = field(client, BUILDERS + "CubeDeformation", "growZ");
			u = field(client, BUILDERS + "UVPair", "u");
			v = field(client, BUILDERS + "UVPair", "v");
			for (String name : POSE) {
				Field found = client.field(GEOMETRY + "PartPose", name);
				if (found == null && !name.endsWith("Scale")) {
					throw new NoSuchFieldException("PartPose." + name);
				}
				pose.put(name, found);
			}
		}

		private static Field field(ClientClasses client, String owner, String name) throws ReflectiveOperationException {
			Field field = client.field(owner, name);
			if (field == null) {
				throw new NoSuchFieldException(owner + '.' + name);
			}
			return field;
		}

		ModelTree layer(Object layer) throws ReflectiveOperationException {
			Object materialValue = material.get(layer);
			return new ModelTree(texW.getInt(materialValue), texH.getInt(materialValue), part(getRoot.invoke(mesh.get(layer)), 0));
		}

		private ModelTree.Part part(Object part, int depth) throws ReflectiveOperationException {
			if (depth > 32) {
				throw new IllegalStateException("model part tree deeper than 32");
			}
			Object poseValue = partPose.get(part);
			float[] at = new float[POSE.length];
			for (int i = 0; i < at.length; i++) {
				Field field = pose.get(POSE[i]);
				at[i] = field == null ? 1 : field.getFloat(poseValue);
			}
			ModelTree.Part out = new ModelTree.Part(at);
			for (Object cube : (Collection<?>) cubes.get(part)) {
				Vector3fc o = (Vector3fc) origin.get(cube);
				Vector3fc d = (Vector3fc) dimensions.get(cube);
				Object g = grow.get(cube);
				Object tc = texCoord.get(cube);
				Object ts = texScale.get(cube);
				out.cubes.add(new float[] {o.x(), o.y(), o.z(), d.x(), d.y(), d.z(), u.getFloat(tc), v.getFloat(tc),
						growX.getFloat(g), growY.getFloat(g), growZ.getFloat(g), mirror.getBoolean(cube) ? 1 : 0,
						u.getFloat(ts), v.getFloat(ts), faceMask((Set<?>) visibleFaces.get(cube))});
			}
			for (Map.Entry<?, ?> child : ((Map<?, ?>) children.get(part)).entrySet()) {
				out.children.put(String.valueOf(child.getKey()), part(child.getValue(), depth + 1));
			}
			return out;
		}

		/** Bits by Direction name: down 1, up 2, north 4, south 8, west 16, east 32. 63 is every face. */
		private static int faceMask(Set<?> faces) {
			if (faces == null) {
				return 63;
			}
			int mask = 0;
			for (Object face : faces) {
				mask |= switch (String.valueOf(face).toLowerCase(java.util.Locale.ROOT)) {
					case "down" -> 1;
					case "up" -> 2;
					case "north" -> 4;
					case "south" -> 8;
					case "west" -> 16;
					case "east" -> 32;
					default -> 0;
				};
			}
			return mask;
		}
	}

	static void string(StringBuilder out, String value) {
		out.append('"');
		for (int i = 0; i < value.length(); i++) {
			char c = value.charAt(i);
			if (c == '"' || c == '\\') {
				out.append('\\').append(c);
			} else if (c < 0x20) {
				out.append(String.format("\\u%04x", (int) c));
			} else {
				out.append(c);
			}
		}
		out.append('"');
	}
}
