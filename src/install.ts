import { existsSync, readdirSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import extract from "extract-zip";

import { downloadText, downloadUrlToFile, formatBytes, type SkillsReleaseData } from "./api.js";
import {
  installRoot,
  isPackageTarget,
  nucleoHomeDir,
  type InstallManifest,
  type PackageTarget,
} from "./config.js";
import {
  assertFileMatches,
  checksumFor,
  readSignedChecksums,
  ReleaseCheckError,
  releaseFileName,
} from "./release-check.js";

const execFileAsync = promisify(execFile);

/** Licensed Pro families — never installed via the free (no-auth) channel. */
export const PRO_FAMILIES = ["core", "ui", "sharp", "micro", "pixel", "blend"] as const;

/** Free families from react-free.zip / vanilla-free.zip. */
export const FREE_FAMILIES = [
  "flags",
  "cursors",
  "credit-cards",
  "social-media",
  "isometric",
  "arcade",
  "glass",
] as const;

/**
 * Resolve a real npm binary. Prefer the one next to the running Node
 * (`process.execPath`) so we don't depend on PATH / shell aliases
 * (common cause of `spawn npm ENOENT` even when `npm -v` works in zsh).
 */
export function resolveNpmBin(): string {
  const binDir = dirname(process.execPath);
  const candidates =
    process.platform === "win32"
      ? [join(binDir, "npm.cmd"), join(binDir, "npm.exe"), "npm.cmd", "npm"]
      : [join(binDir, "npm"), "npm"];

  for (const candidate of candidates) {
    if (candidate === "npm" || candidate === "npm.cmd" || existsSync(candidate)) {
      return candidate;
    }
  }
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

async function runNpm(args: string[], cwd: string): Promise<void> {
  const npmBin = resolveNpmBin();
  try {
    await execFileAsync(npmBin, args, {
      cwd,
      env: process.env,
      // Windows .cmd shims need a shell; Unix absolute paths do not.
      shell: process.platform === "win32",
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${detail}\n` +
        `Tried to run: ${npmBin} ${args.join(" ")}\n` +
        `If npm is installed, ensure it sits next to node (${process.execPath}), or run:\n` +
        `  cd ${cwd} && npm ${args.join(" ")}`,
    );
  }
}

export async function readInstallManifest(root = installRoot()): Promise<InstallManifest | null> {
  const path = join(root, "manifest.json");
  if (!existsSync(path)) {
    return null;
  }
  try {
    return JSON.parse(await readFile(path, "utf8")) as InstallManifest;
  } catch {
    return null;
  }
}

function targetsStashPath(): string {
  return join(nucleoHomeDir(), "targets-stash");
}

/**
 * Replace the original install at the root. Extra targets live in `targets/`
 * and are moved aside so they survive the wipe.
 */
export async function cleanInstallRoot(root = installRoot()): Promise<void> {
  const targetsDir = join(root, "targets");
  const stash = targetsStashPath();

  if (!existsSync(targetsDir) && existsSync(stash)) {
    await mkdir(root, { recursive: true });
    await rename(stash, targetsDir);
  }

  let stashed = false;
  if (existsSync(targetsDir)) {
    await rm(stash, { recursive: true, force: true });
    await rename(targetsDir, stash);
    stashed = true;
  }

  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });

  if (stashed) {
    await rename(stash, join(root, "targets"));
  }
}

function directoryHasProFamilies(dir: string): boolean {
  return PRO_FAMILIES.some((family) => existsSync(join(dir, family, "icons.json")));
}

function directoryHasFreeFamilies(dir: string): boolean {
  return FREE_FAMILIES.some((family) => existsSync(join(dir, family, "icons.json")));
}

/** Icon families sitting directly in the original install (not under `targets/`). */
export function rootHasIconFamilies(root = installRoot()): boolean {
  return directoryHasProFamilies(root) || directoryHasFreeFamilies(root);
}

export function targetInstallDir(target: PackageTarget, root = installRoot()): string {
  return join(root, "targets", target);
}

/** True if any Pro family catalog is present at the root or under `targets/`. */
export function hasProFamilies(root = installRoot()): boolean {
  if (directoryHasProFamilies(root)) {
    return true;
  }
  const targetsDir = join(root, "targets");
  if (!existsSync(targetsDir)) {
    return false;
  }
  return readdirSync(targetsDir).some((name) => directoryHasProFamilies(join(targetsDir, name)));
}

/** True if any free family catalog is present at the root or under `targets/`. */
export function hasFreeFamilies(root = installRoot()): boolean {
  if (directoryHasFreeFamilies(root)) {
    return true;
  }
  const targetsDir = join(root, "targets");
  if (!existsSync(targetsDir)) {
    return false;
  }
  return readdirSync(targetsDir).some((name) => directoryHasFreeFamilies(join(targetsDir, name)));
}

/**
 * Original target at the install root, then every other format.
 * A single-target install from an older CLI is just `[manifest.target]`.
 */
export function listInstalledTargets(
  manifest: InstallManifest | null,
  root = installRoot(),
): PackageTarget[] {
  const found = new Set<PackageTarget>();
  if (manifest?.target && isPackageTarget(manifest.target)) {
    found.add(manifest.target);
  }
  if (Array.isArray(manifest?.targets)) {
    for (const entry of manifest.targets) {
      if (typeof entry === "string" && isPackageTarget(entry)) {
        found.add(entry);
      }
    }
  }

  const targetsDir = join(root, "targets");
  if (existsSync(targetsDir)) {
    for (const name of readdirSync(targetsDir)) {
      if (!isPackageTarget(name)) {
        continue;
      }
      const dir = join(targetsDir, name);
      if (directoryHasProFamilies(dir) || directoryHasFreeFamilies(dir)) {
        found.add(name);
      }
    }
  }

  const primary =
    manifest?.target && isPackageTarget(manifest.target)
      ? manifest.target
      : rootHasIconFamilies(root)
        ? ([...found][0] ?? null)
        : null;

  const rest = [...found].filter((target) => target !== primary);
  return primary ? [primary, ...rest] : rest;
}

/**
 * Detect installed icon families by looking for `{family}/icons.json`.
 */
function familiesInDir(dir: string): string[] {
  const known = [...PRO_FAMILIES, ...FREE_FAMILIES];
  return known.filter((family) => existsSync(join(dir, family, "icons.json")));
}

export function detectInstalledFamilies(root = installRoot()): string[] {
  const found = new Set<string>(familiesInDir(root));
  const targetsDir = join(root, "targets");
  if (existsSync(targetsDir)) {
    for (const name of readdirSync(targetsDir)) {
      for (const family of familiesInDir(join(targetsDir, name))) {
        found.add(family);
      }
    }
  }
  return [...found];
}

export function resolveInstallTier(root = installRoot()): {
  hasPro: boolean;
  hasFree: boolean;
  tier: "free" | "pro" | "pro+free";
} {
  const hasPro = hasProFamilies(root);
  const hasFree = hasFreeFamilies(root);
  if (hasPro && hasFree) {
    return { hasPro, hasFree, tier: "pro+free" };
  }
  if (hasPro) {
    return { hasPro, hasFree, tier: "pro" };
  }
  return { hasPro, hasFree, tier: "free" };
}

/**
 * Free-only installs use the public free channel.
 * Any Pro families on disk → Pro (authenticated) channel, which also ships free.
 */
export function isFreeOnlyInstall(root = installRoot(), manifest?: InstallManifest | null): boolean {
  if (hasProFamilies(root)) {
    return false;
  }
  if (manifest?.tier === "pro" || manifest?.tier === "pro+free") {
    return false;
  }
  if (manifest?.tier === "free") {
    return true;
  }
  if (typeof manifest?.product === "string" && manifest.product.includes("free")) {
    return true;
  }
  // No Pro on disk and no explicit Pro tier → free-only channel.
  return true;
}

async function canRunUnzip(): Promise<boolean> {
  try {
    await execFileAsync("unzip", ["-v"], { timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Extract one zip into dest (merge). Prefer system `unzip` — extract-zip + a
 * full-tree cp of ~40k files is slow and has been hanging/exiting mid-install.
 */
async function extractZipMerge(zipPath: string, dest: string): Promise<void> {
  await mkdir(dest, { recursive: true });

  const heartbeat = setInterval(() => {
    process.stdout.write(".");
  }, 2_000);

  try {
    if (await canRunUnzip()) {
      // -o overwrite, -q quiet (we print our own progress)
      await execFileAsync("unzip", ["-o", "-q", zipPath, "-d", dest], {
        maxBuffer: 16 * 1024 * 1024,
      });
    } else {
      // Fallback: extract directly into dest (no tmp + cp)
      await extract(zipPath, { dir: dest });
    }
  } finally {
    clearInterval(heartbeat);
    process.stdout.write("\n");
  }
}

/** Fail loudly if extract left an empty/incomplete install. */
async function assertInstallLooksComplete(root: string): Promise<void> {
  const required = ["mcp", "skills"];
  const missing = required.filter((name) => !existsSync(join(root, name)));
  if (missing.length > 0) {
    const listing = existsSync(root) ? (await readdir(root)).join(", ") || "(empty)" : "(missing)";
    throw new Error(
      `Install looks incomplete at ${root}. Missing: ${missing.join(", ")}. ` +
        `Contents: ${listing}`,
    );
  }
}

export interface InstallFromReleaseOptions {
  /**
   * When true, extract into the existing root without wiping.
   * Used so `setup --free` can add free families beside Pro.
   * Default: auto — merge free releases onto an existing Pro install.
   */
  merge?: boolean;
  /**
   * `root` replaces the original install and keeps `targets/`.
   * `nested` adds this format under `targets/<target>/` and leaves the original install in place.
   */
  placement?: "root" | "nested";
}

/**
 * Download all release files (signed URLs) and install into the root.
 *
 * - Pro releases: replace the install root, then extract (Pro zips + free zip).
 * - Free releases on top of Pro: merge (keep Pro families).
 * - Free-only: replace the install root with free content.
 *
 * Every file must match Nucleo's signed checksums before anything is extracted.
 * Downloads complete first — a failed download or check does not wipe a previous install.
 */
export async function installFromRelease(
  release: SkillsReleaseData,
  target: PackageTarget,
  root = installRoot(),
  options: InstallFromReleaseOptions = {},
): Promise<void> {
  if (!release.downloadReady) {
    throw new Error(
      release.message ||
        "Downloads are not ready on the server yet. Please try again later.",
    );
  }

  const missingUrl = release.files.filter((f) => !f.url);
  if (missingUrl.length > 0) {
    throw new Error(
      `Release files missing download urls: ${missingUrl.map((f) => f.id).join(", ")}`,
    );
  }

  const isFreeRelease = release.tier === "free";
  const placement = options.placement ?? "root";
  const destination = placement === "nested" ? targetInstallDir(target, root) : root;
  const previous = await readInstallManifest(root);
  const previousTargets = listInstalledTargets(previous, root);
  const merge =
    options.merge ??
    (isFreeRelease && existsSync(destination) && directoryHasProFamilies(destination));

  // Safety: free channel must never claim Pro family modules.
  if (isFreeRelease) {
    const forbidden = release.files.filter((f) =>
      (PRO_FAMILIES as readonly string[]).includes(f.id),
    );
    if (forbidden.length > 0) {
      throw new Error(
        `Free release unexpectedly included Pro modules: ${forbidden.map((f) => f.id).join(", ")}`,
      );
    }
  }

  if (!release.checksums?.url) {
    throw new ReleaseCheckError("The server did not provide this release's security file.");
  }
  const checksums = readSignedChecksums(await downloadText(release.checksums.url), release.version);
  const files = release.files.map((file) => {
    const fileName = releaseFileName(target, file.id);
    return { ...file, fileName, expected: checksumFor(checksums, fileName) };
  });

  const downloadsDir = join(nucleoHomeDir(), "downloads");
  await mkdir(downloadsDir, { recursive: true });

  const downloaded: { id: string; zipPath: string }[] = [];

  try {
    // 1) Download everything first (keeps existing install intact on failure)
    for (const file of files) {
      const zipPath = join(downloadsDir, file.fileName);
      process.stdout.write(`  ↓ ${file.id}`);
      let lastLine = "";
      try {
        const result = await downloadUrlToFile(file.url as string, zipPath, ({ transferred, total }) => {
          const label = total
            ? `  ↓ ${file.id}  ${formatBytes(transferred)} / ${formatBytes(total)}`
            : `  ↓ ${file.id}  ${formatBytes(transferred)}`;
          // overwrite current line
          process.stdout.write(`\r${label}${" ".repeat(Math.max(0, lastLine.length - label.length))}`);
          lastLine = label;
        });
        const sizeLabel = result.total
          ? `${formatBytes(result.bytes)} / ${formatBytes(result.total)}`
          : formatBytes(result.bytes);
        process.stdout.write(`\r  ↓ ${file.id}  ${sizeLabel}  ✓\n`);
      } catch (error) {
        process.stdout.write("\n");
        throw error;
      }

      const info = await stat(zipPath);
      if (info.size <= 0) {
        throw new Error(`Downloaded file is empty: ${file.id}`);
      }
      await assertFileMatches(zipPath, file.fileName, file.expected);
      downloaded.push({ id: file.id, zipPath });
    }
    console.log("  ✓ Files verified (signed by Nucleo)");

    // 2) Extract — a failed download above does not wipe a previous install
    console.log(
      placement === "nested"
        ? `  Extracting ${target} alongside the existing install…`
        : merge
          ? "  Merging into existing install (Pro families kept)…"
          : "  Extracting…",
    );

    if (placement === "nested") {
      const staging = join(nucleoHomeDir(), "staging");
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { recursive: true });
      try {
        for (const file of downloaded) {
          await extractReleaseZip(file.zipPath, file.id, staging);
        }
        if (!merge) {
          await rm(destination, { recursive: true, force: true });
        }
        await mkdir(destination, { recursive: true });
        await mkdir(root, { recursive: true });
        await placeStagedRelease(staging, destination, root);
      } finally {
        await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      }
      if (familiesInDir(destination).length === 0) {
        throw new Error(`No icon families were extracted for ${target}.`);
      }
    } else {
      if (!merge) {
        await cleanInstallRoot(root);
      } else {
        await mkdir(root, { recursive: true });
      }

      for (const file of downloaded) {
        await extractReleaseZip(file.zipPath, file.id, root);
      }
    }

    await assertInstallLooksComplete(root);
  } finally {
    await rm(downloadsDir, { recursive: true, force: true }).catch(() => undefined);
  }

  const families = detectInstalledFamilies(root);
  const { tier } = resolveInstallTier(root);
  const primary: PackageTarget =
    placement === "nested" && previous?.target && isPackageTarget(previous.target)
      ? previous.target
      : target;
  const targets = [...new Set<PackageTarget>([primary, ...previousTargets, target])];

  await writeInstallManifest(
    {
      product: tier === "free" ? "nucleo-skills-free" : "nucleo-skills",
      tier,
      target: primary,
      targets,
      version: release.version,
      families,
    },
    root,
  );
}

async function extractReleaseZip(zipPath: string, id: string, dest: string): Promise<void> {
  const zipInfo = await stat(zipPath);
  process.stdout.write(`  ▸ ${id} (${formatBytes(zipInfo.size)}) `);
  try {
    await extractZipMerge(zipPath, dest);
    console.log(`  ✓ ${id}`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed extracting ${id} (${formatBytes(zipInfo.size)}). ${detail}\n` +
        `If this keeps happening, free disk space or try again with:\n` +
        `  NODE_OPTIONS=--max-old-space-size=8192 npx @nucleoicons/skills setup …`,
    );
  }
}

/** Copy mcp/skills to the install root and family folders to `familyDest`. Skips manifest.json. */
async function placeStagedRelease(staging: string, familyDest: string, sharedDest: string): Promise<void> {
  const entries = await readdir(staging, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "manifest.json") {
      continue;
    }
    const from = join(staging, entry.name);
    if (entry.name === "mcp" || entry.name === "skills") {
      const to = join(sharedDest, entry.name);
      await rm(to, { recursive: true, force: true });
      await cp(from, to, { recursive: true });
      continue;
    }
    if (!entry.isDirectory() || !existsSync(join(from, "icons.json"))) {
      continue;
    }
    const to = join(familyDest, entry.name);
    await rm(to, { recursive: true, force: true });
    await cp(from, to, { recursive: true });
  }
}

/**
 * Copy a local prepared package (e.g. packages/react) into the install root.
 */
export async function installFromLocalDir(
  sourceDir: string,
  root = installRoot(),
): Promise<void> {
  if (!existsSync(sourceDir)) {
    throw new Error(`Local package path not found: ${sourceDir}`);
  }
  await cleanInstallRoot(root);
  await cp(sourceDir, root, { recursive: true });
}

export async function writeInstallManifest(
  manifest: InstallManifest,
  root = installRoot(),
): Promise<void> {
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

export async function ensureManifestTarget(
  target: PackageTarget,
  extras: Partial<InstallManifest> = {},
  root = installRoot(),
): Promise<InstallManifest> {
  const path = join(root, "manifest.json");
  let manifest: InstallManifest = {};
  if (existsSync(path)) {
    try {
      manifest = JSON.parse(await readFile(path, "utf8")) as InstallManifest;
    } catch {
      manifest = {};
    }
  }
  const families = extras.families ?? detectInstalledFamilies(root);
  const { tier: detectedTier } = resolveInstallTier(root);
  manifest = {
    ...manifest,
    ...extras,
    target: extras.target ?? manifest.target ?? target,
    version: extras.version ?? manifest.version ?? "0.0.0-local",
    families,
    tier: extras.tier ?? detectedTier,
    product:
      extras.product ??
      (detectedTier === "free" ? "nucleo-skills-free" : "nucleo-skills"),
  };
  await writeInstallManifest(manifest, root);
  return manifest;
}

/** Ensure mcp deps are installed and dist is built */
/** True when the package came with the built server and all its libraries. */
async function mcpIsReady(mcpDir: string): Promise<boolean> {
  if (!existsSync(join(mcpDir, "dist", "index.js"))) {
    return false;
  }
  try {
    const lock = JSON.parse(await readFile(join(mcpDir, "package-lock.json"), "utf8")) as {
      packages?: Record<string, { dev?: boolean; optional?: boolean }>;
    };
    const libraries = Object.entries(lock.packages ?? {}).filter(
      ([path, entry]) => path !== "" && !entry.dev && !entry.optional,
    );
    return (
      libraries.length > 0 &&
      libraries.every(([path]) => existsSync(join(mcpDir, path, "package.json")))
    );
  } catch {
    return false;
  }
}

/** Released packages are ready to run: use them as signed, without npm. */
export async function prepareReleasedMcp(root = installRoot()): Promise<void> {
  if (await mcpIsReady(join(root, "mcp"))) {
    return;
  }
  await buildMcp(root);
}

export async function buildMcp(root = installRoot()): Promise<void> {
  const mcpDir = join(root, "mcp");
  if (!existsSync(mcpDir)) {
    throw new Error(`MCP folder missing at ${mcpDir}. Package may be incomplete.`);
  }

  const distEntry = join(mcpDir, "dist", "index.js");
  const hasDist = existsSync(distEntry);

  console.log("  npm install (mcp)…");
  try {
    await runNpm(["install", "--omit=dev"], mcpDir);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`MCP dependency install failed: ${detail}`);
  }

  if (!hasDist || existsSync(join(mcpDir, "src"))) {
    console.log("  npm run build (mcp)…");
    try {
      await runNpm(["run", "build"], mcpDir);
    } catch (error) {
      if (!existsSync(distEntry)) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`MCP build failed: ${detail}`);
      }
    }
  }

  if (!existsSync(distEntry)) {
    throw new Error(`MCP build missing: expected ${distEntry}`);
  }
}

export function mcpEntryPath(root = installRoot()): string {
  return join(root, "mcp", "dist", "index.js");
}

export function skillsSourceDir(root = installRoot()): string {
  return join(root, "skills");
}
