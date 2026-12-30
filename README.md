# @nucleoicons/skills

CLI to install and update **Nucleo** MCP + icon skills on your machine.

Once installed, your AI coding tool can help you **use Nucleo icons in code**. Typical uses:

- Search icons by name or idea across your installed families (Pro and/or free)
- Pick an icon and get the right **React** component, **Vue** SFC, or **vanilla SVG** for your project
- Customize icons when inserting them (color, secondary color, stroke width, duo opacity, corners)

Ask your editor naturally, for example: “find a settings icon in Nucleo” or “insert the home icon as a React component.”

Requires **Node.js 20+**.

## Install

**Pro** (Nucleo account — licensed families **plus** free sets in the same install):

```bash
npx @nucleoicons/skills setup --target react --tools cursor
```

**Free** (no account — glass, arcade, isometric, flags, cursors, social-media, credit-cards):

```bash
npx @nucleoicons/skills setup --free --target react --tools cursor
```

**Required for setup:** `--target` (`react`, `vue`, or `vanilla`) and `--tools` (`cursor`, `claude`, `codex`).

```bash
npx @nucleoicons/skills setup --target react --tools cursor
npx @nucleoicons/skills setup --target vue --tools cursor
npx @nucleoicons/skills setup --target vanilla --tools cursor,claude
npx @nucleoicons/skills setup --free --target vue --tools cursor
```

| `--target` | What you get              |
| ---------- | ------------------------- |
| `react`    | React components (`.tsx`) |
| `vue`      | Vue SFCs (`.vue`)         |
| `vanilla`  | SVG files                 |

Setup installs the package under your user home (`~/.nucleo/skills`) and configures the editors you choose (skills + MCP, no manual config step).

You can connect up to 2 devices to your account. To replace one, disconnect it from your [account page](https://nucleoapp.com/account).

You can install more than one target. A later `setup --target vue` keeps an existing React install, and the other way around. `update` refreshes every target already on the machine.

Reload MCP in your editor, then ask something like:

```text
What Nucleo icon families do I have?
```

## Update

Same command for free and Pro. The CLI updates every target you have installed (`--free` is not needed again) and refreshes the skills in every editor you set up:

```bash
npx @nucleoicons/skills update
```

```bash
npx @nucleoicons/skills update --check   # only report whether an update is available
```

After updating, reload MCP in your editor again.

## Download checks

Every release is signed by Nucleo. Before installing anything, the CLI checks that each file is exactly the one we released. If a file was changed or damaged, the CLI stops and leaves your current install as it was.

The MCP server and its libraries are included in the signed files, so setup doesn't download anything from npm.

## Install without the CLI

Prefer not to use the CLI? Download the package yourself and set it up by hand. This suits teams whose security policy doesn't allow a command-line tool to sign in or download on its own:

- **No password or sign-in token on the machine.** You sign in on the website, in your browser.
- **You choose the version.** Review the files, keep a copy in an internal repository, and install the same files on every machine. Nothing changes until you install a newer download.
- **Nothing else is downloaded.** Everything the MCP server needs is already in the zip.

You need Node.js 20+. The steps are the same on macOS and Windows.

**1. Download the package.** Signed in on nucleoapp.com, go to **Source files** → **Nucleo Skills / MCP** and download the React, Vue or Vanilla SVG package for your license. Full-library licenses get one bundle zip. Partial licenses get a shared zip (MCP + skills) plus one zip per licensed family. Unzip everything into **one folder**. These steps call it `nucleo`, but any name works:

```text
nucleo/
  manifest.json      version and icon families in this package
  mcp/               the local MCP server your editor runs (built, libraries included)
  skills/            instructions for your AI tool (plain Markdown files)
  core/ ui/ ...       one folder per icon family
```

**2. Keep the folder in a permanent place**, for example your Documents folder. Your editor runs the icon server from it, so don't move or delete it later. Note its full path:

- macOS: right-click the folder, hold **Option**, choose **Copy as Pathname** (e.g. `/Users/you/Documents/nucleo`).
- Windows: right-click the folder and choose **Copy as path** (on Windows 10, hold **Shift** while right-clicking). Leave out the quotes (e.g. `C:\Users\you\Documents\nucleo`).

**3. Connect your editor.** Only for the editors you use. Each needs the folders inside `skills/` copied into its skills folder, and the MCP server added to its settings.

The editors' folders are hidden (their names start with a dot) inside your home folder. To open one on macOS, use Finder → Go → Go to Folder and type e.g. `~/.cursor`. On Windows, type e.g. `%USERPROFILE%\.cursor` in the File Explorer address bar. Create the `skills` folder if it isn't there.

In the settings below, replace `/path/to/nucleo` with your folder's full path. Use forward slashes, also on Windows (e.g. `C:/Users/you/Documents/nucleo`).

Cursor: copy the skill folders into `~/.cursor/skills`. Then, in Cursor Settings, open the MCP section and add a new MCP server. Cursor opens `mcp.json`; add the `nucleo-icons` entry, keeping any servers already listed:

```json
{
  "mcpServers": {
    "nucleo-icons": {
      "command": "node",
      "args": ["/path/to/nucleo/mcp/dist/index.js"]
    }
  }
}
```

Claude Code: copy the skill folders into `~/.claude/skills`. Then register the server in Terminal (macOS) or Command Prompt (Windows):

```bash
claude mcp add nucleo-icons --scope user -- node "/path/to/nucleo/mcp/dist/index.js"
```

Codex: copy the skill folders into `~/.agents/skills`. Then add this to the end of `~/.codex/config.toml` (create the file if it doesn't exist):

```toml
[mcp_servers.nucleo-icons]
command = "node"
args = ["/path/to/nucleo/mcp/dist/index.js"]
```

Other tools: run `node` with the full path to `mcp/dist/index.js`, and load the folders inside `skills/` as the tool's skills or rules.

**4. Reload MCP in your editor**, then ask something like "What Nucleo icon families do I have?"

### Updating a downloaded install

Download the new package and put it in the same place, with the same name, in place of the old folder. Then copy the skills into your editor again. The MCP settings don't change.

## Editors

| Tool        | `--tools` value | Auto-configured                              |
| ----------- | --------------- | -------------------------------------------- |
| Cursor      | `cursor`        | `~/.cursor/mcp.json` + `~/.cursor/skills/`   |
| Claude Code | `claude`        | `~/.claude.json` + `~/.claude/skills/`       |
| Codex       | `codex`         | `~/.codex/config.toml` + `~/.agents/skills/` |
