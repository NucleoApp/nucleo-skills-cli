import { confirm, select, checkbox } from "@inquirer/prompts";
import { mkdir } from "node:fs/promises";

import { ApiError, fetchSkillsFreeRelease, fetchSkillsRelease, type SkillsReleaseData } from "../api.js";
import {
  installRoot,
  isPackageTarget,
  nucleoHomeDir,
  type AgentTool,
  type PackageTarget,
} from "../config.js";
import {
  buildMcp,
  ensureManifestTarget,
  hasProFamilies,
  installFromLocalDir,
  installFromRelease,
  prepareReleasedMcp,
  readInstallManifest,
  rootHasIconFamilies,
} from "../install.js";
import { configureTool } from "../adapters/agents.js";
import { ensureSkillsSession, isInvalidTokenError } from "../session.js";

export interface SetupOptions {
  /** Skip API; copy a local prepared package directory */
  from?: string;
  target?: PackageTarget;
  tools?: AgentTool[];
  email?: string;
  yes?: boolean;
  /** Free icons package — no Nucleo login */
  free?: boolean;
}

async function fetchProReleaseWithSession(
  target: PackageTarget,
  emailHint?: string,
): Promise<SkillsReleaseData> {
  let session = await ensureSkillsSession(emailHint);
  try {
    return await fetchSkillsRelease(session.token, target);
  } catch (error) {
    if (isInvalidTokenError(error)) {
      console.log("Saved session expired or invalid — please sign in again.");
      session = await ensureSkillsSession(emailHint, { forceLogin: true });
      return await fetchSkillsRelease(session.token, target);
    }
    throw error;
  }
}

export async function runSetup(options: SetupOptions = {}): Promise<void> {
  const free = Boolean(options.free);

  console.log(free ? "\nNucleo Skills setup (free)" : "\nNucleo Skills setup");
  console.log(free ? "─────────────────────────\n" : "───────────────────\n");

  if (options.target && !isPackageTarget(options.target)) {
    throw new Error(`Unknown target "${options.target}". Use react, vanilla, or vue.`);
  }

  const target: PackageTarget =
    options.target ??
    (await select({
      message: "Which package?",
      choices: [
        { name: "React components", value: "react" as const },
        { name: "Vue components", value: "vue" as const },
        { name: "Vanilla SVG", value: "vanilla" as const },
      ],
    }));

  const tools: AgentTool[] =
    options.tools ??
    (await checkbox({
      message: "Configure which tools? (space to toggle, enter to confirm)",
      choices: [
        { name: "Cursor", value: "cursor" as const, checked: true },
        { name: "Claude Code", value: "claude" as const },
        { name: "Codex", value: "codex" as const },
      ],
      required: true,
    }));

  if (tools.length === 0) {
    throw new Error("Select at least one tool to configure.");
  }

  await mkdir(nucleoHomeDir(), { recursive: true });

  const existing = await readInstallManifest();
  const primary = existing?.target && isPackageTarget(existing.target) ? existing.target : null;
  const placement =
    rootHasIconFamilies() && primary && primary !== target ? ("nested" as const) : ("root" as const);
  if (placement === "nested") {
    console.log(`Keeping the installed ${primary} package. Adding ${target} alongside it.\n`);
  }

  if (options.from) {
    console.log(`\nInstalling from local folder:\n  ${options.from}\n`);
    if (!options.yes) {
      const ok = await confirm({
        message: "Continue? (no API login — for testing only)",
        default: true,
      });
      if (!ok) {
        console.log("Cancelled.");
        return;
      }
    }
    await installFromLocalDir(options.from);
    await ensureManifestTarget(target, {
      tier: free ? "free" : "pro",
      product: free ? "nucleo-skills-free" : "nucleo-skills",
    });
  } else if (free) {
    const mergingIntoPro = placement === "root" && hasProFamilies();
    if (mergingIntoPro) {
      console.log("Existing Pro install detected — free icons will be added alongside Pro.\n");
    }
    console.log(`Fetching free ${target} release…`);
    let release: SkillsReleaseData;
    try {
      release = await fetchSkillsFreeRelease(target);
    } catch (error) {
      if (error instanceof ApiError) {
        throw new Error(error.message);
      }
      throw error;
    }

    console.log(`  Version:  ${release.version}`);
    console.log(`  Families: ${release.families.join(", ")}`);
    console.log(`  Files:    ${release.files.map((f) => f.id).join(", ")}`);
    console.log("\nDownloading…");
    await installFromRelease(release, target, undefined, { placement });
  } else {
    console.log(`Fetching ${target} release (Pro + free)…`);
    let release: SkillsReleaseData;
    try {
      release = await fetchProReleaseWithSession(target, options.email);
    } catch (error) {
      if (error instanceof ApiError) {
        throw new Error(error.message);
      }
      throw error;
    }

    console.log(`  Version:  ${release.version}`);
    console.log(`  Families: ${release.families.join(", ")}`);
    console.log(`  Files:    ${release.files.map((f) => f.id).join(", ")}`);
    console.log("\nDownloading…");
    await installFromRelease(release, target, undefined, { placement });
  }

  console.log("Preparing MCP…");
  await (options.from ? buildMcp() : prepareReleasedMcp());

  console.log("\nConfiguring agents…");
  for (const tool of tools) {
    await configureTool(tool);
  }

  const manifest = await readInstallManifest();
  console.log("\n✓ Done");
  console.log(`  Install path: ${installRoot()}`);
  const installedTargets =
    manifest?.targets?.filter((entry): entry is string => typeof entry === "string") ?? [];
  console.log(
    `  Targets:      ${installedTargets.join(", ") || manifest?.target || target}`,
  );
  console.log(`  Tier:         ${manifest?.tier ?? (free ? "free" : "pro")}`);
  console.log(`  Version:      ${manifest?.version ?? "(none)"}`);
  console.log(`  Families:     ${(manifest?.families ?? []).join(", ") || "(none)"}`);
  console.log("\nReload MCP in your editor, then try asking about Nucleo icons.\n");
}
