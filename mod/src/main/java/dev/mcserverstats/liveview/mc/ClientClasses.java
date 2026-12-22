package dev.mcserverstats.liveview.mc;

import java.io.BufferedReader;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

/**
 * The client's own classes, loaded from the client jar and asked for by Mojang's names, for {@link ModelExtractor}.
 *
 * <p>From 26.1 the jar has those names. The server's classes are used where it has them, and only what it lacks comes from
 * the jar.
 *
 * <p>Before 26.1 the jar is obfuscated ({@code LayerDefinitions} is {@code fyh} in 1.21.1), and the server's own names
 * depend on what it runs: Mojang's, Spigot's, Fabric's intermediary or Forge's SRG. So nothing is matched up with the
 * server. The jar's classes run apart from the server's, under the names they have, and Mojang's published mappings say
 * what those are. Only the libraries (joml, Guava and so on) are the server's.
 *
 * <p>Running a second copy of the game must not mean starting one. Reading the models touches classes that would set up
 * every block, item and sound, so those classes are loaded with their static set-up taken out ({@link #mute}): about 550
 * classes and half a second, where a started game takes 2,800 classes and 3.4 seconds, and nothing the server shares (System.out,
 * Brigadier's messages) is written to. VERIFIED on the client jars of 1.20.1, 1.20.2, 1.20.4, 1.20.6 and 1.21 to 1.21.11
 * (not 1.20.3, 1.20.5 and 1.21.7, which share a mod jar with those): the models are the same, number for number, as those of a
 * game that did start. There are no more such versions to come.
 */
final class ClientClasses implements Closeable {
	private static final String GEOMETRY = "net.minecraft.client.model.geom.";
	private static final String RENDERERS = "net.minecraft.client.renderer.";
	private static final Set<String> MUTED = Set.of("net.minecraft.world.level.block.Blocks", "net.minecraft.world.item.Items",
			"net.minecraft.sounds.SoundEvents", "net.minecraft.SharedConstants");

	private final ClassLoader loader;
	/** Mojang's name to the jar's, for classes and for {@code class#field} and {@code class#method()}; null when they're the same. */
	private final Map<String, String> names;

	private ClientClasses(ClassLoader loader, Map<String, String> names) {
		this.loader = loader;
		this.names = names;
	}

	/** Whether the jar's classes have made-up names, so that {@link #obfuscated} is needed to read them. */
	static boolean isObfuscated(Path clientJar) throws IOException {
		try (JarFile jar = new JarFile(clientJar.toFile(), false)) {
			return jar.getEntry(GEOMETRY.replace('.', '/') + "LayerDefinitions.class") == null;
		}
	}

	static ClientClasses named(Path clientJar, ClassLoader server) throws IOException {
		return new ClientClasses(new ClientFirstMissing(new URL[] {clientJar.toUri().toURL()}, server), null);
	}

	static ClientClasses obfuscated(Path clientJar, Path mappings, ClassLoader server) throws IOException {
		Map<String, String> names = new HashMap<>();
		Set<String> muted = new HashSet<>();
		read(mappings, names, muted);
		return new ClientClasses(new Apart(clientJar, server, muted), names);
	}

	Class<?> type(String name) throws ClassNotFoundException {
		return Class.forName(names == null ? name : names.getOrDefault(name, name), false, loader);
	}

	/** A field, readable; null if this version's class has no such field. */
	Field field(String owner, String name) throws ClassNotFoundException {
		String here = names == null ? name : names.get(owner + '#' + name);
		if (here == null) {
			return null;
		}
		try {
			Field field = type(owner).getDeclaredField(here);
			field.setAccessible(true);
			return field;
		} catch (NoSuchFieldException e) {
			return null;
		}
	}

	/** A public method that takes nothing. */
	Method method(String owner, String name) throws ReflectiveOperationException {
		String here = names == null ? name : names.get(owner + '#' + name + "()");
		if (here == null) {
			throw new NoSuchMethodException(owner + '.' + name + " isn't in the mappings");
		}
		return type(owner).getMethod(here);
	}

	@Override
	public void close() throws IOException {
		if (loader instanceof Closeable open) {
			open.close();
		}
	}

	/**
	 * Mojang's mappings are ProGuard's: {@code mojang.name.Of -> abc:} for a class, then its members, indented,
	 * {@code 12:14:type name(arguments) -> a}. The file has 8 to 12 MB of them; only what's asked for here is kept.
	 */
	private static void read(Path mappings, Map<String, String> names, Set<String> muted) throws IOException {
		try (BufferedReader in = Files.newBufferedReader(mappings, StandardCharsets.UTF_8)) {
			String owner = null;
			for (String line = in.readLine(); line != null; line = in.readLine()) {
				int arrow = line.lastIndexOf(" -> ");
				if (arrow < 0 || line.startsWith("#")) {
					continue;
				}
				if (line.charAt(0) != ' ') {
					String name = line.substring(0, arrow);
					String here = line.substring(arrow + 4, line.length() - 1);
					owner = name.startsWith(GEOMETRY) ? name : null;
					if (owner != null) {
						names.put(name, here);
					}
					// Nested classes keep theirs: they're the renderers' enums, which the models do ask for.
					if (MUTED.contains(name) || name.startsWith(RENDERERS) && name.indexOf('$') < 0) {
						muted.add(here);
					}
				} else if (owner != null) {
					names.putIfAbsent(owner + '#' + line.substring(line.lastIndexOf(' ', arrow - 1) + 1, arrow), line.substring(arrow + 4));
				}
			}
		}
		if (!names.containsKey(GEOMETRY + "LayerDefinitions")) {
			throw new IOException(mappings + " isn't Mojang's client mappings");
		}
	}

	/** Renames a class's static initializer, in its constant pool and in place, so the JVM never finds one to run. */
	private static void mute(byte[] classFile) {
		byte[] name = {1, 0, 8, '<', 'c', 'l', 'i', 'n', 'i', 't', '>'};
		for (int at = 10; at <= classFile.length - name.length; at++) {
			if (java.util.Arrays.equals(classFile, at, at + name.length, name, 0, name.length)) {
				classFile[at + 3] = '$';
				classFile[at + 10] = '$';
				return;
			}
		}
	}

	/** The jar first, for everything in it; the server only for libraries. */
	private static final class Apart extends ClassLoader implements Closeable {
		private final JarFile jar;
		private final Set<String> muted;

		Apart(Path clientJar, ClassLoader server, Set<String> muted) throws IOException {
			super(server);
			this.jar = new JarFile(clientJar.toFile(), false);
			this.muted = muted;
		}

		@Override
		protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
			synchronized (getClassLoadingLock(name)) {
				Class<?> c = findLoadedClass(name);
				if (c == null) {
					JarEntry entry = name.startsWith("java.") ? null : jar.getJarEntry(name.replace('.', '/') + ".class");
					c = entry == null ? getParent().loadClass(name) : define(name, entry);
				}
				if (resolve) {
					resolveClass(c);
				}
				return c;
			}
		}

		private Class<?> define(String name, JarEntry entry) throws ClassNotFoundException {
			try (InputStream in = jar.getInputStream(entry)) {
				byte[] classFile = in.readAllBytes();
				if (muted.contains(name)) {
					mute(classFile);
				}
				return defineClass(name, classFile, 0, classFile.length);
			} catch (IOException e) {
				throw new ClassNotFoundException(name, e);
			}
		}

		@Override
		public void close() throws IOException {
			jar.close();
		}
	}

	/** Parent first; only classes the server does not have are defined from the client jar. */
	private static final class ClientFirstMissing extends URLClassLoader {
		ClientFirstMissing(URL[] urls, ClassLoader parent) {
			super(urls, parent);
		}

		@Override
		protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
			synchronized (getClassLoadingLock(name)) {
				Class<?> c = findLoadedClass(name);
				if (c == null) {
					try {
						c = getParent().loadClass(name);
					} catch (ClassNotFoundException missing) {
						// A production dedicated server has no client classes at all.
						c = findClass(name);
					} catch (RuntimeException refused) {
						// Fabric's loader in a dev server has them (merged jar) but refuses client-only classes with
						// "Cannot load class ... in environment type SERVER".
						c = findClass(name);
					}
				}
				if (resolve) {
					resolveClass(c);
				}
				return c;
			}
		}
	}
}
