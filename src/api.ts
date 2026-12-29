import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

import { getApiBaseUrl, type PackageTarget } from "./config.js";
import type { Device } from "./device.js";
import { ReleaseCheckError } from "./release-check.js";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** POST /skills/login → data */
export interface SkillsLoginData {
  id: number | string;
  token: string;
  email: string;
  families: string[];
  nucleo_icons_core?: number;
  nucleo_icons_ui?: number;
  nucleo_icons_axis?: number;
  nucleo_icons_micro?: number;
  nucleo_icons_sharp?: number;
  nucleo_icons_pixel?: number;
}

export interface SkillsReleaseFile {
  id: string;
  key: string;
  url: string | null;
  expiresAt: string | null;
}

/** GET /skills/release → data */
export interface SkillsReleaseData {
  version: string;
  target: PackageTarget | string;
  tier?: "free" | "pro" | string;
  families: string[];
  downloadReady: boolean;
  files: SkillsReleaseFile[];
  /** Signed list of file fingerprints for this version (checksums.json). */
  checksums?: { key: string; url: string | null };
  message?: string;
}

export interface DownloadProgress {
  transferred: number;
  total: number | null;
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function parseApiErrorMessage(body: string, fallback: string): string {
  try {
    const parsed = JSON.parse(body) as {
      errors?: { details?: string; title?: string; code?: number };
    };
    const details = parsed.errors?.details || parsed.errors?.title;
    if (details) {
      return details;
    }
  } catch {
    // ignore
  }
  return fallback;
}

/**
 * POST /skills/login
 * Body: { email, password, device_id, device_name }
 * Response: { data: { token, email, families, ... } }
 */
export async function skillsLogin(
  email: string,
  password: string,
  device: Device,
): Promise<SkillsLoginData> {
  const url = `${getApiBaseUrl()}/skills/login`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password, device_id: device.id, device_name: device.name }),
  });

  const body = await readErrorBody(res);
  if (!res.ok) {
    throw new ApiError(
      parseApiErrorMessage(body, `Login failed (${res.status}).`),
      res.status,
      body,
    );
  }

  const json = JSON.parse(body) as { data?: SkillsLoginData };
  if (!json.data?.token) {
    throw new ApiError("Login response missing token.", res.status, body);
  }
  if (!Array.isArray(json.data.families) || json.data.families.length === 0) {
    throw new ApiError("This account has no Nucleo icon family access.", 403, body);
  }

  return json.data;
}

/**
 * GET /skills/release?token=…&target=react|vanilla|vue
 * Response: { data: { version, families, files, downloadReady } }
 */
export async function fetchSkillsRelease(
  token: string,
  target: PackageTarget,
): Promise<SkillsReleaseData> {
  const url = new URL(`${getApiBaseUrl()}/skills/release`);
  url.searchParams.set("token", token);
  url.searchParams.set("target", target);

  const res = await fetch(url, {
    headers: { Accept: "application/json" },
  });

  const body = await readErrorBody(res);
  if (!res.ok) {
    throw new ApiError(
      parseApiErrorMessage(body, `Could not fetch release (${res.status}).`),
      res.status,
      body,
    );
  }

  const json = JSON.parse(body) as { data?: SkillsReleaseData };
  if (!json.data?.version || !Array.isArray(json.data.files)) {
    throw new ApiError("Release response missing version/files.", res.status, body);
  }

  return { ...json.data, tier: json.data.tier ?? "pro" };
}

/**
 * GET /skills/release-free?target=react|vanilla|vue (no auth)
 */
export async function fetchSkillsFreeRelease(target: PackageTarget): Promise<SkillsReleaseData> {
  const url = new URL(`${getApiBaseUrl()}/skills/release-free`);
  url.searchParams.set("target", target);

  const res = await fetch(url, {
    headers: { Accept: "application/json" },
  });

  const body = await readErrorBody(res);
  if (!res.ok) {
    throw new ApiError(
      parseApiErrorMessage(body, `Could not fetch free release (${res.status}).`),
      res.status,
      body,
    );
  }

  const json = JSON.parse(body) as { data?: SkillsReleaseData };
  if (!json.data?.version || !Array.isArray(json.data.files)) {
    throw new ApiError("Free release response missing version/files.", res.status, body);
  }

  return { ...json.data, tier: json.data.tier ?? "free" };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Fetch a small text file (the release's checksums.json). */
export async function downloadText(url: string, maxBytes = 1024 * 1024): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`Download failed (network): ${detail}`);
  }
  if (!res.ok) {
    throw new ReleaseCheckError(`Could not download the release's security file (${res.status}).`);
  }
  const text = await res.text();
  if (text.length > maxBytes) {
    throw new ApiError("The release's security file is larger than expected.");
  }
  return text;
}

/** Download a remote file (signed R2 URL) to disk, with optional progress. */
export async function downloadUrlToFile(
  url: string,
  destPath: string,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<{ bytes: number; total: number | null }> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`Download failed (network): ${detail}`);
  }

  if (!res.ok) {
    throw new ApiError(
      `Download failed (${res.status}). The link may have expired — run setup again.`,
      res.status,
    );
  }
  if (!res.body) {
    throw new ApiError("Download failed: empty response body.");
  }

  const totalHeader = res.headers.get("content-length");
  const total = totalHeader ? Number(totalHeader) : null;
  let transferred = 0;
  let lastLogged = 0;

  await mkdir(dirname(destPath), { recursive: true });
  const fileStream = createWriteStream(destPath);

  const progressTap = new Transform({
    transform(chunk, _encoding, callback) {
      transferred += chunk.length;
      if (onProgress) {
        onProgress({ transferred, total: Number.isFinite(total as number) ? total : null });
      }
      // Throttle console-friendly updates to ~every 2MB
      if (transferred - lastLogged >= 2 * 1024 * 1024 || transferred === total) {
        lastLogged = transferred;
      }
      callback(null, chunk);
    },
  });

  try {
    const nodeReadable = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
    await pipeline(nodeReadable, progressTap, fileStream);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(
      `Download interrupted after ${formatBytes(transferred)}${
        total ? ` of ${formatBytes(total)}` : ""
      }: ${detail}`,
    );
  }

  return { bytes: transferred, total: Number.isFinite(total as number) ? total : null };
}

export { formatBytes };
