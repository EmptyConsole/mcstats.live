package dev.mcserverstats.chatlog.mixin;

import dev.mcserverstats.shell.Shell;
import net.minecraft.network.Connection;
import net.minecraft.network.protocol.handshake.ClientIntentionPacket;
import net.minecraft.server.network.ServerHandshakePacketListenerImpl;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

// The first thing a client sends says which address it typed to reach the server (2.19.0). The game reads it and
// forgets it, so it's handed to the core here (Shell.core().handshake), which matches it to the player once they're
// on, for the dashboard's join addresses. Paper keeps it itself, so this is for Fabric and Forge. Anything that goes
// wrong is ignored: the connection carries on as usual.
//
// VERIFIED by javap on 1.20.1, 1.20.2, 1.21.8, 26.2 and 26.3: ServerHandshakePacketListenerImpl has
// `private final Connection connection` and `handleIntention(ClientIntentionPacket)`; the packet's address is
// getHostName() before 1.20.2 and the record's hostName() from then on.
@Mixin(ServerHandshakePacketListenerImpl.class)
abstract class HandshakeMixin {
	@Shadow @Final private Connection connection;

	@Inject(method = "handleIntention", at = @At("HEAD"))
	private void mcstats$joinHost(ClientIntentionPacket packet, CallbackInfo ci) {
		try {
			//#if MC >= 1.20.2
			Shell.core().handshake(connection.getRemoteAddress(), packet.hostName());
			//#else
			//$$ Shell.core().handshake(connection.getRemoteAddress(), packet.getHostName());
			//#endif
		} catch (RuntimeException e) {
			// a join address is only a nice-to-have
		}
	}
}
