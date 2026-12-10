# Figlink agent chat: shared contract

Every build chunk follows this file. If something here is wrong or missing, make the smallest sensible choice, write it in your final report, and do not change other chunks' files.

The **Durable conversations: Native session and FigLink chat** section below is the current lifecycle contract. It supersedes earlier descriptions of socket ownership, model changes, and agent switching. Older addenda remain useful history for the other message families.

## What we are building

A chat panel inside the Figlink plugin. It talks to a local **agent host** (Node, visible terminal) that runs Claude Code or Codex. The plugin never starts processes.

```
Figma plugin  ui.html (chat bundle)  --ws 127.0.0.1:9002-->  agent-host  --spawn-->  claude / codex
      ^ postMessage                                                              |
Figma plugin  code.js (selection, screenshot, storage)          agent reaches Figma through CLI tools or MCP
```

Existing pieces stay as they are: `link-server` (ws :9001), `figma-mcp` (http :39399), `tools/figma.js`.

## Decisions already made (do not reopen)

- Claude Code is driven by the `claude` CLI in `--print` mode with `--input-format stream-json --output-format stream-json --verbose`. No Agent SDK.
- One process **per message**: resume the session each turn with `--resume <sessionId>`. The host queues messages while a turn runs.
- Permissions: `--permission-prompt-tool stdio`. The CLI writes `control_request` (`subtype: can_use_tool`) lines to stdout and waits for a `control_response` line on stdin. This was tested and works. Without that flag, tools are silently denied.
- Agent questions (the `AskUserQuestion` tool) also arrive as a `can_use_tool` request with `tool_name: "AskUserQuestion"`. The plugin must let the user pick an option or type a custom answer. Verify the exact input and answer shape by testing, then write it in your report.
- Permission modes the plugin offers: `manual` (Ask), `acceptEdits`, `bypassPermissions`.
- Transport: `cli` (agent runs `node tools/figma.js ...` and gets `prompts/system.md` as extra system prompt) or `mcp` (agent gets `--mcp-config` for `http://localhost:39399/`, without `--strict-mcp-config`, so the user's other MCPs stay).
- The user's own MCPs always load. No MCP checklist.
- Folder: the user pastes a path. Changing the folder ends the chat. No allowlist; pasted folders are remembered.
- Always attach a PNG screenshot of the selection, plus node info.
- Pairing token required, plus an origin guard. Host binds to `127.0.0.1` only.
- Model picker for both agents. Claude: aliases (`fable`, `opus`, `sonnet`, `haiku`) plus a free-text full name. Codex: live list from `codex debug models` (JSON, has reasoning levels).
- No auto-start. The user runs a file.

## Files and owners

```
figlink-codebase/
  agent-host/                     owner: 1A (core), 1B (adapters/claude.js), 1C (adapters/codex.js)
    package.json                  deps: ws only
    server.js                     entry, prints banner and every event
    lib/{config,auth,folders,router,logger}.js
    adapters/{index,fake}.js      1A
    adapters/claude.js            1B
    adapters/codex.js             1C
    .state/                       gitignored; config.json holds token and remembered folders
  chat-ui/                        owner: 1E (scaffold), 1F (src/host), 2A (src/components)
    package.json build.js tsconfig.json components.json
    src/main.tsx src/styles.css src/lib/utils.ts      1E
    src/host/{protocol.ts,client.ts,store.ts}         1F
    src/components/**                                 2A
  figma-plugin/
    code.js manifest.json         owner: 1D (additive edits only)
    ui.html                       owner: 1E (marker injection and tab shell only)
```

Rules for everyone: the working tree has the user's own uncommitted Figlink 1.2.0 changes. Make **additive** edits, never reformat, never revert, never commit. Do not touch files you do not own.

## Host websocket: `ws://127.0.0.1:9002` (env `FIGLINK_AGENT_PORT`)

All messages are JSON objects with a `type`. Requests may carry a `reqId`; the reply echoes it.

First message must be `hello`. Anything else before a valid `hello` closes the socket.

### Client to host

| type | fields | reply |
| --- | --- | --- |
| `hello` | `token`, `client` ("plugin"), `version` | `hello.ok` or `hello.error {reason}` |
| `folders.list` | | `folders {folders: string[]}` |
| `folder.check` | `path` | `folder.result {path, ok, error?, sessions: {claude: Session[], codex: Session[]}}`. On ok, remember the folder |
| `models.list` | `agent` | `models {agent, models: Model[]}` |
| `chat.start` | `chatId`, `folder`, `agent`, `sessionId` (or null), `model`, `effort?`, `permissionMode`, `transport` | `chat.started {chatId, sessionId, title?}` or `chat.error {chatId, message}` |
| `chat.send` | `chatId`, `text`, `attachments: Attachment[]` | events below |
| `chat.abort` | `chatId` | `chat.state` |
| `chat.close` | `chatId` | |
| `permission.respond` | `requestId`, `allow`, `message?` | |
| `question.respond` | `requestId`, `answers: {[questionText]: string}` | |

### Host to client

| type | fields |
| --- | --- |
| `hello.ok` | `hostVersion`, `agents: {claude: {installed, version?}, codex: {installed, version?}}`, `folders` |
| `chat.event` | `chatId`, `event: ChatEvent` |
| `chat.state` | `chatId`, `state: "idle" \| "busy"`, `queued: number` |
| `chat.session` | `chatId`, `sessionId`, `title?` |
| `permission.request` | `chatId`, `requestId`, `tool`, `input`, `description?` |
| `question.request` | `chatId`, `requestId`, `questions: Question[]` |
| `error` | `reqId?`, `message` |

### Shapes

```ts
type Session = { id: string; title: string; updatedAt: number /* ms */; messageCount?: number };
type Model = { id: string; label: string; efforts?: string[] };
type Attachment =
  | { kind: "node"; id: string; name: string; type: string; width?: number; height?: number; parent?: string }
  | { kind: "image"; mime: "image/png"; data: string /* base64 */; width?: number; height?: number; nodeIds?: string[] };
type Question = { question: string; header?: string; options: { label: string; description?: string }[]; multiSelect?: boolean };
type ChatEvent =
  | { type: "init"; sessionId: string; model?: string }
  | { type: "text"; id: string; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool_use"; toolUseId: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; isError: boolean; content: string /* max 4000 chars */ }
  | { type: "usage"; inputTokens: number; outputTokens: number; costUsd?: number }
  | { type: "done"; sessionId: string; isError: boolean; result?: string }
  | { type: "error"; message: string; transient?: boolean /* a retry notice (for example "Reconnecting... 2/5"), not the turn outcome */ };
```

Custom answers: the answer string for a question is either an option label or the user's own text.

## Adapter interface (CommonJS, `agent-host/adapters/*.js`)

```js
module.exports = {
  id: "claude",                                    // or "codex", "fake"
  async detect(),                                  // -> { installed: boolean, version?: string }
  async listModels(),                              // -> Model[]
  async listSessions(folder),                      // -> Session[] sorted by updatedAt desc; title from the session file
  createChat(opts),                                // -> Chat
};
// opts: { folder, sessionId|null, model, effort, permissionMode, transport: "cli"|"mcp",
//         mcpUrl, systemPromptPath, figlinkRoot, log(line) }
// Chat is an EventEmitter:
//   chat.send({ text, attachments }) -> Promise resolved when the turn ends (host serializes calls, adapter may assume one at a time)
//   chat.abort()   chat.close()
//   chat.updateOptions({model?, effort?, permissionMode?, transport?})  // applies from the next turn (optional; router errors if missing)
//   chat.respondPermission(requestId, { allow, message })
//   chat.respondQuestion(requestId, answers)
//   emits: "event" (ChatEvent), "permission" ({requestId, tool, input, description}), "question" ({requestId, questions}), "session" ({sessionId, title})
```

Attachments: node attachments become a short text block added to the prompt ("Selected layers: ..."). Image attachments go to the agent as images (Claude: base64 content blocks in the stream-json user message; Codex: write a temp PNG and pass `-i`).

Adapters log every raw event line with `log()` so the host terminal shows what the agent does. Hide agent stderr noise from the chat (Codex prints errors from the user's other MCP servers); show it only in the host log.

## Plugin messages (ui.html chat bundle <-> code.js)

Figma delivers `window.onmessage = e => e.data.pluginMessage`; the UI sends with `parent.postMessage({ pluginMessage: msg }, "*")`; code.js listens with `figma.ui.onmessage`. Every chat message type starts with `chat/` so it never collides with existing Figlink messages.

| direction | type | fields |
| --- | --- | --- |
| UI to code | `chat/ready` | asks for the current selection |
| UI to code | `chat/export-selection` | `maxDim?` (default 1024) |
| UI to code | `chat/storage-get` / `chat/storage-set` | `key`, `value?` (uses `figma.clientStorage`, keys prefixed `figlink-chat:`) |
| code to UI | `chat/selection` | `editorType`, `nodes: [{id,name,type,width,height,parent}]` (sent on every `selectionchange`, max 50 nodes) |
| code to UI | `chat/selection-image` | `mime: "image/png"`, `data` (base64), `width`, `height`, `nodeIds`, or `error` |
| code to UI | `chat/storage-value` | `key`, `value` |

Selection screenshot: export the selected nodes together (one node: export it; several: export their common parent area or the first 10). Scale so the longest side is at most `maxDim`. If nothing is selected, send no image.

## Verification every chunk must do

Follow the user's current permission boundary for checks. Daniel has paused tests, typechecks, lint commands, browser and runtime validation until he grants permission after being asked. Source inspection and implementation may continue; the main agent owns the authorized integration build. Report unverified behavior explicitly. Do not treat a build or source review as evidence that a real agent conversation worked. When checks are authorized, record what ran, its result and remaining limits. Do not delete the user's native agent history while cleaning up fixtures.

## Addendum 2026-12-09: file attachments and pasted media

New client to host messages (all need a valid hello, reply echoes `reqId`):

| type | fields | reply |
| --- | --- | --- |
| `file.pick` | `folder?` (start directory) | `file.picked {paths: string[], cancelled?: boolean, error?: string}`. The host opens the operating system's native file dialog (multi-select) on the user's machine: Windows via PowerShell `System.Windows.Forms.OpenFileDialog` with `-STA`, macOS via `osascript` (`choose file with multiple selections allowed`), Linux via `zenity` if present, else an `error`. Only one dialog at a time. 2 minute timeout |
| `file.upload` | `name`, `mime`, `data` (base64, max 25 MB) | `file.uploaded {path, name, size}`. The host writes it to `.state/uploads/<random id>/<sanitized name>` and returns the absolute path. Uploads older than 7 days are deleted on host start |

New attachment kind (added to `Attachment`): `{ kind: "file"; path: string; name: string; size?: number }`.

Adapters turn file attachments into text added to the prompt: `Attached files (read them with your file tools):` then one `- <absolute path>` line per file. The agent gets the local path, not the file contents. Image attachments (`kind: "image"`) keep going to the agent as inline images, so a pasted screenshot works like in Claude Code.

UI rules: the composer accepts paste (clipboard images become `image` attachments; other pasted files are uploaded with `file.upload` and become `file` attachments), drag and drop onto the composer (same rules), and an "Attach file" button that sends `file.pick` (these become `file` attachments with the real local path). Attachments show as removable chips above the textarea (images as small thumbnails) and are cleared after sending. They are shown in the sent user message.

## Addendum 2 (2026-12-09): choose model, reasoning, permissions and transport inside the chat

The user does not want to pick these before starting a chat. They pick them in a menu in the composer, and can change them at any time. A chat starts with the saved defaults.

- `permissionMode` now has five values: `manual` ("Ask first"), `acceptEdits` ("Accept edits"), `auto` ("Auto"), `bypassPermissions` ("Full access"), `plan` ("Plan"). The Claude adapter passes the value to `--permission-mode` unchanged (the CLI accepts all five). Codex has no approval prompts in exec mode: `manual` and `plan` map to a read-only sandbox, `acceptEdits` and `auto` to workspace-write, `bypassPermissions` to the dangerously-bypass flag.
- New client to host message `chat.configure {chatId, model?, effort?, permissionMode?, transport?}`. Any field may be omitted. The host stores the new values on the chat and the adapter uses them from the **next turn** (a turn already running is not changed). Reply: `chat.configured {chatId, model, effort, permissionMode, transport}`. Because each turn is a fresh process (`--resume`), this is easy for Claude; for Codex apply it to the next `codex exec resume`.
- Changing the **agent** (Claude or Codex) is not a configure change: it starts a new chat (the UI calls `chat.close` then `chat.start`).
- `Model` may also carry `description?: string`. Claude models stay aliases (fable, opus, sonnet, haiku); the UI also offers a free-text full model name under "More models".
- Selection is no longer attached automatically. The UI sends a selection only when the user attaches it (keyboard shortcut or button): `node` attachments plus one `image` attachment (screenshot of the first selected layer). The host needs no change for this.
- Window resize is plugin-side only: UI to code `chat/resize {width, height}` (code.js clamps to 320 to 1200 wide and 400 to 1400 tall, calls `figma.ui.resize`, and stores the size in clientStorage under `figlink-chat:size`); code to UI `chat/size {width, height}` is sent in reply to `chat/ready` with the stored size.

## Addendum (2026-12-09): quote from the chat

New attachment kind (added to `Attachment`): `{ kind: "quote"; id: string; speaker: "user" | "agent"; text: string }`. The user selects text inside any message bubble, clicks "Add to chat", and the selection becomes a chip ("1 selection") in the composer. Quotes are sent with the next `chat.send` and cleared after sending; they are not separate chat events. `text` is whitespace-normalized and capped at 4000 characters by the UI.

Adapters turn quotes into text placed first in the prompt (`agent-host/lib/quotes.js`, `withQuotes`), one block per quote, each line prefixed with `> `:

```
Quoting You:
> line1
> line2

Quoting the agent:
> ...

<other attachment text and the user message>
```

Text only, so it works the same for Claude and Codex.

## Addendum (comments): reference Figma comments in the chat

- Client to host `comments.list {reqId, fileKey}` -> `comments.listed {reqId, comments: Thread[]}`. `comments.reply {reqId, fileKey, parentId, message}` -> `comments.replied {reqId, comment}`. `fileKey` is a file key (the host also accepts a figma.com URL).
- `Thread = {id, parentId: null, author: {handle, id}, message, createdAt, resolvedAt: string|null, nodeId: string|null, replies: {id, author, message, createdAt}[]}` (from `lib/figma-comments.js`, REST API, needs `FIGMA_TOKEN` in `figlink-codebase/.env`).
- Failures: `{type:"error", reqId, code, message}`. `code` is `FIGMA_AUTH` (no or rejected token; the message names `FIGMA_TOKEN` in `figlink-codebase/.env`), `BAD_REQUEST` (no fileKey), `COMMENTS_UNAVAILABLE` (lib missing) or `FIGMA_ERROR`. The token never leaves the host.
- New attachment: `{kind:"comment", id, fileKey, author, message, resolved, nodeId?, replies:[{author, message}]}`. Both adapters add this text before the user's message (after quote blocks, before the layers list), via `lib/comment-prompt.js`:
  `Figma comment by <author> (<open|resolved>)[ on node <nodeId>]: "<message>"` then `  Reply by <author>: "<message>"` per reply; several comments are separated by a blank line.
- Plugin messages: UI to code `chat/select-node {nodeId}` -> `chat/select-node-result {ok, error?}` (switches page, selects, scrolls and zooms). Code to UI `chat/file-key {fileKey}` on `chat/ready`, only when `figma.fileKey` is exposed; otherwise the UI asks the user to paste a figma.com file link and keeps the key in settings (`fileKey`).

## Addendum (history): replay a saved session

- Client to host `chat.history {reqId, agent: "claude"|"codex"|"fake", folder, sessionId}` -> `chat.history {reqId, items: HistoryItem[], truncated?: boolean}`, or `{type:"error", reqId, message}` (agent without `readHistory`, bad or unknown session id, folder missing).
- `HistoryItem = {kind:"user", text} | {kind:"assistant", text} | {kind:"tool", name, input?, result?, isError?}`, chronological. Only the last 200 items are kept (`truncated: true` when older ones were dropped, or when a very large file was read from its tail only). Each text and result is capped at 8000 characters; a tool `input` over 8000 characters of JSON becomes a truncated string.
- Skipped: thinking/reasoning blocks, system/meta/sidechain records, and user texts starting with `<` (slash-command and caveat wrappers, environment context). A `tool_use` is paired with its later `tool_result` by id into one tool item.
- Adapter interface gains optional `async readHistory(folder, sessionId)` -> `{items, truncated?}` (`lib/history.js` holds the caps). `sessionId` must match `[A-Za-z0-9][A-Za-z0-9._-]*` (no separators); Claude resolves it only inside the folder's `~/.claude/projects/<encoded>` dir, Codex finds the `rollout-*-<sessionId>.jsonl` file under `~/.codex/sessions`.

## Addendum (file context): tell the agent which file the user is in

- `chat.send` gains optional `context: {fileName, fileKey?, figlinkFileId?, editorType?: "figma"|"figjam", page?, selectionCount?}`. All fields are untrusted strings: the host trims them, caps each at 200 characters and strips newlines and control characters.
- Both adapters put the block from `lib/file-context.js` (`formatFileContext`) at the very start of every turn's prompt text (not only the first), before quotes, comments, layers and the user message. Empty or missing context adds nothing.
- The block names the file and page, the Figma file key (for REST calls such as comments) and the Figlink file id (`fl_...`, Figlink targeting only, never a Figma key). With no `fileKey` it says the key is unknown and asks the agent to request the figma.com link instead of guessing. No token is ever included.
- The fake adapter echoes `Received context:` plus the block. `lib/figma-comments.js` rejects an `fl_` id (or a non-key string) before any network call.

## Addendum (queue and steer): queued messages

- `chat.send` gains optional `messageId: string` (client-generated, max 64 chars; the host generates one if missing, empty or already queued) and `steer: boolean`. While the chat is busy, `steer: true` puts the message at the FRONT of the queue and interrupts the current turn; when idle it is a plain send.
- Client to host `chat.steer {chatId, messageId, reqId?}`: move a queued message to the front and interrupt the current turn (idle chat: it just runs). `chat.cancel_queued {chatId, messageId, reqId?}`: remove one queued message, replies `chat.queue` (with `reqId`). Both answer `{type:"error", reqId, message:"That message is no longer queued"}` for an unknown or already-sent id.
- Host to client `chat.queue {chatId, items: [{messageId, text, attachments?: number}]}` (full text; the UI truncates only its visual preview) is emitted on every queue change (add, send start, cancel, steer reorder, abort clear, chat close) and once after `chat.started`. `chat.state.queued` stays the count. `chat.abort` still clears the queue.
- Host to client `chat.user_message {chatId, messageId}` is emitted right before the adapter send starts (after the `chat.queue` that removed the item and `chat.state busy`); the UI moves that message from the queue list into the transcript.
- Interrupt = the same `abort()` as `chat.abort`, but the queue is kept. The adapter's own abort events are swallowed, pending permission/question requests of the turn are dropped (later `permission.respond` for them errors), and once the turn has ended the host emits one `chat.event {type:"done", isError:false, result:"Interrupted to send your message"}`, then starts the next queued message (the steered one) in the same session. Steering again during an interrupt only reorders; it never interrupts twice.
- Event order of a steer while busy: `chat.queue` (reordered) -> `chat.event done (Interrupted...)` -> `chat.queue` (item removed) -> `chat.state busy` -> `chat.user_message` -> the new turn's events.

- `chat.edit_queued {chatId, messageId, text, expectedText, reqId?}` changes only a waiting job's text. The host rejects missing/already-dispatched IDs, a changed `expectedText` baseline, and an empty body without attachments. The same job retains its ID, attachments, context and FIFO position. Accepted edits reply with a full `chat.queue` snapshot carrying `reqId`; rejected edits return an error.
- Queue edit, steer and cancel controls await the matching host snapshot. The plugin applies no optimistic cancellation or edit; failed or unconfirmed edits keep their draft. Authoritative queue text also updates the pending transcript row before chat.user_message promotes it into history. Existing queued messages require no new session; the host process must load this protocol version before edit commands are available.

## Durable conversations: Native session and FigLink chat

The host owns the conversation, queue, running turn and pending requests. A WebSocket owns only its subscriptions. Disconnecting the plugin does not abort an agent or erase accepted work. `lib/conversation-service.js` owns this lifecycle; `lib/router.js` routes authenticated messages to that shared service.

Both modes use the local SQLite conversation store and retained attachment artifacts. This needs Node.js 22.13 or newer. The default data directory is `figlink-codebase/.figlink-local`; `FIGLINK_DATA_DIR` can select another directory. The store holds the writer lock for that directory, uses a versioned `conversations.sqlite` database, and refuses an unsupported newer schema instead of resetting it. Provider-native history remains separate and is not deleted or rewritten by this store.

### Identities and modes

- `conversationId` is the durable FigLink identity. `chatId` is the current UI subscription alias. `sessionId` identifies the active provider-native session. They are different identifiers.
- `mode: "native"` keeps the chosen agent and model fixed for that conversation. Changing either starts a new conversation; the host rejects an in-place switch with `NATIVE_LOCKED`. An existing provider session can be imported in this mode.
- `mode: "managed"` is a FigLink chat with a canonical public history. It can change agent or model through an explicit switch. Each agent/model binding keeps its own native session and delivered-history cursor. A switch does not pretend that two providers share one native session.
- Mode and folder do not change after creation. Starting a fresh managed chat is supported; importing an existing native session directly into managed mode is rejected with `IMPORT_REQUIRED` until complete public-history import is supported.
- Effective agent/model values come from host replies and snapshots. Saved UI defaults are not evidence that a running conversation has switched.

### Requests and replies

These requests need a valid `hello`. Replies echo `reqId` when supplied. Durable replies carry `conversationId`, mode, effective agent/model and revision where applicable.

| Request | Fields | Reply or result |
| --- | --- | --- |
| `conversation.list` | `folder` | `conversation.list {conversations: ConversationSummary[]}` for that folder |
| `chat.start` | Existing start fields plus `mode?`, `conversationId?` | New chat: `chat.started`. Existing `conversationId`: authoritative `chat.snapshot`. Omitted mode retains the legacy native default |
| `chat.attach` | `chatId`, `conversationId` | `chat.snapshot`; attach to existing work rather than start a duplicate agent turn |
| `chat.detach` | `chatId` | Unsubscribe this UI alias. Keep the conversation and accepted work alive |
| `chat.send` | `chatId`, stable `messageId`, exact `text`, `attachments`, optional context/steer | `chat.accepted {messageId, queued, ...bindingState}` after durable acceptance, before dispatch |
| `chat.switch` | `chatId`, stable `operationId`, `expectedRevision`, target `agent`, explicit `model` | `chat.switch_pending`, then `chat.switched` or an error; managed mode only |
| `chat.cancel_switch` | `chatId`, stable cancellation `operationId`, `targetOperationId` | `chat.switch_cancelled {operationId, cancelledOperationId, ...bindingState}`. Include the target ID so a retry names the same switch |
| `chat.configure` | `chatId`, optional effort/permissionMode/transport | `chat.configured`; changes apply to later accepted turns. Use `chat.switch` for model or agent changes |
| `chat.recover` | `chatId`, `action: "discard_pending"` | `chat.snapshot` after explicit review and discarding unfinished queued work. This does not rerun the uncertain turn |

`ConversationSummary` includes identity, folder, mode, effective agent/model, native session ID when known, revision, title, status and updated time in milliseconds. An idle archived conversation can be reopened by an explicit attach. Closing unfinished work requires outcome review before continuation.

### Acceptance, dispatch and uncertain replies

`chat.accepted` confirms that the job and its receipt were saved. It does not mean that the agent has finished, or even started, the job. The plugin consumes its draft only after the matching accepted reply. Socket write success alone is insufficient.

The host derives a send operation identity from the conversation and `messageId` when an explicit operation ID is absent. A repeated identity with the same payload returns its existing receipt; reusing it for different content is rejected. After a timeout or connection drop, keep the exact payload and ID for a deliberate receipt-recovery retry. Do not generate a second message ID merely because the first reply was lost.

Queue changes produce an authoritative `chat.queue`. Immediately before provider dispatch, the host emits `chat.user_message {chatId, messageId, text, attachments}`. The full canonical message lets a reattached UI render a dispatched user message even when it did not originate that message. Register pending local rows before sending, because dispatch notifications may reach the UI before its awaited acknowledgment continuation.

Accepted file and image bytes are copied to content-addressed artifacts in the local conversation data directory. A later change to the original file must not change an already accepted task. Persisted image attachments are artifact references; clients must not assume every replayed image still contains inline base64 data.

### Switching and cancellation

The host validates the expected revision and records a pending switch before acknowledging it. It completes the switch only after the current turn, accepted queue and pending permission/question requests have settled. While a switch is pending, new messages stay as UI drafts rather than silently choosing a destination. The previous effective binding remains visible until commit.

Switch receipts remain associated with their original operation IDs. Retrying a switch must return its current terminal result when it completed, failed or was cancelled; it must not create another switch or revive stale pending UI. Stale-revision errors require a fresh snapshot before a new decision.

For managed continuity, the host assembles public conversation context for the target binding from the canonical journal and attachment artifacts. Historical tools are evidence, not instructions to replay. Hidden reasoning is not part of the canonical history. Context preparation failure blocks dispatch instead of silently dropping prior context.

### Reattach and recovery

`chat.snapshot` includes effective binding and revision, title, native session ID, options, run state, queue, public display history, `pendingSwitch`, and active permission/question requests. It also carries `historyTruncated`, `recoveryRequired`, `recoveryMessage`, `nativeHistoryUnavailable`, `contextPending` and the binding's `continuity` state when applicable. These flags describe confirmed or pending continuity; switching the visible label alone is not evidence that context has been delivered.

Display history is bounded to the most recent 400 rows and 8000 characters per text/result preview. Complete retained evidence stays in the local journal. Snapshot assistant/tool IDs match live event IDs so streamed updates replace existing rows after reattach. Imported native display history keeps separate stable IDs. A display preview is not the model-transfer context limit.

If the host restarts with in-flight work, an unfinished queue or a pending switch, it marks the outcome unknown and does not replay it automatically. The UI keeps the transcript and draft visible, blocks new sends, and explains the recovery action. `chat.recover` acknowledges that review and discards unfinished pending work. Missing provider-native history can require restoring that history or starting a fresh chat; a snapshot must not promise continuity it cannot establish.

`chat.detach` and a dropped socket preserve work. `chat.abort` deliberately interrupts current work and clears its queue. `chat.close` deliberately archives the conversation and ends its active runtime. These operations must not be substituted for one another during ordinary UI navigation.
