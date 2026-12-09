# Figlink for Developers

Figlink gives an AI assistant full read/write access to a live Figma file through a local WebSocket bridge. For developers, this means you can automate the design side of your workflow the same way you already automate everything else.

## Local setup and runtime

Use **Node.js 22.13.0 or newer**. The conversation store uses Node's built-in `node:sqlite` `DatabaseSync`; installing FigLink does not require compiling an npm SQLite driver. The launcher stops with an actionable message before starting services when Node is older. Install a supported release from [nodejs.org](https://nodejs.org/en/download), reopen the terminal, and run the existing launcher again.

From `figlink-codebase`, run `node start.js`, or use the Windows `.bat` / macOS `.command` launcher. The existing launcher installs missing runtime dependencies. Claude Code and Codex must be installed and authenticated separately by the user. FigLink does not run their login commands or copy their authentication into its conversation store.

Public repository instructions are self-contained. A clean clone does not require access to an owner's Notion workspace. `AGENTS.local.md` is an optional ignored file for private preferences and references. For example, put this in your own local file without adding it to Git:

```markdown
# Local instructions

- Read my private project reference when it is available: <private reference URL>.
- Apply my local conventions only within their stated project scope.
- Keep credentials, private links and generated conversation data out of public files.
```

The root ignore rules match `AGENTS.local.md` and `.figlink-local/` at any depth. Existing tracked content and Git history are separate from ignore rules; review them explicitly before sharing a repository. Do not put secrets in a tracked example.

### Where conversation data lives

The default directory is `figlink-codebase/.figlink-local/`, resolved from the FigLink installation rather than the terminal's working directory or the project chosen in the plugin. Choosing another project does not move the store. Conversations retain their own workspace, and separate FigLink installations use separate local stores.

Set `FIGLINK_DATA_DIR` in the shell or the ignored `figlink-codebase/.env` file to choose another location. A relative path resolves from `figlink-codebase`; use an absolute path when the data should remain in one place after moving the installation. For example:

In `.env`, use your own writable path outside the checkout. For example, on Windows:

```dotenv
FIGLINK_DATA_DIR=C:/Users/your-name/FigLinkData
```

On macOS, the corresponding example is `FIGLINK_DATA_DIR=/Users/your-name/FigLinkData`. Replace the example user name and path; do not copy both settings. A custom directory inside the checkout is not automatically covered by the `.figlink-local/` ignore rule.

Leave the variable unset for the default. An explicit injected `dataDir` takes precedence; the legacy `stateDir` injection remains a compatibility alias. These injection options are for code integrations, not command-line flags. A shell variable takes precedence over a value loaded from `.env`.

The store and its attachment, handoff and backup directories are generated locally. `config.json` contains the pairing token and remembered folders; it is not conversation content. SQLite files and their sidecars stay under the ignored data directory. Startup preserves existing data, rejects unsupported schemas instead of downgrading them, and must not silently replace unreadable configuration. An eligible legacy `agent-host/.state/config.json` is migrated without rotating a valid pairing token or replacing a newer destination configuration.

Ignored data is not a backup. Ordinary Git updates should preserve it, but deleting the installation or using a destructive clean can remove it. Keep exports outside the checkout. A moved installation uses its new default directory unless you move the local data with it or set an explicit override. Do not share local configuration, native CLI credentials or unreviewed conversation exports.

The conversation-mode changes are staged source work. Native session is the initial default, and managed handoff remains unverified until the permission-gated validation in [the implementation plan](conversation-modes-plan.md) is completed. A successful build does not establish correct recovery, context transfer or platform behavior.

### Export and restore local conversations

The offline data tool is `agent-host/data.js`. Run it from `figlink-codebase`; from the repository root, use the full `figlink-by-danielfransix/figlink-codebase/agent-host/data.js` path. It does not start the host, an agent or a provider session.

**Stop the launcher and every host using this data directory first.** Both operations require the local writer lock. The launcher and data CLI load the same ignored `figlink-codebase/.env`; a `FIGLINK_DATA_DIR` already set in the shell takes precedence. The data CLI loads configuration without prompting for a token or signing in to a provider. Use the same override as the host, or leave it unset for the installation default. The selected project folder never chooses the data directory.

Export syntax:

```text
node agent-host/data.js export <new external directory>
```

The destination must not exist, its parent directory must exist, and it must be outside the active local data directory. Choose a destination outside the checkout as well. For example, replace the path below with your own existing backup parent and new export-directory name:

```text
node agent-host/data.js export "C:/Users/your-name/Backups/FigLink-2026-12-09"
```

On macOS, an equivalent destination is `/Users/your-name/Backups/FigLink-2026-12-09`. The export contains a consistent `conversations.sqlite` snapshot, the managed `attachments/` and `handoffs/` files, and `manifest.json` with sizes, SHA-256 checksums, format version and coverage. It excludes `config.json`, pairing tokens and provider-native session files. Excluding those files does not make arbitrary conversation text or tool output secret-free; review an export before sharing it.

Restore syntax:

```text
node agent-host/data.js restore <export directory>
```

Restore targets the local directory selected by `FIGLINK_DATA_DIR`, or the installation default when unset. It does not merge into an existing conversation database: the target must have no `conversations.sqlite` or SQLite sidecars and must have empty `attachments/` and `handoffs/` directories. Existing configuration and pairing credentials are left untouched. To retain the old installation data, choose a new data directory instead of deleting the original.

For example, in Windows PowerShell, after stopping the host:

```powershell
$env:FIGLINK_DATA_DIR = "C:/Users/your-name/FigLinkData-Restored"
node agent-host/data.js restore "C:/Users/your-name/Backups/FigLink-2026-12-09"
```

On macOS:

```sh
export FIGLINK_DATA_DIR="/Users/your-name/FigLinkData-Restored"
node agent-host/data.js restore "/Users/your-name/Backups/FigLink-2026-12-09"
```

Keep that same override when starting the host again, or save it in your ignored `.env`. These examples choose a separate data directory; they do not modify the workspace selected in a conversation.

The restore implementation verifies the manifest, checksums and supported schema before publishing data. It relocates data-backed artifact paths while preserving workspace paths for explicit review on another machine. Restored FigLink-chat bindings require fresh context delivery; unfinished or uncertain work requires recovery review rather than automatic replay. Restored Native sessions cannot resume from this export alone because their provider-owned history is absent. Start a fresh chat; a future verified native-history import is not an available command here.

Success prints a JSON summary of paths, file counts and coverage, without printing messages or credentials. The original export is retained. A failed operation may leave an unfinished export directory, partial new files or a `.restore-*` staging copy inside the selected local data directory for inspection; do not overwrite them blindly when retrying. These are source-level interface descriptions. Export, restore and cross-platform recovery have not been validated in this implementation pass.

---

## The problem it solves

Design files drift from code. Tokens get renamed in the codebase and nobody updates Figma. Spacing values diverge over time. Handoff docs go stale. And any bulk change to a design system — a rename, a restructure, a token migration — requires a designer to spend hours clicking through Figma manually.

Figlink makes Figma scriptable. Your AI can read your codebase, read the Figma file, compare them, and make the changes.

---

## Use cases

### Syncing design tokens from code to Figma

Your source of truth for tokens lives in code — a `tokens.json`, a `tailwind.config.js`, a CSS custom properties file. When a developer updates a value, Figma falls behind.

With Figlink, you can ask an AI to reconcile them:
> *"Read `tailwind.config.js`. Compare its color palette to the COLOR variables in this Figma file. For every mismatch, update the Figma variable to match the code value."*

> *"Read `design-tokens.json`. Every spacing value in the file has a corresponding FLOAT variable in Figma. Find them by name and update any that are out of sync."*

This can be made part of a regular workflow — run it after any token PR merges.

---

### Migrating a design system

When you rename a token, deprecate a component, or restructure a variable collection, the Figma file needs to follow. That used to mean asking a designer to manually hunt down every usage.

With Figlink, the AI handles the migration:
> *"The token `color-brand-500` has been renamed to `color-interactive-default`. Find every node in this file bound to the old variable and rebind it to the new one."*

> *"We split the `Button` component into `ButtonPrimary` and `ButtonSecondary`. Swap every instance in this file to the correct new component based on its current variant."*

---

### Automating design handoff prep

Before a file is handed off to engineering, it needs to be in a specific state: layers named semantically, variables bound (not hardcoded values), auto-layout applied correctly. This prep work is usually a designer's problem, but it's mechanical enough to automate.

With Figlink, a developer can run the prep themselves:
> *"Rename every layer in the selection to match our naming spec: frames named after their first text child, text nodes named after their content."*

> *"Find every fill in this frame that uses a hardcoded hex value and bind it to the closest matching color variable from the library."*

> *"Check all spacing values in this file against our 4px spacing scale. Anything that doesn't land on a grid value, flag it."*

---

### Validating Figma against your component library

Your React component library has a specific set of props, variants, and states. You want to verify the Figma file actually reflects them — before a sprint starts, not after.

With Figlink, the AI can cross-reference the two:
> *"Read the TypeScript props for `Button` in `src/components/Button.tsx`. Check the Figma component set for Button and verify every variant in the code has a corresponding variant in Figma. List any gaps."*

---

### Extracting a design token snapshot for CI

You want a JSON snapshot of current design tokens in Figma that your build pipeline can compare against the codebase. Instead of using the Figma REST API and writing a custom script:

> *"Get all COLOR and FLOAT variables from this file and output them as a JSON file at `temp/figma-tokens.json` in the format our token transformer expects."*

The AI reads the file and writes the output — no API key management, no custom integration code.

---

### Generating code from a Figma file

You want to translate what's in Figma directly into code — not as a one-time export, but driven by the actual live values in the file. With Figlink, the AI can read the Figma variables and styles and write the output in whatever format your project expects:

> *"Extract all COLOR variables from this file and generate a `src/styles/tokens.css` file using CSS custom properties."*

> *"Read all text styles and output a `typography` section for `tailwind.config.ts` that maps each style name to its font size, weight, and line height."*

> *"Get the spacing FLOAT variables and generate a `spacing` scale for Tailwind."*

Because the AI is reading the live file rather than a static export, the output reflects the current state of the design system at the moment you run it.

---

### Generating Figma content from data

You have a spreadsheet or database of content — product names, prices, descriptions — and you need it reflected in Figma screens for a presentation or review.

With Figlink:
> *"Here's a JSON array of 12 products. For each one, find the corresponding card component on this page and update the name, price, and description text layers."*

---

### Propagating a style change across a large file

A designer changes a base text style and now 30 derived styles are out of sync. Or a brand color shifted and every component that uses a semantic alias needs to be checked.

With Figlink, you can script the propagation:
> *"The base font size for `body-md` changed from 14px to 15px. Find every text style that inherits from it — same weight and line height, just the size — and update them proportionally."*

---

### Running a design audit on demand

Before a release, you want to know the state of the file: are there hardcoded values, missing variable bindings, layers with no name, contrast failures?

With Figlink the AI can audit the whole file and return a report:
> *"Audit this file. List every node with a hardcoded fill color (not bound to a variable), every text node not attached to a text style, and every frame with a hardcoded border radius."*

This becomes a checkable artifact the same way a linting report is.

---

### Localization and content updates at scale

When you need to push translated copy into a Figma file across multiple screens — or keep a staging file in sync with content changes — updating text nodes one at a time is not viable.

With Figlink, the AI can apply bulk text changes programmatically:
> *"Here is a JSON map of node IDs to French translations. Update every text layer in the file to its translated value."*

> *"Every text node in this file that contains the old product name should be updated to the new one."*

---

## How it fits into a developer workflow

Figlink runs locally. There's no cloud dependency, no API key for the Figma file, no separate service to manage. You start a local server, the plugin runs in Figma Desktop, and any AI with terminal access can issue commands to that file. Multiple files can be connected at the same time — the server routes commands to the right one by file key.

**For one-off tasks**, prompt the AI in natural language. It will call `tools/figma.js` directly.

**For repeatable workflows**, the AI can write a script to `temp/` and execute it. The `temp/` folder is gitignored — it's the working area for task-specific files, intermediate data, and automation scripts. Clean it with `node tools/process.js clean` when done.

**For plugin code changes**, edit `figma-plugin/code.js` directly. `start.js` watches the file and broadcasts a `code_changed` notification to all connected plugins instantly. You only need to close and re-run the plugin inside Figma — no server restart.

---

## Built-in agent chat

Figlink can run Claude Code or Codex for you, with a chat in the plugin. No IDE needed.

**Start.** Run `node start.js` (or the .bat / .command file). It starts the link server and the agent host (`agent-host/`, ws `127.0.0.1:9002`). Copy the pairing token from the terminal. Paste it in the plugin's **Chat** tab.

**Modes.** *External agent* (your IDE drives Figma) or *Built-in chat*.

**Transport.** *CLI*: the agent runs `node tools/figma.js` with `prompts/system.md`. *MCP*: the agent uses `http://localhost:39399/`. Your own MCP servers still load.

**Folder and sessions.** Paste a project folder path. Native sessions remain owned by the agent and use its native session identity. FigLink-managed conversations live in the installation's local store and retain their selected workspace. Native session listing in a particular VS Code extension depends on that extension and CLI version; it is not established by the plugin build. Run one native session in one place at a time.

**Conversation mode.** New chats choose **Native session** or **FigLink chat**. The choice belongs to the conversation and cannot silently change when global preferences change. Native sessions keep their agent/model binding; choosing another agent or model offers a new chat. FigLink chat coordinates supported agent/model handoffs through the host at a safe boundary. Existing queued items retain their accepted destination. These new behaviors are subject to the implementation plan's pending validation gates.

**Model picker.** Claude: pick an alias or type a full name. Codex: the list comes from `codex debug models`.

**Approvals and questions.** Ask, Accept edits or Bypass. In Ask mode each tool needs approve or deny, and agent questions show as options with a free-text answer. Codex has no approval prompts: Ask means read-only.

**Screenshot.** Use the selection action or its keyboard shortcut to attach selected layer information and a PNG of the first selected layer. Review the attachment chips before sending; a live selection is not itself proof that an attachment was sent.

### Current context-transfer limits

The managed context path currently prepares exact user-authored context plus relevant event deltas and artifact references. It uses deterministic ordering, identity-based deduplication and size limits. It does **not** run a semantic summarizer, produce model-generated checkpoints or share a provider cache between Claude and Codex. It excludes hidden reasoning. If required context or evidence does not fit or cannot be loaded, the implementation blocks rather than silently presenting a partial packet as complete context.

Saved model metadata may contain the configured alias, such as a provider's latest-model alias. That is not always a confirmed resolved runtime model/version. Do not treat a saved alias as proof of immutable model pinning or cross-provider equivalence. Runtime model resolution and continuity remain explicit validation gaps where the adapter cannot report authoritative evidence.

The journal, delivery cursor and operation receipt describe different stages. Recording a message does not prove that a provider executed it, and native resume does not prove that earlier context survived compaction unchanged. Handoff quality, delivery/recovery behavior and token or cache savings remain unverified until the planned permission-gated checks run.

**Ports.** 9001 link server, 9002 agent host (`FIGLINK_AGENT_PORT`), 39399 MCP.

**Security.** Loopback only, origin guard, pairing token in `agent-host/.state/` (gitignored).

**Rebuild the chat UI.** `cd chat-ui && npm install && npm run build`. The contract is in `agent-host/PROTOCOL.md`.

---

## Working with multiple files

When more than one Figma file has the plugin running, commands need to know which file to target. Use the `--file` flag with either a file key or a full Figma URL:

```bash
node tools/figma.js --file <fileKey> get_page_frames
node tools/figma.js --file "https://www.figma.com/design/abc123456789/..." get_local_variables
```

If only one file is connected and `--file` is omitted, that file is used automatically. To see all currently connected files:

```bash
node tools/figma.js list_connected_files
```

---

## Writing automation scripts

For tasks that go beyond a single command, write a script in `temp/` that calls `sendCommand` directly. The helper is exported from `tools/process.js`:

```javascript
// temp/my-script.js
const { sendCommand } = require('../tools/process.js');

async function run() {
  const variables = await sendCommand('get_local_variables', {});
  // ... transform, compare, decide what to update
  await sendCommand('bulk_set_variable_binding', { bindings: [...] });
}

run().catch(console.error);
```

Run it with:
```bash
node temp/my-script.js
```

The default timeout in `sendCommand` is 180 seconds. For commands that scan large pages (such as `reset_instance_spacing` across hundreds of instances), pass a higher value explicitly:

```javascript
await sendCommand('reset_instance_spacing', { nodeId: '...' }, 300000);
```

---

## Extending the plugin

The plugin's command surface lives entirely in `figma-plugin/code.js`, in the `COMMAND_TABLE` object near the top. To add a new capability, add an entry:

```javascript
my_new_command: async (params) => {
  const node = figma.getNodeById(params.nodeId);
  if (!node) throw new Error(`Node ${params.nodeId} not found`);
  // ... do something with the Figma Plugin API
  return { success: true };
},
```

`ping` returns the table's keys as `commands`, so clients can check which commands the installed plugin build supports. To expose the command to MCP clients, add an entry to the matching file in `figma-mcp/ops/` (see `TECHNICAL_ARCHITECTURE.md`). Add a test in `tests/` that runs it through `tests/helpers/figma-mock.js`; `npm test` from the repository folder runs everything.

Save the file. `start.js` detects the change and broadcasts a `code_changed` notification — close and re-run the plugin in Figma, and the new command is available immediately. No server restart needed.

The handler receives `params` as a plain object and must return a JSON-serializable value. Throwing an error causes the caller to receive `{ error: message, errorType: name }`.

---

## Figma REST token (comments)

Comment features call the Figma REST API with a personal access token. It lives in `figlink-codebase/.env` as `FIGMA_TOKEN=...` (git-ignored; `.env.example` is the template). A `FIGMA_TOKEN` set in your shell wins over the file. `start.js` loads it at startup and the child processes inherit it; it is never printed.

Create the token in Figma under Settings > Security > Personal access tokens with the scopes `file_comments:read`, `file_comments:write` and `file_content:read`. On first run (interactive terminal only) Figlink asks for it with hidden input, validates it against `GET /v1/me` and saves it; press Enter to skip, and Figlink still works with only the comment actions off. If the API later answers 401/403, `replaceFigmaToken(reason)` from `lib/figma-token.js` asks for a replacement (simultaneous calls share one prompt).

Caveat: an agent that is allowed to run shell commands can read `.env`. Add a deny rule for `.env` in your Claude Code or Codex settings if that matters to you.

---

## Available commands

A summary of what the plugin exposes. All commands are sent via `tools/figma.js` or `sendCommand`.

| Category | Commands |
|---|---|
| **Query** | `ping`, `get_selection`, `get_nodes`, `get_nodes_flat`, `find_nodes`, `get_css`, `get_page_frames`, `get_pages`, `set_current_page`, `list_connected_files`, `list_fonts` |
| **Pages and view** | `create_page`, `delete_page`, `select_nodes`, `set_viewport`, `scroll_to_node`, `save_version` |
| **Styles** | `get_local_styles`, `get_all_available_styles`, `apply_text_style`, `bulk_apply_text_style`, `apply_fill_style`, `duplicate_text_style`, `bulk_duplicate_text_style`, `set_style_property`, `bulk_set_style_property`, `set_style_variable_binding`, `bulk_set_style_variable_binding`, `delete_style`, `bulk_delete_style`, `create_style`, `apply_style` |
| **Variables** | `get_local_variables`, `get_all_available_variables`, `get_all_document_variables`, `resolve_variables`, `set_variable_binding`, `bulk_set_variable_binding`, `remove_variable_binding`, `apply_fill_variable`, `bulk_apply_fill_variable`, `set_variable_meta`, `create_variable_collection`, `create_variable`, `update_variable`, `rename_variable`, `delete_variable`, `delete_variable_collection`, `add_mode`, `rename_mode` |
| **Properties** | `set_property`, `bulk_set_property` — covers layout, typography, corner radius, opacity, blend mode, constraints, prototyping, and auto-layout fields |
| **Text** | `set_characters`, `bulk_set_characters` |
| **Rename** | `rename_node`, `bulk_rename` |
| **Structure** | `create_node`, `create_node_tree`, `set_node_raw`, `delete_node`, `clone_node`, `move_node`, `resize_node`, `flatten_node`, `group_nodes`, `ungroup_node`, `boolean_operation`, `flatten_to_vector`, `outline_stroke`, `group_as_component_set`, `create_component_from_node` |
| **Components** | `search_components`, `get_component_details`, `instantiate_component`, `set_instance_properties`, `detach_instance`, `reset_instance_overrides`, `reset_instance_spacing`, `reset_instance_text_styles`, `swap_instances`, `clone_component_set`, `unclip_text_parent_frames` |
| **Annotations and data** | `get_annotations`, `set_annotations`, `get_annotation_categories`, `add_annotation_category`, `get_plugin_data`, `set_plugin_data` |
| **Export** | `export_node` (PNG, JPG, SVG, PDF, `SVG_STRING`, `JSON_REST_V1`), the `screenshot_*` family |
| **Utilities** | `parse_link` — extracts `fileKey` and `nodeId` from any Figma URL, runs without a server |

For full parameter details, see the handler implementations in `figma-plugin/code.js` and the architecture notes in `TECHNICAL_ARCHITECTURE.md` (repo root).

---

## What it doesn't replace

Figlink is not a replacement for the Figma REST API for read-only data extraction at scale (analytics, reporting across many files). It's designed for interactive, AI-driven automation on files that are actively open in Figma Desktop — the kind of work that a developer and designer would previously have had to coordinate manually.
