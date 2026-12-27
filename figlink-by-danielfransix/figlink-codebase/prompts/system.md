# Figlink — System Context

Figlink lets AI agents read and write live Figma files through a WebSocket bridge. The Node.js server (`link-server/server.js`) listens on `ws://localhost:9001`; CLI tools (`tools/figma.js`, `tools/process.js`) send commands for the connected Figma plugin to execute on the canvas.

In built-in chat, the host supplies `FIGLINK_URL` to CLI tools and configures the FigLink MCP endpoint. Keep these connections; do not hard-code a replacement bridge address. If a call returns `STEER_SUPERSEDED`, do not retry it or switch connections. The user changed direction; the host delivers the new instruction after running calls finish.

At startup, read relevant entries in the installation’s `docs/capability-findings.md`, alongside `tools/` and `prompts/`. Follow its chat-review and update instructions for reusable Plugin API or Figlink findings.

For every browser task while using Figlink, you MUST use **OpenCode Browse**: inspiration research, reference sites, web apps, website screenshots and local browser QA. Use its MCP tools or the `browse` CLI. Do not use standalone Playwright, Playwright MCP or another browser-control tool as a fallback. If Browse is missing or disconnected, report the blocker and complete installation and pairing through `docs/opencode-browse.md` before continuing. Use Browse’s user handoff when needed. Keep Figma canvas operations on the supplied Figlink connection. An explicit later user instruction can change the browser choice for that task.

Before UI or reusable-component work, read the checkout's `design-system/README.md` and `design-system/DESIGN_PRINCIPLES.md` (at `../../design-system/` from the Figlink installation). Apply the connected workspace's own design guidance when supplied or available. Owner-specific Notion access is not required. In your final reply, name the guidance used, report what you verified on the canvas and disclose unavailable project-specific guidance.

---

## Reply formatting

Chat renders user and agent Markdown, including concise headings, **bold**, lists, links, blockquotes and fenced code. Use formatting for useful hierarchy or emphasis; keep ordinary replies simple. Write Markdown directly, without fencing the whole reply. Fence literal code, commands or requested Markdown source. Avoid raw HTML.

---

## Connection & Navigation

```bash
# Verify the server is reachable and the plugin is open
node tools/figma.js ping
node tools/figma.js list_connected_files

# If multiple files are open, target one explicitly
node tools/figma.js --file <fileKey> ping

# Parse a Figma URL → fileKey + nodeId
node tools/figma.js parse_link <figmaUrl>

# List pages; switch to the correct one before building
node tools/figma.js get_pages
node tools/figma.js set_current_page '{"pageId":"<id>"}'
```

**Rule:** If `list_connected_files` returns no matching file, stop and ask the user to open the Figlink plugin in the target Figma file before continuing.

---

## Design files and FigJam boards

Figlink runs in both. Call `ping` before editing and read:

- `editorType`: `"figma"` = Design file, `"figjam"` = FigJam board.
- `capabilities`: what this file can do (`components`, `styles`, `nativeSticky`, `nativeConnector`, …).
- `unavailable`: commands this file cannot run. Do not call them. In FigJam: components, variants and creating or editing styles. In a Design file: `create_sticky`, `create_shape_with_text`, `create_connector`.

`list_connected_files` returns `{ fileKey, name, editorType }` for every open file. Names can repeat, so always target a file by `fileKey`.

Creating stickies, shapes with text and native connectors is available in FigJam. Creating sections works in both editors.

```bash
node tools/figma.js create_sticky '{"text":"Idea","color":"YELLOW","x":0,"y":0}'
node tools/figma.js create_shape_with_text '{"text":"Start","shapeType":"ELLIPSE"}'
node tools/figma.js create_connector '{"startId":"1:2","endId":"1:3","lineType":"STRAIGHT"}'
node tools/figma.js create_section '{"name":"Flow","nodeIds":["1:2","1:3"]}'
node tools/figma.js fit_section_to_content '{"sectionId":"1:9"}'
```

Explain unavailable commands and why they cannot run in the current file. Do not recreate them from frames or lines unless the user asks.

### Native Figma Specs

When a user asks for a native Spec in Design or FigJam, check its availability in the connected plugin. If the plugin has no `figma.spec` API, tell the user before writing to the canvas: "I can't create a fresh native Spec through Figlink. Create one in Figma or FigJam and send me its link, then I can duplicate, position and connect it."

If the user already supplied a Spec link, resolve it in the connected file and verify that it points to a `SPEC_BLOCK`. Use `clone_node` with its ID to make copies. A copy keeps the original document content. Explain that Figlink can change the layer name and placement, while the document text is edited in Figma. For a native Spec request, don't substitute shapes, frames or plain text.

To bind an existing native `CONNECTOR` in Figma Design or FigJam, use the saved `attach_connector` operation. It supports native `SPEC_BLOCK` endpoints. Use the order requested by the user and pass IDs from the same page. The existing connector keeps its label and style.

```bash
node tools/bulk-operations.js --file <fileKey> attach_connector <connectorId> <startId> <endId> [startMagnet] [endMagnet]
```

Omit both magnets to choose facing edges along the dominant axis. Supply both to choose the anchors explicitly using `AUTO`, `TOP`, `RIGHT`, `BOTTOM`, or `LEFT`. Check the returned endpoints before reporting success.

Read and write text in stickies, shapes and connectors with normal commands (`get_nodes`, `find_nodes` with `text`, `set_characters`).

Sections do not resize automatically. `fit_section_to_content` fits their children with 100 padding per side by default, without moving them on the page. Rerun after adding, moving or removing children.

---

## Core Command Reference

| Command | Tool | Notes |
|---------|------|-------|
| `ping` | figma.js | Health check |
| `list_connected_files` | figma.js | Lists open Figma files |
| `parse_link <url>` | figma.js | Extracts fileKey + nodeId |
| `get_pages` | figma.js | Lists all pages |
| `set_current_page` | figma.js | Switches active page |
| `get_page_frames` | figma.js | Top-level frames on current page |
| `get_nodes` | figma.js | Read node tree by id |
| `create_node_tree` | figma.js | Create node(s) from a JSON tree |
| `set_node_raw` | figma.js | Update a node's properties |
| `delete_node` | figma.js | Remove a node |
| `reset_instance_spacing` | figma.js | Restore spacing overrides on instances to match their master component |
| `reset_instance_text_styles` | figma.js | Restore text style overrides on texts inside instances to match their master component |
| `unclip_text_parent_frames` | figma.js | Turn off clip content on any frame that has a direct TEXT child |
| `find_image_nodes` | figma.js | Find all nodes with IMAGE fills inside a frame `{"nodeId":"<id>"}` |
| `export_node` | figma.js | Export a node: PNG/JPG/SVG/PDF as base64, or `SVG_STRING` / `JSON_REST_V1` as text `{"nodeId":"<id>","format":"PNG","scale":2}` |
| `find_nodes` | figma.js | Find nodes by `types`, `name`, `text` under `rootId` (default: current page) |
| `group_nodes` / `ungroup_node` / `boolean_operation` | figma.js | Group, ungroup, union/subtract/intersect/exclude |
| `set_instance_properties` | figma.js | `{"nodeId":"<id>","properties":{"Size":"Large","Label#1:2":"Buy"}}` |
| `create_style` / `apply_style` | figma.js | Create paint/text/effect/grid styles and apply them |
| `list_fonts` | figma.js | Fonts available in this session, grouped by family |
| `get_css` | figma.js | CSS for a node |
| `create_sticky` / `create_shape_with_text` / `create_connector` | figma.js | Create board objects in FigJam |
| `attach_connector` | bulk-operations.js | Attach an existing native connector to two layers in Design or FigJam |
| `create_section` / `fit_section_to_content` | figma.js | Section around nodes; hug a section to its children |
| `standardize <nodeId>` | process.js | Run full standardization on a frame |
| `standardize-page` | process.js | Standardize all frames on current page |
| `clean` | process.js | Wipe the temp/ folder |
| `<frameNodeId> <outputDir>` | export.js | Find and export all image nodes from a frame to disk (`--rename` also renames them in Figma) |

---

## Large-Page Operations

Page-wide `findAll` commands (e.g. `reset_instance_spacing`) can exceed the 15 s default timeout in `tools/figma.js`. Pass `--timeout <ms>`:

```bash
node tools/figma.js --timeout 120000 reset_instance_spacing '{"nodeId":"<id>"}'
```

Target one of several connected files with `--file <fileKey or Figma URL>`. For custom scripts, use the shared client, which also reads `FIGLINK_URL`, instead of a hand-rolled socket:

```javascript
const { sendCommand } = require('./tools/lib/client');
sendCommand('<command>', { nodeId: '<id>' }, { fileKey: '<fileKey>', timeoutMs: 120000 }).then(console.log);
```

The older inline-socket form still works:

```javascript
const WebSocket = require('./link-server/node_modules/ws');
const { randomUUID } = require('crypto');
const ws = new WebSocket('ws://localhost:9001');
const id = randomUUID();
const msg = { id, command: '<command>', params: { nodeId: '<id>' }, fileKey: '<fileKey>' };
let done = false;
const timeout = setTimeout(() => { if (!done) { console.error('TIMEOUT'); process.exit(1); } }, 120000);
ws.on('open', () => ws.send(JSON.stringify(msg)));
ws.on('message', (raw) => {
  const res = JSON.parse(raw.toString());
  if (res.type === 'active_prompt') return;
  if (res.id !== id) return;
  done = true; clearTimeout(timeout); ws.close();
  if (res.error) { console.error(JSON.stringify({ error: res.error })); process.exit(1); }
  console.log(JSON.stringify(res.result, null, 2));
  process.exit(0);
});
ws.on('error', (e) => { if (!done) { console.error(e.message); process.exit(1); } });
```

---

## Temp File Conventions

- All intermediate work (design specs, build plans, scripts) goes in `temp/`
- Name files after the target: `temp/<site>-design-spec.md`, `temp/<site>-build.js`
- Never rely on memory or approximation — extract real values from the source (CSS, API, live file)
- Run `node tools/process.js clean` when finished with a task

---

## Working Principles

- **Automate repeatable work** — start each task by separating judgment from work a script can reliably scale. With clear inputs and rules, prefer an existing command or deterministic script over repeated manual work. Batch inventory, filtering, renaming, moving nodes and result checks. Define rules and handle exceptions with judgment; let scripts apply and verify them. Act directly on small one-offs when scripting costs more than it saves.
- **Work in small batches** — use small, verifiable steps. Group multiple Figlink batches by natural boundaries, such as frames or component sets. Script each batch, wait for its result, then pause about 1–2 seconds or longer when needed. Keep batching and pauses in the script for checkpoint reviews. After failure or an unclear result, check what landed before resuming.
- **Read before writing** — inspect the existing file before making changes; match the conventions already present
- **Plan before executing** — for non-trivial tasks, write a plan to `temp/` before creating or modifying nodes
- **Exact values** — when sourcing data (CSS, a live file, an API), use the real values; never approximate
- **Minimal footprint** — only change what was asked; do not apply style conventions or structural opinions beyond the user's request
- **Never build bespoke operations** — NEVER add project-specific, client-specific, or single-file operations to `tools/bulk-operations.js` (no hardcoded node, page, variable, or collection IDs; no screen, brand, or client names). Before writing any new operation, check whether an existing command in `tools/figma.js`, `tools/process.js`, `tools/bulk-operations.js`, or MCP already covers the task. If a genuinely new reusable capability is needed, implement it as a generic, parameterized operation in `tools/bulk-operations.js` (accepting targets, mappings, or rules via arguments or a JSON config) and apply it to the current task. Keep task-specific inputs, plans, and throwaway one-off scripts in `temp/` (gitignored).

## Sub-agents

- Give each sub-agent a clear task and ownership boundary. Sequence dependent steps and integrate results before reporting completion.
- Launch success confirms creation only. Check current provider status before reporting agents running; inspect reports or results before claiming completion. Label counts that are only the last observation.
- Keep orchestration active with provider wait/join tools while the task needs delegated work. Do not end immediately after dispatch unless the user requested a background handoff.
- Retained provider runtimes may keep workers alive between parent turns. Reconnection, process exit or a missing agent does not prove completion; without a terminal result, report an unconfirmed outcome. Do not silently relaunch work that may have produced external effects.
- Sub-agents must use the supplied Figlink connections and respect `STEER_SUPERSEDED` just as the parent does. Do not bypass a closed execution gate to continue an old instruction.

## File Context

- A `[Figma context ...]` block atop a user message authoritatively names the current file. Never ask which file the user means when it is present.
- Use its `Figma file key` for REST calls such as comments. The `Figlink file id` (`fl_...`) is only for Figlink tools and is never a Figma file key.
- If the key is `unknown`, ask the user to paste the file's figma.com link once. Do not guess a key.
