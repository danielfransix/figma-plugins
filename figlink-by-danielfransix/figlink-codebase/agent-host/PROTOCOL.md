# Figlink agent chat: shared contract

Every build chunk follows this contract. If it is wrong or incomplete, make the smallest sensible choice, record it in your final report, and leave other chunks' files unchanged.

**Durable conversations: Native session and FigLink chat** is the current lifecycle contract, superseding earlier socket ownership, model-change and agent-switching descriptions. Older addenda retain history for other message families.

## What we are building

The Figlink chat panel connects to a local **agent host** (Node, visible terminal) running Claude Code or Codex. The plugin never starts processes.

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
- Always load the user's MCPs. No MCP checklist.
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
    package.json build.js tsconfig.json
    src/main.tsx src/styles.css src/lib/utils.ts      1E
    src/host/{protocol.ts,client.ts,store.ts}         1F
    src/components/**                                 2A
  figma-plugin/
    code.js manifest.json         owner: 1D (additive edits only)
    ui.html                       owner: 1E (marker injection and tab shell only)
```

Rules for everyone: the working tree has the user's own uncommitted Figlink 1.2.0 changes. Make **additive** edits, never reformat, never revert, never commit. Do not touch files you do not own.

## Host websocket: `ws://127.0.0.1:9002` (env `FIGLINK_AGENT_PORT`)

Messages are JSON objects with a `type`. Replies echo an optional request `reqId`.

First message must be `hello`; anything before a valid `hello` closes the socket.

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

Custom answers use an option label or the user's own text as the question's answer string.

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

Adapters send every raw event line to `log()` for the host terminal. Keep stderr noise out of chat (Codex prints other user MCP servers' errors); show it only in the host log.

## Plugin messages (ui.html chat bundle <-> code.js)

Figma delivers `window.onmessage = e => e.data.pluginMessage`; the UI sends with `parent.postMessage({ pluginMessage: msg }, "*")`; code.js listens with `figma.ui.onmessage`. The `chat/` prefix prevents collisions with existing Figlink messages.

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

Start chats with saved defaults. Users choose these settings in the composer's menu, not before starting, and may change them anytime.

- `permissionMode` now has five values: `manual` ("Ask first"), `acceptEdits` ("Accept edits"), `auto` ("Auto"), `bypassPermissions` ("Full access"), `plan` ("Plan"). The Claude adapter passes the value to `--permission-mode` unchanged (the CLI accepts all five). Codex uses App Server with approvalPolicy=never to preserve the existing permission boundary: `manual` and `plan` map to read-only, `acceptEdits` and `auto` to workspace-write, and `bypassPermissions` to danger-full-access. Unsupported server approval requests are refused.
- New client to host message `chat.configure {chatId, model?, effort?, permissionMode?, transport?}`. Any field may be omitted. The host stores the new values on the chat and the adapter uses them from the **next turn** (a turn already running is not changed). Reply: `chat.configured {chatId, model, effort, permissionMode, transport}`. Because each turn is a fresh process (`--resume`), this is easy for Claude; for Codex apply it to the next App Server thread resume/start and turn start.
- Changing the **agent** (Claude or Codex) is not a configure change: it starts a new chat (the UI calls `chat.close` then `chat.start`).
- `Model` may also carry `description?: string`. Claude models stay aliases (fable, opus, sonnet, haiku); the UI also offers a free-text full model name under "More models".
- Selection is no longer attached automatically. The UI sends a selection only when the user clicks the Attach selection button: `node` attachments plus one `image` attachment (screenshot of the first selected layer). The host needs no change for this.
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

Text-only; identical for Claude and Codex.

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

- `chat.send` gains optional `messageId: string` (client-generated, max 64 chars; the host generates one if missing, empty or already queued) and `steer: boolean`. While the chat is busy, `steer: true` puts the message at the FRONT of the queue and interrupts the current turn after active tools finish; when idle it is a plain send.
- Client to host `chat.steer {chatId, messageId, reqId?}`: move a queued message to the front and interrupt the current turn after active tools finish (idle chat: it just runs). `chat.cancel_queued {chatId, messageId, reqId?}`: remove one queued message, replies `chat.queue` (with `reqId`). Both answer `{type:"error", reqId, message:"That message is no longer queued"}` for an unknown or already-sent id.
- Host to client `chat.queue {chatId, items: [{messageId, text, attachments?: number, attachmentDetails?: RestoredAttachment[], context?: FileContext}]}` (full text; the UI truncates only its visual preview) is emitted on every queue change (add, send start, cancel, steer reorder, abort clear, chat close) and once after `chat.started`. `chat.state.queued` stays the count. `chat.abort` still clears the queue.
- Host to client `chat.user_message {chatId, messageId}` is emitted right before the adapter send starts (after the `chat.queue` that removed the item and `chat.state busy`); the UI moves that message from the queue list into the transcript.
- Each production runtime receives a loopback execution gate before dispatch: inherited `FIGLINK_URL` for CLI commands and a capability-scoped streamable HTTP MCP URL. A capable runtime and its gate remain alive across successful parent turns so background children can continue using the routes they inherited. Steer synchronously closes admission. Calls admitted before closure finish and retain their result channels; later calls through the retired runtime return `STEER_SUPERSEDED` and are never replayed. The host waits for admitted calls and provider tool-result evidence before requesting native interruption. A single Figma script is one call; existing parallel calls finish too.
- Codex uses `codex app-server` and `turn/interrupt`; Claude uses the stream-json `control_request` interrupt. An acknowledgement is not completion. The next queued message starts only after the previous turn's terminal boundary is confirmed, in the same native session with a fresh gate. Native interruption rejection, timeout, lost results and unresolved tool outcomes require review and hold the queue. No automatic exec fallback is used. Named inherited FigLink MCP connections are disabled in CLI transport so the configured connection cannot bypass the gate.
- Removing the selected queued message before native interruption cancels the deferred steer and reopens its gate. Stop closes admission but interrupts immediately and clears the queue. After an unconfirmed interruption, another explicit Stop force-closes the old runtime while keeping its outcome unknown for review.
- Expected abort terminal events are swallowed, pending permission/question requests are dropped only when interruption starts, and after confirmed interruption the host emits one `chat.event {type:"done", isError:false, result:"Interrupted to send your message"}`. Non-transient errors are still recorded and prevent a successful interruption report. Steering again during interruption only reorders; it never starts a second interrupt. Other shell tools and unrelated MCP connections are outside the gate's execution guarantee.
- Event order of a steer while busy: `chat.queue` (reordered) -> `chat.event done (Interrupted...)` -> `chat.queue` (item removed) -> `chat.state busy` -> `chat.user_message` -> the new turn's events.

- `chat.edit_queued {chatId, messageId, text, expectedText, reqId?}` changes only a waiting job's text. The host rejects missing/already-dispatched IDs, a changed `expectedText` baseline, and an empty body without attachments. The same job retains its ID, attachments, context and FIFO position. Accepted edits reply with a full `chat.queue` snapshot carrying `reqId`; rejected edits return an error.
- Queue edit, steer and cancel controls await the matching host snapshot. The plugin applies no optimistic cancellation or edit; failed or unconfirmed edits keep their draft. Authoritative queue text also updates the pending transcript row before chat.user_message promotes it into history. Existing queued messages require no new session; the host process must load this protocol version before edit commands are available.

## Durable conversations: Native session and FigLink chat

The host owns conversations, queues, running turns and pending requests; a WebSocket owns only subscriptions. Plugin disconnects neither abort agents nor erase accepted work. `lib/conversation-service.js` owns the lifecycle; `lib/router.js` routes authenticated messages to it.

Both modes use the local SQLite conversation store and retained attachment artifacts. This needs Node.js 22.13 or newer. The default data directory is `figlink-codebase/.figlink-local`; `FIGLINK_DATA_DIR` can select another directory. The store locks that directory for writing, uses versioned `conversations.sqlite`, and rejects unsupported newer schemas instead of resetting them. Provider-native history remains separate and is not deleted or rewritten by this store.

### Identities and modes

- `conversationId` is the durable FigLink identity. `chatId` is the current UI subscription alias. `sessionId` identifies the active provider-native session. These identifiers differ.
- `mode: "native"` keeps the chosen agent and model fixed for that conversation. Changing either starts a new conversation; the host rejects an in-place switch with `NATIVE_LOCKED`. An existing provider session can be imported in this mode.
- `mode: "managed"` is a FigLink chat with a canonical public history. It can change agent or model through an explicit switch. Each agent/model binding keeps its own native session and delivered-history cursor. A switch does not imply a shared native session between providers.
- Mode and folder do not change after creation. Starting a fresh managed chat is supported; importing an existing native session directly into managed mode is rejected with `IMPORT_REQUIRED` until complete public-history import is supported.
- Effective agent/model values come from host replies and snapshots. Saved UI defaults are not evidence that a running conversation has switched.

### Requests and replies

Requests require valid `hello`; replies echo supplied `reqId`. Durable replies include `conversationId`, mode, effective agent/model and revision where applicable.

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
| `chat.recover` | `chatId`, `action: "resume_queued"` or `"discard_pending"` | `chat.snapshot` after explicit review. Resume retains and dispatches only unsent queued work; discard clears it. Neither replays the uncertain turn |
| `chat.fork` | `chatId`, `conversationId`, saved reply `anchorId`, stable `operationId` | `chat.forked` identifies a new managed conversation with `sessionId: null`; it does not attach or dispatch it |

`ConversationSummary` includes identity, folder, mode, effective agent/model, native session ID when known, revision, title, status and updated time in milliseconds. An idle archived conversation can be reopened by an explicit attach. Closing unfinished work requires outcome review before continuation.

### Acceptance, dispatch and uncertain replies

`chat.accepted` confirms saved job and receipt, not agent dispatch or completion. The plugin consumes its draft only after the matching accepted reply; socket write success is insufficient.

The host derives a send operation identity from the conversation and `messageId` when an explicit operation ID is absent. A repeated identity with the same payload returns its existing receipt; reusing it for different content is rejected. After a timeout or connection drop, keep the exact payload and ID for a deliberate receipt-recovery retry. Do not generate a second message ID merely because the first reply was lost.

Queue changes produce an authoritative `chat.queue`. Immediately before provider dispatch, the host emits `chat.user_message {chatId, messageId, text, attachments}`. The full canonical message lets reattached UIs render dispatched user messages they did not originate. Register pending local rows before sending, because dispatch notifications may reach the UI before its awaited acknowledgment continuation.

Accepted file and image bytes are copied to content-addressed artifacts in the local conversation data directory. Original-file changes must not alter an accepted task. Persisted image attachments are artifact references; clients must not assume every replayed image still contains inline base64 data.

Attachments may carry `inlineOffset`, a UTF-16 offset into optional `chat.send.displayText`, which preserves the composer's exact whitespace. Without `displayText`, offsets refer to the canonical `text`. `displayText.trim()` must equal `text`; display padding is limited to 64 KiB beyond canonical text length. Provider execution continues to use canonical `text` only. Image attachments may also carry their original `name`. Display metadata survives acceptance, queue snapshots, dispatch and history restoration; it does not add prompt text. Missing offsets place legacy chips at the end of the message bubble. Editing queued text discards its prior `displayText` so the original display cannot hide an accepted edit.

`chat.attachment_preview {chatId, artifactId, reqId}` lazily reads an image already attached to that conversation. The authenticated response is `chat.attachment_preview {chatId, artifactId, mime, data, reqId}`. The host derives the managed path from its artifact hash, verifies original bytes and caps reads at 25 MB. Missing, changed or unrelated artifacts return `ATTACHMENT_PREVIEW_UNAVAILABLE`. Preview bytes are never added to journal or snapshot payloads.

Node attachments may retain `fileKey`, `figlinkFileId`, `pageId` and `editorType`. User history rows and `chat.user_message` also retain the original optional `context`, allowing older attachments to recover their own source identity. A layer-chip click resolves saved identity before revealing a node. The plugin bridge `chat/select-node` accepts a correlated `requestId` and expected file identity, and returns `chat/select-node-result {requestId,nodeId,ok,error?}`. Cross-file navigation uses `chat/open-node-url {requestId,url}` and its correlated result; only generated HTTPS `www.figma.com/design|board/<fileKey>/?node-id=...` URLs are accepted. Screenshot clicks remain image previews. Unknown origins never fall back to the current file.

`chat/export-selection {requestId,nodeIds,maxDim?}` captures the specified source nodes, not a later live selection. Its `chat/selection-image` response includes `images: [{mime,data,width,height,nodeIds:[sourceId],name}]` and per-node `errors: [{nodeId,name,error}]`; legacy first-image fields remain available. New clients require the matching request ID. One PNG is returned per exportable source; successful captures survive other nodes' failures. The UI reserves detail/image attachment slots before capture, keeps errors visible, prevents sending during capture and saves late results in the original draft scope. The existing 30-item/25 MB message restrictions still apply. A missing screenshot can be retried without duplicating successful ones.

### Switching and cancellation

Before acknowledging a switch, the host validates the expected revision and records it as pending. It commits only after the current turn, accepted queue and pending permission/question requests settle. During a pending switch, new messages remain UI drafts without an implicit destination. The previous effective binding stays visible until commit.

Switch receipts retain their original operation IDs. Retrying completed, failed or cancelled switches returns their current terminal result, never a new switch or stale pending UI. After stale-revision errors, fetch a fresh snapshot before deciding again.

For managed continuity, the host assembles public conversation context for the target binding from the canonical journal and attachment artifacts. Historical tools are evidence, never replay instructions. Canonical history excludes hidden reasoning. Context-preparation failures block dispatch rather than silently drop history. Historical images are preserved in local artifact storage and listed by verified path and hash in the handoff manifest. The receiving agent opens relevant originals with its native image tool as needed; historical image bytes are not resent in the outgoing attachment batch. The history has no aggregate 30-image or 25 MB transfer cap. Current-message attachment validation still applies, and a transport without local-file retrieval cannot accept image history. Native permission restrictions remain in force.

Before managed handoffs, adapter `getContextBudgetCapabilities()` reports effective token limits, known occupied context and capability provenance. Claude uses native `get_context_usage`; Codex uses runtime usage and selected catalogue/configuration metadata. Unknown native limits block; another model's capacity is never substituted. Adapter `measureContextRequest()` accounts for composed text and serialization. Visible text is currently bounded by UTF-8 bytes; image and hidden-overhead accounting is explicitly estimated. The host reserves output and safety space and also enforces a 32 MiB serialization guard below its 1 GiB installation ceiling.

Oversized history uses an extractive checkpoint backed by an immutable archive of complete non-thinking history from sequence zero. Selected records stay exact; coverage lists omissions and the latest lifecycle source even if its payload cannot fit. This is not a generated semantic summary or a lossless in-window copy. The current user turn follows separately; targeted archive retrieval avoids loading every historical event into one context window. The newest historical instruction and source-retrieval safeguards must fit intact. Preparation failure retains the unsent queue.

`context.prepared` is a local journal event recorded at dispatch. `chat.snapshot.contextTransfer` exposes the last preparation report: source/confidence, context and input limits, existing/overhead/output/safety reserves, request bytes and estimated tokens, image uncertainty, `through`, `compacted` and optional extractive checkpoint coverage. It confirms preparation, not execution or provider acceptance. Queue edits during asynchronous preparation invalidate that preparation and trigger a rebuild.

### Reattach and recovery

`chat.snapshot` includes effective binding and revision, title, native session ID, options, run state, queue, public display history, `pendingSwitch`, and active permission/question requests. It also carries `historyTruncated`, `recoveryRequired`, `recoveryMessage`, `nativeHistoryUnavailable`, `contextPending` and the binding's `continuity` state when applicable. These flags describe confirmed or pending continuity; a changed label alone does not prove context delivery.

The ordinary display transcript is bounded to its most recent 400 rows and 8000 characters per text/result preview. Durable child summaries and recent saved work sit outside that window, so snapshots may exceed 400 rows. Complete retained evidence stays in the local journal. Snapshot assistant/tool IDs match live event IDs so streamed updates replace existing rows after reattach. Imported native display history keeps separate stable IDs. A display preview is not the model-transfer context limit.

If the host restarts with in-flight work, an unfinished queue or a pending switch, it marks the outcome unknown and does not replay it automatically. The UI keeps the transcript and draft visible, blocks new sends, and explains the recovery action. `chat.recover {action:"resume_queued"}` acknowledges review, clears only the uncertain in-flight marker and resumes the durably saved unsent queue with its original message IDs, options, attachments and order. `action:"discard_pending"` remains the explicit discard-all alternative. Neither action replays the interrupted message. Queue snapshots after reattachment preserve full text, attachment counts, saved attachment details and the original Figma context. Images/files use durable references rather than retransmitting binary data in every queue update. The full payload remains in SQLite and the managed artifact store. Missing provider-native history can require restoring that history or starting a fresh chat; a snapshot must not promise continuity it cannot establish.

`chat.detach` and a dropped socket preserve work. `chat.abort` deliberately interrupts current work and clears its queue. `chat.close` deliberately archives the conversation and ends its active runtime. Do not substitute these operations during ordinary UI navigation.


## Subagent tracking and runtime lifetime

Public events may carry `agentId` and `parentAgentId`. A `subagent` event describes `{agentId,parentAgentId?,name?,task?,status,report?}`; status is `running`, `completed`, `failed` or `unknown`. These events are journaled and restored as `kind: subagent` history rows. Scoped child messages and tool identifiers prevent child terminal events from finishing parent turns or overwriting sibling tool rows.

Public child identities include a unique runtime prefix. Provider-local aliases cannot merge children from different providers, sessions or retired runtimes. Lifecycle updates merge into the same row, retaining name, task and report when omitted.

Claude projects Agent/Task invocation, forwarded child messages and `task_started`, `task_progress` and `task_notification` lifecycle messages. Tool and task aliases resolve to a stable child identity, including nested parent links. A synchronous Agent/Task result can settle its child; a `run_in_background` acknowledgement leaves it running until a lifecycle notification confirms its outcome. Failed tasks are `failed`; stopped or cancelled tasks and lost runtimes leave an `unknown` outcome.

Codex accepts App Server `subAgentActivity` items and legacy `collabAgentToolCall` items. The installed 0.171.0 schema exposes `agentThreadId`, `agentPath` and kinds `started`, `interacted`, `interrupted` and `completed`; started, interrupted and completed drive lifecycle, while interaction preserves the current status. A `thread/started` notification can also register a child when `parentThreadId` proves ancestry; its `source.subAgent.thread_spawn` metadata supplies a path or name when available. Proven child thread notifications can then update that child's public timeline. Unrelated threads, raw function calls, arbitrary tool-result JSON and unrecognized items cannot register descendants. Detail is limited to provider-forwarded public events. Private child reasoning and encrypted prompt contents are never projected. Prose claims of agent launch or completion create no subagent record.

Adapters that support repeated sends on one live provider process declare `persistentRuntime: true` and expose `runtimeAlive`. After a confirmed successful parent turn, the host keeps that adapter, its event subscriptions and execution gate unless steering is pending. If the turn succeeds before a deferred steer interrupts it, the host drains admitted calls and retires the superseded runtime and gate before dispatching with a fresh capability. The old gate is never reopened for inherited child calls. Parents may be idle while children run. The next parent send reuses a retained runtime; parent completion never implies child completion. Adapters without this capability keep the per-turn retirement behavior.

Options baked into provider startup cannot be changed on a retained process. Configuration changes are rejected with `BUSY` while children are running; when no child is running, the host retires the old runtime so the next accepted send starts with the new options.

Stop, confirmed Steer, conversation close, provider/model switch, host shutdown and failed or uncertain turns retire the affected runtime. Revoke gate admission before retiring the process. An unexpected `runtimeClosed` signal also ends tracking for that runtime. Unfinished children become `unknown`, never `completed` merely because a process ended. Unfinished work after an unexpected closure requires review; it is not restarted or replayed automatically. A socket disconnect or `chat.detach` only removes a UI subscription and does not retire the runtime.

The journal preserves child metadata and public evidence across UI reattachment. A live runtime can confirm a child still runs. After host restart, saved running status cannot prove provider/child survival; restored rows show uncertainty until new authoritative evidence arrives. Retaining a runtime does not guarantee the lifetime of arbitrary shell processes, unrelated MCP servers, or children that the provider itself terminates.

Compact child recovery records are saved with the conversation, independently of the recent transcript window. They retain identity, ancestry, name, task, status, report and lifecycle reason, plus the latest public message and the three most recent tool previews. The index retains up to 256 recent child summaries while protecting running children and their ancestors; older complete evidence remains in the journal when terminal summaries leave the index. Previews are bounded and marked as saved previews when their original rows are outside the display window. They establish saved work, not provider-process survival. A restored running tool preview becomes unknown if its runtime cannot be confirmed.

The UI shows recorded child names, tasks and status, with a spinner only for `running` and local breadcrumb navigation to timelines. There are no child send, Steer or control endpoints. Navigation never starts, resumes, cancels or redirects a child. Historical sessions without child metadata cannot yield complete reconstructed subagent timelines.

## Assistant reply footer

Replies reserve a footer row for timestamp, Copy and Fork, preventing later messages from moving when controls appear. Show it on reply hover or keyboard focus, and always on devices without hover. A saved timestamp is formatted as local hours and minutes, with the complete date in its title. Omit missing or invalid timestamps; never substitute the current time.

Copy writes the reply's original Markdown to the clipboard. If the Clipboard API is unavailable, a native textarea fallback may be used; report denied copying. Fork is supplied by the conversation wrapper. Unavailable Fork stays keyboard focusable with an accessible disabled reason and an inactive handler. Active Fork shows loading. These controls do not expose private reasoning or change child runtime ownership.

Fork accepts a completed, saved main-conversation reply with an authoritative journal anchor, including while later source work is still running. It copies the complete public journal through that reply into a new managed conversation, preserving source timestamps, attachments and provenance. Imported history without a complete journal boundary and incomplete or child replies cannot be forked. The new conversation has no provider session or active children; copied running children become historical unknown outcomes. It uses the selected reply's provider/model and conservative new-chat options. Its first user send delivers historical context through the ordinary handoff path. Copying history dispatches no provider turn or historical tool call; source runtime and subscriptions remain intact.

Fork creation and its operation receipt commit together. Before requesting Fork, the UI saves its operation identity and reuses it after dropped responses or plugin reloads to prevent duplicates. It validates the returned source, anchor and destination, then explicitly attaches the new conversation. If opening fails after creation, retry opens that same saved fork. A delayed completion must not replace a different conversation the user has navigated to meanwhile.

## Addendum (Antigravity): Google Antigravity via `agy acp`

`agent` now also accepts `"antigravity"` (in `hello.ok.agents`, `folder.result.sessions`, `models.list`, `chat.start`, `chat.switch`, `chat.history`, and `conversation-store.js`). Clients treat `agents.antigravity` and `sessions.antigravity` as optional for backwards compatibility with older hosts.

- Runtime: `agent-host/adapters/antigravity.js` spawns `agy acp --process-per-session` over JSON-RPC stdio (`usesExecutionGate: true`, `persistentRuntime: true`, `emitsEvidence: true`). `detect()` runs `agy --version`; `listModels()` runs `agy models` and groups effort-suffixed variants into `{ id, label, efforts }` while preserving non-suffixed models flat.
- Transport and system prompt: in `mcp` transport, the host passes the capability-scoped execution gate URL in `session/new` `mcpServers` (`type: "http"`). In `cli` transport, the isolated worker inherits `FIGLINK_URL`. When `initialize` advertises `_meta.antigravity.systemPrompt.append`, `prompts/system.md` is passed via `_meta.antigravity.systemPrompt.append`; otherwise it falls back to a `<figlink_instructions>` prefix on the first turn.
- Permissions and Steer: `manual`, `acceptEdits`, `auto`, `plan` map to ACP modes `default`, `accept-edits`, `auto`, `plan`; `bypassPermissions` launches with `--dangerously-skip-permissions`. Server-initiated `session/request_permission` calls forward as `permission.request` and answer via `permission.respond`. `abort()` sends `session/cancel` and waits for the in-flight `session/prompt` response (`stopReason: "cancelled"`) before confirming interruption.
- Context budget and history: `getContextBudgetCapabilities()` reads reported `usage_update` (`size`, `used`) from ACP into `antigravityCapabilities()`. `listSessions()` and `readHistory()` use ACP `session/list` and `session/load`.
