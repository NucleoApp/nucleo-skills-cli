// Stops `npm publish` if the CLI has no valid release signing key built in.
import { createPublicKey } from "node:crypto";
import { RELEASE_PUBLIC_KEYS } from "../dist/release-check.js";

try {
  if (RELEASE_PUBLIC_KEYS.length === 0) {
    throw new Error("no key");
  }
  for (const key of RELEASE_PUBLIC_KEYS) {
    const { asymmetricKeyType } = createPublicKey({
      key: Buffer.from(key, "base64"),
      format: "der",
      type: "spki",
    });
    if (asymmetricKeyType !== "ed25519") {
      throw new Error("wrong key type");
    }
  }
} catch {
  console.error("Not published: src/release-check.ts has no valid release public key.");
  process.exit(1);
}
