// Installs the published CLI like a customer would, in a temporary folder:
// free icons only, no sign-in. Checks the files are verified and the MCP starts.
//   node scripts/check-install.mjs beta
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tag = process.argv[2] || process.env.CHECK_VERSION || "latest";
if (!/^[\w.-]+$/.test(tag)) {
  throw new Error(`Not a version or tag: ${tag}`);
}

const home = mkdtempSync(join(tmpdir(), "nucleo check ")); // the space is on purpose
const env = { ...process.env, HOME: home, USERPROFILE: home };
delete env.NUCLEO_HOME;
delete env.NUCLEO_API_URL;
const manifestPath = join(home, ".nucleo", "skills", "manifest.json");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function check(label, ok) {
  if (!ok) {
    throw new Error(`Failed: ${label}`);
  }
  console.log(`PASS ${label}`);
}

function runCli(args) {
  return new Promise((resolve, reject) => {
    // One command string: Windows needs a shell to run npx.
    const child = spawn(`npx -y @nucleoicons/skills@${tag} ${args}`, { cwd: home, env, shell: true });
    let output = "";
    const collect = (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });
}

function mcpStarts() {
  const server = readJson(join(home, ".cursor", "mcp.json")).mcpServers["nucleo-icons"];
  return new Promise((resolve) => {
    const child = spawn(server.command, server.args, { cwd: home, env: { ...env, ...server.env } });
    let output = "";
    let started = false;
    const timer = setTimeout(() => child.kill(), 20_000);
    child.on("error", () => resolve(false));
    child.on("close", () => {
      clearTimeout(timer);
      resolve(started);
    });
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes('"serverInfo"')) {
        started = true;
        child.kill();
      }
    });
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "check-install", version: "1.0.0" },
        },
      })}\n`,
    );
  });
}

try {
  const setup = await runCli("setup --free --target react --tools cursor,claude,codex --yes");
  check("setup finishes", setup.code === 0);
  check("files are verified", setup.output.includes("Files verified"));
  check("MCP server starts", await mcpStarts());

  const second = await runCli("setup --free --target vue --tools cursor --yes");
  check("second package finishes", second.code === 0);
  check(
    "both packages are there",
    existsSync(join(home, ".nucleo", "skills", "flags", "icons.json")) &&
      existsSync(join(home, ".nucleo", "skills", "targets", "vue", "flags", "icons.json")),
  );

  // Update has to refresh the skills in every editor, not only Cursor.
  const skillFiles = [".cursor", ".claude", ".agents"].map((dir) => join(home, dir, "skills", "nucleo-icons", "SKILL.md"));
  const makeSkillsOld = () => skillFiles.forEach((file) => writeFileSync(file, "old"));
  const skillsRefreshed = () => skillFiles.every((file) => readFileSync(file, "utf8") !== "old");

  makeSkillsOld();
  const manifest = readJson(manifestPath);
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: "0.0.1" }));
  const update = await runCli("update --yes");
  check("update finishes", update.code === 0);
  check("update installs the latest version", readJson(manifestPath).version === manifest.version);
  check("update refreshes the skills in every editor", skillsRefreshed());
  check("MCP server starts after the update", await mcpStarts());

  makeSkillsOld();
  const again = await runCli("update");
  check("update finishes when already up to date", again.code === 0);
  check("skills are refreshed then too", skillsRefreshed());
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log("\nAll checks passed");
