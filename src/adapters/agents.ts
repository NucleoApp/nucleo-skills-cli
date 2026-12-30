import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { installRoot, type AgentTool } from "../config.js";
import { mcpEntryPath, skillsSourceDir } from "../install.js";

const MCP_SERVER_NAME = "nucleo-icons";

const TOOLS: Record<AgentTool, { label: string; skillsDir: string[] }> = {
  cursor: { label: "Cursor", skillsDir: [".cursor", "skills"] },
  claude: { label: "Claude", skillsDir: [".claude", "skills"] },
  codex: { label: "Codex", skillsDir: [".agents", "skills"] },
};

function toolSkillsPath(tool: AgentTool): string {
  return join(homedir(), ...TOOLS[tool].skillsDir);
}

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

async function listSkillFolders(root = installRoot()): Promise<string[]> {
  const source = skillsSourceDir(root);
  if (!existsSync(source)) {
    throw new Error(`No skills/ folder in install at ${source}`);
  }
  const entries = await readdir(source, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}

async function copySkillFolders(destSkillsRoot: string, root = installRoot()): Promise<string[]> {
  const source = skillsSourceDir(root);
  const skillDirs = await listSkillFolders(root);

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
  const skillsPath = toolSkillsPath("cursor");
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
  const skillsPath = toolSkillsPath("claude");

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
  const skillsPath = toolSkillsPath("codex");

  await mkdir(codexDir, { recursive: true });

  const existing = existsSync(mcpPath) ? await readFile(mcpPath, "utf8") : "";
  const next = upsertTomlMcpServer(existing, MCP_SERVER_NAME, nucleoCodexTomlBlock(root));
  await writeFile(mcpPath, next, "utf8");

  const skills = await copySkillFolders(skillsPath, root);
  return { mcpPath, skillsPath, skills };
}

/**
 * Refresh the skills in every editor that already has a copy. MCP settings are
 * left alone: they point to the shared install, which doesn't move.
 */
export async function refreshInstalledSkills(root = installRoot()): Promise<AgentTool[]> {
  const skills = await listSkillFolders(root);
  const refreshed: AgentTool[] = [];
  for (const tool of Object.keys(TOOLS) as AgentTool[]) {
    const skillsPath = toolSkillsPath(tool);
    if (skills.some((name) => existsSync(join(skillsPath, name)))) {
      await copySkillFolders(skillsPath, root);
      console.log(`  ${TOOLS[tool].label} skills → ${skillsPath} (${skills.join(", ")})`);
      refreshed.push(tool);
    }
  }
  return refreshed;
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
