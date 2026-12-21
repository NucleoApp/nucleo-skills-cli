import { existsSync } from "node:fs";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { installRoot, type AgentTool } from "../config.js";
import { mcpEntryPath, skillsSourceDir } from "../install.js";

const MCP_SERVER_NAME = "nucleo-icons";

type McpServerConfig = {
  command: string;
  args: string[];
  env: Record<string, string>;
  type?: string;
  [key: string]: unknown;
};

type McpJson = {
  mcpServers?: Record<string, McpServerConfig | Record<string, unknown>>;
  [key: string]: unknown;
};

async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  if (!existsSync(path)) {
    return fallback;
  }
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function copySkillFolders(destSkillsRoot: string, root = installRoot()): Promise<string[]> {
  const source = skillsSourceDir(root);
  if (!existsSync(source)) {
    throw new Error(`No skills/ folder in install at ${source}`);
  }

  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(source, { withFileTypes: true });
  const skillDirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);

  await mkdir(destSkillsRoot, { recursive: true });
  for (const name of skillDirs) {
    const from = join(source, name);
    const to = join(destSkillsRoot, name);
    await cp(from, to, { recursive: true });
  }
  return skillDirs;
}

function nucleoMcpServerConfig(root = installRoot()): McpServerConfig {
  return {
    command: "node",
    args: [mcpEntryPath(root)],
    env: {
      NUCLEO_SKILLS_ROOT: root,
    },
  };
}

function escapeTomlString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Remove an existing `[mcp_servers.<name>]` table (+ nested tables), then append `block`. */
export function upsertTomlMcpServer(toml: string, serverName: string, block: string): string {
  const prefix = `mcp_servers.${serverName}`;
  const lines = toml.length > 0 ? toml.split(/\r?\n/) : [];
  const kept: string[] = [];
  let skipping = false;

  for (const line of lines) {
    const header = line.match(/^\[([^\]]+)\]\s*$/);
    if (header) {
      const name = header[1];
      skipping = name === prefix || name.startsWith(`${prefix}.`);
    }
    if (!skipping) {
      kept.push(line);
    }
  }

  let result = kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  if (result.length > 0) {
    result += "\n\n";
  }
  return `${result}${block.trimEnd()}\n`;
}

function nucleoCodexTomlBlock(root = installRoot()): string {
  const entry = escapeTomlString(mcpEntryPath(root));
  const skillsRoot = escapeTomlString(root);
  return [
    `[mcp_servers.${MCP_SERVER_NAME}]`,
    'command = "node"',
    `args = ["${entry}"]`,
    "",
    `[mcp_servers.${MCP_SERVER_NAME}.env]`,
    `NUCLEO_SKILLS_ROOT = "${skillsRoot}"`,
  ].join("\n");
}

/** Merge nucleo-icons into ~/.cursor/mcp.json and copy skills to ~/.cursor/skills */
export async function configureCursor(
  root = installRoot(),
): Promise<{ mcpPath: string; skillsPath: string; skills: string[] }> {
  const cursorDir = join(homedir(), ".cursor");
  const mcpPath = join(cursorDir, "mcp.json");
  const skillsPath = join(cursorDir, "skills");
  await mkdir(cursorDir, { recursive: true });

  const mcp = await readJsonFile<McpJson>(mcpPath, { mcpServers: {} });
  mcp.mcpServers = mcp.mcpServers ?? {};
  mcp.mcpServers[MCP_SERVER_NAME] = nucleoMcpServerConfig(root);
  await writeFile(mcpPath, `${JSON.stringify(mcp, null, 2)}\n`, "utf8");

  const skills = await copySkillFolders(skillsPath, root);
  return { mcpPath, skillsPath, skills };
}

/**
 * Copy skills to ~/.claude/skills and merge MCP into ~/.claude.json
 * (user-scope mcpServers — same file `claude mcp add --scope user` writes).
 */
export async function configureClaude(
  root = installRoot(),
): Promise<{ mcpPath: string; skillsPath: string; skills: string[] }> {
  const claudeDir = join(homedir(), ".claude");
  const mcpPath = join(homedir(), ".claude.json");
  const skillsPath = join(claudeDir, "skills");

  await mkdir(claudeDir, { recursive: true });

  const config = await readJsonFile<McpJson>(mcpPath, {});
  config.mcpServers = config.mcpServers ?? {};
  config.mcpServers[MCP_SERVER_NAME] = {
    type: "stdio",
    ...nucleoMcpServerConfig(root),
  };
  await writeFile(mcpPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");

  const skills = await copySkillFolders(skillsPath, root);
  return { mcpPath, skillsPath, skills };
}

/** Copy skills to ~/.agents/skills and merge MCP into ~/.codex/config.toml */
export async function configureCodex(
  root = installRoot(),
): Promise<{ mcpPath: string; skillsPath: string; skills: string[] }> {
  const codexDir = join(homedir(), ".codex");
  const mcpPath = join(codexDir, "config.toml");
  const skillsPath = join(homedir(), ".agents", "skills");

  await mkdir(codexDir, { recursive: true });

  const existing = existsSync(mcpPath) ? await readFile(mcpPath, "utf8") : "";
  const next = upsertTomlMcpServer(existing, MCP_SERVER_NAME, nucleoCodexTomlBlock(root));
  await writeFile(mcpPath, next, "utf8");

  const skills = await copySkillFolders(skillsPath, root);
  return { mcpPath, skillsPath, skills };
}

export async function configureTool(
  tool: AgentTool,
  root = installRoot(),
): Promise<void> {
  if (tool === "cursor") {
    const result = await configureCursor(root);
    console.log(`  Cursor MCP → ${result.mcpPath}`);
    console.log(`  Cursor skills → ${result.skillsPath} (${result.skills.join(", ")})`);
    return;
  }

  if (tool === "claude") {
    const result = await configureClaude(root);
    console.log(`  Claude MCP → ${result.mcpPath}`);
    console.log(`  Claude skills → ${result.skillsPath} (${result.skills.join(", ")})`);
    return;
  }

  const result = await configureCodex(root);
  console.log(`  Codex MCP → ${result.mcpPath}`);
  console.log(`  Codex skills → ${result.skillsPath} (${result.skills.join(", ")})`);
}
