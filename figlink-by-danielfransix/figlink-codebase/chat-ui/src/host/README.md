# src/host: chat state layer

Framework-free client and store for the agent host (`agent-host/PROTOCOL.md`). Only `useStore.ts` imports React.
Tests: `node --test "src/host/*.test.ts"` (Node 24, no build; `src/host/package.json` marks the folder as ESM). Erasable TypeScript only.

## Files
- `protocol.ts` all message and shape types (five permission modes, `chat.configure`/`chat.configured`, `chat/resize`, `chat/size`).
- `shortcut.ts` pure shortcut parse/match/format (`Mod+Alt+Shift+KeyA`, matched on `event.code`).
- `client.ts` `HostClient`: `connect(url, token)`, `request(msg, {timeoutMs, match})`, `send`, `onMessage`, `onStatus`, `close`. Reconnects with backoff, stops on `hello.error`.
- `store.ts` `createChatStore(options)` and `getChatStore()` (shared lazy instance).
- `useStore.ts` `useStore(selector)` and `chatActions()`.
- `composer-keys.ts` pure `composerSubmitMode(event, isMac)` ("queue" | "steer" | "newline" | null) and `isMacPlatform`.
- `fakes.ts` test doubles (fake WebSocket, fake plugin bridge). `standardHost(token, {queue: true})` also emulates busy/queue/steer/cancel; `host.finishTurn(ws, chatId)` ends the turn.

## Using it from components
```tsx
const connection = useStore((s) => s.connection);
const messages = useStore((s) => s.activeChat?.messages);
const { send, respondPermission } = chatActions();
```
Select fields, not new objects, so renders stay cheap.

## Startup sequence
1. `await actions.start()` loads saved settings (`chat/storage-get`, key `settings`, one JSON object) and asks the plugin for the selection (`chat/ready`).
2. `await actions.connect()` uses `settings.token` and `ws://127.0.0.1:9002`; `connect(url?, token?)` overrides and saves the token. Resolves true or false; read `connection` (`auth-failed` means wrong token, no retry) and `connectionError`.
3. Once connected: `checkFolder(settings.folder)` (not automatic), `listModels(agent)`.

## State (`ChatState`)
`connection`, `connectionError`, `hostVersion`, `agents`, `settings`, `settingsLoaded`, `folders`, `folderChecking`, `folderCheck {path, ok, error?, sessions}`, `models {claude, codex}`, `activeChat`, `selection {nodes}`, `selectionImage`, `permissionRequests[]`, `questionRequests[]`, `lastError`.

`draftAttachments` kinds: `image`, `file`, `node` (selected layer), `more` ("+N more", never sent). `settings.attachShortcut` holds the shortcut string.

`activeChat`: `{chatId, sessionId, title, starting, preparing, state: idle|busy, queued, queue, queueNotice?, messages, usage}`.
Message kinds: `user {text, attachments {nodes, names, image}}`, `assistant {text}`, `thinking {text}`, `tool {toolUseId, name, input, status: running|ok|error, result?}`, `notice {text}`, `error {text}`. Every message has a stable `id`.

## Actions (`store.actions`)
`start()`, `stop()`, `connect(url?, token?)`, `disconnect()`, `setSetting(key, value)`, `setModel(agent, model)`, `setEffort(agent, effort)`, `setAgent(agent)`, `configureChat(patch)`, `attachSelection()`, `resizeWindow(w, h)`, `pickFiles()`, `attachPastedFile(file)`, `removeAttachment(id)`, `checkFolder(path)`, `listFolders()`, `listModels(agent)`, `startChat({sessionId?, title?})`, `send(text, {steer?})`, `steerQueued(messageId)`, `cancelQueued(messageId)`, `abort()`, `newChat()`, `respondPermission(requestId, allow, message?)`, `respondQuestion(requestId, answers)`.

- Changing `settings.folder` (via `setSetting`, or `checkFolder` on a good path) sends `chat.close`, clears `activeChat`, pending requests and `folderCheck`.
- `checkFolder` only adopts the folder when the host says ok.
- `send` auto-starts a chat when none exists and sends only the draft attachments (the selection is never attached automatically). Text may be empty when there are attachments.
- `attachSelection()` adds one `node` draft per selected layer (max 20, then a "+N more" chip) and one `image` draft from `chat/export-selection` (waits up to `selectionTimeoutMs`). Re-running replaces the earlier selection drafts. With nothing selected it sets `attachError`.
- `configureChat({model?, effort?, permissionMode?, transport?})` saves the defaults and, if a chat is active, sends `chat.configure` (applies from the next turn). Changing model clears an effort the new model lacks. Model and effort are per agent (current `settings.agent`).
- `setAgent(agent)` saves it; with an active chat it ends it and starts a new one (the UI confirms first when messages exist). `startChat` fills a missing model (Claude `sonnet`, Codex first listed).
- File context: the plugin sends `chat/file-info {fileName, figlinkFileId, fileKey?, editorType, page}` on `chat/ready` and on page change; the store keeps it as `fileInfo`. Every `chat.send` carries `context: {fileName, fileKey?, figlinkFileId?, editorType?, page?, selectionCount}` (`FileContext` in `protocol.ts`), also when `fileInfo` is not yet known (`fileName` is then "Unknown file").
- File key: `effectiveFileKey(state)` = key reported by the plugin (`chat/file-key` or `fileInfo.fileKey`), else `settings.fileKeys[figlinkFileId]` (pasted links, per file), else the legacy global `settings.fileKey` only while `fileKeys` is empty. The legacy key moves onto the first file that reports in (`fileKeys`) and is cleared. A new file reporting in drops the previous file's plugin key. `setCommentFile` saves under the current file id.
- The chat header shows "Working in: <file name>" and, while the real key is unknown, an "Add file link" action (the same `FileLinkField` the comment picker uses).
- `resizeWindow(w, h)` clamps to 320x400 .. 1200x1400 and posts `chat/resize`.
- Resuming a session with an existing `sessionId` (picked in setup, or auto-resume after a reconnect) sends `chat.history` once and puts the items in front of any live rows as `h-<index>` rows (user, assistant, tool). `truncated` adds a leading notice "Earlier messages not shown". It only loads when `messages` is empty, is ignored if the chat changed meanwhile, and a failed request is silently skipped. A brand-new chat never requests history.
- After a reconnect the active chat is re-started with its session id and a notice is added.
- Permission and question requests clear when the chat goes idle or the connection drops.

Tests inject `createChatStore({bridge, createClient, selectionTimeoutMs, storageTimeoutMs})`.

## Queued messages and steer
- Every `chat.send` carries a client-made `messageId`. When the chat is `busy`, `send` adds the message to `activeChat.queue` (`{messageId, text, attachments?}`) and keeps the full outgoing message (text, chips) in a local pending map. It does not enter the transcript yet.
- `chat.queue {chatId, items}` replaces `activeChat.queue` (the host is the source of truth). `chat.user_message {chatId, messageId}` removes the item from the queue and appends the pending message to the transcript, so transcript order matches what the agent saw. Unknown ids are ignored. A send while idle appears in the transcript at once, as before.
- `send(text, {steer: true})` (Ctrl+Enter, Cmd+Enter on Mac) sends `steer: true` only when busy; the host interrupts the turn and sends it next. When idle it is a plain send.
- `steerQueued(id)` sends `chat.steer`; `cancelQueued(id)` sends `chat.cancel_queued` and removes the row at once. Both carry a `reqId`; an `error` reply sets `activeChat.queueNotice` (for example "That message is no longer queued"), cleared by the next `chat.queue` or after 5 seconds.
- The queue and pending map are cleared on chat switch, close and disconnect.
- UI: `components/chat-view/QueuedMessages.tsx` renders one row per queued message above the composer (truncated text, attachment count, "Queued", "Steer", x). It renders nothing when the queue is empty. Keys: Enter sends or queues, Shift+Enter newline, Ctrl/Cmd+Enter steers.
