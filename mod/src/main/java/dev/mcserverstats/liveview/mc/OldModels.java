package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.mc.ModelTree.Part;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Finishes the entity models of the versions before 26.1, whose shape was partly in the code that drew them.
 *
 * <p>Mojang moved that into the models a piece at a time: 1.21.2 took in most mobs' sizes, how they stand and what a baby looks
 * like, 1.21.4 the horses' sizes, 1.21.5 made saddles models of their own, and 1.21.9 each piece of armor. The page draws a model as it is, so this
 * does the same to an older one, and what the page is sent means the same whatever the version.
 *
 * <p>VERIFIED by javap on the 1.20.1 and 1.21.1 renderers and models ({@code scale}, {@code setupAnim} and the numbers
 * {@code AgeableListModel} is made with), and by comparing the result, part by part, with the models 1.21.3 has itself.
 */
final class OldModels {
	private static final float PI = (float) Math.PI;

	/** Parts the game shows only at times, such as when a horse has a saddle; they were in the mob's own model. */
	private static final Set<String> HIDDEN = Set.of("cloak", "ear", "saddle", "bridle", "reins", "head_saddle", "mouth_saddle_wrap",
			"left_saddle_line", "right_saddle_line", "left_saddle_mouth", "right_saddle_mouth", "water_patch", "wind_bottom");

	/** Parts that were made to copy another's pose every frame, and that part. */
	private static final Map<String, String> FOLLOWS = Map.ofEntries(Map.entry("hat", "head"), Map.entry("jacket", "body"),
			Map.entry("left_sleeve", "left_arm"), Map.entry("right_sleeve", "right_arm"), Map.entry("left_pants", "left_leg"),
			Map.entry("right_pants", "right_leg"), Map.entry("beak", "head"), Map.entry("red_thing", "head"),
			Map.entry("left_ear", "head"), Map.entry("right_ear", "head"), Map.entry("nose", "head"));

	/** Sizes the renderers gave (their {@code scale} methods) until 1.21.2. */
	private static final Map<String, Float> SIZES = Map.ofEntries(Map.entry("cat", 0.8f), Map.entry("cave_spider", 0.7f),
			Map.entry("elder_guardian", 2.35f), Map.entry("evoker", 0.9375f), Map.entry("ghast", 4.5f), Map.entry("giant", 6f),
			Map.entry("husk", 1.0625f), Map.entry("illusioner", 0.9375f), Map.entry("pillager", 0.9375f), Map.entry("polar_bear", 1.2f),
			Map.entry("rabbit", 0.6f), Map.entry("villager", 0.9375f), Map.entry("vindicator", 0.9375f),
			Map.entry("wandering_trader", 0.9375f), Map.entry("witch", 0.9375f), Map.entry("wither_skeleton", 1.2f));
	/** And until 1.21.4. */
	private static final Map<String, Float> HORSE_SIZES = Map.of("horse", 1.1f, "donkey", 0.87f, "mule", 0.92f);

	/**
	 * What {@code AgeableListModel} did to draw a baby from the adult's parts: the head moved and scaled one way, the
	 * rest another. Babies that are only half the adult's size aren't here, since the page does that itself.
	 */
	private record Baby(float headScale, float headY, float headZ, float bodyScale, float bodyY) {
	}

	private static final Set<String> HEADS = Set.of("head", "head_parts", "beak", "red_thing", "left_ear", "right_ear", "nose");
	private static final Baby HUMANOID = new Baby(0.75f, 16, 0, 0.5f, 24);
	private static final Baby HORSE = new Baby(1.5f / 2.7272f, 16.2f, 1.36f, 0.5f, 20);
	private static final Map<String, Baby> BABIES = babies();

	private static Map<String, Baby> babies() {
		Map<String, Baby> out = new LinkedHashMap<>();
		for (String type : List.of("zombie", "husk", "drowned", "zombie_villager", "piglin", "zombified_piglin")) {
			out.put(type, HUMANOID);
		}
		for (String type : List.of("horse", "donkey", "mule", "skeleton_horse", "zombie_horse")) {
			out.put(type, HORSE);
		}
		out.put("cow", new Baby(1, 10, 4, 0.5f, 24));
		out.put("mooshroom", new Baby(1, 10, 4, 0.5f, 24));
		out.put("sheep", new Baby(1, 8, 4, 0.5f, 24));
		out.put("pig", new Baby(1, 4, 4, 0.5f, 24));
		out.put("chicken", new Baby(1, 5, 2, 0.5f, 24));
		out.put("wolf", new Baby(1, 5, 2, 0.5f, 24));
		out.put("cat", new Baby(0.75f, 10, 4, 0.5f, 24));
		out.put("ocelot", new Baby(0.75f, 10, 4, 0.5f, 24));
		out.put("fox", new Baby(0.75f, 8, 3.35f, 0.5f, 24));
		out.put("goat", new Baby(0.6f, 19, 1, 0.5f, 24));
		out.put("hoglin", new Baby(1.5f / 1.9f, 8, 6, 0.5f, 24));
		out.put("zoglin", new Baby(1.5f / 1.9f, 8, 6, 0.5f, 24));
		out.put("polar_bear", new Baby(1.5f / 2.25f, 16, 4, 0.5f, 24));
		out.put("panda", new Baby(1.5f / 2.7f, 23, 4.8f, 1 / 3f, 49));
		out.put("turtle", new Baby(1 / 6f, 120, 0, 1 / 6f, 120));
		out.put("rabbit", new Baby(0.56666666f, 22, 2, 0.4f, 36));
		out.put("camel", new Baby(0.45f, 29.35f, 0, 0.45f, 29.35f));
		out.put("armadillo", new Baby(0.6f, 16.02f, 0, 0.6f, 16.02f));
		return out;
	}

	/**
	 * Armor was two models with every part in each, and the game showed some of them for each piece (HumanoidArmorLayer's
	 * {@code setPartVisibility}): the piece's name since 1.21.9, the model it's drawn from, and its parts.
	 */
	private record Piece(String name, String from, Set<String> parts) {
	}

	private static final List<Piece> PIECES = List.of(new Piece("#helmet", "#outer_armor", Set.of("head", "hat")),
			new Piece("#chestplate", "#outer_armor", Set.of("body", "left_arm", "right_arm")),
			new Piece("#leggings", "#inner_armor", Set.of("body", "left_leg", "right_leg")),
			new Piece("#boots", "#outer_armor", Set.of("left_leg", "right_leg")));

	private OldModels() {
	}

	/** Changes and adds to an older version's models, by layer ({@code minecraft:pig#main}). */
	static void finish(Map<String, ModelTree> layers) {
		// 1.21.2 is when babies got models of their own, along with everything else that's done here but the horses' sizes.
		boolean before1212 = layers.keySet().stream().noneMatch(key -> key.contains("_baby#"));
		armor(layers); // first, so that what's done to a mob's model is done to its armor too
		if (before1212) {
			cape(layers);
			arrow(layers);
		}
		for (Map.Entry<String, ModelTree> layer : layers.entrySet()) {
			ModelTree model = layer.getValue();
			if (layer.getKey().endsWith("#main")) {
				hide(model.root);
			}
			follow(model.root);
			if (before1212) {
				stand(type(layer.getKey()), model);
			}
		}
		if (before1212) {
			addBabies(layers);
		}
		for (Map.Entry<String, ModelTree> layer : layers.entrySet()) {
			String type = type(layer.getKey());
			String adult = type.replace("_baby", "");
			Part root = layer.getValue().root;
			// a baby rabbit's size is all in how it's made from the adult
			if (before1212 && SIZES.containsKey(adult) && !type.equals("rabbit_baby")) {
				size(root, SIZES.get(adult));
			} else if (HORSE_SIZES.containsKey(adult) && root.pose[6] == 1) {
				size(root, HORSE_SIZES.get(adult));
			}
		}
	}

	/** One model for each piece of armor, as it's been since 1.21.9. */
	private static void armor(Map<String, ModelTree> layers) {
		Map<String, ModelTree> added = new LinkedHashMap<>();
		for (Map.Entry<String, ModelTree> layer : layers.entrySet()) {
			for (Piece piece : PIECES) {
				if (layer.getKey().endsWith(piece.from())) {
					ModelTree model = layer.getValue().copy();
					model.root.children.keySet().retainAll(piece.parts());
					added.put(layer.getKey().replace(piece.from(), piece.name()), model);
				}
			}
		}
		layers.keySet().removeIf(key -> key.endsWith("#inner_armor") || key.endsWith("#outer_armor"));
		layers.putAll(added);
	}

	private static String type(String key) {
		return key.substring(key.indexOf(':') + 1, key.indexOf('#') < 0 ? key.length() : key.indexOf('#'));
	}

	/** As Mojang does it since (MeshTransformer.scaling): about the ground, which is 24.016 below a model's origin. */
	private static void size(Part root, float scale) {
		root.place(0, 0, 0, scale, scale, scale);
		root.pose[1] += 24.016f * (1 - scale);
	}

	private static void hide(Part part) {
		part.children.keySet().removeAll(HIDDEN);
		part.children.values().forEach(OldModels::hide);
	}

	private static void follow(Part root) {
		for (Map.Entry<String, String> pair : FOLLOWS.entrySet()) {
			Part part = root.children.get(pair.getKey());
			Part leader = root.children.get(pair.getValue());
			// (a cod's nose is a part of its own, in front of its head)
			if (part == null || leader == null || !pair.getKey().equals("hat") && (part.pose[1] != leader.pose[1] || part.pose[2] != leader.pose[2])) {
				continue;
			}
			root.children.remove(pair.getKey());
			part.pose[0] = part.pose[1] = part.pose[2] = 0;
			for (int i = 6; i < 9; i++) {
				part.pose[i] /= leader.pose[i];
			}
			leader.children.put(pair.getKey(), part);
		}
	}

	/** The cape was a part of the player's own model, drawn apart from it. */
	private static void cape(Map<String, ModelTree> layers) {
		ModelTree player = layers.get("minecraft:player#main");
		Part cloak = player == null ? null : player.root.children.get("cloak");
		if (cloak == null || layers.containsKey("minecraft:player#cape")) {
			return;
		}
		Part cape = cloak.copy().turn(0, PI, 0);
		cape.pose[2] = 2;
		Part body = Part.at(0, 0, 0);
		body.children.put("cape", cape);
		Part root = Part.at(0, 0, 0);
		root.children.put("body", body);
		layers.put("minecraft:player#cape", new ModelTree(player.textureWidth, player.textureHeight, root));
	}

	/** Arrows had no model: ArrowRenderer drew two crossed planes and the fletching's square itself. */
	private static void arrow(Map<String, ModelTree> layers) {
		Part back = new Part(-11, 0, 0, PI / 4, 0, 0, 0.8f, 0.8f, 0.8f);
		back.cubes.add(new float[] {0, -2.5f, -2.5f, 0, 5, 5, 0, 0, 0, 0, 0, 0, 1, 1, 63});
		Part root = new Part(0, 0, 0, 0, 0, 0, 0.9f, 0.9f, 0.9f);
		root.children.put("back", back);
		for (int i = 0; i < 2; i++) {
			Part plane = Part.at(0, 0, 0).turn(PI / 4 + i * PI / 2, 0, 0);
			plane.cubes.add(new float[] {-12, -2, 0, 16, 4, 0, 0, 0, 0, 0, 0, 0, 1, 0.8f, 63});
			root.children.put("cross_" + (i + 1), plane);
		}
		layers.putIfAbsent("minecraft:arrow#main", new ModelTree(32, 32, root));
	}

	/** How a mob stands when it's still, for those whose model left it to the animation ({@code setupAnim}). */
	private static void stand(String type, ModelTree model) {
		Part root = model.root;
		switch (type) {
			case "spider", "cave_spider" -> {
				String[] legs = {"front_leg", "middle_front_leg", "middle_hind_leg", "hind_leg"};
				float[] yaw = {PI / 4, PI / 8, -PI / 8, -PI / 4};
				for (int i = 0; i < legs.length; i++) {
					float roll = i == 0 || i == 3 ? PI / 4 : 0.58119464f;
					turn(root, "left_" + legs[i], 0, yaw[i], roll);
					turn(root, "right_" + legs[i], 0, -yaw[i], -roll);
				}
			}
			case "parrot" -> {
				turn(root, "body", 0.4937f, 0, 0);
				turn(root, "tail", 1.015f, 0, 0);
				for (String side : new String[] {"left", "right"}) {
					turn(root, side + "_wing", -0.6981f, -PI, 0);
					turn(root, side + "_leg", -0.0299f, 0, 0);
				}
				if (root.children.get("head") != null) {
					turn(root.children.get("head"), "feather", -0.2214f, 0, 0);
				}
			}
			case "evoker_fangs" -> {
				turn(root, "lower_jaw", 0, PI, PI * 1.35f);
				turn(root, "upper_jaw", 0, 0, PI * 0.65f);
			}
			case "horse", "donkey", "mule", "skeleton_horse", "zombie_horse" -> {
				for (String leg : new String[] {"left_front_leg", "right_front_leg"}) {
					if (root.children.get(leg) != null) {
						root.children.get(leg).pose[2] = -10;
					}
				}
			}
			case "salmon" -> root.pose[2] = -7.2f;
			case "bat" -> {
				// 1.20.3 made the bat anew, with a smaller texture and at its own size
				if (model.textureWidth == 64) {
					turn(root, "body", PI / 4, 0, 0);
					size(root, 0.35f);
				}
			}
			case "ender_dragon" -> dragon(root);
			case "end_crystal" -> crystal(root);
			default -> {
			}
		}
	}

	private static void turn(Part parent, String name, float xRot, float yRot, float zRot) {
		Part part = parent.children.get(name);
		if (part != null) {
			part.turn(xRot, yRot, zRot);
		}
	}

	/** The dragon had one piece of spine, drawn five times for its neck and twelve for its tail. */
	private static void dragon(Part root) {
		Part spine = root.children.remove("neck");
		Part head = root.children.get("head");
		if (spine == null || head == null) {
			return;
		}
		for (int i = 0; i < 17; i++) {
			Part piece = spine.copy();
			piece.pose[1] = i < 5 ? 20 : 10;
			piece.pose[2] = i < 5 ? -12 - i * 10 : 60 + (i - 5) * 10;
			root.children.put(i < 5 ? "neck" + i : "tail" + (i - 5), piece);
		}
		head.pose[1] = 20;
		head.pose[2] = -62;
		for (String side : new String[] {"left", "right"}) {
			leg(root, side + "_front", 1.3f, -0.5f);
			leg(root, side + "_hind", 1, 0.5f);
		}
	}

	private static void leg(Part root, String name, float thigh, float shin) {
		Part leg = root.children.get(name + "_leg");
		Part tip = leg == null ? null : leg.children.get(name + "_leg_tip");
		if (tip != null) {
			leg.turn(thigh, 0, 0);
			tip.turn(shin, 0, 0);
			turn(tip, name + "_foot", 0.75f, 0, 0);
		}
	}

	/** An end crystal's glass was drawn twice, one inside the other and the core in both. */
	private static void crystal(Part root) {
		Part outer = root.children.remove("glass");
		Part core = root.children.remove("cube");
		if (outer == null || core == null) {
			return;
		}
		Part inner = outer.copy();
		inner.place(0, 0, 0, 0.875f, 0.875f, 0.875f);
		core.place(0, 0, 0, 0.765625f, 0.765625f, 0.765625f);
		outer.pose[1] = 24;
		inner.children.put("cube", core);
		outer.children.put("inner_glass", inner);
		root.children.put("outer_glass", outer);
	}

	private static void addBabies(Map<String, ModelTree> layers) {
		Map<String, ModelTree> added = new LinkedHashMap<>();
		for (Map.Entry<String, ModelTree> layer : layers.entrySet()) {
			String type = type(layer.getKey());
			Baby shape = BABIES.get(type);
			boolean llama = type.equals("llama") || type.equals("trader_llama");
			if (shape == null && !llama) {
				continue;
			}
			ModelTree baby = layer.getValue().copy();
			// A foal has longer legs of its own, which were in the horse's model beside its legs.
			for (String leg : new String[] {"left_front", "right_front", "left_hind", "right_hind"}) {
				layer.getValue().root.children.remove(leg + "_baby_leg");
				Part own = baby.root.children.remove(leg + "_baby_leg");
				Part adult = baby.root.children.get(leg + "_leg");
				if (own != null && adult != null) {
					adult.cubes.clear();
					adult.cubes.addAll(own.cubes);
				}
			}
			for (Map.Entry<String, Part> child : baby.root.children.entrySet()) {
				String name = child.getKey();
				Part part = child.getValue();
				if (llama) {
					// LlamaModel.renderToBuffer squeezes each piece its own way
					if (name.equals("head")) {
						part.place(0, 21, 3.52f, 0.71428573f, 0.64935064f, 0.7936508f);
					} else if (name.equals("body")) {
						part.place(0, 33, 0, 0.625f, 0.45454544f, 0.45454544f);
					} else {
						part.place(0, 33, 0, 0.45454544f, 0.41322312f, 0.45454544f);
					}
				} else if (HEADS.contains(name)) {
					part.place(0, shape.headY(), shape.headZ(), shape.headScale(), shape.headScale(), shape.headScale());
				} else {
					part.place(0, shape.bodyY(), 0, shape.bodyScale(), shape.bodyScale(), shape.bodyScale());
				}
			}
			added.put(layer.getKey().replace("#", "_baby#"), baby);
		}
		layers.putAll(added);
	}
}
