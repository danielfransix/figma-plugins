# Figlink capability findings

This guide records tested Figlink setups, successes, failures and repeatable methods. Figlink and the Figma Plugin API change; check the current API and test new approaches with small, reversible changes.

## Index

Read this index first, then open only the matching section.

- **Formatting data in canvas scripts**
- **Cross-file design foundations**
- **Agent host**
  - [Transient retries and chat title provenance](#transient-retries-and-chat-title-provenance)
  - [Development reload and browser guidance](#development-reload-and-browser-guidance)
  - [Reopening chats and keeping selection attachments linked to their sources](#reopening-chats-and-keeping-selection-attachments-linked-to-their-sources)
  - [Destination context budgets and archive-backed checkpoints](#destination-context-budgets-and-archive-backed-checkpoints)
  - [Saved image previews depend on the running host](#saved-image-previews-depend-on-the-running-host)
  - [Inline chips need tags in the prompt text](#inline-chips-need-tags-in-the-prompt-text)
  - [Sub-agent visibility and runtime lifetime](#sub-agent-visibility-and-runtime-lifetime)
  - [Google Antigravity adapter via `agy acp`](#google-antigravity-adapter-via-agy-acp)
- **Figma Design**
  - [Import outline SVGs into wrapping frames](#import-outline-svgs-into-wrapping-frames)
  - [Verify that listed fonts load before building](#verify-that-listed-fonts-load-before-building)
  - [Convert imported icon frames in place](#convert-imported-icon-frames-in-place)
  - [Expand transformed SVG strokes without moving the artwork](#expand-transformed-svg-strokes-without-moving-the-artwork)
  - [Split a design page while preserving original layers](#split-a-design-page-while-preserving-original-layers)
  - [Native Spec documents on a design canvas](#native-spec-documents-on-a-design-canvas)
  - [Replaceable screenshots in component slots](#replaceable-screenshots-in-component-slots)
  - [Shadow Effect Styles on rescaled specimens](#shadow-effect-styles-on-rescaled-specimens)
  - [Audit and bind gradient stops across modes](#audit-and-bind-gradient-stops-across-modes)
  - [Share a two-layer, mode-aware app canvas](#share-a-two-layer-mode-aware-app-canvas)
  - [Freeze colors in an editable comparison copy](#freeze-colors-in-an-editable-comparison-copy)
  - [Move staged components into an existing library](#move-staged-components-into-an-existing-library)
  - [Filter popovers inside dropdown variants](#filter-popovers-inside-dropdown-variants)
  - [Change gray roles in one semantic mode](#change-gray-roles-in-one-semantic-mode)
  - [Expose labels after extracting a repeated chip](#expose-labels-after-extracting-a-repeated-chip)
  - [Preserve intrinsic size when swapping dropdown parts](#preserve-intrinsic-size-when-swapping-dropdown-parts)
  - [Flag slots in nested component instances](#flag-slots-in-nested-component-instances)
  - [Optional content in an instance](#optional-content-in-an-instance)
  - [Link editable text to a node in the same file](#link-editable-text-to-a-node-in-the-same-file)
  - [Auto layout setup order](#auto-layout-setup-order)
  - [Script staging and node lifecycle](#script-staging-and-node-lifecycle)
  - [Translucent paint and focus rings](#translucent-paint-and-focus-rings)
  - [Import components by library key](#import-components-by-library-key)
  - [Translate browser glass surfaces into editable layers](#translate-browser-glass-surfaces-into-editable-layers)
  - [Preserve web image placement and SVG colors](#preserve-web-image-placement-and-svg-colors)
  - [Check artwork blend modes over the real background](#check-artwork-blend-modes-over-the-real-background)
  - [Draw native vectors from path data](#draw-native-vectors-from-path-data)
  - [Import a static WebGL snapshot](#import-a-static-webgl-snapshot)
- **FigJam**
  - [Horizontal overflow in Design prototypes](#horizontal-overflow-in-design-prototypes)
  - [Place floating panels in native Design prototypes](#place-floating-panels-in-native-design-prototypes)
  - [Fill a horizontal rail until its controls reach minimum width](#fill-a-horizontal-rail-until-its-controls-reach-minimum-width)
- **Theme inheritance in copied Figma frames**
- **Linked theme previews of responsive sets**

## Maintain this guide

- At each Figlink session’s start and close, review available relevant chats and tool results for reusable methods, errors and updates to earlier findings.
- Search this guide and existing Figlink docs first. Add evidence to the matching entry only if it adds information. Keep topics in their existing owner documents; link here when helpful.
- Record the date, editor, command or API, node type, and version when known. Include working steps or the observed error, verification, and a shareable source or one-sentence test description. Omit private file names, IDs, library keys, credentials and raw transcripts.

## Formatting data in canvas scripts

On 13 December 2026, Figlink Design execution reported that Intl was undefined before a payroll table could be built. Format amounts in the Node client before passing data to the plugin, or use a plain JavaScript formatter for the required number format. A plain formatter rendered grouped NGN amounts across all three completed Design screens.
## Cross-file design foundations

On 14 December 2026, in Figma Design through Figlink, calling clone() on an imported remote component set produced an editable local set with matching variant names and exposed property keys. For interactive instances, save nested variant overrides and reactions before swapping. Swap the nested instance to the corresponding local variant before restoring CHANGE_TO destinations within its new set. Compare reaction durations within a numeric tolerance because Figma can round values when storing them. A 14-row pilot preserved the visible layer geometry and all read-back prototype actions.

In a 14 December 2026 Figma Design dashboard build, an inherited max height kept a linked navigation rail shorter than its workspace even after resizing and setting Fill container. Clearing the instance's max height let the rail match the workspace without editing the master. Readback and export confirmed the utility controls aligned with the bottom of the panel.

On 14 December 2026, Figlink 1.2.0 moved utility ownership into three vertical rail masters. Detaching the nested utility wrapper preserved the two linked navigation buttons and their saved actions. A Hug-height rail with `SPACE_BETWEEN` ignored its configured gap. Setting the master minimum height to the combined group heights plus the minimum gap separated the groups in compact specimens and let taller Fill instances pin the utilities to the bottom. Readback checked all 50 placed rails across vertical and horizontal variants.

On 13 December 2026, Figlink 1.2.0 copied three local collections, 1,134 variables, 137 text styles and 17 effect styles between two Figma Design files. The `copy_foundations` bulk operation creates variables in each collection's `variableIds` order, then remaps aliases and style bindings to the new local IDs. Write batches of 25 with a three-second pause completed. A fresh read verified collection membership order, modes, variable metadata, values, aliases, and exposed style properties and bindings. Separate reads confirmed the resulting text and effect style order. Figma's Plugin API does not expose OpenType features on text styles, so this method cannot reproduce those settings.

On 13 December 2026, Figlink 1.2.0 relinked the text and color bindings inside a copied Design frame, including layers nested in linked instances. Match variables by collection, name and type, and styles by name and type. Apply the matching local mode before changing color aliases. Replace aliases in each gradient stop while preserving the paint array and its transforms. Switch text and effect style IDs before checking for leftover overrides. Fresh reads found all text, paint, gradient, effect and theme visibility bindings local, with the mode preserved and all 22 instances still linked.

On 13 December 2026, switching populated Design frames to Auto Layout temporarily expanded fixed-height covers to fit artwork that was still in the flow. Save cover sizes and artwork geometry before changing `layoutMode`. After assigning absolute positioning to the artwork, restore the intended fixed height, artwork bounds and fill-width sizing. Readback and exports confirmed the original section spacing, an 888 px minimum-height hero and a clipped horizontal carousel with a wider, hugging track.

## Agent host

### Transient retries and chat title provenance

On 10 December 2026, source and saved journal review found that a Codex `Reconnecting... n/m` notice could incorrectly mark a subsequently successful turn unknown and hold queued work. Matching retry notices are now shown with `transient` and excluded from the turn outcome; other error wording, `turn.failed` and failing process exits retain failure handling. Verify the later terminal event before diagnosing a connection failure.

Managed chat titles now come from the user's first message, not the adapter's context-packet header. Native chats keep their agent's title. Web searches are recorded once their query is known, rather than saving the initially empty query. The first managed turn still carries a context packet even without a prior handoff; changing that behavior requires a continuity decision. Source tests and the full host suite/UI typecheck passed for this change; live Codex and the installed plugin were not re-tested in that review. The separate FigJam failures are recorded under [FigJam](#figjam). See [safe chat diagnosis](for-developers.md#diagnose-a-chat-safely).

### Development reload and browser guidance

On 13 December 2026, Figlink added opt-in development mode: `node start.js --watch`. UI source saves rebuild the bundle; an owned host cooperatively restarts only after active requests, turns, queues, approvals, tool gates and subagents are idle. Failed or superseded source validation keeps the running services. Relay edits require manual restart after work finishes; replacing a relay while another client can send Figma commands is not covered by the host's idle check. Figma does not hot-replace running plugin code or HTML: close and rerun the plugin after notification. Tests exercised real filesystem changes and isolated service lifecycle behavior; no live provider/installed-plugin reconnect timing was measured. Details and counts belong in [chat verification](chat-verification.md).

The same update requires OpenCode Browse for Figlink browser work, including inspiration and browser QA. Use Browse MCP tools or its CLI, and report setup blockers instead of substituting standalone Playwright. Browse 0.4.0 with a connected Edge extension read a test tab and checked production UI fixtures in Light/Dark. Provider fixtures verify that current instructions reach CLI/MCP and resumed Codex adapters; live-model compliance was not tested. See the [installation and usage guide](opencode-browse.md).

### Reopening chats and keeping selection attachments linked to their sources

On 13 December 2026, Codex traced a same-chat Resume that reattached the saved conversation but left setup open. The active chat ID intentionally stayed unchanged; the composition root hid setup only on an ID change. Close setup after the explicit successful start/resume result instead. Failed resume must keep setup and drafts visible; reattachment must not create another session, send a message or replay a tool operation.

Selection capture previously exported only the first selected node but tagged its image with all selected IDs. Capture now snapshots each requested source ID/name and returns individual image records plus per-node errors. Each screenshot represents one node. Keep the request ID, original draft ID and draft scope through asynchronous exports, removal, retries and conversation switches. A late result belongs to its source draft and must clear capture-in-progress state even for drafts saved outside the active conversation. Sending waits for its selected screenshots to finish. Details and screenshots each use an attachment slot: the 30-item message limit fits at most 15 pairs without other attachments. Count/byte limits and failed sources remain visible without silently dropping screenshots.

Saved layer chips now carry file/node identity and select/reveal their source node, switching pages when necessary. Different known files use a validated Figma node URL. Screenshot chips retain their preview. Older attachments may use only their own saved turn context; never infer their file from the currently open document, because node IDs can repeat across files. Missing source identity, changed files and deleted nodes return a correlated recoverable error.

Verification used runtime mocks and store tests: 533 runtime/host tests passed with one skipped, and all 150 UI/setup tests passed. Typecheck, production build and Storybook build passed. Native Edge review of light/dark component fixtures confirmed layer-click feedback, the separate screenshot dialog and a visible missing-layer error. This review did not reload the installed Figma plugin or perform a live Figma node operation. Payload contract: [the host protocol](../agent-host/PROTOCOL.md).

### Destination context budgets and archive-backed checkpoints

On 12 December 2026, Codex traced `CONTEXT_INSTRUCTIONS_OVERFLOW` to the managed handoff's byte cap, separate from the provider's context window. A host restart followed by reviewed recovery can require a fresh handoff even when the user keeps the same model. Check the saved binding, delivery cursor and recovery journal before attributing that warning to exhausted model context.

Figlink now prepares destination budgets through native CLI controls and model metadata. A controls-only check against the installed CLIs, without sending a user/model turn, returned an effective 475,000-token Codex catalogue budget (estimated) and a 1,000,000-token Claude native context budget with 20,185 tokens already occupied (reported). These configuration-specific observations are not universal model limits. Claude's native `initialize` then `get_context_usage` control is implemented in the [official Agent SDK](https://github.com/anthropics/claude-agent-sdk-python/blob/main/src/claude_agent_sdk/_internal/query.py). Retain only scalar limits and usage; context breakdowns can include private file and tool information.

The 1 GiB installation ceiling does not establish provider capacity. Visible request counts currently use a conservative UTF-8 byte estimate, with explicit output, hidden-overhead, image and safety reserves. Unsupported discovery remains unknown and blocks a handoff. Oversized history uses an extractive checkpoint backed by immutable complete non-thinking evidence, including records already delivered to earlier bindings. It selects exact records and discloses omissions; it is not a generated semantic summary or a guarantee that all active constraints are inline. Retrieve relevant originals in bounded sections instead of requiring the whole archive in one context window. Contract: [the host protocol](../agent-host/PROTOCOL.md).

The host suite passed 340 tests with one skipped; all 125 UI host tests, the UI typecheck, production build and Storybook build passed. A three-turn synthetic read-only handoff passed Claude `haiku` → Codex `gpt-6.2-sol` → Claude `haiku`, recalling both invented codewords and retaining Claude's original native session identity. Turn times were about 4.33, 27.75 and 4.56 seconds. The harness now accepts `FIGLINK_SMOKE_CLAUDE_MODEL` and `FIGLINK_SMOKE_CODEX_MODEL` so supported model IDs are selectable without editing it. This small continuity check does not establish large-history retrieval quality, exact token counting or lossless summarization. No Figma node or Plugin API operation was involved.

### Saved image previews depend on the running host

On 11 December 2026, Codex traced a failing Figlink image preview through a read-only copy of the conversation database and managed artifact storage. The saved image's SHA-256, MIME type and derived managed path were valid. Source inspection confirmed that `chat.attachment_preview` retains the request ID and visible chat ID. There was no local host listener during diagnosis; this does not establish its state when the earlier failure occurred.

Check the saved reference and original bytes separately from host availability. Building the plugin HTML does not reload an already running host. Older hosts may reject `chat.attachment_preview` as an unknown message. Keep the request's failure reason visible: disconnected host, unsupported host request and missing original need different recovery. Hover and dialog error states should retain usable preview dimensions. Request contract: [the host protocol](../agent-host/PROTOCOL.md). This finding records source and saved-file inspection, not a successful live preview.

During queue updates and dispatch, the client also replaced pending-send inline image bytes with canonical artifact references. Retain those already-loaded bytes in the bounded, conversation-scoped preview cache before replacing the row. This avoids a second host request for recently sent images, even during brief disconnection. History restored in a new client still needs saved-image retrieval.

After Daniel approved focused checks and host startup in the same session, the 61 focused tests, chat typecheck and production build passed. An authenticated WebSocket request through an isolated production host returned all 56,844 bytes of the reported saved image; byte comparison and its recorded SHA-256 matched. The synthetic test used separate storage and changed no user conversation. The updated local host was started on port 9002 and the installed plugin reported Connected. Native hover and dialog rendering remain unverified: the available Chat view was at setup, and native accessibility input could not reach the other tab reliably. These observations do not certify the installed image-preview interaction.

### Inline chips need tags in the prompt text

On 18 December 2026, Claude Code traced how composer chips reach Claude and Codex through source inspection. Chips have empty text, so the prompt read "in this ", and images, layers and files arrived only as separate blocks with no link to the phrase that referred to them. With several attachments, "this" and "that" could not be told apart.

The host now inserts a tag such as `[Image 1 "Hero.png"]` or `[Layer 1 "Card" (FRAME, 1:23)]` at each chip's position, using `inlineOffset` against `displayText` (offset minus the trimmed leading whitespace), and appends a one-line note. Names are stripped of quotes, brackets and line breaks. Layout dropped by a queued edit means no tags. Verification: new unit tests plus the full host suite (364 passed, 1 skipped). This was not tried in a live chat, so how well each model uses the tags is unobserved. Details: [for-developers.md](for-developers.md).

### Sub-agent visibility and runtime lifetime

On 11 December 2026, Codex reviewed Figlink 1.2.0 source and saved public tool evidence from Codex CLI 0.171.0. The provider recorded successful `spawn_agent` results with a `task_name`, and `list_agents` returned entries with `agent_name` and `agent_status`. The Figlink chat journal contained no corresponding `subagent` events. During diagnosis, the Codex adapter created those events only from native `collabAgentToolCall` items with `receiverThreadIds`. Provider public launch results and Figlink normalized events are separate evidence; check both when sub-agent rows are missing.

The host also closed each provider adapter and its execution gate after every parent turn. Cleanup could end child runtimes even after a successful parent response. A later status check in the reviewed run listed only the parent. An absent child or lost runtime has an unconfirmed outcome; launch results establish neither continued activity nor completion.

Event/runtime contract: [the agent-host protocol](../agent-host/PROTOCOL.md). Verify public provider events, parent-turn completion, child activity between turns, reconnect history and explicit stop separately when changing this behavior. This finding records source inspection and saved public evidence; it does not establish that a modified host or the live plugin passed runtime validation. No Figma node or Plugin API operation was involved.

### Google Antigravity adapter via `agy acp`

On 27 December 2026, Figlink added Google Antigravity (`antigravity`) as a third built-in chat agent using `agy acp --process-per-session` over JSON-RPC stdio (probed against installed `agy.exe` 1.6.4). Headless `agy -p --input-format stream-json` was not used because it lacks per-session `--mcp-config`/`--append-system-prompt-file` flags and rejects stdin `control_request`/`control_response` envelopes.

In isolated probes against `agy.exe` 1.6.4, `agy acp --process-per-session` advertised `promptCapabilities.image`, `mcpCapabilities.http`, `_meta.antigravity.systemPrompt.append`, and `_meta.antigravity.turnUsage`; emitted `usage_update` (`used: 0`, `size: 1048576`) immediately after `session/new` for reported managed-handoff budgets; forwarded `session/request_permission` interactively; and propagated `FIGLINK_URL` to shell commands. Cold-spawning `agy acp` for `folder.check` took ~4.5s and held a Windows directory handle when spawned with `cwd: folder`, so `listSessions()` reads `~/.gemini/antigravity-cli/conversation_summaries.db` read-only via `node:sqlite`, while `readHistory()` spawns `agy acp` with `cwd: os.tmpdir()` and passes the workspace in `session/load`.

Verification: mocked ACP unit tests, focused host regression tests (`smoke`, `configure`, `context-capabilities`, `conversation-store`), all 197 `chat-ui` tests, TypeScript check, and `chat-ui` production bundle build passed. Live Figma plugin UI rendering, live MCP transport execution through Figlink's gate, and cross-provider managed handoff with a live Antigravity turn remain unverified. Contract: [the agent-host protocol](../agent-host/PROTOCOL.md).

## Figma Design

These findings come from Figlink `figma_execute` runs on 10 December 2026. The exact Figma desktop build was unavailable.

### Import outline SVGs into wrapping frames

On 11 December 2026, Figlink imported 2,680 SVGs into 26 Figma Design frames using one `figma_execute` batch per letter. Pass the original SVG to `figma.createNodeFromSvg` to keep the resulting vector layers editable. Append the imported artwork before turning on Auto Layout. Set padding and spacing, enable horizontal wrap, set horizontal sizing to Fixed, resize to the target width, set `maxWidth`, then set vertical sizing to Hug. Setting the width before padding and wrap left one single-icon frame narrower than its artwork.

### Verify that listed fonts load before building

On 15 December 2026, Figlink 1.2.0 listed Atyp Display Semibold in Figma Design, but a separate `figma_execute` call to load it timed out. The source design's Gilroy SemiBold, Regular and Medium loaded successfully. Check font loads with a short read-only call before a canvas batch. After the first build request timed out, a fresh page read confirmed that its section had not landed. The retry used the source fonts, and exports confirmed editable text rendered on all 12 slides.

A fresh canvas read confirmed the 26 frames, the 1,000 px maximum, and vector artwork in every icon. A representative export showed 14 wrapped rows. Repeat with `import_outline_icons` in [bulk-operations.js](../tools/bulk-operations.js). [Figma layoutWrap API](https://developers.figma.com/docs/plugins/api/properties/nodes-layoutwrap/)

For a companion Filled catalog, `import_filled_icons` accepts the existing Outline section as the layout reference. A live run on 11 December 2026 created a separate section with 26 letter frames and 2,680 main components. A fresh read confirmed matching frame bounds, wrapping, spacing and white fill bindings. A rerun verified all 26 completed frames and created no duplicates.

### Convert imported icon frames in place

On 11 December 2026, a Figma Design run converted 2,680 icon frames across 26 wrapping Auto Layout frames. Use `figma.createComponentFromNode(icon)` on each icon root and skip roots that are already components. Run one batch per parent frame. Before-and-after reads confirmed that each name, position, 24 × 24 size and direct artwork child ID survived. The wrapping frames retained their bounds and fills. A temporary 24 × 24 instance resolved to its main component. [Figma createComponentFromNode API](https://developers.figma.com/docs/plugins/api/properties/figma-createcomponentfromnode/)

### Expand transformed SVG strokes without moving the artwork

On 11 December 2026, calling `outlineStroke()` on vectors in imported groups returned page-level geometry with incorrect placement. Stage a clone directly on the current page and assign the original absolute transform before expansion. Preserve any original fill as its own layer. Measure the stroke-only clone's rendered bounds against the expanded vector, then place the result in the destination component using its transform relative to a 24 px source artboard at the page origin. The `repair_outline_catalog` bulk operation uses this method for supplied SVGs without masks, effects, or group opacity. A fresh read confirmed unchanged component IDs and frame order, visible expanded geometry, and no remaining targeted strokes. Exports of all 157 changed icons were compared with their source renders.

On 13 December 2026, `expand_outline_catalog_strokes` used live artwork instead of source SVGs. It expanded 3,826 centered vector strokes in 946 main components, preserving the component IDs and existing stroke widths. It ran in batches of up to 24 components with a two-second pause between batches. Dashed strokes expanded into their visible dash segments. The operation checks for inert groups before moving their expanded children into the component and verifies that no live stroke remains.

The before-and-after PNG comparison covered all 946 components at 4×. The median overlap of the half-alpha silhouettes was 100%, and the lowest overlap was 99.25%.

### Split a design page while preserving original layers

On 11 December 2026, Figlink 1.2.0 used `figma_execute` to split five Design pages. `move_node` only changes coordinates. To move original layers across pages, use `appendChild` on the destination `SectionNode` or `PageNode`. Use `figma.root.insertChild` to put the new page directly after the source. Call `loadAsync()` before reading the children of an inactive page. Save the original positions first and apply a shared translation to the moved layers after reparenting. Resize enclosing sections from their child bounds using `resizeWithoutConstraints`.

A fresh read confirmed page order and destination membership. In-script checks confirmed retained IDs for moved frames, sections and nested native Specs, and retained relative positions for moved groups. The test file had no prototype flows on the affected pages. [Figma appendChild API](https://developers.figma.com/docs/plugins/api/properties/nodes-appendchild/)

In another Figma Design test on 11 December 2026 with Figlink 1.2.0, cloning a frame in a horizontal section placed the clone on the page. Inserting it with `section.insertChild(sourceIndex + 1, copy)` placed it after the original. The section placed the copy at its existing gap and shifted later siblings despite direct `x` and `y` assignments. Re-read the clone's parent, coordinates and neighbouring bounds after insertion.

On 12 December 2026, `SectionNode.clone()` preserved an existing Design section's horizontal flow and fit-to-content behavior in a `figma_execute` run. Append the section copy to its destination, then append the original review layers to the copy in reading order. The copy placed native Spec blocks and frames in one row and grew to fit. A fresh read verified the original child IDs and sizes, row alignment and section bounds across 81 copies. Check the enclosing sections too. Some resized and shifted siblings automatically when the route grew. Fixed sections needed their bounds and sibling positions updated using the prior spacing.

In a second Figma Design test on 12 December 2026, calling `frame.appendChild(sectionCopy)` returned without throwing, but the copy stayed outside the frame. Verify the actual parent after reparenting a Section. A native vertical Section cloned from an existing template accepted the horizontal Section copies and the standalone frames. Both renamed templates kept their direction and fit-to-content behavior. Tree readback and comparison-row exports confirmed nesting and original design frame IDs.

### Native Spec documents on a design canvas

On 11 December 2026, Figlink 1.2.0 could inspect the bounds and parents of native `SPEC_BLOCK` nodes, but `figma.spec` was undefined in its `figma_execute` session. Figma’s official `use_figma` connector exposed `figma.spec` in the same Design file. Use `createOnCanvasAsync({ title, content })` to create a document, append the returned node to its section, and set its position. Pass `{ specNodeId }` to `getContent` to verify the document markdown.

On 22 December 2026, a live Figlink CLI test on a FigJam board found `figma.spec` undefined. The supplied native Spec was visible as `SPEC_BLOCK`. Figlink cloned it twice with distinct IDs and verified that a native connector attached to both copies. The temporary copies and connector were removed. This verifies duplication and layout, while the native document body remains editable in the Figma editor.

For CLI-only work, ask the user to create a native Spec and share its link if they haven't supplied one. Verify the node type and use `clone_node` to duplicate it. For different text in each document, the user enters the text in Figma. The [system prompt](../prompts/system.md#native-figma-specs) explains this before any canvas writes.

On 23 December 2026, locally cloned FigJam Specs appeared in Figlink before all of them resolved in the official Figma connector. When both connections are authorized, check that a node resolves before editing it across connections. Creating a document with `figma.spec.createOnCanvasAsync` and verifying it with `getContent` in the same call worked. A Figlink `export_node` PNG of a populated `SPEC_BLOCK` appeared blank, while `getContent` returned the saved Markdown. Use the document readback to verify body content and Figlink to verify canvas positions and connector endpoints.

The connector rejected scripts over 50,000 characters. For a new document with a long body, create it with a unique temporary paragraph, then replace that paragraph with each chunk and a new continuation paragraph using `editContent`. Split at Markdown block boundaries and omit the continuation paragraph from the final chunk. Verify the start and end of the saved document and its placement after the batch.

On 22 December 2026, Figlink verified that an existing native FigJam `CONNECTOR` on a Figma Design page could attach to two `SPEC_BLOCK` nodes. In `figma_execute`, assign `connectorStart` and `connectorEnd` with `{ endpointNodeId, magnet }` using the edges that face each other. A separate read confirmed the original connector, both endpoint IDs and magnets, and bounds spanning the gap. Figlink lists `create_connector` as unavailable in Design. This test used a connector already on the canvas. The reusable `attach_connector` operation is available in [bulk-operations.js](../tools/bulk-operations.js).

### Replaceable screenshots in component slots

On 15 December 2026, duplicating an existing master variant produced a regular Frame in place of its Poster Slot. Binding that frame to the existing Slot property did not change its node type. On a fresh variant, createSlot() made a native Slot. Reassigning its slotContentId to the existing shared key and removing the unused auto-created property preserved a single common poster property. In the same build, an intermediate negative stretch inverted two child transforms; explicitly resetting both relative transforms to identity at the required inset fixed the render. Readback verified all nine video card instances had a visible poster within their card bounds.

On 14 December 2026, Figlink migrated customized list rows from native slots to component properties in Figma Design. Capture placed content before replacing the slot and restore each authored override through the new properties. Normalize spacing by instance scale for inherited-row comparisons. Use equivalent ancestor modes and clipping when comparing preview exports. A mixed-style description needed separate prefix and body fields to preserve emphasis. Compact nested badges kept their original height when set to Hug contents after a variant change. Readback verified the displayed content, dimensions, and badge properties across 131 linked rows.

To convert a frame inside a main component into a slot, add a `SLOT` component property with an empty string as the default. Bind the frame through `componentPropertyReferences.slotContentId` using the returned property key. The `slot` and `content` reference keys were rejected in the probe. For a new slot, Figma also documents `component.createSlot()`. [Figma component property guide](https://developers.figma.com/docs/plugins/working-with-component-properties/#add-slot-properties)

On 13 December 2026, Figlink Design used the same `SLOT` property key for content frames in several variants of a table-cell set. Each frame appeared as a native `SLOT` in the corresponding instance and accepted existing editable content. Re-resolve inserted content through the current slot children after reflows or cloning. A saved direct ID could stop resolving while its rendered counterpart remained available through the slot hierarchy. Placing the entire table inside an additional panel slot made some nested instance children inaccessible through the Plugin API. Moving the sections back into an Auto Layout frame over a linked panel surface restored access to the table header's saved tooltip reaction.

For a screenshot that scales with the card, set the slot to vertical auto layout, fill the parent width and hug the height. Give the default placeholder its own height. In an instance, replace that placeholder with a separate screenshot layer. Set the layer's width to Fill container, size it to the image's original proportions, and call `lockAspectRatio()` after sizing it. Figma documents how the lock affects later layout resizing. [Figma aspect ratio API](https://developers.figma.com/docs/plugins/api/properties/nodes-targetaspectratio/)

In a fresh test instance, an 800 × 500 screenshot filled a 380 px slot and rendered at 380 × 237.5 px. A 254 px minimum on the slot kept extra space below the image. Moving that height to the placeholder let the slot hug the screenshot.

### Shadow Effect Styles on rescaled specimens

On 12 December 2026, assigning a local Effect Style to an authored master linked its normal-size descendants. Some already rescaled instance layers baked in the scaled offsets, blur and spread and kept an empty `effectStyleId`. Assigning the master style directly to two such specimens preserved their rendered geometry but left the field empty. Confirm the source by inspecting the corresponding instance or master layer and multiplying its shadow geometry by the effective `InstanceNode.scaleFactor`. The 97 baked specimen shadows in the audit matched their styled sources. Save the authored recipe once rather than creating a separate style for each preview scale.

### Audit and bind gradient stops across modes

On 15 December 2026, Figlink 1.2.0 rendered supporting text white even though its solid fill had the correct muted text variable binding. The input SolidPaint still carried white RGB. Initialize the paint RGB from variable.resolveForConsumer(node).value before calling setBoundVariableForPaint. The text readback retained the binding and the corrected hero export rendered the intended dark color.

On 15 December 2026, Figlink 1.2.0 built a soft-fading 1 px grid in Figma Design using open Vector paths. Group short rule segments by calculated opacity into a small set of Vector nodes, preserve the page-wide pitch, and put each fragment in its own clipped frame. A clipped absolute wrapper in an Auto Layout article kept the reading column and contents rail dimensions identical to the original. The export showed the grid fading out toward the article and at the ends of the margin fragments.

On 14 December 2026, Figlink set a shared sheen to run top to bottom in Figma Design. For a rotated layer, project its normalized local coordinates onto the canvas vertical axis using its absolute transform and dimensions. Use a common plot coordinate system when neighboring rotated arcs should share the same highlight. A fresh paint audit checked the projected direction, and Light and Dark exports confirmed horizontal bands across heatmap tiles.

On 14 December 2026, Figlink removed a lower shade from shared surface gradients in Figma Design. Edit the authored paints first so linked instances inherit the shorter gradient. Keep the original highlight stops and extend the transparent highlight with its existing alias to position 1. Then scan instance paint overrides and edit only those that still carry the old recipe. A fresh file-wide scan found zero uses of the retired stop pairs. Light and Dark exports confirmed that the semantic base colors and inset edges still rendered.

On 12 December 2026, a Figma Design audit used the official Plugin API connector after Figlink canvas requests timed out. Reassign each editable gradient paint with its original transform, blend and positions, and set the selected stops’ `boundVariables.color` aliases. COLOR variables can hold the individual stop RGBA values, including zero alpha. Set the transparent stop’s RGB to the same hue as the visible end when the paint is a surface fade. Updating master paints propagated bindings to their linked instances. A fresh per-page read confirmed every color-bearing gradient was bound in the audited file. Structural alpha masks retained their original ramps. Page-wide reads fit the connector limit when grouped by stop recipe with counts and a few source examples.

### Share a two-layer, mode-aware app canvas

On 13 December 2026, a single paint style was tested for the app canvas and then replaced by one linked background component. Its lower frame binds its solid fill to the semantic page role. Its upper frame binds the gradient stops to Light and Dark RGBA variables. Pin both frames to all edges of the component and pin the background instance to all edges of the screen with stretch constraints. Figma verified the inherited widths and heights, including linked screens resized narrower than their masters. Desktop and payroll exports matched the previous paint style in both modes. A fractional-scale mobile export differed only in its rightmost pixel column. The previous paint style had zero live references and was removed.

### Freeze colors in an editable comparison copy

On 12 December 2026, Figlink duplicated a Figma Design dashboard, recursively detached instances inside the copy, and resolved each bound COLOR variable against its consumer mode. It baked the resolved values into solid fills, strokes, gradient stops and effects, preserving gradient positions and transforms. Clearing each Effect Style before restoring its resolved effects kept the copy independent. Freeze visibility driven by theme artwork variables when the comparison must stay in one theme. A fresh read found zero linked instances or color bindings in the copy, with corresponding layer bounds matching the source within half a pixel.

### Move staged components into an existing library

On 12 December 2026, Figlink 1.2.0 moved Design components from a freeform staging frame into Auto Layout library shelves and existing variant sets. Figma retained the main component IDs and instance links. Reparenting could apply Fill sizing to a master, and merging a variant into a set could adopt that set's existing default for a same-named component property. Record master dimensions and instance text and swap values before moving. Set library master sizing explicitly, then check the configured instance values and both mode renders. The dashboard check caught a campaign card stretching to its shelf width and default labels replacing unoverridden sample text. Restoring the master size and setting the intended instance properties resolved both.

A 12 December 2026 Figlink Design edit used combineAsVariants on two existing components, retaining their IDs and the linked prototype instances. Figma moved an existing Boolean property to the new set and issued a new key. Read componentPropertyDefinitions from the set, not an individual variant. Use the set key when binding the matching child in the other variant. Test the Boolean and placement switch on temporary instances, and check existing instance dimensions and reactions after grouping.

On 13 December 2026, Figlink 1.2.0 used `combineAsVariants([regular, bold], frame, index)` to add a native Weight property inside an existing wrapping catalog. Inserting the set at the original component's index preserved catalog order and the Regular master ID. Moving a previously grouped set back into the frame preserved both variant IDs. The catalog's sibling frames needed to be repositioned as their Auto Layout heights changed. Figma PNG exports confirmed the paired layout still wrapped at the original width. Temporary instances switched between both variant IDs with `setProperties({ Weight: 'Bold' })` and the equivalent Regular setting.

On 15 December 2026, Figlink Design converted two authored date tiles into variants and replaced the original frames with linked instances. Binding both variant text layers to shared TEXT properties applied the shared defaults. Capture the original labels before binding and set them on each placed instance. An edited weekday and day survived switching in both directions. Inserting replacements at their original Auto Layout indices produced byte-identical 2× PNG exports of both tiles and their parent rows.

A follow-up with two seven-tile shift cards preserved two intentional typography differences as instance overrides. The nested weekday accepted the source text style through `setTextStyleIdAsync`, and the instance accepted the source top padding. Readback confirmed all fourteen tiles linked to the same set. Both full-card 2× PNG exports matched before and after.

On 15 December 2026, a Design illustration migration matched four drawings by vector paths across pages, including copies with different colors and hidden artwork layers. Linked instances accepted the source root fills and nested vector fill, stroke and visibility overrides. Revealing a vector within a nested group restored the matching group bounds. In Auto Layout, temporarily hide the original while checking the inserted instance at its original index. This let the migration compare both 2× tile exports before removing each original. All 26 replacements matched their original PNGs and resolved to the new component set.

To thicken editable filled icon paths, use a temporary centered stroke with round joins, call `outlineStroke()`, then union and flatten the expanded edge with a copy of the original fill. Restore each layer's paint and opacity and keep clipping masks separate from the expansion. A 0.45 px expansion added to a 1.50 px band measured 1.95 px in a Figma render. The bulk operation keeps variants on a 24 × 24 grid and fits artwork inward when the added edge would otherwise spill outside it.

On 14 December 2026, `author_outline_catalog_icons` turned 39 SVG centerline paths into 24 × 24 Design component pairs with 1.5 px Regular and 2 px Bold expanded to editable filled geometry. The operation renders a temporary contact sheet, inserts each pair into its alphabetical frame, and preserves the existing gaps as wrapping frames grow. Readback checked both native Weight options, alphabetical neighbors, and section clearance. Figma exports checked both weights at 16, 20, and 24 px.

### Filter popovers inside dropdown variants

On 13 December 2026, Figlink Design verified that a Select variant could contain a linked instance of another variant from the same component set. The composed variant exposed its nested filters and option rows. Configure a nested Combobox with its own State and result labels. For an absolute Combobox popup that overlaps later list rows, enable itemReverseZIndex on the owning Auto Layout component so the earlier filter row paints above the list. After swapping the placed instances in place, Light and Dark PNG exports matched the original views. The old masters reported zero instances via getInstancesAsync() before the old set was removed from its shelf.

### Change gray roles in one semantic mode

On 13 December 2026, Figlink Design updated 56 Light values in the semantic COLOR collection. Opaque grays alias the existing Neutral palette. Translucent stops and effects use RGB from the Neutral swatch with the original alpha. Read back every value in both modes. A fresh read found no Slate or Blue Neutral as a Light gray source, the selected dropdown kept its semantic bindings, and eight before-and-after Dark PNG exports matched.

### Expose labels after extracting a repeated chip

On 13 December 2026, Figlink Design replaced loose selected-value frames with linked chip instances. Binding a parent text property directly to a text sublayer of a nested instance failed because Figma prohibits setting component property references on instance sublayers. Expose the nested chip instances and restore each placed label through the chip property. Verify rendered text and linkage before removing the unused parent text definitions. Light and Dark exports confirmed the same labels on the shared chips.

On 14 December 2026, Figlink 1.2.0 moved a nested Badge between two auto-layout rows in a Design component and swapped its treatment. The placed scores inherited the master label during the move. Capture each score before editing and restore it through the Badge text property after reparenting. Read back the effective labels, layer order and action bindings on each placed card. Figma also required loading the status label font before setting text truncation.

### Preserve intrinsic size when swapping dropdown parts

On 13 December 2026, a composed Select used two instance-swap properties with component-set preferred values and a Boolean panel visibility property. Swapping a fixed-size nested panel from a 280 × 191 list to a 408 × 502 filter panel kept the old instance dimensions and clipped the new contents. A Hug root on each panel variant, with the original fixed-width surface inside it, let the nested panel and Select resize on swap. The linked trigger and panel remained independently editable. Before-and-after Light and Dark PNG exports matched the original closed, open, and multiple-selection examples and six migrated instances.

### Flag slots in nested component instances

Figlink 1.2.0 on 11 December 2026 used the main component's native createSlot() for flags and a shared text property for country names. A cloned flag retained its old x/y inside a freeform slot, so place replacement art at the slot origin after appending it. The theme test kept the custom flag and label when switching variants. Setting isExposedInstance on the chips in the parent component also made the nested instances discoverable from the availability-row instance. A temporary row instance accepted new content in a nested flag slot.


### Optional content in an instance

Add a `BOOLEAN` property with `false` as the default. In the main component, bind the enclosing layer's `componentPropertyReferences.visible` to the returned property key. This puts the visibility control in the instance properties. In the test, the main component and nine instances reported `false`, and the exported views showed the content collapsed. [Figma component property guide](https://developers.figma.com/docs/plugins/working-with-component-properties/)

A 13 December 2026 Figlink Design edit replaced transparent spacer frames with linked instances. Unbind the old frame's visibility reference before hiding it during a staged replacement. Hiding it while both layers referenced the same Boolean hid the new spacer too. Bind the new instance to the existing Boolean and expose its own Size variant. Side spacer instances filled the cell height while Size changed their fixed widths. Top and bottom spacers filled a vertical container's width while retaining their fixed heights. Toggling a configured side off and back on retained its selected size.

On 13 December 2026, a Figlink Design edit used exposed nested Badge instances and six Boolean visibility references for a reusable table cell. Set `isExposedInstance` on each named Badge in the cell master, then resolve the badges through the cell instance's `exposedInstances` to configure their existing label and tone properties. Badges retained configured labels and tones across plain/banded cell switches. A max width on the nested Badge and a truncating max width on its label let six chips fit on two lines at a 176 px cell width while preserving natural widths for short labels.

In the same Design edit, script calls to resize or bind width on nested chart marks did not change their rendered geometry. A proportional alpha mask using a magnitude preset instance and a separate color instance scaled with the table width. Expose the configured chart plot inside the cell and define the series controls on the plot set, so those controls are absent from simpler table cells. Compare visible plot geometry after regrouping and explicitly check the absolute baseline height. A conversion of an Auto Layout plot retained the bar positions but shrank the baseline to 1 px until its plot master height was restored to 64 px.

On 15 December 2026, a Figlink Design edit extended text-only Segment tab variants with default-on labels, default-off icons, and an instance-swap property. Swapping an icon can change the rendered child name. Read the child through its mainComponent property reference and check its visibility instead of matching its name. Set imported SVG artwork constraints to SCALE in both directions for compact instance swaps, and bind existing fills and strokes independently so stroke-only paths stay hollow. Rendered 16 px icons and read-back navigation confirmed the two segments still switched screens.

### Link editable text to a node in the same file

On 11 December 2026, a Figlink 1.2.0 Design session used `setRangeHyperlink(0, label.length, { type: "NODE", value: sourceNode.id })` on a small source label. A fresh `getRangeHyperlink` read returned the exact source node ID on all 17 labels. A same-file Figma node URL set with type `URL` also read back as type `NODE`. The test verified saved destinations and rendered labels; it did not exercise editor link activation.

On 12 December 2026, Figlink preserved URL and same-file node links when replacing loose CTA text with linked Button instances. Set the component's label and icon properties first, resolve its rendered text child, load its font, then apply the original range hyperlink to that child. Verify the instance's main component and read the link back from the child after any variant change. This preserves the Figma canvas label link.

On 12 December 2026, a Design file audit found that swapped glyphs could keep a black fill even when the Button's icon slot had a stroke bound to the label foreground. Inspect the rendered vector after the swap. Preserve each active solid fill/stroke’s other paint fields and assign the label’s color variable with `figma.variables.setBoundVariableForPaint`. Correct the optional glyphs in the master variants first, then re-read live instances for overrides that still differ. A fresh full-file read verified color parity on 103 visible labeled Buttons with icons. Temporary Hover, Focus and Disabled samples also matched, and exports confirmed the visible colors.

On 14 December 2026, a library audit migrated linked interactive glyphs to published weight variants. InstanceNode.overrides omitted some explicit instance-swap choices, so inspect effective componentProperties and remote main-component keys. Migrate shared defaults first, then compare each derived instance ID with its authored suffix and update the authored override before touching downstream examples. Apply the original foreground role to unmasked glyphs after the swap and leave separate mask tints in place. Re-read the linked keys and render representative controls before closing the audit.

On 14 December 2026, a Figlink 1.2.0 Design migration found that some rendered PNG byte comparisons rejected otherwise matching glyph swaps. Compare the vector geometry, relative transforms, paints, effects, and variable bindings on a temporary swap when the exported bytes differ. Relinking authored instances and picker properties cleared inherited references to 17 staged duplicates. Recheck instance, picker and prototype references before removing a staged master.

On 14 December 2026, a semantic fill override on the tint layer of a linked Icon button stayed in Default but was replaced by the receiving master tint when switching to Hover. For status-matched disclosure icons, bind the same status text variable in both masters. The swapped glyph can take the imported component name, so resolve it through the glyph mask instead of the default child name. A fresh read and row exports verified the matched status colors.

A 13 December 2026 Badge edit used a Boolean visibility property on each icon container and an instance swap property on the linked Reicon glyph inside its alpha mask. Bind the tint rectangle to the same role as the label. This retained the 12 px display size and foreground color when either 24 px Reicon master was swapped. Independent visibility and swaps read back on both Filled and Text only variants.

A 13 December 2026 Design edit cloned the Text only Badge variants inside the existing set and reused the foreground paint as a semantic stroke. An inside stroke still added 2 px to the hugging dimensions with strokesIncludedInLayout enabled. Disabling it aligned the Outlined and Filled dimensions and restored five variants per row. Rebinding all four corner variables to the full-radius token rounded the existing masters in place. Readback and Light/Dark exports confirmed the shape and stroke, and a configured instance retained its label and Reicon swaps when switching treatment.

A 13 December 2026 Figlink Design edit added four Badge tones by cloning a filled variant and rebinding the cloned label, icon controls and semantic paints to the existing set properties. The first creation returned IDs a later call could not resolve; a fresh inventory confirmed the additions were absent. Recreating them with an explicit `figma.commitUndo()` succeeded on fresh readback. `swapComponent()` retained the existing label and dimensions and removed the redundant paint overrides in the tested badges. Fresh reads confirmed 144 linked instances with inherited fills, and both theme exports resolved the expected foregrounds.


On 14 December 2026, cloning an Icon button component returned a clone on the page. Binding its glyph and badge to shared properties failed until the clone was appended to its component set. Reparent first, then bind the children. Clear token-bound padding and minimum dimensions before setting both axes to Hug. A fresh read verified the compact Default and Hover pair retained the glyph swap, with existing padded variants at their original dimensions.

On 12 December 2026, a Figlink Design test cloned a Select variant inside its component set. The cloned label lost its reference to the shared text property, even though the instance still accepted property updates. Reattach the shared property key through componentPropertyReferences.characters and verify the rendered characters. An instance swapped from a fixed-width variant also retained child sizing overrides. Reset those overrides on the scoped instance, then restore its intended label and instance settings. Fresh reads and exports confirmed the label and content-width trigger in both modes.

On 14 December 2026, a Design dropdown set gained a Width axis. Capture each source variant's properties before appending or renaming variants, since reads can fail while axes differ across the set. Load fonts before changing text auto-resize, and reattach only the cloned text references owned by the dropdown set. Nested chip text belongs to its own component. Fresh readback and a 2× export confirmed a shorter linked instance, an 8 px label-to-icon gap, longer labels growing on edit, and the original Stretch selection as the default.

On 14 December 2026, a Design table migration reused the original column frames and replaced authored body cells with linked variants. A cloned Table cell kept the shell and spacing properties. Existing controls copied into its content frame remained linked and became configurable via exposed nested instances. Restoring and comparing each nested control's reactions preserved the original hover destinations. A fresh read and representative exports verified 64 px row heights, unchanged badge and button positions, and matching text.

On 13 December 2026, a Figlink Design edit extended Dropdown option with optional supporting text next to its label and a transparent checked state. Existing default renders stayed identical. A borderless open Combobox anchored its native results panel as an absolute child so the input still measured 44 px high. The two placed picker variants inherited the same editable month options. A test instance kept an edited status when the picker switched from the run list to year search.

On 12 December 2026, a Figlink Design test pinned a mobile nav by making it a bottom-constrained sibling of a clipped vertical scroll viewport. The viewport reached the bottom edge so content passed behind the nav. Bottom padding on its content frame let the final row clear the nav. A top-level temporary copy confirmed the scroll behavior in Figma Preview. The backdrop fill bound to an opaque color variable read back at full opacity, and exports were identical with or without Background Blur. Using the resolved color as a translucent solid paint produced different exports with the effect enabled and disabled.

On 12 December 2026, a Figma Design Figlink test faded a pinned translucent nav backdrop to clear at its top edge. Use a progressive Background Blur with a zero start radius at y=0 and the existing full radius at the top inset divided by the backdrop height. Match the tint gradient to those normalized points and keep the tint steady below the transition. Fresh reads preserved the progressive settings and a scrolled export showed the backdrop fading into the content.

In a 12 December 2026 Figlink Design token consolidation, getVariableByIdAsync still returned a variable after remove(). Fresh reads of its collection variableIds and getLocalVariablesAsync both excluded it. Verify retirement against collection membership and the local inventory, and audit node, style and variable aliases before removing a shared role.

On 14 December 2026, a Figlink Design variable audit found live bindings on nested instance layers that an authored-layer scan had missed. Read InstanceNode.overrides and resolve its reported descendant IDs in bounded batches, then inspect the returned nodes for variable bindings. Report unresolved IDs and distinguish a binding on an overridden layer from an override of that binding field. A follow-up read found six additional semantic roles in use. This method checks the current file and does not locate downstream library consumers.

In a 15 December 2026 Figlink Design batch, direct getNodeByIdAsync lookups of an instance descendant rejected after 10 seconds while the surrounding authored-node reads succeeded. Reading the parent instance by ID and locating the child with findOne worked. The batch then verified theme paints and rendered exports across the selected pages.

### Auto layout setup order

- Set both sizing axes explicitly when creating a frame that should hug its children. A 10 December 2026 Design build left the counter axis fixed at 100 px when it relied on `layoutMode` alone. Set `primaryAxisSizingMode` and `counterAxisSizingMode` to `AUTO` after the final `resize()`, which can leave an axis fixed.
- A 12 December 2026 Figlink Design edit traced narrow messages inside a wider sheet to fixed message rows and text widths, plus nested Hug overrides. Set the sheet and the content inside its manual scroll viewport to stretch horizontally, set message rows to Fill, and let capped text wrap and hug vertically. Reapply Fill on nested instances with conflicting overrides. Resizing a temporary overlay verified propagation at 320, 540 and 640 px. Phone and tablet exports verified the resulting line wraps and alignment.
- Append a child to its auto-layout parent before setting its `layoutSizingHorizontal` to `FILL` or its `layoutPositioning` to `ABSOLUTE`. Setting those properties before the child had an auto-layout parent failed in the build.

- When converting an existing manual frame, record its dimensions and child positions before enabling Auto Layout. In the 11 December 2026 Design test, enabling layout expanded some frames from their former child positions. Restore the measured dimensions after applying flow and absolute positioning, then set the intended hug axes. For an artwork-only frame, clear padding before restoring its dimensions so the vector composition keeps its scale.
- In the 10 December 2026 build, setting a nested instance's text to `FILL` let it wrap. Apply that override to the instance that needs wrapping; changing the master collapsed its hugging parents.

- On 15 December 2026, an inside 1 px stroke on a hugging horizontal Auto Layout frame increased its height by 2 px with strokes included in layout. Setting `strokesIncludedInLayout = false` preserved the outline, restored the section height, and kept the original padding in the Figlink Design export.

### Script staging and node lifecycle

A 10 December 2026 Figma Design build found that nodes reject custom fields such as `node.__w`. Keep script metadata in separate JavaScript objects. `createInstance()` inserted each instance on the current page, including unused warm-up instances. Appending a node to a new parent retained its local x/y rather than its page position. Record geometry before reparenting, then restore the intended placement.

Build long scripts in stages, checking a render after parts and again after composition. Failed stages can leave stray page children; compare the page inventory and remove only the temporary nodes the script owns. In that build, instance-swap and Boolean properties belonged on the component set, with each relevant layer bound through `componentPropertyReferences`; bindings could differ between variants.

On 19 December 2026, a Figlink Design build stacked section frames inside a 1,000 px root frame that clipped its content. `export_node` returned a 1 × 1 transparent PNG for every section below the root's height. Retries returned the same image. Enlarging the root during the build, then resizing it to the final stacked height, produced full section exports. If an export is 1 × 1, check whether a clipping ancestor hides the node before retrying.

### Translucent paint and focus rings

- On 15 December 2026, Figlink 1.2.0 rendered native monotone NOISE as fine grain on an opaque gradient backing rectangle inside a Design component. A lightly transparent rectangle above a separate fill rendered little visible grain. Move the gradient fills onto the textured backing, below the editable content, and confirm the texture in an enclosing-frame export. In the same pilot, a swapped instance carried its old Thumbnail slot fill into a master with an empty slot fill. Clearing that placed slot fill let the shared background show continuously.

- On 14 December 2026, Figlink 1.2.0 applied a shared bar gradient and sharp inner shadows to the painted arcs of a stepped donut. Compose the gradient's axes with each arc's relative rotation around the normalized center so the sheen faces the same direction across arcs. Keep the semantic base fills and the existing stripe mask. Figma exports verified the finish in Light and Dark, and fresh reads confirmed all 12 chart instances inherited it.

- On 14 December 2026, Figlink 1.2.0 found a speckled diagonal seam in a transparent Design badge that inherited a gradient overlay from a filled variant. The PNG export also showed an opaque wedge. Removing both inner shadows on a temporary copy left the diagonal artifact. Hiding the gradient overlay removed it in Light and Dark exports and kept the linked badge's outline, inset edges and text. Audit nested copies after changing the source badge instance. One dashboard inherited a saved visibility override and needed the same scoped visibility change.
- A separate inset-outline badge defect came from component-level inner shadows affecting the label on a transparent surface. Moving the stroke and effects to an absolute, stretch-constrained border rectangle isolated the label from both shadows. Keeping the original component stroke at zero opacity preserved stroke-inclusive Auto Layout sizing. Enlarged exports showed clean glyphs, and all 48 linked badges inherited a border with matching dimensions.

- A variable-bound solid paint rendered opaque when the script set `opacity` on that paint. A plain solid paint with explicit opacity produced the intended translucency in that build.
- On 15 December 2026, Figlink 1.2.0 in Figma Design restored translucent fills and strokes by binding COLOR variables that already carried alpha. Use setBoundVariableForPaint on the existing SolidPaint and assign it back without overriding its opacity. The master and its linked instance reported 12% fill and 20% stroke, and an enclosing hero export showed the backdrop through the bar with its blur and white labels intact.
- In Figma Design on 11 December 2026, Figlink could bind the opaque stop of an editable gradient using `gradientStops[].boundVariables.color`. The fading stops used the same RGB values with explicit alpha, and the whole gradient used paint opacity to control its strength. Fresh reads confirmed the variable binding and enclosing-frame exports showed the expected fade.
- An inner shadow applied to a button frame obscured parts of the focus ring inside it. Moving the fill, stroke and shadow to a sibling surface rectangle preserved the ring. Capture a parent with enough padding to see any ring drawn outside the button's bounds.
- On 12 December 2026, a Figlink `figma_execute` run applied native `NOISE` and `INNER_SHADOW` effects to an absolute surface rectangle behind the text in six Design frames. A negative vertical offset on the inner shadow created a crisp lower edge. The card bounds and text positions matched the pre-edit read, and the effects rendered in both a detail export and the enclosing hero. [Figma effect API](https://developers.figma.com/docs/plugins/api/Effect/)
- An absolute rectangle can follow a Button component's hug-content sizing. Size the ring to the button surface plus equal offsets, then set its horizontal and vertical constraints to `STRETCH`. With clipping disabled, the ring extends beyond the button while keeping the same spacing. Verified in Figlink 1.2.0 with label overrides on 15 Figma Design instances, including a medium button that grew from 85 to 289 px.
- On 13 December 2026, changing the shared Ghost Button to 24 px updated inherited horizontal padding, while saved height and line-height overrides could keep linked cards at the previous size. Inspect both the button bounds and its label in fresh reads. Correct geometry on the nested Button used by the card master, then check placed cards for remaining labeled-instance overrides. Existing prototype links and icon swaps survived the scoped geometry updates.

### Import components by library key

On 14 December 2026, published icon keys were visible through the REST catalog while Plugin API imports timed out in a consuming Design file. On a later turn the same bridge resolved both an existing Regular key and the published Bold key, then imported the second Bold icon. Compare a known Regular key and the requested key in a bounded read-only probe. After a timeout, re-read the consuming instances and verify the resolved remote keys before treating a retry as successful. The earlier timeout did not establish an access problem.

The Figlink lookup returned no remote matches by name. A library search that returned published keys let the script import the component set through `figma.importComponentSetByKeyAsync(key)`. Use `figma.importComponentByKeyAsync(key)` for a single component. Check access to the library when an import fails.

### Translate browser glass surfaces into editable layers

On 15 December 2026, Figlink 1.2.0 applied the native GLASS effect to four Figma Design frames through their effects arrays, alongside a subtle drop shadow and translucent gradient paint. The effect read back with its refraction, depth, light angle, light intensity, dispersion and frost radius. Figma exported the glass rims and shadows in context. Saving the exact original paints and effects as node plugin data before the edit let four temporary clones restore the original style, including paint variable bindings, on readback.

A captured CSS `mask-composite: exclude` ring became a filled shape when its mask was omitted. Keep the ring layer clipped to the outer rounded frame, then place an inset rectangle in the surface color above the ring and below the content. Set the inset and corner radius from the source. For a white-to-transparent highlight, use white RGB channels at both stops and change alpha. Copying CSS transparent black into the Figma stop darkened the surface. Both repairs were checked in PNG exports from Figlink 1.2.0 on 10 December 2026.

### Preserve web image placement and SVG colors

On 15 December 2026, a Figlink 1.2.0 Design gallery imported tall Browse desktop screenshots as 2,200-source-pixel JPEG slices. Stack the slices in zero-gap order at a common display width using each slice's original aspect ratio. The native route frames carry a linked source label. Figlink readback verified the image hashes and tile boundaries, and reduced-scale Figma exports showed the screenshots from their headers through their footers. This preserves the captured page across the individual image-fill size limit.

On 10 December 2026, `createNodeFromSvg` dropped embedded raster images in a Figma Design build. Decode a base64 raster and use an image fill instead. The tested WebP import was unsupported; converting it to PNG allowed the image fill.

On 13 December 2026, a Figma Design import through Figlink used the browser’s computed image placement. For CSS object-fit: cover, calculate the cover scale from the image and layer dimensions. Set imageTransform on a CROP paint to the visible width and height fractions, with translation equal to the remaining fraction times the CSS object-position on each axis. For a width-scaled CSS background positioned at the top, place the image at its computed dimensions inside a clipped frame. Figma’s SVG importer dropped colors written as computed lab() and oklch() values. Resolve those colors to sRGB before createNodeFromSvg. Browser and Figma PNG renders verified the crop and background alignment. The affected icon fills were visible in the export.

On 13 December 2026, a Figma Design frame exported with three blank image rectangles immediately after a batch replaced their CROP paints. A fresh Figlink read already showed the new image hashes. A later export of the same frame rendered all three portraits without another canvas edit. If a first export is blank after an image replacement, check the saved hashes and retry the export before rewriting the fills.

### Check artwork blend modes over the real background

On 11 December 2026, a masked group exported blue by itself in Figlink 1.2.0 in Figma Design. Exporting the enclosing frame with `exportAsync({ format: 'PNG', contentsOnly: false })` showed that an ellipse using `COLOR_BURN` rendered cyan over the actual backdrop. Switching the ellipse to `NORMAL` kept its bound blue fill. Check both the artwork and its enclosing frame when the artwork uses a backdrop-dependent blend mode.

On 15 December 2026, Figlink 1.2.0 cloned a group of brushed Design vectors and replaced the cloned vectors' solid stroke paints. The dry-brush edges rendered in both enclosing-frame exports. A fresh read verified that the original brush groups and foreground layers kept their IDs and geometry.

### Draw native vectors from path data

On 11 December 2026, a Figlink 1.2.0 Design session used a native VectorNode for a halftone illustration. The vectorPaths setter rejected the tested path with relative h/v commands. Absolute M/L/Z commands worked for the same shape, and clearing the node's default strokes produced filled microsquares in the exported frame.

On 19 December 2026, in Figma Design through Figlink, assigning `vectorPaths` to a new VectorNode moved the node to the path's minimum coordinates and rewrote the path from 0,0. Assigning `M 100 200 L 150 260` read back as `M 0 0 L 50 60` at x 100, y 200. To place a path in parent coordinates, add any offset to the node's x/y after assignment rather than setting them to the path minimum. Curve control points can extend past the drawn bounds. Generated dot grids, chart lines and icons landed in their intended positions in the enclosing-frame exports.

On 13 December 2026, a Figlink Design thumbnail check found black marks in PNG exports even though the raw vector's fill read back as a muted blue. Importing the same dot geometry through createNodeFromSvg with an explicit sRGB fill produced editable colored marks. Fresh blog and news card exports confirmed the result; use a rendered export alongside the paint readback.


### Import a static WebGL snapshot

A browser canvas read with `toDataURL()` produced an empty image even though its WebGL scene was visible. In the browser, hide the surrounding copy and controls with `visibility: hidden` to preserve layout, keep the canvas visible, and screenshot its clipped stage with a transparent background. Check that the PNG has nonzero alpha before importing it with `figma.createImage()`. Add the image behind editable copy at the measured stage bounds. A Figlink 1.2.0 PNG export confirmed the artwork and copy composited correctly on 10 December 2026.

## FigJam

These findings come from Figlink `figma_execute` runs on 10 December 2026. The exact Figma desktop build was unavailable.

- **Shape labels** are centered by FigJam. Setting `textAlignVertical` on a shape or its label failed with `object is not extensible`.
- **Native Spec cards** appeared as `SPEC_BLOCK`. Reading `node.resize` threw, including a `typeof node.resize` check. Inspect the node's type before probing its methods.

### Horizontal overflow in Design prototypes

On 12 December 2026, Figlink set a Design frame’s overflow to horizontal using `FrameNode.overflowDirection = 'HORIZONTAL'`. The setter rejected `HORIZONTAL_SCROLLING`. Enable `clipsContent` on the viewport and make its child rail wider than the viewport. A fresh read confirmed the overflow setting and a 250 px scroll range. Exports at the start and with a temporary copy of the rail shifted to its end confirmed that the last card fit fully inside the viewport. This checked layout and the saved setting, not a Present-mode scroll gesture.

### Place floating panels in native Design prototypes

On 12 December 2026, Figlink used a native overlay for a panel that needed to sit at a viewport edge. When the destination frame's overlay position is read-only, use a transparent frame the same size as the source viewport and position the panel inside it with the desired insets. Open the transparent frame with a native overlay interaction. Wire Close Overlay on the visible close control. Give the conversation its own clipped vertical viewport and place the composer beside it in the panel layout. Figma Present verified opening and dismissing the panel at two widths and scrolling the conversation while the composer stayed fixed. [Figma Plugin API overlay actions](https://developers.figma.com/docs/plugins/api/Action/)

A responsive prototype also showed that setting a new OVERLAY reaction to a destination nested in an ordinary frame was rejected. The same destination was accepted as a direct child of a native Section. Reparented source and destination frames retained their IDs and canvas positions. Present verified the portrait overlay opened from the bottom dock.

On 13 December 2026, an existing native Section with horizontal flow repositioned frames even after the plugin assigned x and y. A new freeform native Section inside it kept temporary frame positions as assigned. Move each original prototype frame directly into that freeform Section. Verify parent, bounds and overlay and swap destinations before deleting duplicates. Exports confirmed the new two-column arrangement, and all eight saved interaction checks passed.

When componentizing portrait flows, keep the existing outer prototype frames as stable destinations. Put the new linked instances inside them and move each local overlay or drag action to its matching trigger on the instance. Clear explicit mode at every overridden level on the shared masters, including nested panel wrappers and instances. Conversion dropped the old root fixed-child count, and the dock remained bottom-constrained outside the independent vertical viewport. Light and Dark exports, all six destinations, and close actions were checked.

On 13 December 2026, a Figlink Design edit used `setReactionsAsync` on an optional icon frame inside each linked table-cell instance to preserve a tooltip without adding a button to the cell layout. Keep the overlay action on the instance child so the shared cell master stays reusable. A fresh read found the saved `ON_CLICK` and `OVERLAY` actions on the three icon frames and the existing `CLOSE` action on the overlay. Light and Dark exports verified the icon spacing and visibility. The click was checked by readback.

On 13 December 2026, Figlink bound a nested sidebar instance visibility property to a prototype Boolean, so the launcher could toggle an existing dashboard in place. Set Variable accepts a NOT expression that references the Boolean itself, and the close action can assign false. Changing the default during verification hid the sidebar and let the adjacent Fill column reflow. Readback confirmed the instance binding and both actions; Present clicks were not exercised.

On 18 December 2026, Figlink kept a form prototype on one Design screen with variable-bound input labels, popup visibility, and confirmation turns. The legacy reaction validator rejected nested CONDITIONAL actions. Use one CONDITIONAL with an AND expression when it depends on two Boolean variables. Opacity-bound numeric values are percentages: 55 resolves to node opacity 0.55 and 100 to opacity 1. A named flow on a wrapper frame retained the original component ID. Saved actions were evaluated and canvas states rendered before removing duplicate screens. Present clicks were not exercised.

A 12 December 2026 Figlink Design edit added two draggable sheet heights using same-size transparent overlay frames with bottom-aligned sheets. Clone the resting overlay so the internal layer names match, then set ON_DRAG on each handle to SWAP to the other overlay with SMART_ANIMATE. Both directions, the existing Close Overlay action, and the pinned composer read back in the Plugin API. PNG exports verified both heights and the centered handle. The drag gesture itself was not exercised in Present.

To extend an editable fixed-pitch dot grid across a resizable sheet, measure the pitch from the source vector network. Repeat the vector at a whole-pitch interval from the right edge, apply MAX horizontal constraints, and clip the artwork frame. Preserve mode visibility and the vertical gradient on each tile. A fresh read after resizing from 296 to 1440 px verified continuous coverage and constant pitch. Phone and tablet exports confirmed the existing vertical fade.

For a transparent fade on scrollable content over artwork, place an alpha mask and the scroll frame inside a clipped wrapper. In a scrollable overlay test, a scroll frame with its own Clip content enabled exported past the mask. Clip the wrapper instead and leave the inner frame set to vertical overflow. Apply stretch constraints to the mask and viewport, pin the fade band to the mask bottom, and add at least that much bottom padding to the scroll content. Pixel comparison confirmed the thin bubble edge disappeared. The scroll configuration read back, and Present scrolling was not exercised in this check.

On 13 December 2026, the same mask structure worked for horizontal pay details nested in a vertical scroller. The mask fades the last nine percent of the viewport. The wide track has 32 px of blank end padding, allowing the last metric to clear the fade at the simulated end position. Light and Dark exports at 390 and 360 px verified the fades and visible metric values. Native horizontal overflow was read back; Present touch scrolling was not exercised.

On 15 December 2026, a Figma Design carousel used an animated track inside a stationary clipped viewport with a two-sided alpha mask. Repeating the source cards across an exact layout period made the first and last playback states pixel-identical. Linear Smart Animate transitions between timed component variants moved the track upward. The final variant used an instant reset. A separate paused variant showed the original two cards fully visible and resumed autoplay on Play. Figlink readback confirmed the timing and links, and Figma Present verified movement and the playback controls through OpenCode Browse.

### Fill a horizontal rail until its controls reach minimum width

On 12 December 2026, Figlink verified a horizontal navigation component in Figma Design. Put a Fill container Auto Layout row inside a clipped horizontal-scroll viewport. Give the row a minimum width equal to the sum of its control minimums, gaps and side padding. Each control uses Fill width and keeps its square minimum. Pin a surface-colored gradient over the viewport edge as a non-scrolling sibling. Match its width to the trailing padding so it covers only empty padding at fit and after scrolling to the end. Native Present verified that the final icon became fully visible after scrolling below the fit width.

## Theme inheritance in copied Figma frames

On 17 December 2026, Figma Design copies retained explicit Light variable modes on nested frames under a Dark section. Inspect both `explicitVariableModes` and `resolvedVariableModes`. Use `clearExplicitVariableModeForCollection` on the copied frames to restore inheritance. Readback and PNG exports verified the repaired dashboard surfaces. Some instance slots separately retained a literal white fill. Binding the slot paint to its parent card's semantic surface token updated the rendered copies and preserved the source slot fill.

## Linked theme previews of responsive sets

On 17 December 2026, a Figma Design audit compared duplicate theme sets by variant and checked instance consumers and prototype destinations before replacing the duplicates. Same-size previews made from linked canonical variants retained the Dark section mode; verify intentional instance-level color bindings when a nested source explicitly sets Light. Canvas readback confirmed one set of masters, and exports verified that Dark followed a later mobile layout edit on the shared master.

A copied Auto Layout row can still shrink a child before a resize if the child is set to Fill. Switch that child to Fixed before applying its measured width, then size the horizontal track and reset its x/y after reparenting into the scroll frame. After this adjustment, readback showed the original content fit a wider track with native horizontal overflow and trailing fade clearance.
