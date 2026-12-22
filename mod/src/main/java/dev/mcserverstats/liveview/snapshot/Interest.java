package dev.mcserverstats.liveview.snapshot;

import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * What is being watched right now: where every viewer's camera is, and which players someone has picked. Nothing
 * further away is read off the game or sent (2.25.0; before that everything around every player was, for every viewer).
 *
 * <p>One of these never changes: the hub makes a new one whenever a camera moves, so the server thread can look at it
 * without waiting for anyone.
 *
 * @param cameras  every camera
 * @param followed players whose page or inventory a viewer has open
 */
public record Interest(List<CameraPoint> cameras, Set<UUID> followed) {
	public static final Interest NONE = new Interest(List.of(), Set.of());

	public Interest {
		cameras = List.copyOf(cameras);
		followed = Set.copyOf(followed);
	}

	/** Whether anyone is looking from within {@code blocks} of here (measured flat, as chunks are loaded). */
	public boolean near(String dimension, double x, double z, double blocks) {
		for (CameraPoint camera : cameras) {
			if (camera.sees() && near(camera, dimension, x, z, blocks)) {
				return true;
			}
		}
		return false;
	}

	/** Whether anyone's terrain takes in this spot, the dashboard's own copy of it too. */
	public boolean drawn(String dimension, double x, double z, double blocks) {
		for (CameraPoint camera : cameras) {
			if (near(camera, dimension, x, z, blocks)) {
				return true;
			}
		}
		return false;
	}

	public static boolean near(CameraPoint camera, String dimension, double x, double z, double blocks) {
		double dx = x - camera.x(), dz = z - camera.z();
		return dx * dx + dz * dz <= blocks * blocks && camera.dimension().equals(dimension);
	}

	public boolean anyoneSees() {
		for (CameraPoint camera : cameras) {
			if (camera.sees()) {
				return true;
			}
		}
		return false;
	}
}
