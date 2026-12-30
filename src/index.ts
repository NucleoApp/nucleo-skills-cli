#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";

import { runLogout } from "./commands/logout.js";
import { runSetup } from "./commands/setup.js";
import { runStatus } from "./commands/status.js";
import { runUpdate } from "./commands/update.js";
import type { AgentTool, PackageTarget } from "./config.js";

function packageVersion(): string {
  try {
    const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
    return pkg.version || "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function parseTools(value: string): AgentTool[] {
  return value
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean) as AgentTool[];
}

let verbose = false;

function printError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\nError: ${message}`);
  if (verbose && error instanceof Error && error.stack) {
    console.error(error.stack);
  }
  console.error("");
}

process.on("unhandledRejection", (reason) => {
  printError(reason);
  process.exit(1);
});

process.on("uncaughtException", (error) => {
  printError(error);
  process.exit(1);
});

const program = new Command();

program
  .name("nucleo-skills")
  .description("Install and update Nucleo Pro MCP + icon skills")
  .version(packageVersion())
  .option("-v, --verbose", "Show full error details")
  .hook("preAction", (thisCommand) => {
    verbose = Boolean(thisCommand.opts().verbose);
  });

program
  .command("setup")
  .description("Sign in, download your licensed package, configure your editor")
  .option("-t, --target <target>", "react | vanilla | vue")
  .option("--tools <list>", "comma-separated: cursor,claude,codex (default: prompt, or cursor with --yes)")
  .option("--free", "Install free icon families (no Nucleo login)")
  .option("--from <dir>", "Install from a local prepared package (skip API download)")
  .option("--email <email>", "Nucleo account email (skip prompt)")
  .option("-y, --yes", "Skip confirmation prompts")
  .action(async (opts) => {
    try {
      const tools = opts.tools
        ? parseTools(opts.tools)
        : opts.yes
          ? (["cursor"] as AgentTool[])
          : undefined;
      await runSetup({
        from: opts.from,
        target: opts.target as PackageTarget | undefined,
        tools,
        email: opts.email,
        yes: Boolean(opts.yes),
        free: Boolean(opts.free),
      });
    } catch (error) {
      printError(error);
      process.exitCode = 1;
    }
  });

program
  .command("update")
  .description("Download the latest package and refresh MCP/skills")
  .option("--from <dir>", "Update from a local prepared package (skip API)")
  .option("--check", "Only check whether an update is available")
  .option("--tools <list>", "comma-separated tools to set up again (default: refresh skills where installed)")
  .option("-y, --yes", "Skip confirmation prompts")
  .action(async (opts) => {
    try {
      await runUpdate({
        from: opts.from,
        check: Boolean(opts.check),
        tools: opts.tools ? parseTools(opts.tools) : undefined,
        yes: Boolean(opts.yes),
      });
    } catch (error) {
      printError(error);
      process.exitCode = 1;
    }
  });

program
  .command("status")
  .description("Show install path, version, and sign-in state")
  .action(async () => {
    try {
      await runStatus();
    } catch (error) {
      printError(error);
      process.exitCode = 1;
    }
  });

program
  .command("logout")
  .description("Remove saved Nucleo credentials")
  .action(async () => {
    try {
      await runLogout();
    } catch (error) {
      printError(error);
      process.exitCode = 1;
    }
  });

program.parse();
