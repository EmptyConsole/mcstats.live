package dev.mcserverstats.shell;

import com.mojang.brigadier.CommandDispatcher;

import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;

// The game's commands as one tree that can be read and changed, whatever the version keeps them in.
//
// Up to 26.3 that's the game's own dispatcher. From 26.4 the game builds the whole tree once, makes two others out of
// it (one it reads typed commands with, one it suggests from and sends to players) and forgets the first. So on Fabric
// and Forge CommandsMixin hands that first tree over as it's built, it's kept here, and after a change the game's two
// are made again from it (changed). Paper keeps the first tree itself and passes on what's added to its root.
//
// Shell uses it when a newer core takes over while the server runs, WhisperSuggestions for /msg's suggestions.
public final class CommandTree {
	private CommandTree() {
	}

	//#if MC >= 26.4 && !PAPER
	private static final java.util.Map<Commands, CommandDispatcher<CommandSourceStack>> FULL =
			java.util.Collections.synchronizedMap(new java.util.WeakHashMap<>());

	// The game is about to make its two trees from this one (at start and on /reload).
	public static void building(Commands commands, CommandDispatcher<CommandSourceStack> full) {
		FULL.put(commands, full);
	}
	//#endif

	// Every command there is, with what runs it.
	public static CommandDispatcher<CommandSourceStack> of(Commands commands) {
		//#if MC >= 26.4 && PAPER
		//$$ return commands.upstreamDispatcher;
		//#elseif MC >= 26.4
		CommandDispatcher<CommandSourceStack> full = FULL.get(commands);
		if (full == null) throw new IllegalStateException("The server's commands were built without mcstats seeing them");
		return full;
		//#else
		//$$ return commands.getDispatcher();
		//#endif
	}

	// Has the game use the tree as it is now, after of(commands) was changed.
	public static void changed(Commands commands) {
		//#if MC >= 26.4 && !PAPER
		try {
			CommandDispatcher<CommandSourceStack> full = of(commands);
			set(commands, "suggestionBox", net.minecraft.commands.SuggestionBox.fromFullTree(full));
			set(commands, "parseBox", net.minecraft.commands.ParseBox.fromFullTree(full));
		} catch (ReflectiveOperationException | RuntimeException e) {
			Shell.LOG.error("Couldn't update the server's commands; /mcstats and /liveview may not work until a restart", e);
		}
		//#endif
	}

	//#if MC >= 26.4 && !PAPER
	private static void set(Commands commands, String field, Object value) throws ReflectiveOperationException {
		java.lang.reflect.Field f = Commands.class.getDeclaredField(field);
		f.setAccessible(true);
		f.set(commands, value);
	}
	//#endif
}
