import { confirm } from "@inquirer/prompts";

import { ApiError, fetchSkillsFreeRelease, fetchSkillsRelease, type SkillsReleaseData } from "../api.js";
import { installRoot, type AgentTool, type PackageTarget } from "../config.js";
import {
  buildMcp,
  ensureManifestTarget,
  installFromLocalDir,
  installFromRelease,
  isFreeOnlyInstall,
  listInstalledTargets,
  prepareReleasedMcp,
  readInstallManifest,
} from "../install.js";
import { configureTool, refreshInstalledSkills } from "../adapters/agents.js";
import { ensureSkillsSession, isInvalidTokenError } from "../session.js";

export interface UpdateOptions {
  from?: string;
  check?: boolean;
  tools?: AgentTool[];
  yes?: boolean;
}

async function fetchProReleaseWithSession(target: PackageTarget): Promise<SkillsReleaseData> {
  let session = await ensureSkillsSession();
  try {
    return await fetchSkillsRelease(session.token, target);
  } catch (error) {
    if (isInvalidTokenError(error)) {
      console.log("Saved session expired or invalid — please sign in again.");
      session = await ensureSkillsSession(undefined, { forceLogin: true });
      return await fetchSkillsRelease(session.token, target);
    }
    throw error;
  }
}

export async function runUpdate(options: UpdateOptions = {}): Promise<void> {
  console.log("\nNucleo Skills update");
  console.log("────────────────────\n");

  const manifest = await readInstallManifest();
  if (!manifest && !options.from) {
    throw new Error(`No install found at ${installRoot()}.\nRun: nucleo-skills setup`);
  }

  const targets = listInstalledTargets(manifest ?? null);
  const target = targets[0] ?? ((manifest?.target as PackageTarget | undefined) ?? "react");
  const localVersion = manifest?.version ?? "0.0.0";
  const freeOnly = isFreeOnlyInstall(installRoot(), manifest);

  if (options.from) {
    console.log(`Updating from local folder:\n  ${options.from}\n`);
    await installFromLocalDir(options.from);
    await ensureManifestTarget(target);
    console.log("Building MCP…");
    await buildMcp();
    await reconfigure(options.tools);
    const next = await readInstallManifest();
    console.log(`\n✓ Updated (local)`);
    console.log(`  Version: ${next?.version ?? "(none)"}`);
    return;
  }

  let release: SkillsReleaseData;
  try {
    if (freeOnly) {
      console.log("Channel:     free");
      release = await fetchSkillsFreeRelease(target);
    } else {
      console.log("Channel:     pro (+ free)");
      release = await fetchProReleaseWithSession(target);
    }
  } catch (error) {
    if (error instanceof ApiError) {
      throw new Error(error.message);
    }
    throw error;
  }

  const remoteVersion = release.version;

  console.log(`  Installed: ${localVersion}`);
  console.log(`  Latest:    ${remoteVersion}`);
  console.log(`  Targets:   ${targets.join(", ") || target}`);
  console.log(`  Families:  ${release.families.join(", ")}`);

  if (options.check) {
    if (remoteVersion === localVersion) {
      console.log("\nAlready up to date.");
    } else {
      console.log("\nUpdate available. Run: nucleo-skills update");
    }
    return;
  }

  if (remoteVersion === localVersion) {
    console.log("");
    await reconfigure(options.tools);
    console.log("\n✓ Already up to date.\n");
    return;
  }

  if (!options.yes) {
    const ok = await confirm({
      message: `Download and install ${remoteVersion}?`,
      default: true,
    });
    if (!ok) {
      console.log("Cancelled.");
      return;
    }
  }

  console.log("\nDownloading…");
  const extras = targets.filter((installed) => installed !== target);
  for (const extra of extras) {
    console.log(`\n${extra}`);
    const extraRelease = freeOnly
      ? await fetchSkillsFreeRelease(extra)
      : await fetchProReleaseWithSession(extra);
    await installFromRelease(extraRelease, extra, undefined, { placement: "nested" });
  }
  const rootRelease =
    extras.length === 0
      ? release
      : freeOnly
        ? await fetchSkillsFreeRelease(target)
        : await fetchProReleaseWithSession(target);
  if (extras.length > 0) {
    console.log(`\n${target}`);
  }
  await installFromRelease(rootRelease, target, undefined, { placement: "root" });
  console.log("Preparing MCP…");
  await prepareReleasedMcp();
  await reconfigure(options.tools);

  const next = await readInstallManifest();
  console.log(`\n✓ Updated to ${next?.version ?? remoteVersion}`);
  console.log("  Reload MCP in your editor.\n");
}

async function reconfigure(tools?: AgentTool[]): Promise<void> {
  if (tools && tools.length > 0) {
    console.log("Refreshing agent config…");
    for (const tool of tools) {
      await configureTool(tool);
    }
    return;
  }

  console.log("Refreshing skills…");
  const refreshed = await refreshInstalledSkills();
  if (refreshed.length === 0) {
    console.log("  No editor has the Nucleo skills yet. Add --tools cursor, claude or codex to set one up.");
  }
}
