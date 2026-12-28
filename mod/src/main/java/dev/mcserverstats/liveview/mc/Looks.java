package dev.mcserverstats.liveview.mc;

import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.snapshot.Look;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.core.BlockPos;
//#if MC >= 1.21.5
import net.minecraft.core.component.DataComponentType;
import net.minecraft.core.component.DataComponents;
//#endif
import net.minecraft.util.StringRepresentable;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.TamableAnimal;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.LightLayer;
import net.minecraft.world.level.lighting.LevelLightEngine;

/**
 * Reads an entity's {@link Look} on the server thread.
 *
 * <p>VERIFIED by javap on the 26.2 merged jar: {@code Entity implements DataComponentGetter} with
 * {@code get(DataComponentType)}; {@code DataComponents.WOLF_VARIANT, CAT_VARIANT, PIG_VARIANT, COW_VARIANT,
 * CHICKEN_VARIANT, FROG_VARIANT} hold {@code Holder}s of records whose textures are {@code ClientAsset.ResourceTexture}
 * ({@code id()} is the texture id, e.g. {@code minecraft:entity/wolf/wolf_ashen}); {@code WolfVariant.adultInfo/babyInfo}
 * with {@code wild/tame}; {@code CatVariant.assetInfo(boolean baby)}; {@code PigVariant/CowVariant/ChickenVariant
 * .modelAndTexture()} ({@code model()} is a StringRepresentable ModelType, {@code asset()}) and {@code babyTexture()};
 * {@code FrogVariant.assetInfo()}; the enum variants FOX, RABBIT, PARROT, LLAMA, AXOLOTL, HORSE and MOOSHROOM implement
 * StringRepresentable; {@code Sheep.getColor/isSheared}, {@code DyeColor.getTextureDiffuseColor};
 * {@code DataComponents.EQUIPPABLE} ({@code Equippable.assetId()}), {@code DYED_COLOR} ({@code DyedItemColor.rgb()});
 * {@code LivingEntity.getItemBySlot/getMainHandItem}; {@code LightEventListener.getLightValue(BlockPos)}.
 *
 * <p>Before 1.21.5 the animals say it themselves ({@code getVariant()}: VERIFIED by javap on 1.20.1, 1.20.4, 1.20.6, 1.21.1,
 * 1.21.3 and 1.21.4): a texture for cats, frogs and, from 1.20.5, wolves, and a StringRepresentable enum for the rest.
 */
public final class Looks {
	private static final EquipmentSlot[] ARMOR = {EquipmentSlot.HEAD, EquipmentSlot.CHEST, EquipmentSlot.LEGS, EquipmentSlot.FEET};
	//#if MC >= 1.21.5
	private static final List<DataComponentType<?>> ENUM_VARIANTS = List.of(
			DataComponents.FOX_VARIANT, DataComponents.RABBIT_VARIANT, DataComponents.PARROT_VARIANT,
			DataComponents.LLAMA_VARIANT, DataComponents.AXOLOTL_VARIANT, DataComponents.HORSE_VARIANT,
			DataComponents.MOOSHROOM_VARIANT);
	//#endif

	private Looks() {
	}

	public static Look of(Entity entity) {
		try {
			return read(entity);
		} catch (Throwable thrown) {
			LogOnce.warn("look-" + Ids.entityType(entity), "Liveview could not read how a " + Ids.entityType(entity) + " looks", thrown);
			return new Look(0xF0, null, null, null, -1, List.of(), List.of(), "minecraft:air", "minecraft:air", null, 0, -1, -1, Look.Motion.STILL, null);
		}
	}

	private static Look read(Entity entity) {
		boolean baby = entity instanceof LivingEntity living && living.isBaby();
		String texture = null;
		String model = null;
		//#if MC >= 26.1
		var wolf = entity.get(DataComponents.WOLF_VARIANT);
		var cat = entity.get(DataComponents.CAT_VARIANT);
		var pig = entity.get(DataComponents.PIG_VARIANT);
		var cow = entity.get(DataComponents.COW_VARIANT);
		var chicken = entity.get(DataComponents.CHICKEN_VARIANT);
		var frog = entity.get(DataComponents.FROG_VARIANT);
		if (wolf != null) {
			var info = baby ? wolf.value().babyInfo() : wolf.value().adultInfo();
			boolean tame = entity instanceof TamableAnimal tamable && tamable.isTame();
			texture = (tame ? info.tame() : info.wild()).id().toString();
		} else if (cat != null) {
			texture = cat.value().assetInfo(baby).id().toString();
		} else if (pig != null) {
			texture = (baby ? pig.value().babyTexture() : pig.value().modelAndTexture().asset()).id().toString();
			model = pig.value().modelAndTexture().model().getSerializedName();
		} else if (cow != null) {
			texture = (baby ? cow.value().babyTexture() : cow.value().modelAndTexture().asset()).id().toString();
			model = cow.value().modelAndTexture().model().getSerializedName();
		} else if (chicken != null) {
			texture = (baby ? chicken.value().babyTexture() : chicken.value().modelAndTexture().asset()).id().toString();
			model = chicken.value().modelAndTexture().model().getSerializedName();
		} else if (frog != null) {
			texture = frog.value().assetInfo().id().toString();
		}
		//#elseif MC >= 1.21.5
		//$$ // before 26.1 there were no baby textures, and a chicken's variant may be only a name until it's looked up
		//$$ var wolf = entity.get(DataComponents.WOLF_VARIANT);
		//$$ var cat = entity.get(DataComponents.CAT_VARIANT);
		//$$ var pig = entity.get(DataComponents.PIG_VARIANT);
		//$$ var cow = entity.get(DataComponents.COW_VARIANT);
		//$$ var chicken = entity.get(DataComponents.CHICKEN_VARIANT);
		//$$ var frog = entity.get(DataComponents.FROG_VARIANT);
		//$$ if (wolf != null) {
		//$$ 	var info = wolf.value().assetInfo();
		//$$ 	boolean tame = entity instanceof TamableAnimal tamable && tamable.isTame();
		//$$ 	texture = (tame ? info.tame() : info.wild()).id().toString();
		//$$ } else if (cat != null) {
		//$$ 	texture = cat.value().assetInfo().id().toString();
		//$$ } else if (pig != null) {
		//$$ 	texture = pig.value().modelAndTexture().asset().id().toString();
		//$$ 	model = pig.value().modelAndTexture().model().getSerializedName();
		//$$ } else if (cow != null) {
		//$$ 	texture = cow.value().modelAndTexture().asset().id().toString();
		//$$ 	model = cow.value().modelAndTexture().model().getSerializedName();
		//$$ } else if (chicken != null) {
		//$$ 	var c = chicken.unwrap(entity.registryAccess()).orElse(null);
		//$$ 	if (c != null) {
		//$$ 		texture = c.value().modelAndTexture().asset().id().toString();
		//$$ 		model = c.value().modelAndTexture().model().getSerializedName();
		//$$ 	}
		//$$ } else if (frog != null) {
		//$$ 	texture = frog.value().assetInfo().id().toString();
		//$$ }
		//#else
		//$$ // before 1.21.5 there were no variant components: the animals themselves say which texture they have
		//$$ if (entity instanceof net.minecraft.world.entity.animal.Wolf wolf) {
		//#if MC >= 1.20.5
		//$$ 	texture = textureId((wolf.isTame() ? wolf.getVariant().value().tameTexture() : wolf.getVariant().value().wildTexture()).toString());
		//#else
		//$$ 	texture = wolf.isTame() ? "minecraft:entity/wolf/wolf_tame" : "minecraft:entity/wolf/wolf";
		//#endif
		//$$ } else if (entity instanceof net.minecraft.world.entity.animal.Cat cat) {
		//#if MC >= 1.20.5
		//$$ 	texture = textureId(cat.getVariant().value().texture().toString());
		//#else
		//$$ 	texture = textureId(cat.getVariant().texture().toString());
		//#endif
		//$$ } else if (entity instanceof net.minecraft.world.entity.animal.frog.Frog frog) {
		//#if MC >= 1.20.5
		//$$ 	texture = textureId(frog.getVariant().value().texture().toString());
		//#else
		//$$ 	texture = textureId(frog.getVariant().texture().toString());
		//#endif
		//$$ }
		//#endif
		String variant = null;
		//#if MC >= 1.21.5
		for (DataComponentType<?> type : ENUM_VARIANTS) {
			Object value = entity.get(type);
			if (value instanceof StringRepresentable named) {
				variant = named.getSerializedName();
				break;
			}
		}
		//#else
		//$$ // (each asked itself, not as a VariantHolder: Forge's MushroomCow isn't one before 1.20.6)
		//$$ StringRepresentable named = null;
		//$$ if (entity instanceof net.minecraft.world.entity.animal.Fox fox) {
		//$$ 	named = fox.getVariant();
		//$$ } else if (entity instanceof net.minecraft.world.entity.animal.Rabbit rabbit) {
		//$$ 	named = rabbit.getVariant();
		//$$ } else if (entity instanceof net.minecraft.world.entity.animal.Parrot parrot) {
		//$$ 	named = parrot.getVariant();
		//$$ } else if (entity instanceof net.minecraft.world.entity.animal.horse.Llama llama) {
		//$$ 	named = llama.getVariant();
		//$$ } else if (entity instanceof net.minecraft.world.entity.animal.axolotl.Axolotl axolotl) {
		//$$ 	named = axolotl.getVariant();
		//$$ } else if (entity instanceof net.minecraft.world.entity.animal.horse.Horse horse) {
		//$$ 	named = horse.getVariant();
		//$$ } else if (entity instanceof net.minecraft.world.entity.animal.MushroomCow mooshroom) {
		//$$ 	named = mooshroom.getVariant();
		//$$ }
		//$$ variant = named == null ? null : named.getSerializedName();
		//#endif
		//#if MC < 26.1
		//$$ if ("dark_brown".equals(variant)) {
		//$$ 	variant = "darkbrown"; // a horse's: the page looks for the texture by this, and its file is horse_darkbrown.png
		//$$ }
		//#endif
		String display = null;
		int light = light(entity);
		int wool = -1;
		if (entity instanceof net.minecraft.world.entity.animal.sheep.Sheep sheep) {
			wool = sheep.isSheared() ? -2 : color(sheep.getColor());
		}
		List<String> armor = new ArrayList<>(4);
		List<Integer> dye = new ArrayList<>(4);
		String main = "minecraft:air";
		String off = "minecraft:air";
		int foil = 0;
		int mainTint = -1;
		int offTint = -1;
		if (entity instanceof LivingEntity living) {
			for (int i = 0; i < ARMOR.length; i++) {
				EquipmentSlot slot = ARMOR[i];
				ItemStack stack = living.getItemBySlot(slot);
				if (!stack.isEmpty() && stack.hasFoil()) {
					foil |= 1 << i;
				}
				String asset = dev.mcserverstats.compat.ItemData.equipmentAsset(stack);
				armor.add(asset == null ? "" : asset);
				dye.add(dev.mcserverstats.compat.ItemData.dye(stack));
			}
			ItemStack mainStack = living.getMainHandItem();
			ItemStack offStack = living.getItemBySlot(EquipmentSlot.OFFHAND);
			main = Ids.item(mainStack);
			off = Ids.item(offStack);
			if (!mainStack.isEmpty() && mainStack.hasFoil()) {
				foil |= 16;
			}
			if (!offStack.isEmpty() && offStack.hasFoil()) {
				foil |= 32;
			}
			mainTint = tint(mainStack);
			offTint = tint(offStack);
			if (showsExtra(living)) {
				foil |= Look.FOIL_EXTRA;
			}
			// A tropical fish is one of two shapes in one color, with a pattern over it in another (TropicalFishRenderer and
			// TropicalFishPatternLayer: VERIFIED by javap on the 1.20.1 and 26.2 jars). It holds nothing, so the tints are free.
			if (living instanceof net.minecraft.world.entity.animal.fish.TropicalFish fish) {
				//#if MC >= 1.21.5
				var pattern = fish.getPattern();
				//#else
				//$$ var pattern = fish.getVariant();
				//#endif
				variant = pattern.getSerializedName();
				if (pattern.base() == net.minecraft.world.entity.animal.fish.TropicalFish.Base.LARGE) {
					model = "large";
					texture = "minecraft:entity/fish/tropical_b";
				}
				mainTint = color(fish.getBaseColor());
				offTint = color(fish.getPatternColor());
			}
			if (living instanceof net.minecraft.world.entity.animal.fish.Pufferfish puffer) {
				model = puffer.getPuffState() == 0 ? "small" : puffer.getPuffState() == 1 ? "medium" : "big";
			}
			//#if MC >= 1.21.2
			if (living instanceof net.minecraft.world.entity.animal.fish.Salmon salmon) {
				model = salmon.getVariant().getSerializedName();
			}
			//#endif
		} else if (entity instanceof net.minecraft.world.entity.projectile.arrow.AbstractArrow arrow) {
			// Crit arrows trail crit particles; tipped arrows use arrow_tipped.png and trail their potion color
			// (AbstractArrow.isCritArrow, Arrow.getColor: VERIFIED by javap on the 26.2 merged jar; -1 is untipped).
			if (arrow.isCritArrow()) {
				foil |= Look.FOIL_CRIT;
			}
			if (arrow instanceof net.minecraft.world.entity.projectile.arrow.Arrow tipped && tipped.getColor() != -1) {
				mainTint = tipped.getColor() & 0xFFFFFF;
			}
		} else if (entity instanceof net.minecraft.world.entity.projectile.hurtingprojectile.WitherSkull skull) {
			// The blue skull uses wither_invulnerable.png (WitherSkull.isDangerous: VERIFIED by javap).
			if (skull.isDangerous()) {
				foil |= Look.FOIL_DANGEROUS;
			}
		} else if (entity instanceof net.minecraft.world.entity.projectile.ItemSupplier supplier) {
			// Thrown potions, snowballs, eggs, pearls, bottles o' enchanting, fireballs: ThrownItemRenderer draws the item.
			ItemStack stack = supplier.getItem();
			mainTint = tint(stack);
			if (!stack.isEmpty() && stack.hasFoil()) {
				foil |= 16;
			}
		} else if (entity instanceof net.minecraft.world.entity.decoration.ItemFrame frame) {
			// What's in it, and how it's turned (ItemFrame.getItem and getRotation, 0 to 7: VERIFIED by javap on the 26.2 merged jar).
			ItemStack stack = frame.getItem();
			main = Ids.item(stack);
			mainTint = tint(stack);
			variant = Integer.toString(frame.getRotation());
			if (!stack.isEmpty() && stack.hasFoil()) {
				foil |= 16;
			}
			if (frame.isInvisible()) {
				foil |= Look.FOIL_UNSEEN;
			}
		} else if (entity instanceof net.minecraft.world.entity.decoration.painting.Painting painting) {
			var holder = painting.getVariant();
			//#if MC >= 1.21
			texture = holder.value().assetId().toString().replaceFirst(":", ":painting/");
			variant = holder.value().width() + "x" + holder.value().height();
			//#else
			//$$ texture = holder.unwrapKey().map(k -> k.identifier().toString().replaceFirst(":", ":painting/")).orElse(null);
			//$$ variant = holder.value().getWidth() / 16 + "x" + holder.value().getHeight() / 16;
			//#endif
		} else if (entity instanceof net.minecraft.world.entity.Display shown) {
			Displays.Shown s = Displays.read(shown);
			display = s.json();
			model = s.block();
			if (s.light() >= 0) {
				light = s.light();
			}
			ItemStack stack = s.item();
			main = model != null ? dev.mcserverstats.liveview.assets.BlockModels.blockOf(model) : Ids.item(stack);
			mainTint = tint(stack);
			if (stack != null && !stack.isEmpty() && stack.hasFoil()) {
				foil |= 16;
			}
		} else if (entity instanceof net.minecraft.world.entity.item.FallingBlockEntity falling) {
			main = Ids.item(new ItemStack(falling.getBlockState().getBlock()));
		//#if MC >= 1.20.5
		} else if (entity instanceof net.minecraft.world.entity.AreaEffectCloud cloud
				&& cloud.getParticle() instanceof net.minecraft.core.particles.ColorParticleOption color) {
			mainTint = rgb(color.getRed(), color.getGreen(), color.getBlue());
		//#else
		//$$ } else if (entity instanceof net.minecraft.world.entity.AreaEffectCloud cloud) {
		//$$ 	mainTint = cloud.getColor() & 0xFFFFFF;
		//#endif
		}
		return new Look(light, texture, model, variant, wool, armor, dye, main, off, null, foil, mainTint, offTint, motion(entity), display);
	}

	//#if MC < 1.21.5
	//$$ /** {@code minecraft:textures/entity/cat/tabby.png} as Liveview names it, {@code minecraft:entity/cat/tabby}. */
	//$$ private static String textureId(String file) {
	//$$ 	return file.replace(":textures/", ":").replace(".png", "");
	//$$ }
	//#endif

	/** {@link Look#FOIL_EXTRA}. VERIFIED by javap on the 1.20.1 to 26.3 jars, as is what their models hide without it. */
	private static boolean showsExtra(LivingEntity living) {
		if (living instanceof net.minecraft.world.entity.animal.equine.AbstractChestedHorse carrier) {
			return carrier.hasChest();
		}
		if (living instanceof net.minecraft.world.entity.animal.turtle.Turtle turtle) {
			return turtle.hasEgg();
		}
		if (living instanceof net.minecraft.world.entity.decoration.ArmorStand stand) {
			return stand.showArms();
		}
		return living instanceof net.minecraft.world.entity.monster.illager.AbstractIllager illager
				&& illager.getArmPose() != net.minecraft.world.entity.monster.illager.AbstractIllager.IllagerArmPose.CROSSED;
	}

	private static int color(net.minecraft.world.item.DyeColor dye) {
		//#if MC >= 26.4
		return net.minecraft.util.CommonColors.TEXTURE_TINT_COLORS.pick(dye) & 0xFFFFFF;
		//#elseif MC >= 1.21
		//$$ return dye.getTextureDiffuseColor() & 0xFFFFFF;
		//#else
		//$$ float[] c = dye.getTextureDiffuseColors();
		//$$ return rgb(c[0], c[1], c[2]);
		//#endif
	}

	private static int tint(ItemStack stack) {
		if (stack == null || stack.isEmpty()) {
			return -1;
		}
		int dyed = dev.mcserverstats.compat.ItemData.dye(stack);
		return dyed != -1 ? dyed : dev.mcserverstats.compat.ItemData.potionColor(stack);
	}

	private static int rgb(float r, float g, float b) {
		return Math.round(Math.max(0, Math.min(1, r)) * 255) << 16 | Math.round(Math.max(0, Math.min(1, g)) * 255) << 8
				| Math.round(Math.max(0, Math.min(1, b)) * 255);
	}

	/**
	 * VERIFIED by javap on the 26.2 merged jar: {@code Entity.getPose/isSprinting/isPassenger},
	 * {@code LivingEntity.swinging/swingTime/swingingArm/hurtTime/isUsingItem/getTicksUsingItem/getUsedItemHand},
	 * {@code AreaEffectCloud.getRadius}.
	 */
	private static Look.Motion motion(Entity entity) {
		String pose = entity.getPose().name().toLowerCase(java.util.Locale.ROOT);
		float radius = entity instanceof net.minecraft.world.entity.AreaEffectCloud cloud ? cloud.getRadius() : 0f;
		if (!(entity instanceof LivingEntity living)) {
			return new Look.Motion(pose, false, -1, false, -1, false, 0, entity.isPassenger(), radius);
		}
		//#if MC >= 26.3
		//$$ // 26.3 keeps the swing in a private state: how far through it is (0 to 1) times how long it lasts
		//$$ LivingEntity.SwingDescription current = living.isSwinging() ? living.getCurrentSwing() : null;
		//$$ int swing = current == null ? -1 : Math.round(living.getSwingAnimation(0f) * current.durationTicks());
		//$$ boolean swingOff = current != null && current.hand() == net.minecraft.world.InteractionHand.OFF_HAND;
		//#else
		int swing = living.swinging ? Math.max(0, living.swingTime) : -1;
		boolean swingOff = living.swingingArm == net.minecraft.world.InteractionHand.OFF_HAND;
		//#endif
		int using = living.isUsingItem() ? living.getTicksUsingItem() : -1;
		boolean useOff = living.isUsingItem() && living.getUsedItemHand() == net.minecraft.world.InteractionHand.OFF_HAND;
		return new Look.Motion(pose, entity.isSprinting(), swing, swingOff, using, useOff, Math.max(0, living.hurtTime),
				entity.isPassenger(), radius);
	}

	/** The poses a rewind knows, by their place in a motion number ({@link #bits}); anything else counts as standing. */
	public static final List<String> POSES = List.of("standing", "fall_flying", "sleeping", "swimming", "spin_attack", "crouching", "long_jumping", "dying", "sitting");
	private static final java.util.Map<net.minecraft.world.entity.Pose, Integer> POSE_AT = new java.util.EnumMap<>(net.minecraft.world.entity.Pose.class);

	/**
	 * How a player is moving, as one number with no garbage left behind, since the tape reads it for everyone every tick:
	 * bits 0-3 pose, 4-7 the swing's tick + 1 (0 none), 8 it's the off hand's, 9 sprinting, 10 using an item, 11 in the off
	 * hand, 12-15 hurt ticks, 16 on the ground, 17 riding, 18-21 the hotbar slot, 22-29 health in quarter hearts.
	 */
	public static int bits(net.minecraft.world.entity.player.Player player, int slot) {
		int pose = POSE_AT.computeIfAbsent(player.getPose(), p -> Math.max(0, POSES.indexOf(p.name().toLowerCase(java.util.Locale.ROOT))));
		//#if MC >= 26.3
		//$$ LivingEntity.SwingDescription current = player.isSwinging() ? player.getCurrentSwing() : null;
		//$$ int swing = current == null ? 0 : 1 + Math.round(player.getSwingAnimation(0f) * current.durationTicks());
		//$$ boolean swingOff = current != null && current.hand() == net.minecraft.world.InteractionHand.OFF_HAND;
		//#else
		int swing = player.swinging ? 1 + Math.max(0, player.swingTime) : 0;
		boolean swingOff = player.swinging && player.swingingArm == net.minecraft.world.InteractionHand.OFF_HAND;
		//#endif
		boolean using = player.isUsingItem();
		return pose | Math.min(15, swing) << 4 | (swingOff ? 1 << 8 : 0) | (player.isSprinting() ? 1 << 9 : 0) | (using ? 1 << 10 : 0)
				| (using && player.getUsedItemHand() == net.minecraft.world.InteractionHand.OFF_HAND ? 1 << 11 : 0) | Math.max(0, Math.min(15, player.hurtTime)) << 12
				| (player.onGround() ? 1 << 16 : 0) | (player.isPassenger() ? 1 << 17 : 0) | (slot & 15) << 18
				| Math.max(0, Math.min(255, Math.round(player.getHealth() * 4))) << 22;
	}

	private static int light(Entity entity) {
		BlockPos pos = entity.blockPosition();
		LevelLightEngine engine = entity.level().getLightEngine();
		int sky = engine.getLayerListener(LightLayer.SKY).getLightValue(pos);
		int block = engine.getLayerListener(LightLayer.BLOCK).getLightValue(pos);
		return (Math.max(0, Math.min(15, sky)) << 4) | Math.max(0, Math.min(15, block));
	}
}
