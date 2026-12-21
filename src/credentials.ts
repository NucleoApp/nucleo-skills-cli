import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";

import { credentialsPath, nucleoHomeDir, type NucleoCredentials } from "./config.js";

export async function loadCredentials(): Promise<NucleoCredentials | null> {
  const path = credentialsPath();
  if (!existsSync(path)) {
    return null;
  }
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as NucleoCredentials;
    if (!parsed.token || !parsed.email) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveCredentials(creds: Omit<NucleoCredentials, "savedAt">): Promise<void> {
  await mkdir(nucleoHomeDir(), { recursive: true });
  const path = credentialsPath();
  const payload: NucleoCredentials = {
    ...creds,
    savedAt: new Date().toISOString(),
  };
  await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  try {
    await chmod(path, 0o600);
  } catch {
    // Windows may ignore chmod; that's ok
  }
}

export async function clearCredentials(): Promise<void> {
  const path = credentialsPath();
  if (existsSync(path)) {
    await rm(path, { force: true });
  }
}
