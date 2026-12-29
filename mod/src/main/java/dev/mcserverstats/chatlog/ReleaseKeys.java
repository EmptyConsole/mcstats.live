package dev.mcserverstats.chatlog;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.List;

// Whether a jar was released by mcstats (2.35.0). Every release's jars are signed with a private key that's only on the
// computer releases are made on (scripts/sign-release.mjs), never on the website or GitHub, and AutoUpdater installs
// nothing without a good signature. So someone who broke into the website still couldn't put their own code on a server.
//
// To change keys, release a version with the new key added here, signed with the old one; the old one can go in a later
// release, once servers have had time to update past this one.
final class ReleaseKeys {
	// Ed25519 public keys, base64 of their DER form. mod/release-key.pub.pem is the same key for people's own checks.
	private static final List<String> KEYS = List.of(
			"MCowBQYDK2VwAyEAtLTQyMKkS3A0b1jvYklpsmlM9lYDg/xYeYPh7aU4/+c=");

	private ReleaseKeys() {
	}

	// Whether `sig` (base64) is one of the keys' signature of the jar with this name, size and SHA-256. The text is the one
	// scripts/sign-release.mjs signs (jarStatement).
	static boolean signed(String file, long size, String sha256, String sig) {
		if (sig == null) return false;
		byte[] text = ("mcstats-jar-v1\n" + file + "\n" + size + "\n" + sha256 + "\n").getBytes(StandardCharsets.UTF_8);
		for (String key : KEYS) {
			try {
				Signature check = Signature.getInstance("Ed25519");
				check.initVerify(KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(key))));
				check.update(text);
				if (check.verify(Base64.getDecoder().decode(sig))) return true;
			} catch (GeneralSecurityException | IllegalArgumentException e) {
				// not a signature at all, or not this key's
			}
		}
		return false;
	}
}
