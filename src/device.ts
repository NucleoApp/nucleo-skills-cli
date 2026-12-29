import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";

import { devicePath, nucleoHomeDir } from "./config.js";

export interface Device {
  id: string;
  name: string;
}

async function readDeviceId(): Promise<string | null> {
  try {
    const { id } = JSON.parse(await readFile(devicePath(), "utf8")) as { id?: unknown };
    return typeof id === "string" && /^[a-zA-Z0-9-]{16,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * Identifies this device for the account's device limit. The ID is random, and
 * kept on logout, so signing in again here doesn't count as a new device.
 */
export async function getDevice(): Promise<Device> {
  let id = await readDeviceId();
  if (!id) {
    id = randomUUID();
    await mkdir(nucleoHomeDir(), { recursive: true });
    await writeFile(devicePath(), `${JSON.stringify({ id }, null, 2)}\n`, "utf8");
  }
  return { id, name: hostname() };
}
