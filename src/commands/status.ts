import { existsSync } from "node:fs";

import { installRoot, credentialsPath } from "../config.js";
import { loadCredentials } from "../credentials.js";
import { listInstalledTargets, mcpEntryPath, readInstallManifest } from "../install.js";

export async function runStatus(): Promise<void> {
  console.log("\nNucleo Skills status");
  console.log("────────────────────\n");

  console.log(`Credentials: ${existsSync(credentialsPath()) ? credentialsPath() : "(none)"}`);

  const creds = await loadCredentials();
  if (creds) {
    console.log(`Signed in:   ${creds.email}`);
    console.log(`Token saved: ${creds.savedAt}`);
  } else {
    console.log("Signed in:   no");
  }

  const root = installRoot();
  console.log(`\nInstall:     ${root}`);
  if (!existsSync(root)) {
    console.log("             (not installed — run nucleo-skills setup)\n");
    return;
  }

  const manifest = await readInstallManifest();
  console.log(`Version:     ${manifest?.version ?? "(missing)"}`);
  const targets = listInstalledTargets(manifest);
  console.log(`Targets:     ${targets.join(", ") || manifest?.target || "(missing)"}`);
  console.log(`Tier:        ${manifest?.tier ?? "(missing)"}`);
  console.log(`Product:     ${manifest?.product ?? "(missing)"}`);
  console.log(`Families:    ${(manifest?.families ?? []).join(", ") || "(none)"}`);
  console.log(`MCP entry:   ${existsSync(mcpEntryPath()) ? mcpEntryPath() : "(missing — run setup/update)"}`);
  console.log("");
}
