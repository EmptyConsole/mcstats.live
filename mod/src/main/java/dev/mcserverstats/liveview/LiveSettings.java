package dev.mcserverstats.liveview;

/**
 * Liveview's settings, from {@code config/mcstats-chat.properties}.
 *
 * @param enabled            whether the dashboard may watch at all ({@code liveview})
 * @param control            whether the dashboard may use controls at all: move items, and run commands if {@code commands} is on too ({@code liveview_control}; opt-in since 2.36.0)
 * @param commands           whether those controls include console commands ({@code liveview_commands}, 2.35.0; opt-in)
 * @param cameraChunkRadius  chunks of terrain sent around a viewer's camera, at most 12
 * @param entityRadiusBlocks how far from a viewer's camera mobs are sent
 * @param entityHz           mob updates a second, at most 10
 * @param clientJar          a Minecraft client jar to read textures from, or blank to download the official one
 * @param chat               whether viewers see what players say ({@code record_chat}, 2.16.0); false keeps chat, /say and
 *                           /me out of the action feed, so with chat recording off no player's message leaves the server
 */
public record LiveSettings(
		boolean enabled,
		boolean control,
		boolean commands,
		int cameraChunkRadius,
		int entityRadiusBlocks,
		int entityHz,
		String clientJar,
		boolean chat) {

	public static final LiveSettings DEFAULT = new LiveSettings(true, false, false, 8, 64, 10, "", true);

	public LiveSettings {
		cameraChunkRadius = clamp(cameraChunkRadius, 8, 2, 12);
		entityRadiusBlocks = clamp(entityRadiusBlocks, 64, 0, 128);
		entityHz = clamp(entityHz, 10, 1, 10);
		clientJar = clientJar == null ? "" : clientJar.trim();
	}

	/** The same settings with Liveview switched off. */
	public LiveSettings off() {
		return new LiveSettings(false, false, false, cameraChunkRadius, entityRadiusBlocks, entityHz, clientJar, chat);
	}

	/** Reads a whole number setting; blank or not a number gives -1, which the constructor turns into the default. */
	public static int number(String text) {
		try {
			return text == null || text.isBlank() ? -1 : Integer.parseInt(text.trim());
		} catch (NumberFormatException e) {
			return -1;
		}
	}

	private static int clamp(int value, int fallback, int min, int max) {
		return value < 0 ? fallback : Math.max(min, Math.min(max, value));
	}
}
