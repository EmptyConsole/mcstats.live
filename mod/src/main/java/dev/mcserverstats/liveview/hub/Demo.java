package dev.mcserverstats.liveview.hub;

import dev.mcserverstats.liveview.mesh.FrameCodec;
import dev.mcserverstats.liveview.mesh.SectionMesher;
import dev.mcserverstats.liveview.snapshot.ContainerView;
import dev.mcserverstats.liveview.snapshot.EntitySample;
import dev.mcserverstats.liveview.snapshot.ParticleEvent;
import dev.mcserverstats.liveview.snapshot.PlayerSample;
import dev.mcserverstats.liveview.snapshot.SectionId;
import dev.mcserverstats.liveview.snapshot.SectionSnapshot;
import java.util.ArrayList;
import java.util.List;

/**
 * One place a visitor to the mcstats.live home page is watching (2.23.0). Only the dashboard can start this, and only
 * for the one server its home page shows; the server's owner has nothing to switch on or off.
 *
 * <p>A demo viewer is held to a box: {@link #radius} blocks each way from the place, in its dimension. The camera can't
 * leave it, and nobody and nothing outside it is sent. Everything that is sent has {@link #ox}, {@link #oy} and
 * {@link #oz} taken off first, so the page is never told where in the world it is; what the page sends has them put
 * back here. The three are whole chunk sections (multiples of 16), so terrain moves by whole sections.
 *
 * <p>A demo viewer can't do anything to the world: RelayLink takes only a camera, an inventory or a container to look
 * at from it, and the chunks around its camera are loaded without ticking and only if they already exist (CameraChunks).
 */
public final class Demo {
	/** How far a demo may reach at most, whatever the dashboard asks for. */
	public static final int MAX_RADIUS = 1000;
	/** A copy keeps what only torches and the like light this near the place itself; further off, only what the sky lights. */
	private static final int LIT_BLOCKS = 128;
	/** And everything this near, lit or not. */
	private static final int ALL_BLOCKS = 32;
	/** Sea and lake beds are kept however dark, from this height up: they are seen through the water. */
	private static final int BEDS_FROM = 16;

	private final String dimension;
	private final double x;
	private final double y;
	private final double z;
	private final int radius;
	private final Terrain terrain;
	private final int ox;
	private final int oy;
	private final int oz;

	/** Whose terrain this viewer draws. */
	public enum Terrain {
		/** This server's, sent like an admin's. */
		SENT,
		/**
		 * The dashboard's copy of it (2.25.0): Cloudflare has it already, so nothing of the terrain is sent to the page
		 * from here and no chunk is loaded for it. What has changed reaches it through a {@link #KEEP} viewer.
		 */
		COPIED,
		/** This is the dashboard making that copy, not someone watching. */
		COPY,
		/**
		 * This is the dashboard keeping its copy up to date around the place while anyone watches there (2.25.0). It says
		 * what it has, by each section's hash, and is sent only the sections that differ and those that change after.
		 */
		KEEP
	}

	public Demo(String dimension, double x, double y, double z, int radius, Terrain terrain) {
		this.terrain = terrain;
		this.dimension = dimension;
		this.x = x;
		this.y = y;
		this.z = z;
		this.radius = Math.max(16, Math.min(radius, MAX_RADIUS));
		this.ox = Math.floorDiv((int) Math.floor(x), 16) * 16;
		this.oy = Math.floorDiv((int) Math.floor(y), 16) * 16;
		this.oz = Math.floorDiv((int) Math.floor(z), 16) * 16;
	}

	public String dimension() {
		return dimension;
	}

	public Terrain terrain() {
		return terrain;
	}

	/** The dashboard itself rather than a visitor: it is shown no players, mobs or particles. */
	public boolean blind() {
		return terrain == Terrain.COPY || terrain == Terrain.KEEP;
	}

	/** The place itself, in the world's own coordinates. For this side only. */
	public double placeX() {
		return x;
	}

	public double placeY() {
		return y;
	}

	public double placeZ() {
		return z;
	}

	public int radius() {
		return radius;
	}

	/** Where the place itself is, in the page's own coordinates (each is 0 to 16). */
	public double centerX() {
		return x - ox;
	}

	public double centerY() {
		return y - oy;
	}

	public double centerZ() {
		return z - oz;
	}

	public boolean inside(String where, double px, double pz) {
		return dimension.equals(where) && Math.abs(px - x) <= radius && Math.abs(pz - z) <= radius;
	}

	/* ---------- what the page sent, as the world's own coordinates ---------- */

	/** The camera, stopped at the edge of the box. */
	public double cameraX(double rel) {
		return Math.max(x - radius, Math.min(x + radius, rel + ox));
	}

	public double cameraY(double rel) {
		return Math.max(y - radius, Math.min(y + radius, rel + oy));
	}

	public double cameraZ(double rel) {
		return Math.max(z - radius, Math.min(z + radius, rel + oz));
	}

	public int blockX(int rel) {
		return rel + ox;
	}

	public int blockY(int rel) {
		return rel + oy;
	}

	public int blockZ(int rel) {
		return rel + oz;
	}

	/* ---------- what the page is sent ---------- */

	/** Whether this viewer may see a player: in the box, and not a spectator, invisible or vanished. */
	public boolean sees(PlayerSample sample) {
		return !sample.concealed() && !"spectator".equals(sample.gameMode()) && inside(sample.dimension(), sample.x(), sample.z());
	}

	/** A player it may see, as it's sent to it. */
	public PlayerSample player(PlayerSample sample) {
		return sample.at(round(sample.x() - ox), round(sample.y() - oy), round(sample.z() - oz));
	}

	public EntitySample entity(EntitySample entity) {
		return entity.at(round(entity.x() - ox), round(entity.y() - oy), round(entity.z() - oz));
	}

	public ParticleEvent particle(ParticleEvent event) {
		return event.at(event.x() - ox, event.y() - oy, event.z() - oz);
	}

	public ContainerView container(ContainerView view) {
		return view.at(view.x() - ox, view.y() - oy, view.z() - oz);
	}

	/**
	 * A section as this viewer gets it: in its own coordinates, and compact. A copy leaves out the faces no light
	 * reaches, which are nearly all of a world's (its caves) and would otherwise be a gigabyte to send and keep.
	 *
	 * @param hash the section's {@code contentHash}, which goes with the dashboard's own copy so it can say what it has
	 */
	public byte[] frame(SectionSnapshot snapshot, SectionMesher.Mesh mesh, long hash) {
		byte[] frame = frame(snapshot, mesh);
		return blind() ? FrameCodec.withHash(frame, hash) : frame;
	}

	private byte[] frame(SectionSnapshot snapshot, SectionMesher.Mesh mesh) {
		SectionId id = snapshot.id();
		double far = Math.max(Math.abs(id.blockY() + 8 - y), Math.max(Math.abs(id.blockX() + 8 - x), Math.abs(id.blockZ() + 8 - z)));
		boolean all = !blind() || far <= ALL_BLOCKS, lamps = far <= LIT_BLOCKS;
		if (all || snapshot.empty()) {
			return FrameCodec.compact(section(id), mesh, null);
		}
		boolean[] wet = new boolean[snapshot.palette().length];
		for (int i = 0; i < wet.length; i++) {
			String block = snapshot.palette()[i];
			wet[i] = id.blockY() >= BEDS_FROM && (block.startsWith("minecraft:water") || block.contains("waterlogged=true")
					|| block.startsWith("minecraft:kelp") || block.endsWith("seagrass") || block.startsWith("minecraft:tall_seagrass"));
		}
		return FrameCodec.compact(section(id), mesh, (sky, block, x, y, z) -> sky > 0 || (lamps && block > 0)
				|| wet[snapshot.blocks()[SectionSnapshot.index(x, y, z)]]);
	}

	public SectionId section(SectionId id) {
		return new SectionId(id.dimension(), id.cx() - (ox >> 4), id.sy() - (oy >> 4), id.cz() - (oz >> 4));
	}

	/** The other way: a section the page or the dashboard named, as the world's own. */
	public SectionId real(int cx, int sy, int cz) {
		return new SectionId(dimension, cx + (ox >> 4), sy + (oy >> 4), cz + (oz >> 4));
	}

	public List<SectionId> sections(List<SectionId> ids) {
		List<SectionId> out = new ArrayList<>(ids.size());
		for (SectionId id : ids) {
			out.add(section(id));
		}
		return out;
	}

	/** Taking a large number off another leaves a tail of noise digits; a page needs no more than this. */
	private static double round(double value) {
		return Math.round(value * 1000.0) / 1000.0;
	}
}
