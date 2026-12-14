# FigLink chat verification

## QA fixes, browser guidance and development watch · 13 December 2026

Both broad-QA findings below are fixed in source. Accepted-send cleanup now compares complete normalized composer values, including token identities, while allowing sent attachment tokens to disappear during store acceptance. A regression using the real store, delayed acknowledgment and token reconciliation retains a newly attached unsent layer. Saved background drafts use the same guard.

User messages now use the shared Markdown renderer. A position-aware Markdown transform parses the complete source before inserting trusted attachment slots. Headings, emphasis, tables and code retain their structure; interactive chips inside link/code syntax appear after that semantic node. Raw HTML and unsafe URLs remain restricted. Six production server-render tests cover formatting, attachment order, encoded characters, code/link boundaries, empty content and forged slots.

Current validation:

- Runtime/host/bridge suites: **561 passed, zero failed, one native macOS AppleScript test skipped** on Windows, about 52.7 seconds. Includes watcher safety and instruction-delivery coverage.
- UI host/chat/setup/prompt and production Markdown suites: **199 passed, zero failed or skipped**.
- A separate real-filesystem watcher smoke test passed afterward: source saves requested a build/host reload; generated `ui.html` caused no loop. This additional test is excluded from the runtime count above.
- TypeScript, production plugin build and Storybook build passed. Production output was approximately 1,112 KB JavaScript and 128 KB CSS; Storybook retained its large-chunk warnings.
- OpenCode Browse 0.4.0 opened and read a test tab through connected Edge. It verified formatted user-message previews in Light and Dark, contained horizontal scrolling in a narrow table, and an image chip opening its separate dialog. One screenshot attempt timed out while the browser was unresponsive; a later retry succeeded. Browser console capture showed only a missing preview favicon in the inspected flow.

Browser policy is now delivered to built-in Claude/Codex adapters in CLI and MCP transports and to external MCP clients during initialization. The mandatory OpenCode Browse policy and [installation guide](opencode-browse.md) cover inspiration and all Figlink browser work. Adapter fixtures verify delivery, not every live model’s compliance.

`npm run dev` enables UI rebuilds and cooperative idle reload of a launcher-owned agent host. Runtime tests cover busy turns, requests, preparation, queues, approvals, tools, gate uncertainty and running children; failed/superseded source validation and external process ownership are guarded. Relay edits are explicitly deferred to a manual restart. Figma runtime/UI updates still require closing and rerunning the plugin. See [development watch mode](for-developers.md#development-watch-mode).

Limits: this fix pass restarted no live host/provider, sent no real provider turn/handoff, and reloaded no installed Figma plugin. Actual reconnect duration, live-provider continuity through a development restart, installed-plugin rendering of the new bundle, and native macOS behavior remain unverified. The running installation may use older code until its owning launcher/plugin reopens. Browser-policy changes do not automatically update existing provider runtimes’ tool lists or instructions.

## Broad QA pass · 13 December 2026

Daniel requested QA of the whole Figlink plugin after changing attachment chips to muted outlines. Testing the current Windows checkout with Node v24.21.0 found two defects; passing automated checks do not establish a clean release.

| Check | Current result |
| --- | --- |
| Runtime, host, relay, MCP and plugin mock suites | 533 passed, zero failed, one native macOS AppleScript test skipped. Ran with test concurrency capped at four; about 48 seconds. |
| UI host, chat-view, setup and prompt logic suites | 187 passed, zero failed or skipped. Separate from the runtime suite above. |
| TypeScript | Passed. |
| Production plugin build and runtime entry syntax | Passed. The build embedded approximately 1,110 KB JavaScript and 128 KB CSS. |
| Static Storybook build | Passed, with warnings for chunks larger than 500 KB. |
| Chip source whitespace check | Passed. |

Native Edge inspection of production component fixtures confirmed muted outline chips in Light and Dark, layer-click fixture feedback, the separate image dialog, and visible missing-layer recovery. Keyboard Down/Enter selected a session and changed Start chat to Resume chat. A rejected queued-message Save preserved the edited text and showed recovery feedback. Authentication-error and 280 px connection fixtures rendered; the model menu opened. Shift+Enter created a second composer line, and Enter submitted both lines to the isolated fixture and cleared the input.

In the installed Figma plugin, Status reported both Figma link and built-in chat connected. Status/Chat switching and resizing worked; the original size and Chat tab were restored. The installed plugin stayed at setup without reload, live model turns, selection-navigation or canvas mutations. Browser-extension access was unavailable, so visual interaction used native window controls. No automated accessibility audit, native macOS run, real provider handoff, performance measurement or complete installed-plugin journey is claimed.

### Open findings

1. **New unsent layer can disappear during send acknowledgment.** `chat-ui/src/components/chat-view/ChatComposer.tsx` clears the draft after acceptance by comparing only `getComposerText`. New selection tokens have empty text. An isolated regression using the real store, attachment action and reconciliation functions delayed a send of `Review this layout` while a layer was attached at caret offset 7 before screenshot export completed. The original message contained zero attachments; the store correctly preserved the new layer after acknowledgment. Applying the exact production composer reset then caused reconciliation to remove that unsent layer. Compare the complete submitted composer value, including token identity, before clearing it. Reproduction used real functions and the production reset condition, not mounted React/Figma interaction.
2. **User Markdown displays literally.** Native Edge inspection of `pages-figlink-production-markdown--user-bubble` showed raw heading markers, emphasis and Markdown links. `UserMessage` renders its text parts directly, unlike assistant Markdown. This contradicts the shared design-system README's stated user/assistant formatting contract. Restore Markdown presentation while preserving attachment positions and original source text.

Neither finding was fixed during this QA pass. No existing conversation database or running host was modified.

## Resume and source-linked selection attachments · 13 December 2026

The integrated runtime/host suite passed 533 tests with one platform-specific skip; all 150 UI/setup tests passed. The UI typecheck, production build and Storybook build passed. Initial concurrent build/test runs hit short existing mock-dispatch timing bounds; the affected suites passed alone and the complete bounded runtime run subsequently passed. Contract fixtures were updated for returned page/node IDs and one-image-per-source capture.

Coverage includes confirmed same-current-chat resume without session replacement or message dispatch; failed resume preserving setup/drafts; four-node capture with four screenshots; per-source export errors and missing-image retry; count/byte limits; original ID/name stability during async exports; removal and chat-switch races; saved capture flags clearing on return; historical source identity; correlated simultaneous navigation; cross-page viewport reveal; deleted nodes; and safe cross-file URLs.

Native Microsoft Edge review used production NodeChip/ImageChip component fixtures in light and dark themes. Clicking the layer chip produced fixture selection feedback, clicking the screenshot opened its own dialog, and a missing-layer fixture showed a recoverable error with Retry. Browser-extension access was unavailable, so native UI observation was used. These fixtures do not verify installed-plugin reloading or live Figma node jumps. No user message, live node mutation or uncertain historical operation was replayed during verification.

## Destination-aware handoffs and button alignment · 12 December 2026

The host suite passed 340 tests with one platform-specific test skipped. All 125 UI host tests, the UI typecheck, production UI build and static Storybook build passed. Focused coverage includes unknown native limits, occupied resumed context, bounded checkpoints with complete source archives, retained oversized lifecycle references, queue edits/cancellation during asynchronous preparation, and stop/recovery with adapter replacement. Two pre-existing image-handoff fixtures were given explicit synthetic destination budgets/counting so their image-retrieval assertions remained independent of budget discovery.

Native controls-only probes sent no user/model turns. Codex returned an estimated 475,000-token effective catalogue limit; Claude returned a reported 1,000,000-token window and 20,185 occupied tokens. The opt-in three-turn live harness then passed Claude `haiku` → Codex `gpt-6.2-sol` → Claude `haiku`, preserving both invented codewords and Claude's native session identity. These results cover one installation, not universal provider limits or large-history quality.

The shared React Button now uses explicit centered text, zero vertical padding and consistent single-line metrics; queued Save no longer applies a one-off vertical translation. Rendered Microsoft Edge checks covered text sizes, full-width primary labels, icon-and-label, disabled/loading and small Save variants in light/dark examples, plus narrow production Connect and dark authentication-error controls. Labels appeared centered in those checked states. The browser extension host was unavailable, so this review used native browser screenshots. The installed Figma plugin was not reloaded during this check.

Updated on 2026-12-09. The user approved tests and checks after the implementation pass. Current validation and the earlier native-session baseline remain separate. It does not certify the complete installed Figma experience, every interaction state or VS Code session listing.

## Current approved validation

| Check | Evidence | Result and limits |
| --- | --- | --- |
| Integrated workspace suite | Implementation team ran `npm test` from `figlink-by-danielfransix/` after integration | **360 passed, zero failed, zero skipped**, about 31.9 seconds. Authoritative aggregate; do not add earlier baseline or focused subsets. |
| Chat UI types and host tests | Implementation team ran the configured TypeScript check and chat UI host tests | TypeScript passed; **83 UI host tests passed**, included in the aggregate above. Types/tests do not verify rendered layout or pointer behavior. |
| Final production plugin build | `npm run build` from `figlink-codebase/chat-ui/` | Passed; the embedded production bundle reports approximately **1,037 KB JavaScript and 124 KB CSS**. Bundling does not verify runtime performance or layout. |
| Final Storybook bundling | `npm run build-storybook` from `design-system/` | Passed with Storybook 11.0.3 and Vite 7.3.8; 5,511 modules, about 23.6 seconds. The workshop reports chunks above 500 kB, including the accessibility library, upstream-kit evaluation and documentation/runtime chunks. No dedicated lint script or ESLint/Biome/Stylelint/Prettier/Oxlint configuration was found in the reviewed FigLink/design-system packages; no new toolchain was added. |
| Runtime entry syntax and local ignore rules | Implementation team ran `node --check` for `start.js`, scoped `git diff --check`, and `git check-ignore` for the private instructions/data paths | Passed. The diff check covers the selected tracked files; Git's LF→CRLF notices were advisory. The root private `AGENTS.local.md` and `.figlink-local/` database paths are ignored. This does not certify a clean clone, existing Git history or all private-file exposure. |
| Real managed agent handoff | Root agent ran the explicit opt-in `agent-host/test/managed-cli.manual.js` harness | Three synthetic read-only turns passed: configured Claude `haiku` → Codex `gpt-6-luna` → Claude `haiku`, in one conversation with two bindings. Claude retained its original native session ID and recalled information introduced during Codex's turn. Turn times were about 6.56s, 12.42s and 4.90s. This is one small continuity check, not a model-quality or token-savings benchmark. |
| Production session-picker rendering and keyboard selection | Root agent used native Edge computer use against the static Storybook preview | The picker rendered with a distinct neutral container and right-aligned selection marks. Arrow Down then Enter selected `Design workspace 1`, and the action changed to Resume chat. Other states and full flows were not certified by this observation. |
| Preview serving | Static build served separately from the development server | `http://127.0.0.1:6011/` served the built workshop. The existing development server on port 6006 served its manager/index/iframe and module entry routes, but its story iframe remained on a spinner during review. Static rendering worked; the development-server issue remains unresolved. |

The real-agent harness used a separate temporary synthetic workspace and local database. It did not use tools or modify a Figma file, touch the user's real conversation database, or delete provider-native history. This documentation owner ran only the Storybook build, read-only tooling/source inspection and local preview serving; the root agent supplied the consolidated suite, typecheck, real-turn and visual evidence.

### Reviewable preview routes

While the static preview server is running:

- [Conversation](http://127.0.0.1:6011/?path=/story/pages-figlink-production-chat--conversation)
- [Session picker](http://127.0.0.1:6011/?path=/story/pages-figlink-production-session-picker--new-session)
- [Many sessions](http://127.0.0.1:6011/?path=/story/pages-figlink-production-session-picker--many-sessions)
- [Queued messages](http://127.0.0.1:6011/?path=/story/pages-figlink-production-queued-messages--stacked-messages)
- [UI state catalog](http://127.0.0.1:6011/?path=/story/pages-figlink-ui-state-catalog--all)

These are source-backed component fixtures. The built index has no dedicated full conversation-mode/handoff story. Native/managed mode behavior is covered by host/store tests and the small real-agent harness above, rather than a claim that every mode transition was exercised in Storybook. Building the accessibility addon does not run an accessibility test.

## Historical native-session baseline

| Check | Evidence | Result |
| --- | --- | --- |
| Existing plugin, relay, MCP, host and chat-store behavior | `npm test` from `figlink-by-danielfransix/`, before the session-reader change | 172 tests passed, zero failed; about 30.7 seconds. |
| Host behavior after the session-reader change | `npm test` from `figlink-codebase/agent-host/` | 27 tests passed, zero failed; about 0.8 seconds. Includes three new session fixture tests. |
| Claude session discovery and resume arguments | `agent-host/test/sessions.test.js` | Reads fixture conversation files for the selected folder, preserves native IDs, ignores empty conversations and unrelated folders, and passes the ID to `--resume`. |
| Codex session discovery and resume arguments | `agent-host/test/sessions.test.js` | Reads fixture rollout files, preserves native IDs, filters unrelated folders, and passes the ID to `exec resume`. |
| Codex session titles | `agent-host/test/sessions.test.js` | Supports `event_msg/item_completed/UserMessage`, `event_msg/user_message` and `response_item/message` with the user role. Removes the FigLink instruction prefix. Skips empty messages and developer messages. |
| Installed CLI capabilities | Local `--version` and `--help` output | Claude Code 2.1.302 exposes `--resume` and `--no-session-persistence`. Codex CLI 0.171.0 exposes `exec resume` and `--ephemeral`. Neither adapter opts out of persistence. |

The fixture tests run the real adapter readers against a temporary home. They do not read the user's conversation history, change environment variables, invoke an agent turn, or contact a model. Existing host smoke tests use a fake adapter and local WebSockets; their permission/question coverage does not establish real CLI behavior.

## Earlier session-reader change

Codex's session picker previously extracted titles only from one rollout record format. Native `user_message` and `response_item` user records therefore appeared as `Untitled`. The reader now supports those formats. CLI execution, storage paths, session IDs and resume arguments are unchanged.

## Native resume and managed conversation boundaries

The native adapters use the CLIs' native conversation IDs and persistence paths. Claude reads `~/.claude/projects/<encoded-folder>/*.jsonl`. Codex reads the configured Codex home, or `~/.codex`, under `sessions/`. The plugin can select a discovered conversation and ask the appropriate CLI to resume its native ID. FigLink-managed conversations now also use the installation-owned SQLite journal and host-owned bindings; the earlier native session-reader fixtures alone do not prove that managed context transfer works.

This supports native resume by construction and fixture checks. It does **not** prove that a conversation started by FigLink appears in a particular VS Code extension. Extension discovery, filters, profile/home settings and refresh behavior still require a native app check. No extension-specific session migration or registration is implemented here.

Codex uses non-interactive `exec`. Its adapter emits no interactive permission/question prompts. `manual` and `plan` map to a read-only sandbox; they do not mean that Codex can ask for approval inside the plugin. Claude uses the stream protocol for permission and question round trips. Live behavior still needs the checks below.

## Remaining checks inside Figma and VS Code

1. Start FigLink with the documented `node start.js` workflow. Open the plugin inside Figma, switch to Chat, and pair it using the token printed locally. Keep the token out of screenshots and saved evidence.
2. Choose a small test folder and Claude Code. Start a new chat with a harmless text request. Confirm streaming text, the completion state and a usable native session ID. Close and reopen the chat, select that session, and confirm a follow-up retains context.
3. Select a harmless test frame and explicitly attach the selection. Confirm layer chips and screenshot appear, then send them and check the response. Confirm removing a chip removes that attachment.
4. With Claude Code, exercise a normal permission request using a test folder. Check approve and deny separately. Exercise a question and check that the answer reaches the agent. Do not use unrestricted permission mode as a substitute for these checks.
5. Repeat the basic new-chat, streamed completion and resume checks with Codex. Expect its documented non-interactive sandbox behavior, not Claude's approval/question behavior.
6. Open the same folder and agent profile in VS Code. Refresh the relevant extension's session list. Look for the conversation created in step 2 or 5, matching its native ID where the extension exposes it. Resume the conversation there and confirm its context. Record each agent separately; success with one does not verify the other.
7. If VS Code does not list it, record extension name/version, CLI version, workspace folder, and whether the extension uses the same agent home/profile. Keep the backlog item open. Do not copy or rewrite conversation files to force discovery.

The per-adapter scripts under `agent-host/test/*.adapter.manual.js` launch model calls and are separate from ordinary test discovery. This pass’s recorded live result is the explicit managed-handoff harness above; it requires `FIGLINK_LIVE_SMOKE=1` and is not a `*.test.js` file. Neither kind of harness verifies Figma rendering or VS Code listing.

## Remaining release limits

- Installed-plugin validation is incomplete: Figma Beta was minimized, computer use could not target that window, and launching the app did not expose a targetable window. The browser-extension host was unavailable. Native Edge could review the static workshop, which does not replace installed-plugin checks.
- No native macOS check ran. Platform-specific mocks and source review are not a substitute for running the installation, file dialogs and restore behavior on macOS.
- Native/managed setup, long conversations, repeated handoffs, pending-switch queue behavior, approval expiry, restore recovery, narrow resize, focus/hover states and all themes still need appropriate interaction or integration coverage beyond the checks above.
- Context transfer currently uses exact user context plus relevant event deltas. There is no semantic summarizer, no cross-provider cache guarantee and no demonstrated token/cost saving. Configured model aliases are not always authoritative resolved runtime model/version metadata.
- Preserve the historical baseline separately. These results do not establish every acceptance gate in [the conversation-mode plan](conversation-modes-plan.md); the plan remains open for the outstanding gates.
- Automatic approval review blocked cleanup of seven temporary fixture folders. They were retained; this does not involve the user's real conversation database or provider history. It is a housekeeping limit, not a failed test result.


## Gated steering and queue restart verification · 10 December 2026

The steering implementation verified on this date closed a per-turn FigLink execution gate before requesting native interruption. Admitted calls retained their result channels; superseded calls were rejected. Codex uses App Server and Claude uses the stream-json native interrupt control. Acknowledgement alone does not release the next queued message. Transport timeouts and disconnections remain unknown outcomes, including structured relay/MCP error responses. The gate covers the configured FigLink CLI/MCP routes, not arbitrary external shell processes, other MCP servers or independently launched agents. The 11 December lifetime change below supersedes retirement after every successful turn.

Accepted queues remain in SQLite across host restarts and fresh plugin views. Tests cover Native and Managed conversation IDs, full text, durable file/image bytes, original options/context, Steer order and explicit resume. Reattachment executes nothing. `resume_queued` after review dispatches only unsent jobs; it never replays the uncertain in-flight instruction. A stale recovery acknowledgement cannot overwrite newer busy activity.

Validation: `node --test --test-concurrency=4 "tests/*.test.js" "figlink-codebase/agent-host/test/*.test.js" "figlink-codebase/chat-ui/src/host/*.test.ts"` from the FigLink workspace passed 503 tests, with zero failures and one native macOS-only compilation test skipped. The initial uncapped run hit a test-server startup timeout; the bounded run completed. The chat UI typecheck and production build passed. Gate tests use real loopback WebSocket/HTTP fixtures, including parallel calls, chunked/SSE results, unknown outcomes, caller disconnects, backpressure and upstream MCP session teardown. Adapter tests use controlled provider processes.

Installed Codex App Server protocol smoke checks used an isolated temporary home and initialization/configuration/thread setup, including mock MCP discovery. No model turn, paid inference or live Figma mutation was executed. Live provider/Figma steering and macOS interaction remain unverified. Background shell/subagent lifetime across per-turn provider processes is outside the gate guarantee.

## Attach selection button verification · 10 December 2026

Attach selection is a button-only action. The selection-plus icon, visible Attach label and current selection count replace the hover help and configurable shortcut. Legacy saved shortcut settings are discarded; Send/Steer keyboard controls remain available.

The rebuilt plugin passed browser QA with a mocked Figma bridge and host: the former default and saved custom shortcuts do nothing, repeated button attachments retain distinct inline node chips and screenshots, duplicate nodes are not added, hover/focus show no help popup, and the button disables with no selection or connection. At 320 px, Attach and Send remain visible without horizontal overflow. The send payload retains both selections and excludes chip labels from message text. No live Figma or provider was exercised.

Chat UI typecheck and production build passed. The bounded Node suite passed 532 tests with zero failures and one native macOS-only test skipped.

## Sent attachment display · 11 December 2026

Source changes retain composer image and selection token positions in sent messages, render attachment chips inside the user bubble, and load saved image previews on demand through `chat.attachment_preview`. Legacy attachments without positions appear at the end of the bubble. The production conversation fixture includes inline image and layer chips for both theme previews. The chat production build passed after integration. Tests, typechecks and runtime or visual checks remain paused pending the user's permission; no installed-plugin behavior is certified by this build. The updated preview request requires the updated local host.

Sent user text now renders as composed, with its original whitespace and literal punctuation. Chip positions use the optional raw `displayText`, independently of the trimmed prompt. Sending reads the latest editable document so token order does not depend on a prior controlled-value update. All sent chips use the same height, type size and vertical alignment, with no leading margin. These source changes address edge whitespace, line wrapping and the former difference between badge and image-chip sizes. Legacy messages without saved positions cannot recover their original chip locations.

Preview failure investigation found that the reported image's managed bytes matched its saved hash. No local agent-host listener was present during diagnosis, so the screenshot-time request failure remains unconfirmed. `ImageChip` now retains a specific recovery message for a disconnected, outdated or unresponsive host, missing originals and bad responses. Hover and full-preview states retain a usable media area; image decode failures also produce recovery feedback. The chip uses one native preview button with a separate remove button.

Source tracing also found that canonical queue and dispatch updates discarded the local inline bytes. The client now seeds its bounded, conversation-scoped preview cache from the matching pending send before replacing its image payload with durable references, including during queue snapshot restoration. This permits recently sent images to preview without another host request. A regression test covers canonical queue replacement followed by preview while disconnected.

Daniel approved focused checks and host startup after these source changes. Results: 4 attachment-preview service tests and 57 focused client/queue/layout/error tests passed, including the disconnected preview regression. Chat typecheck and production build passed. An authenticated WebSocket round trip through an isolated production host returned the reported image's 56,844 original bytes, verified by byte comparison and SHA-256. The temporary store was removed; the user's conversation database was not used by that test. The updated local host now listens on port 9002; native Figma Status reported Connected. The installed Chat screen was at setup, so hover, click, popup geometry and Light/Dark rendering have not been observed. Reopening the plugin is still required to load the rebuilt client. This approval covers the focused preview checks in this task.

After checks are authorized, cover adjacent chips, chips between words, chips before or after line breaks at either message edge, attachment-only messages, literal Markdown punctuation, narrow widths, hover and click previews, keyboard activation and dismissal, missing images, retry, reconnect/history restoration, queued dispatch, and matching Light/Dark behavior. Confirm the original image name and position survive dispatch and restoration without duplicating the selection summary.

## Historical image access during handoff · 10 December 2026

Historical images no longer enter the outgoing attachment batch. A handoff retains deduplicated, verified paths and SHA-256 hashes in its inline manifest or complete evidence artifact. Claude and Codex are instructed to inspect relevant originals with their native image tools as needed and report missing or denied access. Current-message images still go directly to the receiving adapter. Native permissions and current-message attachment limits remain unchanged. Ordinary successful continuation still resumes the native session without rebuilding context.

Mocked service tests cover Claude-to-Codex and Codex-to-Claude switches with 31 historical images totaling over 26 MB, preservation of all original bytes and references, direct delivery of the current image, and native continuation afterward. Context-transfer tests cover inline and spilled manifests, deduplication, capability rejection and missing, modified or unsafe original paths. These checks do not establish live provider image-tool permission or installed-plugin behavior.

Validation: the bounded Node regression suite passed 536 tests with zero failures and one native macOS-only test skipped. No running host was restarted or live conversation database edited.

## Subagent capture and runtime retention · 11 December 2026

The reported Codex run launched children through collaboration tools, but FigLink's saved public journal contained no corresponding subagent events. Its adapter recognized one native collaboration item shape. The service also closed the provider runtime and execution gate after each parent turn. A later status query contained only the parent. This evidence identifies gaps in capture and lifetime handling; it does not establish how far each child progressed or prove that every child had the same termination cause.

The new source contract retains capable Codex and Claude runtimes and their gates after confirmed successful parent turns. Child events can continue while the parent is idle, and a later send reuses the live runtime. Runtime retirement, an unexpected provider exit and host restart remain separate from child completion. Their unfinished children show an unknown outcome and are not silently replayed. Stop, Steer, switching and shutdown retain deliberate retirement boundaries. The maintained contract is [Subagent tracking and runtime lifetime](../agent-host/PROTOCOL.md#subagent-tracking-and-runtime-lifetime).

This pass also updates provider event normalization and UI projections so supported collaboration evidence creates named child rows, running spinners and scoped timelines. Provider-forwarded public evidence is the limit: unavailable child detail, private reasoning and incomplete old history are not reconstructed from an assistant's prose.

The first integration pass completed with 280 host tests passed, zero failed and one skipped. The main agent also reported the chat UI typecheck, production build, 105 UI host tests and eight plugin/uncertain-outcome integration tests passed. Earlier test totals describe their dated runs, not validation of these changes. No live provider turn, installed-plugin interaction, host restart or conversation-database edit is claimed by this source update. Focused checks cover collaboration representations, multiple sends on one runtime, late child events, reconnect snapshots, unexpected exit and explicit retirement; live provider behavior remains a separate check.

### Follow-up: durable child history and reply controls

The follow-up extends durable child status and public history across plugin reattachment and host crash recovery. A plugin view does not own an agent runtime: closing or reconnecting that view must retain work in the host. After a host crash, saved progress and results remain available, while unfinished status requires review rather than implying that an old process survived. Restoring the view must not relaunch a provider or replay uncertain work.

Compact child summaries and their latest saved message/tool previews remain reachable outside the recent transcript window. Completed and unknown children retain saved reports too. The compact index is bounded; complete retained evidence remains in the journal. Saved previews establish prior work, while live runtime evidence establishes whether a child is still running.

Assistant replies gain a compact reserved footer with the saved reply timestamp, Copy and Fork on the same row. The row appears on hover or keyboard focus and remains visible on devices without hover. Missing timestamps are omitted; the UI does not invent a timestamp from the current time. Copy uses the original Markdown and reports clipboard failure. Unavailable Fork controls expose a disabled reason. The maintained details are in [Assistant reply footer](../agent-host/PROTOCOL.md#assistant-reply-footer).

Fork creates a separate managed conversation from the complete public journal through a saved, completed main reply. It starts no model turn, inherits no active children and leaves the source work running. The operation receipt and new conversation commit together; the UI retains the receipt identity through dropped replies and reloads. Repeated recovery opens the same saved fork rather than duplicating it. Imported incomplete history and child replies remain outside the fork boundary.

The final host suite completed with 307 tests: 306 passed, zero failed and one skipped. The main agent reported 119 UI host tests, the chat UI typecheck, eight integration tests and the production build passing; the generated JavaScript bundle was approximately 1,087 KB. Focused fixture checks passed for reply metadata (eight), fork behavior (seven), recovery (three), isolation/gates (six) and summaries/restart (eight). These focused counts overlap broader suites; do not add them.

The main agent also inspected isolated rendering in actual Edge at 320 px and 530 px. The footer appeared on hover and keyboard focus without layout movement. Raw Markdown clipboard copying, the Fork callback, its disabled guard and touch visibility passed in that isolated fixture. These observations verify the exercised rendered component behavior, not a live Figma plugin, provider model turn or host crash with real provider children. No live provider inference, installed-plugin validation or real conversation-database mutation is claimed.
