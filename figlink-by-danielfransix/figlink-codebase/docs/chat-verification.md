# FigLink chat verification

Updated on 2026-12-09. The user approved tests and checks after the implementation pass. This record separates the current validation from the earlier native-session baseline. It does not certify the complete installed Figma experience, every interaction state or VS Code session listing.

## Current approved validation

| Check | Evidence | Result and limits |
| --- | --- | --- |
| Integrated workspace suite | Implementation team ran `npm test` from `figlink-by-danielfransix/` after integration | **360 passed, zero failed, zero skipped**, about 31.9 seconds. This is the authoritative aggregate; do not add the earlier baseline or focused subsets to it. |
| Chat UI types and host tests | Implementation team ran the configured TypeScript check and chat UI host tests | TypeScript passed; **83 UI host tests passed**, included in the aggregate above. This does not establish rendered layout or pointer behavior. |
| Final production plugin build | `npm run build` from `figlink-codebase/chat-ui/` | Passed; the embedded production bundle reports approximately **1,037 KB JavaScript and 124 KB CSS**. This is bundling evidence, not a runtime performance or layout result. |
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

These are source-backed component fixtures. The built index has no dedicated full conversation-mode/handoff story. Native/managed mode behavior is covered by host/store tests and the small real-agent harness above, rather than a claim that every mode transition was exercised in Storybook. Building the accessibility addon is not an accessibility test run.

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

Codex uses non-interactive `exec`. Its adapter does not emit interactive permission or question prompts. `manual` and `plan` map to a read-only sandbox; they do not mean that Codex can ask for approval inside the plugin. Claude uses the stream protocol for permission and question round trips. Live behavior still needs the checks below.

## Remaining checks inside Figma and VS Code

1. Start FigLink with the documented `node start.js` workflow. Open the plugin inside Figma, switch to Chat, and pair it using the token printed locally. Keep the token out of screenshots and saved evidence.
2. Choose a small test folder and Claude Code. Start a new chat with a harmless text request. Confirm streaming text, the completion state and a usable native session ID. Close and reopen the chat, select that session, and confirm a follow-up retains context.
3. Select a harmless test frame and explicitly attach the selection. Confirm layer chips and screenshot appear, then send them and check the response. Confirm removing a chip removes that attachment.
4. With Claude Code, exercise a normal permission request using a test folder. Check approve and deny separately. Exercise a question and check that the answer reaches the agent. Do not use unrestricted permission mode as a substitute for these checks.
5. Repeat the basic new-chat, streamed completion and resume checks with Codex. Expect its documented non-interactive sandbox behavior, not Claude's approval/question behavior.
6. Open the same folder and agent profile in VS Code. Refresh the relevant extension's session list. Look for the conversation created in step 2 or 5, matching its native ID where the extension exposes it. Resume the conversation there and confirm its context. Record each agent separately; success with one does not verify the other.
7. If VS Code does not list it, record extension name/version, CLI version, workspace folder, and whether the extension uses the same agent home/profile. Keep the backlog item open. Do not copy or rewrite conversation files to force discovery.

The per-adapter scripts under `agent-host/test/*.adapter.manual.js` launch model calls and are separate from ordinary test discovery. The live result recorded for this pass is the explicit managed-handoff harness above; it requires `FIGLINK_LIVE_SMOKE=1` and is not a `*.test.js` file. Neither kind of harness verifies Figma rendering or VS Code listing.

## Remaining release limits

- Installed-plugin validation is incomplete: Figma Beta was minimized, computer use could not target that window, and launching the app did not expose a targetable window. The browser-extension host was unavailable. Native Edge could review the static workshop, which does not replace installed-plugin checks.
- No native macOS check ran. Platform-specific mocks and source review are not a substitute for running the installation, file dialogs and restore behavior on macOS.
- Native/managed setup, long conversations, repeated handoffs, pending-switch queue behavior, approval expiry, restore recovery, narrow resize, focus/hover states and all themes still need appropriate interaction or integration coverage beyond the checks above.
- Context transfer currently uses exact user context plus relevant event deltas. There is no semantic summarizer, no cross-provider cache guarantee and no demonstrated token/cost saving. Configured model aliases are not always authoritative resolved runtime model/version metadata.
- Preserve the historical baseline separately. These results do not establish every acceptance gate in [the conversation-mode plan](conversation-modes-plan.md); the plan remains open for the outstanding gates.
- Automatic approval review blocked cleanup of seven temporary fixture folders. They were retained; this does not involve the user's real conversation database or provider history. It is a housekeeping limit, not a failed test result.
