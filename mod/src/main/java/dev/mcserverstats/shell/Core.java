package dev.mcserverstats.shell;

import java.util.List;

import com.mojang.brigadier.CommandDispatcher;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.BlockPos;
import net.minecraft.core.particles.ParticleOptions;
import net.minecraft.network.chat.ChatType;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.PlayerChatMessage;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.BlockHitResult;

// Everything the shell (the entry points, the mixins, the Paper and Forge event code) hands to the running mcstats:
// the one way in to the core, which a newer version can replace while the server runs (Shell.live). Only the game's
// types and Java's pass through here, never a class of the core's own, since two versions of the core are two sets
// of classes.
//
// Every method does nothing unless the core says otherwise, so the shell can call it before a core is running, or
// after one failed (Shell.NONE). Changing anything in this package changes what the core can count on: bump
// Shell.API (scripts/mod-info.mjs --check says when), and a jar with another number waits for a restart.
public interface Core {
	/* ---------- the server's life (the order is ChatLogMod's: starting, started, then stopping, stopped) ---------- */

	default void starting(MinecraftServer s) {}

	default void started(MinecraftServer s) {}

	default void stopping(MinecraftServer s) {}

	default void stopped(MinecraftServer s) {}

	// The end of every server tick.
	default void tick(MinecraftServer s) {}

	// Data packs were reloaded (/reload).
	default void dataPacksReloaded(MinecraftServer s) {}

	// /mcstats and /liveview, into the game's commands (Shell.registerCommands, which notes which they are).
	default void registerCommands(CommandDispatcher<CommandSourceStack> dispatcher) {}

	// A player joined (after the game's own join handling).
	default void joined(ServerPlayer player) {}

	// Someone connecting said which address they typed to reach the server (the handshake, on a network thread;
	// Fabric and Forge, 2.19.0). from is where they connect from, which their player's connection has too.
	default void handshake(java.net.SocketAddress from, String host) {}

	/* ---------- updating while the server runs (Shell.live) ---------- */

	// Stop everything (threads, connections, open menus), keeping what's waiting to be sent for the next core, and
	// without logging the server as stopped: a newer core is about to take over.
	default void detach(MinecraftServer s) {}

	// Start everything on a server that's already running, as the core that just took over.
	default void attach(MinecraftServer s) {}

	/* ---------- the chat log ---------- */

	default void chat(ServerPlayer sender, Component name, String text) {}

	default void sayCommand(String kind, ServerPlayer player, String who, Component name, String text) {}

	default void gameMessage(MinecraftServer s, Component message, boolean overlay) {}

	default void announced(MinecraftServer s, Component message, String kind, ServerPlayer about) {}

	default void sentToEveryone(MinecraftServer s, Component message) {}

	default void playerMessage(ServerPlayer player, Component message, boolean overlay) {}

	// A whisper to someone who's only on the website, sent there instead: true when it was (the command is then
	// not run).
	default boolean whisperToWeb(CommandSourceStack source, String command) {
		return false;
	}

	// Whether this text was sent by mcstats itself or logged already, a moment ago.
	default boolean recentlySeen(String text) {
		return false;
	}

	// Roster players with the website open and not in game, for /msg's suggestions.
	default List<String> webOnlyPlayers() {
		return List.of();
	}

	/* ---------- Liveview's action feed ---------- */

	default void liveBlockBroken(Level level, Player player, BlockPos pos, BlockState state) {}

	default void liveDied(LivingEntity entity, DamageSource source) {}

	default void liveJoined(ServerPlayer player) {}

	default void liveLeft(ServerPlayer player) {}

	default void liveGameMessage(Component message, boolean overlay) {}

	default void liveChat(PlayerChatMessage message, ServerPlayer sender, ChatType.Bound params) {}

	default void liveCommandMessage(PlayerChatMessage message, ServerPlayer sender, ChatType.Bound params) {}

	default void liveChatLine(ServerPlayer sender, String text, Component shown) {}

	default void liveAttacked(Player player, Level level, Entity entity) {}

	default void liveUsedItem(Player player, Level level, InteractionHand hand) {}

	default void liveUsedBlock(Player player, Level level, BlockHitResult hit) {}

	// Whether someone is watching in Liveview now.
	default boolean liveWatched() {
		return false;
	}

	/* ---------- Liveview's particles and the camera's chunks ---------- */

	default void particles(ServerLevel level, ParticleOptions options, double x, double y, double z,
			int count, double dx, double dy, double dz, double speed) {}

	default void levelEvent(ServerLevel level, int type, BlockPos pos, int data) {}

	default void explosion(ServerLevel level, double x, double y, double z, float power, boolean breaks) {}

	default void entityEvent(ServerLevel level, Entity entity, byte event) {}

	// Whether a Liveview camera is near this entity (mobs there don't despawn).
	default boolean cameraWatching(Entity entity) {
		return false;
	}

	// A potion's color as 0xRRGGBB, or -1 (the Paper plugin's splash potions).
	default int potionColor(net.minecraft.world.item.ItemStack stack) {
		return -1;
	}
}
