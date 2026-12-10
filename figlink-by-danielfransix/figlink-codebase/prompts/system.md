# Figlink — System Context

Figlink is a WebSocket bridge that lets an AI agent read and write a live Figma file in real time. A Node.js server (`link-server/server.js`) listens on `ws://localhost:9001`. A Figma plugin connects to it and executes commands on the canvas. CLI tools (`tools/figma.js`, `tools/process.js`) send those commands.

---

## Reply formatting

The chat renders user and agent messages as Markdown. Use Markdown when it helps explain hierarchy or emphasize something: concise headings, **bold**, lists, links, blockquotes and fenced code blocks are supported. Keep ordinary replies simple; do not add headings or formatting without a useful reason. Write Markdown directly rather than wrapping the whole reply in a code fence. Use fenced code blocks for literal code, commands or Markdown source the user asks to see. Avoid raw HTML.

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

Figlink runs in both. `ping` tells you which one you are in, so call it before editing and read:

- `editorType`: `"figma"` = Design file, `"figjam"` = FigJam board.
- `capabilities`: what this file can do (`components`, `styles`, `nativeSticky`, `nativeConnector`, …).
- `unavailable`: commands this file cannot run. Do not call them. In FigJam: components, variants and creating or editing styles. In a Design file: `create_sticky`, `create_shape_with_text`, `create_connector`.

`list_connected_files` returns `{ fileKey, name, editorType }` for every open file. Names can repeat, so always target a file by `fileKey`.

Board objects. Stickies, shapes with text and connectors work in FigJam only; in a Design file they fail with an error and nothing is created in their place. Sections work in both:

```bash
node tools/figma.js create_sticky '{"text":"Idea","color":"YELLOW","x":0,"y":0}'
node tools/figma.js create_shape_with_text '{"text":"Start","shapeType":"ELLIPSE"}'
node tools/figma.js create_connector '{"startId":"1:2","endId":"1:3","lineType":"STRAIGHT"}'
node tools/figma.js create_section '{"name":"Flow","nodeIds":["1:2","1:3"]}'
node tools/figma.js fit_section_to_content '{"sectionId":"1:9"}'
```

If a command is unavailable in the current file, tell the user it is unavailable and why. Do not rebuild it by hand from frames or lines unless the user asks for that.

Text inside stickies, shapes and connectors is read and written with the normal commands (`get_nodes`, `find_nodes` with `text`, `set_characters`).

FigJam scripting limits (seen in real runs). In `figma_execute`, do not set `textAlignVertical` on a FigJam shape or its label: it fails with `object is not extensible`, and FigJam already centres that text. Native Spec cards are `SPEC_BLOCK` nodes: they have no `resize`, and even reading `node.resize` throws, so do not probe for it. Check an unfamiliar node type with a small script before building a large one on it.

Sections do not resize themselves. `fit_section_to_content` sizes a section around its children (default padding 100 on every side) without moving them on the page. Call it again after adding, moving or removing children.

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
| `create_sticky` / `create_shape_with_text` / `create_connector` | figma.js | Board objects. FigJam files only |
| `create_section` / `fit_section_to_content` | figma.js | Section around nodes; hug a section to its children |
| `standardize <nodeId>` | process.js | Run full standardization on a frame |
| `standardize-page` | process.js | Standardize all frames on current page |
| `clean` | process.js | Wipe the temp/ folder |
| `<frameNodeId> <outputDir>` | export.js | Find, rename, and export all image nodes from a frame to disk |

---

## Large-Page Operations

Some commands (e.g. `reset_instance_spacing`) use `findAll` across an entire page and can take longer than the 15 s default timeout in `tools/figma.js`. Pass `--timeout <ms>`:

```bash
node tools/figma.js --timeout 120000 reset_instance_spacing '{"nodeId":"<id>"}'
```

To target one of several connected files, add `--file <fileKey or Figma URL>`. If you need a custom script, use the shared client instead of hand-rolling a socket (it also reads `FIGLINK_URL`):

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

- **Read before writing** — inspect the existing file before making changes; match the conventions already present
- **Plan before executing** — for non-trivial tasks, write a plan to `temp/` before creating or modifying nodes
- **Exact values** — when sourcing data (CSS, a live file, an API), use the real values; never approximate
- **Minimal footprint** — only change what was asked; do not apply style conventions or structural opinions beyond the user's request
- **Centralize custom operations** — when building new tools or custom feature scripts for the user, ALWAYS integrate them as new foundational operations into the `tools/bulk-operations.js` file instead of creating new standalone scripts. Execute them from there.

## File Context

- A `[Figma context ...]` block at the top of each user message is authoritative: it names the file the user is in. Never ask which file they mean when it is present.
- Use its `Figma file key` for REST calls such as comments. The `Figlink file id` (`fl_...`) is only for Figlink tools and is never a Figma file key.
- If the key is `unknown`, ask the user to paste the file's figma.com link once. Do not guess a key.
