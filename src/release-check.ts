import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

/**
 * Public half of the Nucleo release signing key (Ed25519, SPKI, base64).
 * The private half never leaves the machine that builds releases.
 * To replace the key: add the new one here, publish the CLI, then start
 * signing with it. Remove the old one in a later version.
 */
export const RELEASE_PUBLIC_KEYS: readonly string[] = ["MCowBQYDK2VwAyEAp+cAcmPm7YXAAidl8YlRs6qIRx5FNWe2hzKcSMiaodM="];

export interface ReleaseChecksum {
  sha256: string;
  size: number;
}

export interface ReleaseChecksums {
  version: string;
  files: Record<string, ReleaseChecksum>;
}

export class ReleaseCheckError extends Error {
  constructor(message: string) {
    super(`${message}\nNothing was installed or changed. Try again later, or write to support@nucleoapp.com.`);
    this.name = "ReleaseCheckError";
  }
}

/** File name in the release folder. Built here, never taken from the server's answer. */
export function releaseFileName(target: string, id: string): string {
  return id === "shared" ? "shared.zip" : `${target}-${id}.zip`;
}

function isSignedByNucleo(payload: string, signature: string, publicKeys: readonly string[]): boolean {
  return publicKeys.some((key) => {
    try {
      const publicKey = createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
      return verify(null, Buffer.from(payload, "utf8"), publicKey, Buffer.from(signature, "base64"));
    } catch {
      return false;
    }
  });
}

/**
 * Check the signature of a release's checksums.json and return its contents.
 * Format: { payload: "<JSON text>", signature: "<base64 Ed25519 over payload>" }
 */
export function readSignedChecksums(
  text: string,
  expectedVersion: string,
  publicKeys: readonly string[] = RELEASE_PUBLIC_KEYS,
): ReleaseChecksums {
  let payload: unknown;
  let signature: unknown;
  try {
    ({ payload, signature } = JSON.parse(text) as { payload?: unknown; signature?: unknown });
  } catch {
    throw new ReleaseCheckError("The release's security file could not be read.");
  }
  if (typeof payload !== "string" || typeof signature !== "string") {
    throw new ReleaseCheckError("The release's security file is incomplete.");
  }
  if (!isSignedByNucleo(payload, signature, publicKeys)) {
    throw new ReleaseCheckError("This release is not signed by Nucleo.");
  }

  const checksums = JSON.parse(payload) as ReleaseChecksums;
  if (checksums.version !== expectedVersion) {
    throw new ReleaseCheckError(
      `The release's security file is for version ${checksums.version}, not ${expectedVersion}.`,
    );
  }
  return checksums;
}

export function checksumFor(checksums: ReleaseChecksums, fileName: string): ReleaseChecksum {
  const entry = Object.hasOwn(checksums.files, fileName) ? checksums.files[fileName] : undefined;
  if (!entry) {
    throw new ReleaseCheckError(`${fileName} is not part of the signed release.`);
  }
  return entry;
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

/** Refuse a downloaded file that differs in any way from the one Nucleo signed. */
export async function assertFileMatches(
  path: string,
  fileName: string,
  expected: ReleaseChecksum,
): Promise<void> {
  const { size } = await stat(path);
  if (size !== expected.size || (await sha256File(path)) !== expected.sha256) {
    throw new ReleaseCheckError(`${fileName} does not match the file Nucleo released (changed or damaged).`);
  }
}
