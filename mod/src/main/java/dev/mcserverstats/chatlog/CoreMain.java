package dev.mcserverstats.chatlog;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import com.mojang.brigadier.CommandDispatcher;
import dev.mcserverstats.liveview.LiveviewMod;
import dev.mcserverstats.liveview.mc.ActionHooks;
import dev.mcserverstats.liveview.mc.AssetEnvironment;
import dev.mcserverstats.liveview.mc.CameraChunks;
import dev.mcserverstats.liveview.mc.ParticleTap;
import dev.mcserverstats.shell.Core;
import dev.mcserverstats.shell.Shell;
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

// The core's way in (2.15.0): the shell makes one of these, by name, to start mcstats (Shell.start), and a newer
// jar's one takes over from it while the server runs (Shell.live). It hands each call to the chat log (ChatLogMod)
// or Liveview (its action feed, ParticleTap and CameraChunks), as the entry points used to directly.
//
// Making one starts nothing: the shell calls starting and started (or attach, taking over) when the server does.
public final class CoreMain implements Core {
	// The Shell.API this core was built against; a shell with another one won't let it take over.
	public static final int SHELL_API = Shell.API;

	private final ChatLogMod mod;
	private final LiveviewMod liveview;
	private final ActionHooks actions;

	public CoreMain() {
		String mc = Shell.minecraft();
		AssetEnvironment.set(mc == null || mc.equals("unknown") ? null : mc, CoreMain::modRoots);
		mod = new ChatLogMod(Shell.dir(), Shell.coreVersion(), mc);
		liveview = mod.liveview();
		actions = liveview.actions();
	}

	private static List<AssetEnvironment.ModRoot> modRoots() {
		List<AssetEnvironment.ModRoot> roots = new ArrayList<>();
		for (Map.Entry<String, Path> e : Shell.modRoots()) roots.add(new AssetEnvironment.ModRoot(e.getKey(), e.getValue()));
		return roots;
	}

	/* ---------- the server's life ---------- */

	@Override
	public void starting(MinecraftServer s) {
		mod.starting(s);
	}

	@Override
	public void started(MinecraftServer s) {
		mod.started(s);
	}

	@Override
	public void stopping(MinecraftServer s) {
		mod.stopping(s);
	}

	@Override
	public void stopped(MinecraftServer s) {
		mod.stopped(s);
	}

	@Override
	public void tick(MinecraftServer s) {
		mod.tick(s);
	}

	@Override
	public void dataPacksReloaded(MinecraftServer s) {
		mod.dataPacksReloaded(s);
	}

	@Override
	public void registerCommands(CommandDispatcher<CommandSourceStack> dispatcher) {
		mod.registerCommands(dispatcher);
	}

	@Override
	public void handshake(java.net.SocketAddress from, String host) {
		JoinHosts.note(from, host);
	}

	@Override
	public void joined(ServerPlayer player) {
		mod.joined(player);
	}

	@Override
	public void detach(MinecraftServer s) {
		mod.detach(s);
	}

	@Override
	public void attach(MinecraftServer s) {
		mod.attach(s);
	}

	/* ---------- the chat log ---------- */

	@Override
	public void chat(ServerPlayer sender, Component name, String text) {
		mod.chat(sender, name, text);
	}

	@Override
	public void sayCommand(String kind, ServerPlayer player, String who, Component name, String text) {
		mod.sayCommand(kind, player, who, name, text);
	}

	@Override
	public void gameMessage(MinecraftServer s, Component message, boolean overlay) {
		mod.gameMessage(s, message, overlay);
	}

	@Override
	public void announced(MinecraftServer s, Component message, String kind, ServerPlayer about) {
		mod.announced(s, message, kind, about);
	}

	@Override
	public void sentToEveryone(MinecraftServer s, Component message) {
		mod.sentToEveryone(s, message);
	}

	@Override
	public void playerMessage(ServerPlayer player, Component message, boolean overlay) {
		ChatLogMod.playerMessage(player, message, overlay);
	}

	@Override
	public boolean whisperToWeb(CommandSourceStack source, String command) {
		return ChatLogMod.whisperToWeb(source, command);
	}

	@Override
	public boolean recentlySeen(String text) {
		return ChatLogMod.recentlySeen(text);
	}

	@Override
	public List<String> webOnlyPlayers() {
		return ChatLogMod.webOnlyPlayers();
	}

	/* ---------- Liveview ---------- */

	@Override
	public void liveBlockBroken(Level level, Player player, BlockPos pos, BlockState state) {
		actions.blockBroken(level, player, pos, state);
	}

	@Override
	public void liveDied(LivingEntity entity, DamageSource source) {
		actions.died(entity, source);
	}

	@Override
	public void liveJoined(ServerPlayer player) {
		actions.joined(player);
	}

	@Override
	public void liveLeft(ServerPlayer player) {
		actions.left(player);
	}

	@Override
	public void liveGameMessage(Component message, boolean overlay) {
		actions.gameMessage(message, overlay);
	}

	@Override
	public void liveChat(PlayerChatMessage message, ServerPlayer sender, ChatType.Bound params) {
		actions.chat(message, sender, params);
	}

	@Override
	public void liveCommandMessage(PlayerChatMessage message, ServerPlayer sender, ChatType.Bound params) {
		actions.commandMessage(message, sender, params);
	}

	@Override
	public void liveChatLine(ServerPlayer sender, String text, Component shown) {
		actions.chatLine(sender, text, shown);
	}

	@Override
	public void liveAttacked(Player player, Level level, Entity entity) {
		actions.attacked(player, level, entity);
	}

	@Override
	public void liveUsedItem(Player player, Level level, InteractionHand hand) {
		actions.usedItem(player, level, hand);
	}

	@Override
	public void liveUsedBlock(Player player, Level level, BlockHitResult hit) {
		actions.usedBlock(player, level, hit);
	}

	@Override
	public boolean liveWatched() {
		return liveview.watched();
	}

	@Override
	public void particles(ServerLevel level, ParticleOptions options, double x, double y, double z,
			int count, double dx, double dy, double dz, double speed) {
		ParticleTap.onParticles(level, options, x, y, z, count, dx, dy, dz, speed);
	}

	@Override
	public void levelEvent(ServerLevel level, int type, BlockPos pos, int data) {
		ParticleTap.onLevelEvent(level, type, pos, data);
	}

	@Override
	public void explosion(ServerLevel level, double x, double y, double z, float power, boolean breaks) {
		ParticleTap.onExplosion(level, x, y, z, power, breaks);
	}

	@Override
	public void entityEvent(ServerLevel level, Entity entity, byte event) {
		ParticleTap.onEntityEvent(level, entity, event);
	}

	@Override
	public boolean cameraWatching(Entity entity) {
		return CameraChunks.watching(entity);
	}

	@Override
	public int potionColor(net.minecraft.world.item.ItemStack stack) {
		return dev.mcserverstats.compat.ItemData.potionColor(stack);
	}
}
