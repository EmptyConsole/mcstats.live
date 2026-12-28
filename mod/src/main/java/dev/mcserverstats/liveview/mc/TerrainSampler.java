package dev.mcserverstats.liveview.mc;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import dev.mcserverstats.liveview.LogOnce;
import dev.mcserverstats.liveview.snapshot.BiomeInfo;
import dev.mcserverstats.liveview.snapshot.ColumnQuery;
import dev.mcserverstats.liveview.snapshot.ColumnReport;
import dev.mcserverstats.liveview.snapshot.Columns;
import dev.mcserverstats.liveview.snapshot.SectionBatch;
import dev.mcserverstats.liveview.snapshot.SectionId;
import dev.mcserverstats.liveview.snapshot.SectionSnapshot;
import com.mojang.serialization.JsonOps;
import io.netty.buffer.Unpooled;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.VarHandle;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.Holder;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.BiomeSpecialEffects;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.chunk.PalettedContainer;
import net.minecraft.core.SectionPos;
import net.minecraft.world.level.LightLayer;
import net.minecraft.world.level.chunk.DataLayer;
import net.minecraft.world.level.lighting.LayerLightEventListener;
import net.minecraft.world.level.lighting.LevelLightEngine;

/**
 * Terrain reads. Every public method runs on the server thread, and does as little there as it can: {@link #snapshot}
 * takes copies of what the game holds for a section and the ones around it (arrays, cloned whole), and the work of
 * reading 5,832 cells and their light out of those copies is left to whoever calls {@link SectionBatch.Copied#read}.
 *
 * <p>VERIFIED by javap on the 26.2 merged jar in Phase 4:
 * {@code ServerLevel.getChunkSource()} returns {@code ServerChunkCache}; {@code ServerChunkCache.getChunkNow(int, int)}
 * reads {@code getVisibleChunkIfPresent} and {@code ChunkHolder.getChunkIfPresent} and never schedules a load;
 * {@code LevelHeightAccessor.getMinSectionY/getMaxSectionY/getSectionIndexFromSectionY};
 * {@code ChunkAccess.getSection(int)}; {@code LevelChunkSection.hasOnlyAir/getStates/getNoiseBiome(int, int, int)};
 * {@code PalettedContainerRO.get(int, int, int)}; {@code BlockStateParser.serialize(BlockState)} which writes
 * {@code namespace:path[prop=value,...]}; {@code Holder.getRegisteredName()}; {@code Biome.getBaseTemperature},
 * {@code Biome.getSpecialEffects}, {@code Biome.NETWORK_CODEC}; {@code BiomeSpecialEffects} record accessors;
 * {@code HolderLookup.Provider.createSerializationContext(DynamicOps)}; {@code MinecraftServer.registryAccess()}.
 * {@code PalettedContainer.getAll} is not used: in 26.2 it visits each distinct palette entry once, not each position.
 * On every version from 1.20.1, and Paper's (2.25.0): {@code PalettedContainer.copy()},
 * {@code LevelChunkSection.write(FriendlyByteBuf)}, {@code DataLayer.getData/isDefinitelyHomogenous}.
 */
public final class TerrainSampler {
	private static final Map<BlockState, String> STATE_NAMES = new ConcurrentHashMap<>();

	/** A block and its state, like {@code minecraft:oak_stairs[facing=east,half=bottom]}. */
	static String name(BlockState state) {
		return STATE_NAMES.computeIfAbsent(state, BlockStateParser::serialize);
	}
	private static final Map<String, BiomeInfo> BIOMES = new ConcurrentHashMap<>();
	private static final int SIDE = SectionSnapshot.SIDE;
	/** Light that is the same everywhere in a section, which the game keeps as one number: by that number. */
	private static final byte[][] EVEN = new byte[16][];
	private static final VarHandle LONGS = MethodHandles.byteArrayViewVarHandle(long[].class, ByteOrder.nativeOrder());
	/** What each section someone has looked like when it was last looked at. Server thread only. */
	private static final Map<SectionId, Long> PRINTS = new HashMap<>();
	private static final FriendlyByteBuf WRITTEN = new FriendlyByteBuf(Unpooled.buffer(16 * 1024));

	static {
		for (int level = 0; level < EVEN.length; level++) {
			EVEN[level] = new byte[2048];
			Arrays.fill(EVEN[level], (byte) (level << 4 | level));
		}
	}

	private TerrainSampler() {
	}

	/** Server thread, when nobody's watching: what's remembered about the sections they had is of no use any more. */
	public static void nobody() {
		if (!PRINTS.isEmpty()) {
			PRINTS.clear();
		}
	}

	/** Server thread, on stop. Biome data can differ after a restart (datapacks), so nothing carries over. */
	public static void clearCaches() {
		STATE_NAMES.clear();
		BIOMES.clear();
		PRINTS.clear();
	}

	public static List<ColumnReport> columns(MinecraftServer server, List<ColumnQuery> queries) {
		if (queries == null || queries.isEmpty()) {
			return List.of();
		}
		Map<String, List<ColumnQuery>> byDimension = new LinkedHashMap<>();
		for (ColumnQuery query : queries) {
			byDimension.computeIfAbsent(query.dimension(), key -> new ArrayList<>()).add(query);
		}
		List<ColumnReport> reports = new ArrayList<>();
		try {
			for (ServerLevel level : server.getAllLevels()) {
				String dimension = Ids.dimension(level);
				List<ColumnQuery> wanted = byDimension.get(dimension);
				if (wanted == null) {
					continue;
				}
				Set<Long> loaded = new HashSet<>();
				Set<Long> seen = new HashSet<>();
				for (ColumnQuery query : wanted) {
					for (int[] d : Columns.edged(query.radius())) {
						int cx = query.cx() + d[0];
						int cz = query.cz() + d[1];
						long key = ColumnReport.key(cx, cz);
						if (seen.add(key) && level.getChunkSource().getChunkNow(cx, cz) != null) {
							loaded.add(key);
						}
					}
				}
				reports.add(new ColumnReport(dimension, dev.mcserverstats.compat.Compat.minSectionY(level), dev.mcserverstats.compat.Compat.maxSectionY(level), loaded));
			}
		} catch (Throwable thrown) {
			LogOnce.warn("terrain-columns", "Liveview could not list loaded chunks for a camera", thrown);
		}
		return reports;
	}

	/** Copies sections for viewers, as many as fit in the budget. */
	public static SectionBatch snapshot(MinecraftServer server, List<SectionId> wanted, long budgetNanos) {
		if (wanted == null || wanted.isEmpty()) {
			return new SectionBatch(List.of(), List.of(), List.of());
		}
		long start = System.nanoTime();
		Map<String, Reader> readers = readers(server);
		if (readers.isEmpty()) {
			return new SectionBatch(List.of(), List.of(), wanted);
		}
		List<SectionBatch.Copied> copies = new ArrayList<>();
		List<SectionId> unloaded = new ArrayList<>();
		List<SectionId> deferred = new ArrayList<>();
		for (int i = 0; i < wanted.size(); i++) {
			SectionId id = wanted.get(i);
			if (i > 0 && System.nanoTime() - start > budgetNanos) {
				deferred.addAll(wanted.subList(i, wanted.size()));
				break;
			}
			try {
				Reader reader = readers.get(id.dimension());
				SectionBatch.Copied copied = reader == null ? null : reader.copy(server, id);
				if (copied == null) {
					unloaded.add(id);
				} else {
					copies.add(copied);
				}
			} catch (Throwable thrown) {
				LogOnce.warn("terrain-copy", "Liveview skipped a chunk section it could not copy", thrown);
				unloaded.add(id);
			}
		}
		return new SectionBatch(copies, unloaded, deferred);
	}

	/**
	 * Looks over sections that viewers have, for ones that aren't what they were: a few microseconds each, where copying
	 * and drawing one to find out took hundreds.
	 *
	 * @param all every section any viewer has, now and then (else null): what's remembered of others is dropped
	 */
	public static List<SectionId> changed(MinecraftServer server, List<SectionId> sections, Set<SectionId> all, long budgetNanos) {
		if (all != null) {
			PRINTS.keySet().retainAll(all);
		}
		if (sections.isEmpty()) {
			return List.of();
		}
		long start = System.nanoTime();
		Map<String, Reader> readers = readers(server);
		List<SectionId> changed = new ArrayList<>();
		for (SectionId id : sections) {
			if (System.nanoTime() - start > budgetNanos) {
				break; // the rest are looked at the next time round
			}
			try {
				Reader reader = readers.get(id.dimension());
				LevelChunkSection section = reader == null ? null : reader.section(id.cx(), id.sy(), id.cz());
				if (section == null) {
					continue;
				}
				Long now = reader.print(id, section);
				if (!now.equals(PRINTS.put(id, now))) {
					changed.add(id);
				}
			} catch (Throwable thrown) {
				LogOnce.warn("terrain-look", "Liveview could not look over a chunk section for changes", thrown);
			}
		}
		return changed;
	}

	private static Map<String, Reader> readers(MinecraftServer server) {
		Map<String, Reader> readers = new HashMap<>();
		try {
			for (ServerLevel level : server.getAllLevels()) {
				readers.put(Ids.dimension(level), new Reader(level));
			}
		} catch (Throwable thrown) {
			LogOnce.warn("terrain-levels", "Liveview could not list dimensions for terrain", thrown);
		}
		return readers;
	}

	/**
	 * Reads one dimension during one tick. What it has copied is kept until the tick is over, because the sections asked
	 * for are mostly beside each other, and each needs the blocks and light of the 26 around it.
	 */
	private static final class Reader {
		/** In place of a section with nothing in it, or whose chunk isn't loaded. */
		private static final Object NOTHING = new Object();
		private final ServerLevel level;
		private final int minY;
		private final int maxY;
		private final boolean hasSky;
		private LayerLightEventListener skyLayer;
		private LayerLightEventListener blockLayer;
		private final Map<Long, Object> chunks = new HashMap<>();
		private final Map<Long, Object> states = new HashMap<>();
		private final Map<Long, Object> sky = new HashMap<>();
		private final Map<Long, Object> block = new HashMap<>();

		private Reader(ServerLevel level) {
			this.level = level;
			this.minY = dev.mcserverstats.compat.Compat.minSectionY(level);
			this.maxY = dev.mcserverstats.compat.Compat.maxSectionY(level);
			this.hasSky = level.dimensionType().hasSkyLight();
		}

		/** A section of a loaded chunk; null when it isn't one. */
		private LevelChunkSection section(int cx, int sy, int cz) {
			if (sy < minY || sy > maxY) {
				return null;
			}
			Object chunk = chunks.computeIfAbsent(ColumnReport.key(cx, cz), key -> {
				LevelChunk there = level.getChunkSource().getChunkNow(cx, cz);
				return there == null ? NOTHING : there;
			});
			return chunk == NOTHING ? null : ((LevelChunk) chunk).getSection(level.getSectionIndexFromSectionY(sy));
		}

		/** A copy of a section's blocks; null for one with none. */
		@SuppressWarnings("unchecked")
		private PalettedContainer<BlockState> states(int cx, int sy, int cz) {
			Object copy = states.computeIfAbsent(SectionPos.asLong(cx, sy, cz), key -> {
				LevelChunkSection section = section(cx, sy, cz);
				return section == null || section.hasOnlyAir() ? NOTHING : section.getStates().copy();
			});
			return copy == NOTHING ? null : (PalettedContainer<BlockState>) copy;
		}

		/**
		 * A section's light, 4 bits a block as the game keeps it; null when it keeps none. The array is the game's own and
		 * must not be written to. The game doesn't either: what {@code getDataLayerData} gives is the finished light, and
		 * the light engine copies a section before it changes it (LayerLightSectionStorage.setStoredLevel). Paper's gives
		 * a copy.
		 */
		private byte[] light(LightLayer layer, int cx, int sy, int cz) {
			Object data = (layer == LightLayer.SKY ? sky : block).computeIfAbsent(SectionPos.asLong(cx, sy, cz), key -> {
				if (blockLayer == null) {
					LevelLightEngine engine = level.getLightEngine();
					skyLayer = engine.getLayerListener(LightLayer.SKY);
					blockLayer = engine.getLayerListener(LightLayer.BLOCK);
				}
				DataLayer stored = (layer == LightLayer.SKY ? skyLayer : blockLayer).getDataLayerData(SectionPos.of(cx, sy, cz));
				if (stored == null) {
					return NOTHING;
				}
				return stored.isDefinitelyHomogenous() ? EVEN[stored.get(0, 0, 0) & 15] : stored.getData();
			});
			return data == NOTHING ? null : (byte[]) data;
		}

		private SectionBatch.Copied copy(MinecraftServer server, SectionId id) {
			LevelChunkSection section = section(id.cx(), id.sy(), id.cz());
			if (section == null) {
				return null;
			}
			PRINTS.put(id, print(id, section));
			@SuppressWarnings("unchecked")
			Holder<Biome>[] biomes = new Holder[64];
			for (int i = 0; i < 64; i++) {
				//#if MC >= 26.4
				biomes[i] = section.getBiome(i & 3, i >> 4, i >> 2 & 3);
				//#else
				//$$ biomes[i] = section.getNoiseBiome(i & 3, i >> 4, i >> 2 & 3);
				//#endif
			}
			if (section.hasOnlyAir()) {
				byte[] skyLight = hasSky ? light(LightLayer.SKY, id.cx(), id.sy(), id.cz()) : null;
				byte[] blockLight = light(LightLayer.BLOCK, id.cx(), id.sy(), id.cz());
				return new SectionBatch.Copied(id, () -> {
					long edge = edge(edge(1, skyLight), blockLight);
					return new SectionBatch.Read(snapshot(server, id, biomes, new String[] {"minecraft:air"}, null, null), edge);
				});
			}
			Around around = new Around(hasSky);
			int top = maxY + 1;
			for (int n = 0; n < 27; n++) {
				int cx = id.cx() + n % 3 - 1, cz = id.cz() + n / 3 % 3 - 1, sy = id.sy() + n / 9 - 1;
				around.states[n] = states(cx, sy, cz);
				around.block[n] = light(LightLayer.BLOCK, cx, sy, cz);
				if (hasSky) {
					around.sky[n] = light(LightLayer.SKY, cx, sy, cz);
					for (int up = sy + 1; around.sky[n] == null && up <= top && around.skyAbove[n] == null; up++) {
						around.skyAbove[n] = light(LightLayer.SKY, cx, up, cz);
					}
				}
			}
			return new SectionBatch.Copied(id, () -> around.read(server, id, biomes));
		}

		/** A number that is another one when the section's blocks, biomes or light are. */
		private long print(SectionId id, LevelChunkSection section) {
			WRITTEN.clear();
			section.write(WRITTEN);
			long hash = 17;
			int length = WRITTEN.writerIndex(), i = 0;
			for (; i + 8 <= length; i += 8) {
				hash = stir(hash, WRITTEN.getLong(i));
			}
			for (; i < length; i++) {
				hash = stir(hash, WRITTEN.getByte(i));
			}
			hash = stir(hash, light(LightLayer.BLOCK, id.cx(), id.sy(), id.cz()));
			return hasSky ? stir(hash, light(LightLayer.SKY, id.cx(), id.sy(), id.cz())) : hash;
		}
	}

	private static long stir(long hash, long value) {
		hash = (hash ^ value) * 0x9E3779B97F4A7C15L;
		return hash ^ hash >>> 32;
	}

	private static long stir(long hash, byte[] light) {
		if (light == null) {
			return stir(hash, -1);
		}
		for (int i = 0; i + 8 <= light.length; i += 8) {
			hash = stir(hash, (long) LONGS.get(light, i));
		}
		return hash;
	}

	/** The light on a section's outermost blocks, which is drawn on the sections beside it. */
	private static long edge(long hash, byte[] light) {
		if (light == null) {
			return stir(hash, -1);
		}
		for (int y = 0; y < 16; y++) {
			for (int z = 0; z < 16; z++) {
				boolean whole = y == 0 || y == 15 || z == 0 || z == 15;
				for (int x = 0; x < 16; x += whole ? 1 : 15) {
					hash = stir(hash, nibble(light, x, y, z));
				}
			}
		}
		return hash;
	}

	/** DataLayer.get, on its array. */
	private static int nibble(byte[] light, int x, int y, int z) {
		int i = y << 8 | z << 4 | x;
		return light[i >> 1] >> ((i & 1) << 2) & 15;
	}

	private static SectionSnapshot snapshot(MinecraftServer server, SectionId id, Holder<Biome>[] holders, String[] palette, short[] blocks, byte[] light) {
		Map<String, BiomeInfo> biomeInfo = new HashMap<>();
		List<String> biomes = new ArrayList<>();
		byte[] biomeCells = new byte[64];
		Holder<Biome> last = null;
		int index = 0;
		for (int i = 0; i < 64; i++) {
			Holder<Biome> holder = holders[i];
			if (holder != last) {
				last = holder;
				String name = holder.unwrapKey().map(k -> k.identifier().toString()).orElse("[unregistered]");
				index = biomes.indexOf(name);
				if (index < 0) {
					index = biomes.size();
					biomes.add(name);
					biomeInfo.put(name, biomeInfo(server, name, holder.value()));
				}
			}
			biomeCells[i] = (byte) index;
		}
		return new SectionSnapshot(id, palette, blocks, biomes.toArray(new String[0]), biomeCells, biomeInfo, light);
	}

	/**
	 * Copies of a section and the 26 around it, numbered {@code (dy * 9 + dz * 3 + dx)} from the lowest. Made on the
	 * server thread; read, once, on a worker.
	 */
	private static final class Around {
		private final boolean hasSky;
		@SuppressWarnings("unchecked")
		private final PalettedContainer<BlockState>[] states = new PalettedContainer[27];
		private final byte[][] sky = new byte[27][];
		private final byte[][] skyAbove = new byte[27][];
		private final byte[][] block = new byte[27][];

		private Around(boolean hasSky) {
			this.hasSky = hasSky;
		}

		private SectionBatch.Read read(MinecraftServer server, SectionId id, Holder<Biome>[] biomes) {
			Palette palette = new Palette();
			short[] blocks = new short[SIDE * SIDE * SIDE];
			long edge = 2;
			PalettedContainer<BlockState> own = states[13];
			for (int y = 0; y < 16; y++) {
				for (int z = 0; z < 16; z++) {
					for (int x = 0; x < 16; x++) {
						short block = own == null ? 0 : palette.id(own.get(x, y, z));
						blocks[SectionSnapshot.index(x, y, z)] = block;
						if (x == 0 || x == 15 || y == 0 || y == 15 || z == 0 || z == 15) {
							edge = stir(edge, palette.names.get(block).hashCode());
						}
					}
				}
			}
			// every border cell, edges and corners included, from the sections around it that are loaded
			for (int y = -1; y <= 16; y++) {
				for (int z = -1; z <= 16; z++) {
					boolean whole = y < 0 || y > 15 || z < 0 || z > 15;
					for (int x = -1; x <= 16; x += whole ? 1 : 17) {
						PalettedContainer<BlockState> there = states[number(x, y, z)];
						if (there != null) {
							blocks[SectionSnapshot.index(x, y, z)] = palette.id(there.get(x & 15, y & 15, z & 15));
						}
					}
				}
			}
			edge = edge(edge(edge, sky[13]), block[13]);
			return new SectionBatch.Read(snapshot(server, id, biomes, palette.names(), blocks, light()), edge);
		}

		private static int number(int x, int y, int z) {
			return ((y >> 4) + 1) * 9 + ((z >> 4) + 1) * 3 + (x >> 4) + 1;
		}

		/**
		 * Sky and block light for the section and its one-block border, as {@code sky << 4 | block}.
		 *
		 * <p>VERIFIED by javap on the 26.2 merged jar: {@code Level.getLightEngine()}, {@code LevelLightEngine.getLayerListener(LightLayer)},
		 * {@code LayerLightEventListener.getDataLayerData(SectionPos)} (null when the section stores no light),
		 * {@code DataLayer.get(int, int, int)}, {@code SectionPos.of(int, int, int)}, {@code DimensionType.hasSkyLight()}.
		 * A section with no sky data takes the bottom row of the nearest stored section above it, the way sky light falls
		 * straight down through empty sections; with nothing stored above, it is open sky (15).
		 */
		private byte[] light() {
			byte[] out = new byte[SIDE * SIDE * SIDE];
			for (int y = -1; y <= 16; y++) {
				for (int z = -1; z <= 16; z++) {
					for (int x = -1; x <= 16; x++) {
						int n = number(x, y, z);
						int lx = x & 15, ly = y & 15, lz = z & 15;
						int b = block[n] == null ? 0 : nibble(block[n], lx, ly, lz);
						int s = 0;
						if (hasSky) {
							s = sky[n] != null ? nibble(sky[n], lx, ly, lz) : skyAbove[n] != null ? nibble(skyAbove[n], lx, 0, lz) : 15;
						}
						out[SectionSnapshot.index(x, y, z)] = (byte) (s << 4 | b);
					}
				}
			}
			return out;
		}
	}

	private static BiomeInfo biomeInfo(MinecraftServer server, String name, Biome biome) {
		BiomeInfo cached = BIOMES.get(name);
		if (cached != null) {
			return cached;
		}
		BiomeSpecialEffects effects = biome.getSpecialEffects();
		BiomeInfo info = new BiomeInfo(
				name,
				biome.getBaseTemperature(),
				downfall(server, name, biome),
				//#if MC >= 1.21.11
				effects.grassColorOverride().orElse(null),
				effects.foliageColorOverride().orElse(null),
				effects.dryFoliageColorOverride().orElse(null),
				effects.grassColorModifier().getSerializedName(),
				effects.waterColor());
				//#else
				//$$ effects.getGrassColorOverride().orElse(null),
				//$$ effects.getFoliageColorOverride().orElse(null),
				//#if MC >= 1.21.5
				//$$ effects.getDryFoliageColorOverride().orElse(null),
				//#else
				//$$ null, // dry foliage (leaf litter) arrived in 1.21.5
				//#endif
				//$$ effects.getGrassColorModifier().getSerializedName(),
				//$$ effects.getWaterColor());
				//#endif
		BIOMES.put(name, info);
		return info;
	}

	// Biome keeps downfall in a private ClimateSettings record. NETWORK_CODEC is the public form the client receives and
	// flattens that record into "temperature" and "downfall" fields.
	private static float downfall(MinecraftServer server, String name, Biome biome) {
		try {
			JsonElement encoded = Biome.NETWORK_CODEC
					.encodeStart(net.minecraft.resources.RegistryOps.create(JsonOps.INSTANCE, server.registryAccess()), biome)
					.result()
					.orElse(null);
			if (encoded instanceof JsonObject object && object.has("downfall")) {
				return object.get("downfall").getAsFloat();
			}
		} catch (Throwable thrown) {
			LogOnce.warn("biome-downfall-" + name, "Liveview could not read downfall for " + name + "; using 0.5", thrown);
			return 0.5f;
		}
		LogOnce.warn("biome-downfall-" + name, "Liveview found no downfall for " + name + "; using 0.5", null);
		return 0.5f;
	}

	private static final class Palette {
		private final Map<BlockState, Short> ids = new IdentityHashMap<>();
		private final List<String> names = new ArrayList<>();
		private BlockState lastState;
		private short lastId;

		private Palette() {
			names.add("minecraft:air");
		}

		private short id(BlockState state) {
			if (state == lastState) {
				return lastId;
			}
			Short known = ids.get(state);
			if (known == null) {
				String name = name(state);
				int index = names.indexOf(name);
				if (index < 0) {
					index = names.size();
					names.add(name);
				}
				known = (short) index;
				ids.put(state, known);
			}
			lastState = state;
			lastId = known;
			return known;
		}

		private String[] names() {
			return names.toArray(new String[0]);
		}
	}
}
