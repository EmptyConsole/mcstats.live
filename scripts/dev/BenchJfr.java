import java.nio.file.Path;
import jdk.jfr.consumer.*;

// Reads one of bench-mod.mjs's Flight Recorder files and prints, as JSON, how many samples of the game's own thread there
// were and how many of them were in mcstats. Run by bench-mod.mjs.
public class BenchJfr {
	static final String MOD = "dev.mcserverstats.";

	static boolean inMod(RecordedStackTrace trace) {
		if (trace == null) return false;
		for (RecordedFrame f : trace.getFrames()) if (f.isJavaFrame() && f.getMethod().getType().getName().startsWith(MOD)) return true;
		return false;
	}

	public static void main(String[] args) throws Exception {
		long ticks = 0, ticksMod = 0;
		try (RecordingFile file = new RecordingFile(Path.of(args[0]))) {
			while (file.hasMoreEvents()) {
				RecordedEvent e = file.readEvent();
				String type = e.getEventType().getName();
				if (type.equals("jdk.ExecutionSample")) {
					RecordedThread t = e.getThread("sampledThread");
					if (t == null || !"Server thread".equals(t.getJavaName())) continue;
					ticks++;
					if (inMod(e.getStackTrace())) ticksMod++;
				}
			}
		}
		System.out.println("{\"samples\":" + ticks + ",\"samplesMod\":" + ticksMod + "}");
	}
}
