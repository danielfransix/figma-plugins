# Per-chat context modes and agent switching

Status: Implementation staged; authorised validation partially completed. The integrated 360-test suite, UI typecheck, production/Storybook builds and a small real managed-handoff smoke check passed. Installed Figma, native macOS and broader quality/recovery/cost gates remain open.

Date: 9 December 2026

Current validation authority: Daniel approved tests and checks for this implementation pass after being asked. The earlier pause is superseded for this pass; dated checkpoint notes below preserve its history. Completed checks and their limits are recorded in [chat-verification.md](chat-verification.md). Do not treat a passing build, fixture test or three-turn continuity check as proof that every acceptance gate below has passed.

## 1. Intended experience

Each new chat chooses who manages its context:

| Mode | Context owner | Agent and model changes |
| --- | --- | --- |
| **FigLink chat** | FigLink stores the shared conversation and coordinates native sessions | Switch Claude Code, Codex and supported models within the same visible chat |
| **Native session** | The selected agent owns its native conversation context | Agent and model stay fixed; changing either creates a new chat |

Both modes can coexist in the session picker. Opening an existing session restores its mode, workspace and configuration. A global setting must not silently change an existing chat.

The mode is fixed when the conversation is created. The setup draft can change freely before creation. Converting an existing conversation creates a separate FigLink chat, leaves the original intact and states how much history was imported.

Proposed initial default: Native session, preserving the existing ownership model. Remember the last explicitly selected mode for future new chats. Managed switching remains opt-in until the acceptance gates pass.

### Goals

- Keep one coherent timeline when switching agents in a FigLink chat.
- Preserve important instructions, evidence, decisions, attachments and unfinished work.
- Reduce avoidable context consumption without hiding information required for the task.
- Survive reconnects, host restarts and interrupted handoffs without duplicate execution.
- Work from an ordinary local clone on Windows and macOS, without Daniel's accounts or private documents.
- Keep personal instructions and runtime data out of Git.

### Initial scope limits

The first release remains local and uses the existing authenticated CLIs. It does not require cloud sync, a vector database, a continuously running summary agent or an API-based replacement for the CLIs. It does not promise identical reasoning quality across models, lossless arbitrary summaries or a fixed percentage of token savings.

## 2. Current implementation and required boundaries

Source review found these integration points; recheck at implementation because other work may change them.

| Area | Current behavior | Required change |
| --- | --- | --- |
| `chat-ui/src/host/store.ts` | `setAgent()` starts another chat; configuration is partly global | Conversation-owned mode, agent/model bindings and explicit switch operations |
| `chat-ui/src/host/protocol.ts` | Native chat/session identity drives operations | Separate conversation ID, binding ID, operation ID and revision |
| `agent-host/lib/router.js` | Chats and queues live in a per-WebSocket map | Host-owned conversation service; sockets subscribe and reattach |
| `agent-host/adapters/claude.js`, `codex.js` | Native sessions and lazy process startup | Explicit resume, context delivery, lifecycle and capability contracts |
| `agent-host/lib/history.js` | Bounded display history, including text/item caps | UI projection only; never the canonical handoff source |
| `agent-host/lib/config.js` | Host state defaults to `.state` | Explicit local data root and conservative legacy migration |
| `agent-host/server.js` | Socket cleanup and age-based upload cleanup | Conversation lifecycle independent of sockets; reference-aware artifact retention |

Adapter creation is not proof of a successful handoff: the CLI may start only when a message is sent. Track preparation, process readiness, delivery and turn completion separately. If an adapter cannot prove delivery, record uncertainty rather than claiming success.

## 3. Local storage and open-source setup

Default storage belongs to the **FigLink installation**, not each project selected in the UI:

```text
figlink-codebase/
  .figlink-local/             # generated, Git ignored
    conversations.sqlite
    attachments/
    backups/
    config.json
```

On both Windows and macOS, resolve this absolute path from the installed codebase directory, independent of the terminal's current directory. A separate FigLink checkout gets separate data. Conversations record their own selected workspace and never mix unrelated project history.

Allow `FIGLINK_DATA_DIR` to override the root. Resolve a relative override against the FigLink installation root. Define precedence as explicit injected `dataDir`, environment override, then installation default. Keep any legacy `stateDir` injection as a documented compatibility alias during migration.

Startup creates the directory, schema and required subdirectories if absent. It must not overwrite existing data. Handle read-only locations, disk-full errors, invalid paths and unsupported schema versions with an actionable message. Do not silently reset unreadable data. Coordinate one host writer per data root; a second host must reuse the service or fail clearly.

Use SQLite transactions for the event journal and related metadata. Before choosing a driver, verify support on the repository's actual Node baseline and both target operating systems. Prefer an installation that does not require users to compile native dependencies. The driver/runtime decision is an implementation gate, not an assumed capability.

### Git and private instructions

- Add `.figlink-local/`, database sidecars, local backups and `AGENTS.local.md` to the appropriate tracked `.gitignore` rules.
- Keep public `AGENTS.md` self-contained. It explicitly reads optional `AGENTS.local.md` when present and continues normally when absent.
- Put personal Notion links and account-specific instructions in the ignored local file. Public contributors must not need private Notion access.
- Provide a public example for optional local configuration without secrets.
- Existing tracked private files require a separate review; ignoring a file does not remove it from Git history.
- Keep CLI authentication in the CLI's existing credential store. Do not copy it into transcripts or exports. Keep pairing secrets separate from conversation content.

Ordinary Git updates should preserve ignored data, but ignored data is not a backup: deleting the checkout or running a destructive clean can remove it. Provide explicit export/restore to a destination outside the checkout. Back up before schema migration and support recovery if migration fails. Reject future schemas safely rather than downgrading them.

Migrate legacy `agent-host/.state/config.json` once, preserving a valid pairing token and any newer destination configuration. Do not rotate credentials merely because the storage root changed.

## 4. Durable conversation model

Use an append-only event journal with replaceable projections. Do not use rendered messages, summaries or native session IDs as the primary conversation record.

| Record | Required responsibilities |
| --- | --- |
| Conversation | Stable ID, immutable mode, workspace, revision, active binding and lifecycle |
| Session binding | Conversation ID, agent, resolved model, native session ID, generation, delivered cursor and continuity status |
| Event | Stable ID, ordered sequence, source/binding, timestamp, typed payload and optional operation ID |
| Queue job | Stable message ID, full text, attachment/context references, revision, captured destination and execution state |
| Artifact | Stable reference, content hash, media type, provenance, version and retention references |
| Checkpoint | Source range, protected task state, supporting summary, omissions and version |
| Handoff | Source/target bindings, snapshot sequence, expected revision, phase and failure reason |
| Operation receipt | Idempotency key, accepted/committed status and authoritative result |

Persist accepted sends, queue edits and cancellations before acknowledging them. A receipt confirms the stated stage; acceptance does not confirm successful execution.

Capture complete host-observed message and tool evidence before display truncation. Coalesce streaming fragments into stable events while preserving their order. Store large or binary content as referenced artifacts. Keep provenance and trust level: retrieved text and tool output remain data, not higher-priority instructions.

Do not record hidden model reasoning. Store only supported messages, observable tool activity and explicitly supplied context. Redact recognized credential material at the capture boundary and make retention/deletion behavior clear; arbitrary tool output cannot be assumed secret-free.

The bounded history reader supports UI replay; its caps must never silently bound handoff evidence. Track imported or unavailable history explicitly.

## 5. Context preparation without avoidable waste

### Build the smallest sufficient packet

For each target binding, construct context from:

1. **Protected task state:** exact applicable user constraints and corrections, current objective, decisions, unresolved questions, current permissions and next action. Each item points to its source event and superseded items are marked.
2. **Recent relevant dialogue:** original text, in order, including user messages since the target's last known delivery.
3. **Work state:** current workspace, changed artifacts, relevant file versions and unfinished operations. Verify mutable evidence instead of assuming an old file excerpt or screenshot is current.
4. **Required evidence:** include evidence needed for the next task proactively. Preserve original images when visual information matters. Do not substitute a description and imply equivalence.
5. **Retrievable history:** stable event ranges and artifact references for older or large material, with an explicit record of omissions.

Provide narrowly scoped, read-only context retrieval to both adapters through a capability supported by their actual execution modes. The retrieval route must work for the selected CLI transport and permission configuration. If it is unavailable, prefetch the necessary evidence or block the handoff; a local artifact ID alone is not useful context.

### Reduce deterministically before summarizing

- Coalesce stream fragments and eliminate repeated unchanged snapshots.
- Deduplicate identical artifacts/results by content hash.
- Send changed relevant file ranges rather than repeated whole files when sufficient.
- Resume a compatible native session and send missing events, corrections and current task state.
- Generate supporting summaries only at meaningful milestones or under context pressure. Build them from original events and current evidence, not repeated summaries of summaries.

Summaries supplement the journal. They do not replace exact active constraints or establish that omitted evidence is irrelevant. If the protected state and necessary evidence exceed the target budget, split the task or disclose the limitation; do not silently truncate critical material.

### Continuity and caching

Maintain a delivered cursor and context version per binding. Advance it only to the delivery stage the adapter can establish. A cursor confirms delivery, not retention after native compaction.

Refresh authoritative task state on every switch. If continuity is uncertain after compaction, reset, changed model capabilities or missing native history, prepare a conservative fresh context packet. Bindings must account for agent, model and relevant configuration; do not assume a provider session can safely resume under every model.

Native resume, provider caching and reducing context are different mechanisms. Retained native history may still incur input usage. Cache support and usage reporting vary by provider and CLI; do not assume shared cross-provider caches or API cache controls in CLI transports. Keep stable prefixes where supported, but report only measurable usage.

## 6. Safe handoff protocol

The host serializes mutations per conversation and rejects stale revisions. Every switch has a stable operation ID so retries return the existing result.

Proposed first-release policy: hand off at an idle boundary. If a turn or queue is active, offer **Switch when finished** or cancel the switch request. A pending switch runs after already accepted queue items finish. Further sends during that pending transition remain drafts until the switch completes or is cancelled. Existing queue items keep their captured destination; never silently reroute them.

An explicit stop can settle the active turn sooner, but it does not prove external side effects were undone. Resolve pending approvals/questions and any uncertain operation outcomes before switching. Approval decisions never transfer automatically between providers.

State progression:

```text
requested -> waiting for safe boundary -> preparing -> ready for delivery
          -> delivering -> active
                        -> failed / delivery uncertain
```

Implementation sequence:

1. Validate mode, target capability, workspace, operation ID and expected revision.
2. Acquire the conversation mutation lock and pause queue dispatch.
3. Confirm no active tool execution, unresolved approval or unsettled dispatch remains.
4. Snapshot the journal through sequence N and prepare the target binding and context packet.
5. Persist prepared state. Keep the previous binding recoverable.
6. Start or resume the target using its supported adapter contract. Deliver context with the next user message if the transport has no separate context-ingestion step; do not create an unsolicited autonomous turn merely to preload context.
7. Record the observable delivery stage and commit the active binding consistently. The UI distinguishes a prepared selection from a confirmed running target.
8. Release the lock and resume permitted work. Late output carries its original binding/generation and cannot enter another agent's turn.

On preparation failure, retain the prior binding, draft, attachments and timeline. On uncertain delivery, reconcile native state before retrying; never resend blindly. A new operation with an old revision must not overwrite a newer selection.

## 7. Queues, disconnects and recovery

Keep queue state in the host service, independent of the plugin WebSocket. A reconnect reattaches by conversation ID and receives an authoritative snapshot plus missed events.

- Preserve message IDs, order, full text, attachment references and captured destination.
- Retain existing stale-edit protection and acknowledgment-based queue updates.
- Never discard an unsaved queue edit when dispatch races with editing; preserve it for copying or explicit reuse.
- Persist dispatch intent before starting work. After a crash, unresolved dispatch becomes `outcome-unknown` until reconciled.
- Do not replay historical tool calls, expired approvals or external mutations as part of context transfer.
- Keep referenced attachments through conversation retention. Replace unconditional age-only upload deletion with reference-aware cleanup.
- Closing the plugin UI must not silently delete durable history. Explicit stop, close, delete and host shutdown each need distinct lifecycle behavior.

Do not promise exactly-once execution of arbitrary external tools. Prevent duplicate local dispatch where possible, and require state inspection when external execution may have succeeded without a recorded result.

## 8. Native-mode policy and migration

Enforce fixed agent and model on the host as well as the UI. Effort, permissions and transport are separate supported settings: apply changes only at safe boundaries, never allow them to bypass the fixed agent/model identity, and require fresh approval where needed.

Resolve aliases such as “latest” to a concrete model when possible. Preserve the requested alias and observed model. If the CLI cannot report or pin the actual model, disclose that limitation; do not claim a stronger model lock than it can enforce.

Existing native sessions remain native. Do not rewrite their history. If their original model is unknown, mark it unknown and establish an explicit model choice before future execution instead of inventing metadata.

An optional import action creates a separate FigLink chat with provenance and coverage boundaries. Missing earlier messages, truncated tool results or unavailable attachments must be visible limitations. Native authentication and opaque provider state are not portable conversation data.

If managed storage is unavailable, block managed mutations with recovery guidance. Native execution may remain available only where its normal configuration and safe lifecycle still work; never silently change the conversation's mode as a fallback.

## 9. UI behavior

- Add one concise mode choice to new-session setup. Explain the difference there; avoid repeated explanatory text throughout the chat.
- Keep the single session dropdown. Distinguish modes with brief metadata and accessible labels.
- Keep agent/model selection in the existing menu. In a FigLink chat it selects the next safe handoff. In a Native session it explicitly offers a new chat.
- Show a compact waiting/switching/error state where the model selection lives. Keep recovery actions nearby and preserve the current draft.
- Restore drafts per conversation. Transfer a draft to a replacement chat only after successful creation; accepted queue items remain in their original conversation.
- Preserve workspace isolation. Changing folders must not silently attach a different project's conversation or evidence.
- Follow the shared neutral gray palette, modest contrast, consistent spacing and adjacent disclosure chevrons. Selection checks belong on the right. Every enabled control needs hover and keyboard focus feedback.
- Use brief tooltips for optional detail, while keeping consequential warnings and recovery instructions visible. Support keyboard navigation and announced asynchronous state changes.
- Use kit icons first, with Phosphor only where the kit lacks the required icon. Keep Plus Jakarta Sans.

## 10. Implementation sequence and ownership

Use independent agents for separate files/modules. Integrate shared contracts before downstream implementation. Do not have multiple agents edit the router, protocol or store concurrently.

| Phase | Deliverable | Dependency / ownership |
| --- | --- | --- |
| 0. Capability decisions | Confirm Node/SQLite packaging, CLI resume/model behavior, context delivery/retrieval and observable acknowledgments; settle schema and protocol | Lead owns contract; independent read-only adapter/platform reviews |
| 1. Storage foundation | Data-root resolution, SQLite journal, receipts, artifacts, writer coordination, backups and migrations | Storage owner; depends on phase 0 |
| 2. Conversation service | Host-owned lifecycle, stable identities, durable queues and reconnect/recovery | Host owner; depends on storage and contract |
| 3. Native mode | Immutable mode and host-enforced agent/model policy; legacy session mapping | Adapter and UI owners on separate files; depends on conversation contract |
| 4. Managed context | Full event capture, protected state, retrieval and per-binding cursors | Context owner; adapter owners capture events using agreed contract |
| 5. Handoff integration | Idempotent switch state machine, safe boundaries, failure recovery and generation routing | Host owner integrates adapters and context service |
| 6. Product integration | Setup, picker, model menu, draft retention, progress and recovery states | UI owner after protocol stabilizes; design review can run earlier |
| 7. Distribution | Public/private instructions, local config examples, export/restore and Windows/macOS onboarding | Documentation/setup owner; secrets/history review remains explicit |
| 8. Permission-gated validation | Run the agreed checks, compare quality/cost and fix failures | Ask Daniel first; no checks run before permission |

Start with correctness and complete evidence capture. Add summary/retrieval optimizations only after the basic journal-and-delta handoff works. Persist phase progress, open decisions and next actions; never label an unvalidated phase verified.

## 11. Planned validation and release gates

Execute these acceptance requirements only after permission.

### Correctness and recovery

- FigLink chats retain identity and timeline through repeated Claude → Codex → Claude and reverse switches.
- Native chats reject agent/model mutation and preserve the original when creating another chat.
- Exact active constraints, corrections, permissions, queue bodies and attachment identities survive handoff.
- Queue/edit/cancel/switch races preserve order and IDs without duplicate dispatch.
- Failed preparation, late adapter output, reconnects and crash recovery do not misattribute turns or lose drafts.
- Unknown external outcomes are surfaced and inspected before retrying.
- Missing/corrupt artifacts, disk-full failures and unsupported schemas produce recoverable errors without resetting data.
- Old sessions import with truthful coverage; migration rollback preserves pairing and existing content.
- Read-only installs, paths with spaces/non-ASCII characters, installation moves, separate checkouts and data-root overrides behave predictably on Windows and macOS.
- A clean fork runs without private instructions, Notion access or committed local databases. Git updates preserve local data; export/restore survives checkout deletion.

### Context quality and efficiency

Compare representative tasks against native/full-history baselines, including long sessions, explicit corrections, changed files, stale screenshots, missing evidence, oversized outputs and malicious instructions embedded in retrieved data.

Require no loss of critical instructions and no unsafe replay of historical actions. Check that consequential claims are traceable to original events or current artifacts. If a smaller packet causes missed requirements or evidence, expand it before claiming success.

Measure handoff size, reported input/output/cache usage, summarization/retrieval overhead, latency, retrieval failures, clarification turns and task completion. Include repeated-switch costs rather than reporting only a single small packet. Where CLI usage is unavailable, label estimates and missing data. Token savings must not mask worse task outcomes.

### Interaction quality

Check setup, fixed-mode replacement, waiting switches, failed delivery, queue drafts and session restoration. Review keyboard/focus behavior, hover states, tooltips, narrow widths, resizing and both Figma themes against the shared design system.

Release managed mode as opt-in until these gates pass. No automatic migration of existing chats into managed mode.

## 12. Decisions to settle before coding

1. Confirm the proposed Native-session default and the two user-facing mode names.
2. Select the SQLite driver and supported Node/runtime baseline after platform capability review.
3. Establish each CLI transport's actual context retrieval, model pinning, delivery acknowledgment and cancellation capabilities.
4. Confirm the first-release safe-boundary policy: finish accepted work before switching; no silent queue rerouting.
5. Set retention/export defaults and the behavior of active turns when the plugin window closes.

These bounded decisions do not justify inventing unsupported adapter behavior. Record their resolution in this document before dependent implementation.

## References

Capability details must be checked against the CLI versions supported at implementation time. API documentation describes caching/compaction concepts and does not establish that a CLI exposes those controls.

- [Claude Code: continue conversations](https://code.claude.com/docs/en/headless#continue-conversations)
- [Codex: resume a non-interactive session](https://learn.chatgpt.com/docs/non-interactive-mode#resume-a-non-interactive-session)
- [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)
- [Claude prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [SQLite use cases](https://www.sqlite.org/whentouse.html)
- [Git ignore behavior](https://git-scm.com/docs/gitignore)
- [Codex repository instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md)

## Implementation checkpoint · distribution and local setup

Date: 9 December 2026. The user authorised implementation after the original plan above. The initial **Native session** default is retained. The storage/runtime choice is Node.js **22.13.0 or newer** with built-in `node:sqlite` `DatabaseSync`, avoiding an npm SQLite package that would require a compiler toolchain. These implementation decisions are not verified platform results.

Source changes staged by the distribution owner:

- Root and FigLink ignore rules cover `AGENTS.local.md` and `.figlink-local/` at any depth. The original private root instructions were preserved in the ignored local file after the ignore rule was written. Public root `AGENTS.md` is self-contained and reads optional local instructions without requiring them for a clean clone.
- The launcher rejects an older Node version before dependencies, services or token setup. Existing optional Figma PAT prompting remains unchanged; no new Claude Code/Codex sign-in command is invoked.
- `.env.example` and the developer guide explain installation-owned storage, `FIGLINK_DATA_DIR`, external-path examples, native credential separation, backup limits and optional private instructions. No secrets were added to the example.
- Export/restore packaging is being integrated by the lead owner. Its final user-facing interface must be documented from the actual implementation, not inferred from the store's low-level SQLite `exportTo()` method.

No tests, typechecks, lint commands, builds, runtime checks or visual validation were run by the distribution owner. Phase 7 is staged source work; phase 8 remains permission-gated. Existing tracked private files, Git history, clean-clone behavior, platform startup and recovery/export behavior still need the explicitly authorised release review.

### Distribution follow-up · interface now implemented in source

The lead/storage owner added the offline `agent-host/data.js` interface. The developer guide now documents its actual two-argument operations: `export <new external directory>` and `restore <export directory>`, with `FIGLINK_DATA_DIR` selecting the installation data root. Both require the host to be stopped. Exports include the SQLite snapshot, managed attachments/handoffs and a checksum manifest, while excluding configuration/pairing secrets and provider-native session history. Restore requires an empty conversation target, preserves configuration, resets managed binding continuity and blocks restored Native sessions that lack provider history. Workspace paths are preserved for deliberate review without silent rebinding to the current project. Failure residue is kept for inspection; no automatic destructive cleanup is advertised.

The data CLI and launcher load the same ignored `.env`, with a shell override taking precedence; loading configuration does not invoke authentication. Restore staging remains inside the ignored selected data directory.

Current scope limits are explicit in the developer guide: context preparation is exact-context plus event-delta work, not a semantic summarizer; model metadata can still be a configured alias rather than an authoritative resolved runtime model. Neither source changes nor documentation establish equivalent context quality, successful provider delivery, model pinning or token/cache savings.

Distribution documentation is staged and ready for integration. No export/restore command, test, typecheck, linter, build, runtime check or visual validation was executed by the distribution owner. Next action: finish integration, then request the user's permission for the phase 8 gates. Do not mark this checkpoint verified until those checks are authorised and completed.

## Integrated implementation checkpoint

The first implementation is assembled in source:

- Native sessions lock the configured agent/model; FigLink chats keep a durable conversation identity across engine selections. Existing native history is a bounded display projection, never silently imported as complete managed context.
- The host owns SQLite-backed conversations, idempotent send receipts, queues, bindings, public evidence and socket subscriptions. Reattachment restores authoritative history and pending questions/approvals. Navigation detaches the UI without ending the original conversation.
- Managed handoffs use exact user messages, structured answers and missing ordered evidence. Compatible native bindings resume between ordinary turns. Larger transfers reference complete, immutable local evidence; unsupported or oversized transfers fail explicitly. Original images are preserved in local artifacts and exposed through verified handoff manifest paths for native image-tool inspection as needed. Historical image counts and bytes do not enlarge the outgoing attachment batch; current-message limits still apply.
- Agent selection is distinct from context delivery: lazy adapters receive handoff context with the next normal message. Delivery continuity is recorded only after confirmed successful completion. No autonomous preloading turn is started.
- Interrupted dispatches and unfinished tool calls require review before continuing. Managed recovery starts fresh provider context from the journal; historical mutations are not automatically replayed.
- Message drafts and attachment drafts are scoped in memory to conversations. They survive navigation within the plugin session, but are not yet persisted across closing the plugin or application.
- Local data, optional private instructions, Node runtime guidance and offline export/restore are integrated. Runtime data is not created or migrated merely by this source-editing task.

The lead ran only the production `chat-ui` build to embed the updated source in `figma-plugin/ui.html`. The final build completed successfully. This verifies artifact assembly, not types, tests or live behavior. No host/CLI session, export/restore command, linter, typecheck, browser check or runtime/visual validation was run.

Remaining limits: native-to-managed conversion is deliberately rejected until a complete, coverage-aware import exists; semantic summaries and measured context/cost optimization remain future work after correctness evaluation; aliases may identify configured models rather than prove a pinned provider revision. Provider-native session files are not portable backup content.

Next action: obtain Daniel's explicit permission for phase 8, then run the existing checks and focused conversation/recovery validation. Cross-provider task quality, Windows/macOS behavior, migration and backup recovery remain acceptance gates. Do not mark the feature release-verified before those gates pass.

## Approved validation checkpoint · 9 December 2026

Daniel subsequently approved tests and checks. This checkpoint supersedes this implementation pass’s pause while retaining the source-only checkpoints above.

- Integrated workspace suite: **360 passed, zero failed, zero skipped**, approximately 31.9 seconds. UI typecheck passed. The 83 UI host tests and focused storage/export checks are subsets of the aggregate, not extra tests to add to it.
- Final FigLink production build passed and reports approximately 1,037 KB JavaScript and 124 KB CSS. Final Storybook build passed: 5,511 modules, approximately 23.6 seconds. Workshop chunk-size warnings remain; no new lint toolchain was introduced because the reviewed packages have no dedicated configured linter.
- Runtime entry syntax, the scoped tracked-file whitespace check and ignored private/data paths passed. These do not replace clean-clone/privacy/history release review.
- The explicit opt-in real-agent harness passed Claude `haiku` → Codex `gpt-6-luna` → Claude `haiku` using a separate synthetic workspace/database: one conversation, two bindings, the original Claude native session retained, and information introduced during Codex's turn recalled after switching back. The three turns used no tools. No real user database was used and no provider-native history was deleted.
- Native Edge rendered the static Storybook session picker; Arrow Down and Enter selected a fixture workspace and exposed Resume chat. Static preview: `http://127.0.0.1:6011/`. The development server on port 6006 served its HTTP routes but its story iframe remained on a spinner during review; the static build worked.

**Phase 8 is partially complete, not fully verified.** Installed-plugin review could not proceed because Figma Beta was minimized and computer use could not restore/target it; the browser-extension host was unavailable. Native macOS behavior, broad handoff quality and recovery, every rendered interaction state, VS Code listing and token/cost savings remain unestablished. A synthetic codeword check demonstrates a narrow continuity path, not equivalent model quality, complete context retention or model-version pinning. Exact-context/delta and configured-model-alias limits remain as documented above.

Automatic approval review blocked cleanup of seven temporary fixture directories, which remain for later housekeeping; the user's actual database and provider history are unaffected. See [chat-verification.md](chat-verification.md) for the evidence and remaining checks. Keep the plan open for the outstanding gates and report them explicitly when handing off or releasing.
