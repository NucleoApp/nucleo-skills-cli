import { homedir } from "node:os";
import { join } from "node:path";

/** Default Nucleo API base. Override with NUCLEO_API_URL. */
export const DEFAULT_API_URL = "https://nucleoapp.com/api";

export function getApiBaseUrl(): string {
  return (process.env.NUCLEO_API_URL?.trim() || DEFAULT_API_URL).replace(/\/$/, "");
}

/** Root for credentials + installed skills package */
export function nucleoHomeDir(): string {
  if (process.env.NUCLEO_HOME?.trim()) {
    return process.env.NUCLEO_HOME.trim();
  }
  return join(homedir(), ".nucleo");
}

export function credentialsPath(): string {
  return join(nucleoHomeDir(), "credentials.json");
}

export function devicePath(): string {
  return join(nucleoHomeDir(), "device.json");
}

/** Where the downloaded Pro package lives (MCP, skills, icons) */
export function installRoot(): string {
  return join(nucleoHomeDir(), "skills");
}

export const PACKAGE_TARGETS = ["react", "vanilla", "vue"] as const;

export type PackageTarget = (typeof PACKAGE_TARGETS)[number];

export function isPackageTarget(value: string): value is PackageTarget {
  return (PACKAGE_TARGETS as readonly string[]).includes(value);
}

export type AgentTool = "cursor" | "claude" | "codex";

export interface NucleoCredentials {
  email: string;
  token: string;
  savedAt: string;
}

export interface InstallManifest {
  product?: string;
  /** free | pro | pro+free — drives update channel without requiring --free again */
  tier?: "free" | "pro" | "pro+free" | string;
  /** Original install. Stays at the root of ~/.nucleo/skills so older packages keep working. */
  target?: PackageTarget | string;
  /** Every installed format, including `target`. Extra formats live in `targets/<id>/`. */
  targets?: PackageTarget[] | string[];
  version?: string;
  families?: string[];
  [key: string]: unknown;
}
