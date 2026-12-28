package dev.mcserverstats.forge.mixin;

import java.util.function.Function;

import dev.mcserverstats.forge.ForgeEntry;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.network.chat.ChatType;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.PlayerChatMessage;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.players.PlayerList;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

// What Fabric API's message events are on Fabric (ServerMessageEvents, which hook these same three methods), for
// Forge, which has no event for a message once it's been sent to everyone: a player's chat, a /say or /me, and a
// system message (joins, deaths, advancements). Each only reads what was sent, after it went out, and hands it to
// ForgeEntry, which passes it on as FabricEntry does. The signatures are the same from 1.20.1 to 26.4.1 (javap).
@Mixin(PlayerList.class)
abstract class PlayerListMixin {
	@Inject(method = "broadcastChatMessage(Lnet/minecraft/network/chat/PlayerChatMessage;Lnet/minecraft/server/level/ServerPlayer;Lnet/minecraft/network/chat/ChatType$Bound;)V",
			at = @At("RETURN"))
	private void mcstats$chat(PlayerChatMessage message, ServerPlayer sender, ChatType.Bound params, CallbackInfo ci) {
		ForgeEntry.chatMessage(message, sender, params);
	}

	@Inject(method = "broadcastChatMessage(Lnet/minecraft/network/chat/PlayerChatMessage;Lnet/minecraft/commands/CommandSourceStack;Lnet/minecraft/network/chat/ChatType$Bound;)V",
			at = @At("RETURN"))
	private void mcstats$command(PlayerChatMessage message, CommandSourceStack source, ChatType.Bound params, CallbackInfo ci) {
		ForgeEntry.commandMessage(message, source, params);
	}

	@Inject(method = "broadcastSystemMessage(Lnet/minecraft/network/chat/Component;Ljava/util/function/Function;Z)V",
			at = @At("RETURN"))
	private void mcstats$system(Component message, Function<ServerPlayer, Component> perPlayer, boolean overlay, CallbackInfo ci) {
		ForgeEntry.gameMessage(message, overlay);
	}
}
