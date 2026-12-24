package dev.mcserverstats.liveview.hub;

import dev.mcserverstats.liveview.assets.BlockModels;
import dev.mcserverstats.liveview.mesh.FrameCodec;
import dev.mcserverstats.liveview.mesh.SectionMesher;
import dev.mcserverstats.liveview.snapshot.ActionEvent;
import dev.mcserverstats.liveview.snapshot.ContainerView;
import dev.mcserverstats.liveview.snapshot.EntitySample;
import dev.mcserverstats.liveview.snapshot.ParticleEvent;
import dev.mcserverstats.liveview.snapshot.PlayerSample;
import dev.mcserverstats.liveview.snapshot.SectionId;
import dev.mcserverstats.liveview.snapshot.SectionSnapshot;
import java.util.ArrayList;
import java.util.List;

/**
 * One place a visitor is watching (2.23.0): someone looking at the server's page on mcstats.live, or at the site's home page for
 * the one server shown there. Only the dashboard can start this, once the server's admins switched visitors on and made the
 * place public (Admin, then Liveview).
 *
 * <p>A demo viewer is held to a box: {@link #radius} blocks each way from the place, in its dimension. The camera can't
 * leave it, and nobody and nothing outside it is sent. Everything that is sent has {@link #ox}, {@link #oy} and
 * {@link #oz} taken off first, so the page is never told where in the world it is; what the page sends has them put
 * back here. The three are whole chunk sections (multiples of 16), so terrain moves by whole sections.
 *
 * <p>A recording (dev.mcserverstats.rewind, 2.26.0) is one too, with {@link Terrain#RECORD}: it isn't held to the box and sees
 * everyone near its camera, but is written in its own coordinates in the same way, so that a rewind doesn't say where it was.
 *
 * <p>A demo viewer can't do anything to the world: RelayLink takes only a camera, an inventory or a container to look
 * at from it, and the chunks around its camera are loaded without ticking and only if they already exist (CameraChunks).
 */
public final class Demo {
	/** How far a demo may reach at most, whatever the dashboard asks for. */
	public static final int MAX_RADIUS = 1000;
	/** A copy keeps what only torches and the like light this near the place itself; further off, only what the sky lights. */
	private static final int LIT_BLOCKS = 128;
	/** And everything this near, lit or not: the caves under a place, for whoever flies down into the ground there. */
	private static final int ALL_BLOCKS = 64;
	/** The same in a recording, round its camera, which has to stay small. */
	private static final int RECORD_ALL_BLOCKS = 32;
	/** In a recording, further off than this, a tree is drawn from outside only: what's between its leaves is most of a forest. */
	private static final int LEAF_BLOCKS = 24;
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
	/** A recording's camera, which what's left out of its terrain goes by; the place itself for everyone else. */
	private volatile double[] eye;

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
		KEEP,
		/** A recording of a player being made here, for the Moderation page (2.26.0). Its camera goes wherever they do. */
		RECORD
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
		this.eye = new double[] {x, y, z};
	}

	public boolean record() {
		return terrain == Terrain.RECORD;
	}

	/** A recording's camera moved. */
	void eye(double ex, double ey, double ez) {
		eye = new double[] {ex, ey, ez};
	}

	/** What was taken off, in blocks: where in the world the recording's own coordinates start. Never in the recording. */
	public int[] origin() {
		return new int[] {ox, oy, oz};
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

	/** Whether it costs the server next to nothing: its ground is the dashboard's copy, or it's what keeps that up to date. */
	public boolean light() {
		return terrain == Terrain.COPIED || terrain == Terrain.KEEP;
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
		return record() || dimension.equals(where) && Math.abs(px - x) <= radius && Math.abs(pz - z) <= radius;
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
		return record() || !sample.concealed() && !"spectator".equals(sample.gameMode()) && inside(sample.dimension(), sample.x(), sample.z());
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

	/** What someone did. Where, only when that's part of the picture ({@code near}). */
	public ActionEvent action(ActionEvent event, boolean near) {
		return event.at(near && event.x() != null ? event.x() - ox : null, near && event.y() != null ? event.y() - oy : null, near && event.z() != null ? event.z() - oz : null);
	}

	public ContainerView container(ContainerView view) {
		return view.at(view.x() - ox, view.y() - oy, view.z() - oz);
	}

	/**
	 * A section as this viewer gets it: in its own coordinates, and compact. A copy leaves out the faces of places no light
	 * gets into, which are nearly all of a world's (its caves) and would otherwise be a gigabyte to send and keep. A room with
	 * light anywhere in it is there whole (SectionMesher.rooms), or its dark corners would be holes (2.28.1).
	 *
	 * @param hash the section's {@code contentHash}, which goes with the dashboard's own copy so it can say what it has
	 */
	public byte[] frame(SectionSnapshot snapshot, SectionMesher.Mesh mesh, BlockModels models, long hash) {
		byte[] frame = frame(snapshot, mesh, models);
		return blind() ? FrameCodec.withHash(frame, hash) : frame;
	}

	private byte[] frame(SectionSnapshot snapshot, SectionMesher.Mesh mesh, BlockModels models) {
		SectionId id = snapshot.id();
		double[] from = eye;
		double far = Math.max(Math.abs(id.blockY() + 8 - from[1]), Math.max(Math.abs(id.blockX() + 8 - from[0]), Math.abs(id.blockZ() + 8 - from[2])));
		boolean all = !(blind() || record()) || far <= (record() ? RECORD_ALL_BLOCKS : ALL_BLOCKS), lamps = far <= LIT_BLOCKS;
		boolean leaves = record() && far > LEAF_BLOCKS;
		if ((all && !leaves) || snapshot.empty()) {
			return FrameCodec.compact(section(id), mesh, null, !record());
		}
		boolean[] wet = new boolean[snapshot.palette().length], leaf = new boolean[wet.length];
		for (int i = 0; i < wet.length; i++) {
			String block = snapshot.palette()[i];
			int state = block.indexOf('[');
			leaf[i] = leaves && (state < 0 ? block : block.substring(0, state)).endsWith("_leaves");
			wet[i] = id.blockY() >= BEDS_FROM && (block.startsWith("minecraft:water") || block.contains("waterlogged=true")
					|| block.startsWith("minecraft:kelp") || block.endsWith("seagrass") || block.startsWith("minecraft:tall_seagrass"));
		}
		boolean[] rooms = blind() ? SectionMesher.rooms(snapshot, models, lamps) : null;
		return FrameCodec.compact(section(id), mesh, (sky, block, x, y, z) -> {
			int cell = SectionSnapshot.index(x, y, z), out = snapshot.blocks()[cell]; // the block the face looks out on
			return !leaf[out] && (all || sky > 0 || (lamps && block > 0) || wet[out] || rooms != null && rooms[cell]);
		}, !record());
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
