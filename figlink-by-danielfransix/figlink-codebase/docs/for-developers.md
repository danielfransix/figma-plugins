# Figlink for Developers

Figlink gives AI assistants full read/write access to live Figma files through a local WebSocket bridge, letting developers automate design work like other workflows.

## Local setup and runtime

Browser tasks performed with Figlink must use **OpenCode Browse** MCP tools or CLI for inspiration research, interactions, captures and local preview checks. Follow [OpenCode Browse setup](opencode-browse.md); do not use standalone Playwright or Playwright MCP as an automatic fallback. Configure each provider's browser access separately from Figlink's Figma MCP endpoint.

Use **Node.js 22.13.0 or newer**. The conversation store uses Node's built-in `node:sqlite` `DatabaseSync`, without compiling an npm SQLite driver. With older Node, the launcher stops before starting services and explains the required action. Install a supported release from [nodejs.org](https://nodejs.org/en/download), reopen the terminal, and run the existing launcher again.

From `figlink-codebase`, run `node start.js`, or use the Windows `.bat` / macOS `.command` launcher. The launcher installs missing runtime dependencies. Users install and authenticate Claude Code and Codex separately; FigLink neither runs their login commands nor copies their authentication into its conversation store.

Public instructions are self-contained; a clean clone needs no owner's Notion access. The optional, ignored `AGENTS.local.md` holds private preferences and references. For example, add this locally without committing it:

```markdown
# Local instructions

- Read my private project reference when it is available: <private reference URL>.
- Apply my local conventions only within their stated project scope.
- Keep credentials, private links and generated conversation data out of public files.
```

The root ignore rules match `AGENTS.local.md` and `.figlink-local/` at any depth. Ignore rules do not cover tracked content or Git history; review both before sharing a repository. Do not put secrets in a tracked example.

### Development watch mode

Run `node start.js --watch` in `figlink-codebase`, or `npm run dev` in its parent `figlink-by-danielfransix`. `FIGLINK_DEV_WATCH=1` is the environment alternative. This launcher must own services it reloads; it leaves others' services running.

The watcher coalesces source saves, validates JavaScript/JSON changes and serializes UI builds. It ignores tests, dependencies, generated bundles and conversation data to avoid rebuild loops. Saves during a build are revalidated before reload. Failed validation or builds retain running services.

Host reload uses a cooperative IPC request. The host checks all conversations and pending requests, including active turns, preparation, queues, approvals, tools and running subagents. Only when idle does it freeze new requests, close owned runtimes and storage, and exit for launcher restart. It never forces busy work to stop. Relay edits require manual restart after work finishes: external clients may use it between host calls, so the watcher never disconnects it automatically. External service ownership also prevents automatic host replacement. Clients reconnect to persisted chats with provider-native session identifiers retained for the next turn. Persisted identity does not prove an old provider process survived restart.

Runtime/UI changes notify the plugin after validation/build. Figma cannot hot-swap running plugin code; close and rerun it to load changes. A rebuilt bundle does not prove the installed plugin loaded it. Launcher and watcher implementation changes require restarting the launcher. Finish active work before manual restart; never replay uncertain operations to hide an interrupted update.

### Where conversation data lives

The default `figlink-codebase/.figlink-local/` directory resolves from the FigLink installation, not the terminal's working directory or selected project. Project changes do not move the store. Conversations retain their workspace; separate installations have separate stores.

Set `FIGLINK_DATA_DIR` in the shell or the ignored `figlink-codebase/.env` file to choose another location. Relative paths resolve from `figlink-codebase`; use an absolute path to keep data in place when moving the installation. In `.env`, choose your own writable path outside the checkout. Windows example:

```dotenv
FIGLINK_DATA_DIR=C:/Users/your-name/FigLinkData
```

On macOS, the corresponding example is `FIGLINK_DATA_DIR=/Users/your-name/FigLinkData`. Replace the example user name and path; use only one setting. A custom directory inside the checkout is not automatically covered by the `.figlink-local/` ignore rule.

Unset uses the default. An injected `dataDir` takes precedence; legacy `stateDir` remains a compatibility alias. Both are code-integration options, not command-line flags. A shell variable takes precedence over a value loaded from `.env`.

The store and its attachment, handoff and backup directories are generated locally. `config.json` contains the pairing token and remembered folders; it is not conversation content. SQLite files and their sidecars stay under the ignored data directory. Startup preserves existing data, rejects unsupported schemas instead of downgrading them, and must not silently replace unreadable configuration. An eligible legacy `agent-host/.state/config.json` is migrated without rotating a valid pairing token or replacing a newer destination configuration.

Ignored data is not a backup. Ordinary Git updates should preserve it; deleting the installation or a destructive clean can remove it. Keep exports outside the checkout. A moved installation uses its new default directory unless you move the local data with it or set an explicit override. Do not share local configuration, native CLI credentials or unreviewed conversation exports.

The conversation-mode changes are staged source work. Native session is the initial default, and managed handoff remains unverified until the permission-gated validation in [the implementation plan](conversation-modes-plan.md) is completed. A successful build does not establish correct recovery, context transfer or platform behavior.

### Export and restore local conversations

The offline `agent-host/data.js` tool starts no host, agent or provider session. Run it from `figlink-codebase`, or use `figlink-by-danielfransix/figlink-codebase/agent-host/data.js` from the repository root.

**Stop the launcher and every host using this data directory first.** Both operations require the local writer lock. The launcher and data CLI load the same ignored `figlink-codebase/.env`; a `FIGLINK_DATA_DIR` already set in the shell takes precedence. The data CLI loads configuration without prompting for a token or signing in to a provider. Use the same override as the host, or leave it unset for the installation default. The selected project folder never chooses the data directory.

Export syntax:

```text
node agent-host/data.js export <new external directory>
```

The destination must not exist; its parent must exist. Place it outside both the active data directory and checkout. Replace this example with your existing backup parent and a new export-directory name:

```text
node agent-host/data.js export "C:/Users/your-name/Backups/FigLink-2026-12-09"
```

On macOS, an equivalent destination is `/Users/your-name/Backups/FigLink-2026-12-09`. The export contains a consistent `conversations.sqlite` snapshot, the managed `attachments/` and `handoffs/` files, and `manifest.json` with sizes, SHA-256 checksums, format version and coverage. It excludes `config.json`, pairing tokens and provider-native session files. Conversation text and tool output may still contain secrets; review exports before sharing.

Restore syntax:

```text
node agent-host/data.js restore <export directory>
```

Restore targets the local directory selected by `FIGLINK_DATA_DIR`, or the installation default when unset. It does not merge into an existing conversation database: the target must have no `conversations.sqlite` or SQLite sidecars and must have empty `attachments/` and `handoffs/` directories. Existing configuration and pairing credentials stay untouched. To retain old data, choose a new data directory rather than delete the original.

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

Keep the same override when restarting the host, or save it in ignored `.env`. These examples change the data directory, not a conversation's selected workspace.

Restore verifies the manifest, checksums and supported schema before publishing data. It relocates data-backed artifact paths while preserving workspace paths for explicit review on another machine. Restored FigLink-chat bindings require fresh context delivery; unfinished or uncertain work requires recovery review rather than automatic replay. Restored Native sessions cannot resume from this export alone because their provider-owned history is absent. Start a fresh chat; a future verified native-history import is not an available command here.

Success prints JSON paths, file counts and coverage, never messages or credentials. The original export remains. A failed operation may leave an unfinished export directory, partial new files or a `.restore-*` staging copy inside the selected local data directory for inspection; do not overwrite them blindly when retrying. These are source-level interface descriptions. Export, restore and cross-platform recovery have not been validated in this implementation pass.

---

## Diagnose a chat safely

Use the installation's `.figlink-local/conversations.sqlite`, or the directory selected by `FIGLINK_DATA_DIR`; the selected project does not own this database. Never open the live database for writing. For inspection, copy the database and any `-wal` and `-shm` sidecars together to a scratch directory using a stopped host or a consistent snapshot, then open the copy with Node's built-in `node:sqlite` and `readOnly: true`.

- `conversations` stores each chat's JSON `record`, including `queue`, `recoveryRequired` and `recoveryMessage`. Its stored `title` is the name shown in the plugin; search content or timestamps if a remembered title differs.
- `events` is the ordered journal; `receipts` stores operation results. In `agent.evidence`, pair `tool_use` and `tool_result` by `toolUseId`. Inspect `isError`, `error` and `done`, then the `turn.completed`, `turn.interrupted` or `turn.unknown` lifecycle record.
- A command's non-zero exit code can set `isError` even when its output explains success or a harmless missing path. For example, `rg` may return non-zero because one requested path is absent. Read the output before classifying the operation.
- A Codex `Reconnecting... n/m` notice is a transient retry, not proof of failure. Check the later terminal outcome. Other error wording is not automatically transient; `turn.failed`, a failing process exit or a failed `done` still needs recovery review.

Use the app's explicit recovery actions after reviewing actual outcomes. Do not rewrite saved recovery flags or titles, reset an unreadable database, or replay uncertain external operations to make a chat appear healthy without the user's decision. Keep diagnostic copies, conversation data, handoff files and transcripts out of tracked files. See [retry and title findings](capability-findings.md#transient-retries-and-chat-title-provenance) and the [recovery contract](../agent-host/PROTOCOL.md#reattach-and-recovery).

---

## The problem it solves

Design files drift from code: renamed tokens go unupdated in Figma, spacing diverges and handoff docs age. Bulk renames, restructures and token migrations cost designers hours of manual Figma work.

Figlink makes Figma scriptable: AI reads your codebase and Figma file, compares them and makes changes.

---

## Use cases

### Syncing design tokens from code to Figma

Your source of truth for tokens lives in code — a `tokens.json`, a `tailwind.config.js`, a CSS custom properties file. When a developer updates a value, Figma falls behind.

With Figlink, you can ask an AI to reconcile them:
> *"Read `tailwind.config.js`. Compare its color palette to the COLOR variables in this Figma file. For every mismatch, update the Figma variable to match the code value."*

> *"Read `design-tokens.json`. Every spacing value in the file has a corresponding FLOAT variable in Figma. Find them by name and update any that are out of sync."*

Run this regularly after token PRs merge.

---

### Migrating a design system

Renaming tokens, deprecating components or restructuring variable collections requires matching Figma changes, previously found manually by a designer.

With Figlink, the AI handles the migration:
> *"The token `color-brand-500` has been renamed to `color-interactive-default`. Find every node in this file bound to the old variable and rebind it to the new one."*

> *"We split the `Button` component into `ButtonPrimary` and `ButtonSecondary`. Swap every instance in this file to the correct new component based on its current variant."*

---

### Automating design handoff prep

Engineering handoff needs semantic layer names, bound variables instead of hardcoded values, and correct auto-layout. This usually falls to designers but can be automated.

With Figlink, a developer can run the prep themselves:
> *"Rename every layer in the selection to match our naming spec: frames named after their first text child, text nodes named after their content."*

> *"Find every fill in this frame that uses a hardcoded hex value and bind it to the closest matching color variable from the library."*

> *"Check all spacing values in this file against our 4px spacing scale. Anything that doesn't land on a grid value, flag it."*

---

### Validating Figma against your component library

Verify that Figma matches your React library's props, variants and states before a sprint starts.

With Figlink, the AI can cross-reference the two:
> *"Read the TypeScript props for `Button` in `src/components/Button.tsx`. Check the Figma component set for Button and verify every variant in the code has a corresponding variant in Figma. List any gaps."*

---

### Extracting a design token snapshot for CI

Capture current Figma tokens as JSON for build-pipeline comparison with code, without a custom Figma REST API script:

> *"Get all COLOR and FLOAT variables from this file and output them as a JSON file at `temp/figma-tokens.json` in the format our token transformer expects."*

AI reads the file and writes output without API key management or custom integration code.

---

### Generating code from a Figma file

AI uses Figlink to translate live Figma variables and styles into your project's expected code format, rather than relying on a one-time export:

> *"Extract all COLOR variables from this file and generate a `src/styles/tokens.css` file using CSS custom properties."*

> *"Read all text styles and output a `typography` section for `tailwind.config.ts` that maps each style name to its font size, weight, and line height."*

> *"Get the spacing FLOAT variables and generate a `spacing` scale for Tailwind."*

Reading the live file instead of a static export captures the design system's state when you run it.

---

### Generating Figma content from data

Populate Figma screens for presentation or review from spreadsheet/database product names, prices and descriptions.

With Figlink:
> *"Here's a JSON array of 12 products. For each one, find the corresponding card component on this page and update the name, price, and description text layers."*

---

### Propagating a style change across a large file

A designer changes a base text style and now 30 derived styles are out of sync. Or a brand color shifted and every component that uses a semantic alias needs to be checked.

With Figlink, you can script the propagation:
> *"The base font size for `body-md` changed from 14px to 15px. Find every text style that inherits from it — same weight and line height, just the size — and update them proportionally."*

---

### Running a design audit on demand

Before release, check for hardcoded values, missing variable bindings, unnamed layers and contrast failures.

With Figlink the AI can audit the whole file and return a report:
> *"Audit this file. List every node with a hardcoded fill color (not bound to a variable), every text node not attached to a text style, and every frame with a hardcoded border radius."*

The report becomes a checkable artifact, like lint output.

---

### Localization and content updates at scale

One-at-a-time text-node updates are impractical for translating multiple Figma screens or synchronizing a staging file with content changes; apply bulk updates instead.

With Figlink, the AI can apply bulk text changes programmatically:
> *"Here is a JSON map of node IDs to French translations. Update every text layer in the file to its translated value."*

> *"Every text node in this file that contains the old product name should be updated to the new one."*

---

## How it fits into a developer workflow

Figlink runs locally: no cloud dependency, Figma-file API key or separate service to manage. Start a local server and the Figma Desktop plugin; any AI with terminal access can command the file. Multiple files can connect simultaneously, routed by file key.

**For one-off tasks**, prompt the AI in natural language. It will call `tools/figma.js` directly.

**For repeatable workflows**, the AI can write a script to `temp/` and execute it. The `temp/` folder is gitignored — it's the working area for task-specific files, intermediate data, and automation scripts. Clean it with `node tools/process.js clean` when done.

**For plugin code changes**, edit `figma-plugin/code.js` directly. `start.js` watches the file and broadcasts a `code_changed` notification to all connected plugins instantly. You only need to close and re-run the plugin inside Figma — no server restart.

---

## Built-in agent chat

Figlink runs Claude Code or Codex through plugin chat, without an IDE.

**Start.** Run `node start.js` (or the .bat / .command file). It starts the link server and the agent host (`agent-host/`, ws `127.0.0.1:9002`). Copy the pairing token from the terminal. Paste it in the plugin's **Chat** tab.

**Modes.** *External agent* (your IDE drives Figma) or *Built-in chat*.

**Transport.** *CLI*: the agent runs `node tools/figma.js` with `prompts/system.md`. *MCP*: the agent uses `http://localhost:39399/`. Your own MCP servers still load.

**Folder and sessions.** Paste a project folder path. Native sessions remain owned by the agent and use its native session identity. FigLink-managed conversations live in the installation's local store and retain their selected workspace. Native session listing in a particular VS Code extension depends on that extension and CLI version; it is not established by the plugin build. Run one native session in one place at a time.

**Conversation mode.** New chats choose **Native session** or **FigLink chat**. The choice belongs to the conversation and cannot silently change when global preferences change. Native sessions keep their agent/model binding; choosing another agent or model offers a new chat. FigLink chat coordinates supported agent/model handoffs through the host at a safe boundary. Existing queued items retain their accepted destination. These new behaviors are subject to the implementation plan's pending validation gates.

**Model picker.** Claude: pick an alias or type a full name. Codex: the list comes from `codex debug models`.

**Approvals and questions.** Ask, Accept edits or Bypass. In Ask mode each tool needs approve or deny, and agent questions show as options with a free-text answer. Codex has no approval prompts: Ask means read-only.

**Screenshot.** Use the selection action to attach selected layer information and a separate PNG for each layer. Sending waits for captures to finish. Each layer detail and screenshot consumes one attachment slot; up to 15 layer/screenshot pairs fit within the existing 30-item message cap when no other attachments are present. Export failures and message limits are shown explicitly, and successful captures remain attached. Review the chips before sending; a live selection is not proof that it was attached.

**Saved layer navigation.** Layer chips in message history retain source file/node identity and reveal that layer in Figma. Known references to another file open its Figma layer URL. Screenshot chips retain their image preview. Legacy rows use their own saved turn context when available; unknown origins and deleted layers show a recoverable error rather than selecting a same-ID layer in the current file.

**Inline attachment tags.** When you place an image, layer or file chip inside a sentence, the agent receives a tag at that spot, such as `Make this [Image 1 "Hero.png"] match that [Image 2 "Ref.png"].`, followed by a one-line note explaining the tags. Layers also carry type and id. The host adds them in `agent-host/lib/attachment-tags.js` from each attachment's `inlineOffset` and the message's `displayText`, only in the text sent to the agent. Stored text, display text and history are unchanged. Edited queued messages lose their layout, so they are sent without tags. Quotes and comments keep their own labelled blocks.

### Current context-transfer limits

The managed context path discovers the destination's effective context budget before a handoff. Codex uses native runtime usage, effective configuration and the selected model's local catalogue; Claude requests native `get_context_usage` through its existing stream-json control channel. Discovery preserves native CLI authentication. Unknown limits, or unknown occupied context in a resumed session, block dispatch with the accepted queue retained. These paths depend on native CLI support and remain subject to live validation.

The installation's 1 GiB packet ceiling is a storage guard, not a model capacity. The usable allocation also reserves existing context, output, hidden native overhead and safety space, and applies a 32 MiB Figlink serialization guard. CLI paths currently count visible text conservatively using UTF-8 bytes, not an exact destination tokenizer. Image tokens and unreported native overhead remain estimates. Reports identify their source and confidence; a fit under these estimates is not a provider acceptance guarantee.

When exact user context and evidence fit, they retain deterministic ordering and source identity. Oversized transfers become explicitly labelled **extractive checkpoints**: selected exact user records, initial objective where it fits, recent corrections and public outcome evidence, plus a hash-addressed complete non-thinking source archive. Checkpoints disclose omitted user records and direct targeted retrieval of relevant history and original images. They do not claim every active constraint was selected, and do not require loading the whole archive into one context window. If the newest historical instruction cannot fit intact, or complete source cannot be retrieved, dispatch blocks. No model-generated semantic summary or shared cross-provider cache is created.

The full composed request is remeasured before dispatch and rebuilt smaller when necessary. Accepted queue edits during preparation trigger fresh preparation. `context.prepared` journal records and `chat.snapshot.contextTransfer` retain budget source, reserves, measurement confidence and checkpoint coverage. Delivery cursors advance only after the normal receiving turn succeeds. Native history and source conversations are not reset by preparation.

Saved model metadata may contain the configured alias, such as a provider's latest-model alias. That is not always a confirmed resolved runtime model/version. Do not treat a saved alias as proof of immutable model pinning or cross-provider equivalence. Runtime model resolution and continuity remain explicit validation gaps where the adapter cannot report authoritative evidence.

The journal, delivery cursor and operation receipt describe different stages. Recording a message does not prove that a provider executed it, and native resume does not prove that earlier context survived compaction unchanged. Handoff quality, delivery/recovery behavior and token or cache savings remain unverified until the planned permission-gated checks run.

**Ports.** 9001 link server, 9002 agent host (`FIGLINK_AGENT_PORT`), 39399 MCP.

**Security.** Loopback only, origin guard, pairing token in `agent-host/.state/` (gitignored).

**Rebuild the chat UI.** `cd chat-ui && npm install && npm run build`. The contract is in `agent-host/PROTOCOL.md`.

---

## Working with multiple files

With multiple open Figlink files, target one using `--file` and a file key or full Figma URL:

```bash
node tools/figma.js --file <fileKey> get_page_frames
node tools/figma.js --file "https://www.figma.com/design/abc123456789/..." get_local_variables
```

Without `--file`, the only connected file is used automatically. List connected files:

```bash
node tools/figma.js list_connected_files
```

---

## Writing automation scripts

For multi-command tasks, write a `temp/` script calling `sendCommand`, exported from `tools/process.js`:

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

Add capabilities to `COMMAND_TABLE` near the top of `figma-plugin/code.js`, which holds the entire command surface:

```javascript
my_new_command: async (params) => {
  const node = figma.getNodeById(params.nodeId);
  if (!node) throw new Error(`Node ${params.nodeId} not found`);
  // ... do something with the Figma Plugin API
  return { success: true };
},
```

`ping` returns the table's keys as `commands`, so clients can check which commands the installed plugin build supports. To expose the command to MCP clients, add an entry to the matching file in `figma-mcp/ops/` (see `TECHNICAL_ARCHITECTURE.md`). Add a test in `tests/` that runs it through `tests/helpers/figma-mock.js`; `npm test` from the repository folder runs everything. It also runs `.test.ts` files, so it needs Node 22.18 or newer (type stripping), even though the app itself runs on 22.13+.

Save the file. `start.js` detects the change and broadcasts a `code_changed` notification — close and re-run the plugin in Figma, and the new command is available immediately. No server restart needed.

Handlers receive plain-object `params` and must return JSON-serializable values. Thrown errors return `{ error: message, errorType: name }` to the caller.

---

## Figma REST token (comments)

Comment features call the Figma REST API with a personal access token. It lives in `figlink-codebase/.env` as `FIGMA_TOKEN=...` (git-ignored; `.env.example` is the template). A `FIGMA_TOKEN` set in your shell wins over the file. `start.js` loads it at startup and the child processes inherit it; it is never printed.

Create the token in Figma under Settings > Security > Personal access tokens with the scopes `file_comments:read`, `file_comments:write` and `file_content:read`. On first run (interactive terminal only) Figlink asks for it with hidden input, validates it against `GET /v1/me` and saves it; press Enter to skip, and Figlink still works with only the comment actions off. If the API later answers 401/403, `replaceFigmaToken(reason)` from `lib/figma-token.js` asks for a replacement (simultaneous calls share one prompt).

Caveat: an agent that is allowed to run shell commands can read `.env`. Add a deny rule for `.env` in your Claude Code or Codex settings if that matters to you.

---

## Available commands

Plugin commands, sent through `tools/figma.js` or `sendCommand`:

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

Use the Figma REST API for large-scale read-only extraction (analytics, reporting across files). Figlink serves interactive AI automation in files open in Figma Desktop, replacing manual developer/designer coordination.
