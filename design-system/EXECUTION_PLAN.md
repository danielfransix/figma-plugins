# Shared design system and FigLink redesign

This is a dated execution history. Permission pauses, pending checks and server availability describe their checkpoints, not current instructions. Follow the current task's authorization and consult [verification records](../figlink-by-danielfransix/figlink-codebase/docs/chat-verification.md) for later evidence.

Source request: Daniel, 2026-12-09. Build a reusable Storybook design system organized by Brad Frost's levels, apply Figma's style to FigLink, and parallelize independent backlog work. Other plugins are future consumers. Prefer kit icons; use Phosphor only for missing purposes.

## Outcome and completion checks

- Shared semantic tokens use Figma's CSS variables with `themeColors: true`.
- One Storybook workshop shows foundations, atoms, molecules, organisms, templates and realistic pages.
- FigLink consumes the shared production styles, including chat and status surfaces.
- Storybook, chat typecheck/build and appropriate existing functional checks pass.
- Preserve existing uncommitted work. Do not migrate other plugins.
- Record verification limits, especially installed Figma and VS Code session checks.

## Ordered work and ownership

| Order | Work | Owner | Status |
| --- | --- | --- | --- |
| 1 | Read repository, Notion instructions and supplied references; identify open work | Main | Done |
| 2 | Tokens, native shared components, Storybook, kit evaluation, icon registry and guidance | Shared system agent | Done |
| 3 | FigLink chat UI theme, shared controls and icon adoption; production preview fixture | Chat UI agent | Done |
| 4 | FigLink status surface, themeColors and offline shared asset embedding | Main | Done |
| 5 | Independent backlog verification, existing tests and exact manual checklist | Backlog checks agent | Done for automated checks; manual checks remain below |
| 6 | Integrate agents, inspect actual preview, build and report results | Main | Automated checks passed; visual review remains open |

Independent owners edit distinct files in parallel; integration and final checks follow dependent edits. This local plan has no authorization for automatic repository plan saves to shared Notion memory.

## Remaining manual checks

Historical instruction for this checkpoint: finish requested changes and ask Daniel's permission before tests or validation. Plugin-update builds were allowed; tests, typechecks and visual validation awaited permission.

Open the rebuilt FigLink plugin in Figma. Confirm live light/dark theme changes, narrow widths, keyboard focus and connection/status/chat interactions. Pair to a local host and send a message with selected layers. Confirm a plugin-started session appears in the relevant VS Code extension. These remain open until observed; browser previews or unit tests cannot establish them.

## Checkpoint

Shared Storybook builds cover all six composition levels, locally registered FigUI3 evaluation, an icon inventory and production FigLink conversation components in five states. Its development server starts at port 6006 and its index serves 30 entries. Actual production chat fixtures use the consuming application's compiled Tailwind CSS and do not start a host.

Verified integration: the 175-test suite passed, chat production build passed, chat typecheck passed and 37 chat UI host tests passed and 27 agent-host tests passed. Unavailable browser tools left rendering, keyboard interaction, contrast and installed-plugin behavior visually unverified. These and the VS Code session check keep the plan open. Next: open Storybook and the rebuilt plugin, perform remaining manual checks and record observations.

## Sources

- [Figma theming](https://developers.figma.com/docs/plugins/css-variables/)
- [FigUI3](https://github.com/rogie/figui3)
- [Brad Frost methodology](https://atomicdesign.bradfrost.com/)
- [FigLink conversation plan](../figlink-by-danielfransix/figlink-codebase/docs/conversation-modes-plan.md)

Final checkpoint: Storybook static build and FigLink production build pass after the FigJam fallback and bundled license updates. TypeScript passes. Integrated functional suite: 175 passed, zero failures. Inline script parsing and shared-style embedding checks passed. Storybook preview remains available on port 6006. Native Figma, accessibility interaction and VS Code visibility checks remain open.

UI refinement checkpoint (2026-12-09): switched to Plus Jakarta Sans from Google Fonts. Added the shared 4/8/16/24/32px spacing cadence and production connection stories. Corrected selected segmented surfaces and native input backgrounds. Simplified connection presentation and moved startup instructions into a disclosure. These refinements were built; typecheck and 17 focused plugin tests passed before Daniel's later instruction to stop tests. The rebuilt, untested resize correction removes the 560px chat panel limit and sizes active chat/content to the iframe's available height. Next: Daniel reopens the plugin; ask permission before tests or validation.

## UX flow lint and upgrades · 2026-12-09

Source: owner-supplied foundational UX design guidance; its reusable Figlink application is in [UI principles](DESIGN_PRINCIPLES.md). Daniel requested a flow audit and applicable improvements. Startup help was subsequently removed from Chat at his request. At this checkpoint, only source tracing and builds were authorized; tests, typechecks, linters, browser checks and native app validation awaited explicit permission.

| Before | After | Why |
| --- | --- | --- |
| Pairing appears before choosing an external or built-in agent | Chat location comes first; only built-in chat requires pairing | Match setup to the actual task |
| All setup controls appear before prerequisites are available | Connection, agent availability and folder/session decisions reveal in order | Keep the next useful action clear |
| A failed alternate folder check hides a valid selection | Preserve the checked folder/session and offer Keep current folder | Failed exploration should not erase valid work |
| Start chat does not distinguish a resumed session | Start/Resume names the session, agent and project | Make scope and outcome reviewable |
| Disconnect replaces the conversation with setup | Keep the conversation and draft mounted; offer reconnect/token repair | Preserve valid work through incidental failures |
| Composer clears text and attachments before transport acceptance | Commit the visible message and clear drafts only after accepted send; retain failed sends | Give failure a recoverable next action |
| Starting another chat clears the old chat before success | Keep the previous host chat until its replacement is ready; restore it on failure | Avoid losing the current task to failed navigation |
| No route from chat to workspace/session setup | Chat settings opens Workspace & sessions, with Return to chat | Support deliberate task changes without restarting the plugin |
| Request replies disappear on send failure | Keep editable requests on synchronous failure; show local feedback | Preserve answers while delivery can still be retried |
| Approval details omit some tool input | One-call scope and full-input disclosure | Support an informed decision |
| Socket closure silently expires pending prompts | Explain expiry and ask the agent again after reconnecting | Do not offer stale request IDs as actionable retries |
| Model empty states, sending and queueing have weak next-action feedback | Reload/Clear search, Send/Queue labels and upload status | Make waiting, recovery and action effects understandable |

Ownership: setup agent owns setup presentation; chat agent owns chat presentation; prompt agent owns approval/question presentation; main integrates App navigation and host state transitions. Fixes cover only FigLink and its shared design system; no other plugin migrates.

Pending permission: verify new and resumed chat, missing agent, failed folder choice, offline draft/reconnect, send failure, agent-switch failure, approval/question delivery failure and expiry, model reload, workspace return, and resize/keyboard/theme behavior. These new flows have no claimed passing result.

Build checkpoint: FigLink production bundle and Storybook static build completed after integrating this UX pass. No tests, typechecks, linters, browser checks or native app validation ran for this pass. Next action is to request Daniel's permission for those checks.

## UI state lint · 2026-12-09

Trigger: Daniel's screenshot showed a focused composer with stacked blue borders, rings and an inner outline. He requested a source audit and applicable fixes for every UI piece/state; the test/validation pause remains.

Ownership: main owns composer, global focus fallback, native controls and integration; field agent owns inputs/select/choices; action agent owns buttons/toggles/tabs/toolbar; overlay agent owns menus/portals/feedback; product agents own setup/shortcut/resize and chat/request controls; catalog agent owns Storybook examples and the state inventory.

| Before | After | Why |
| --- | --- | --- |
| Global outline, primitive rings and decorative shadows overlap | Primitives own one focus treatment; fallback only reaches raw interactive controls | Make focus crisp without losing keyboard visibility |
| Composer has an inner outline plus outer 3px ring | One field boundary with focus border and 1px ring; no inner outline | Address the supplied screenshot's shared cause |
| Error focus mixes blue and danger | Invalid fields retain danger border and ring | Preserve error meaning |
| Disabled menus and choices retain active-looking hover/highlight | Disabled feedback is guarded while selected state remains reviewable | Distinguish unavailable actions |
| Portals rely on root-only focus/font/motion rules | Portal components own those states | Menus/dialogs outside the root remain coherent |
| Selected/loading/read-only controls reuse border colours as surfaces | Semantic surface/foreground pairs, stable busy labels and explicit read-only state | Keep themes and state hierarchy consistent |
| Custom controls duplicate rings or lack keyboard state | One fallback outline, keyboard resize, recorder Cancel/Tab correction | Cover product controls as well as library examples |
| Copy can claim success when the fallback returns false | Loading, success and failure reflect actual copy acceptance | Keep status truthful |

README's state matrix and native/production Storybook catalogs record coverage and relevant states. Card, label and separator had no applicable source state defect and remain unchanged. Hover/focus verification requires real interaction.

Pending approval: runtime state/contrast/keyboard checks at small and large sizes, both Figma themes, portals, errors, loading and disabled conditions; pointer and keyboard resize; shortcut recording. No passing result is claimed for this pass.

State-lint build checkpoint: FigLink production HTML and Storybook static build completed after all source corrections and state catalog integration. No tests, typechecks, linters or runtime/visual validation ran. Reopen FigLink to load the artifact; request permission before validation.

## Borderless system direction · 2026-12-09

Daniel requested no perimeter borders across the design system/FigLink, retaining subtle dividers between meaningful sections. This supersedes the earlier visible field boundary and selected-tab stroke proposals.

Applied to the shared runtime and current FigLink primitives: filled fields and secondary actions, tint/caret focus for text fields, danger-tinted error fields, filled tab/choice/session selection, flat session rows with text emphasis and a kit checkmark, borderless overlays/attachments/tool regions/approval surfaces, and no card perimeter or inset strokes. Shared tokens now name control, selected and error surfaces. Section separators remain subtle. A keyboard-only focus indicator stays on actions and navigation so borderless styling does not remove keyboard orientation.

Scope: shared design-system runtime, guidance and state catalog; FigLink plugin UI. Other plugins retain their installed interfaces; the historical copy-paste guide is marked legacy, without silent migration.

No tests, typechecks, lint commands, browser checks or native app validation are authorized yet. Build the plugin and workshop for review; request permission before validation. The rendered result remains unverified.

Borderless build checkpoint: FigLink production build and Storybook static build completed. Source changes are ready to review after reopening FigLink. No tests or runtime validation ran.

## Filled list containers and scroll edges · 2026-12-09

Daniel clarified: retain useful borderless containers; group content with fills, not strokes. The setup chat/session list needs a filled container with top/bottom fades as items scroll out of view. Keep labels/primary actions outside fades. Each edge fades only when more content remains in that direction; fitting lists do not fade. At nested scroll limits, scrolling continues into surrounding setup.

Main owns shared container/fade tokens and native surface class. Scroll-area agent owns reusable filled scrolling behavior; setup agent adopts it for sessions; catalog agent documents the policy and supplies short/overflowing production examples. Tests and runtime validation remain paused; rebuild for review once integrated.

Filled-list checkpoint: the reusable ScrollArea surface=filled mode is applied to the real session list. The root keeps its fill while only viewport content is masked; scrollbars, labels and primary actions remain outside the fade. Base UI's existing overflow distances and resize/content observers drive edge masks. Short lists hug content; long lists cap at192px. Source fixtures include short/long, light/dark and narrow layouts. FigLink production and Storybook static builds completed. No tests, typechecks or runtime/visual validation ran; those remain pending permission.

Agent control correction: Daniel requested a dropdown instead of agent tabs. Setup and the production connection fixture now use the existing shared Select through AgentPicker, retaining current selection and installation labels. Rebuilt artifacts for review; tests and runtime validation remain paused.

## Essential copy and spacing · 2026-12-09

Daniel requested removing text that people can infer from the controls. Setup now omits the Chat location/Agent/Project headings, routine host version/status from the main path, generic next-step guidance, repeated folder/session/agent summaries and session IDs. Folder and Session remain named; controls retain accessible names. Recent folders is collapsed, and optional connection details and shortcut controls live in Settings. Errors, unavailable-agent recovery and folder-change consequences remain visible when relevant. New session no longer repeats Start fresh. Shared recipe/fixture copy and content guidance follow the same policy.

His activity-log screenshot showed actions touching the expanded header. Added12px top spacing inside the log body; actions retain a separate12px gap before content. Builds update the review artifact; no tests or runtime validation are authorized.

Essential-copy/spacing checkpoint: FigLink production and Storybook static builds completed. Reopen the plugin to review. No tests, typechecks or rendered-state validation ran.

Disclosure/list refinement: expandable section rows now use a real kit chevron at the right edge, pointing down when closed and up when open. Applied to Recent folders, Settings, tool input, tool/thinking messages and Activity log. Session list maximum height doubled from192px to384px; that list hides native/custom scrollbars while preserving scrolling, keyboard access and position-driven edge fades. Source fixtures and guidance follow the current convention. Tests and runtime validation remain paused; rebuild for review.

Disclosure/list build checkpoint: FigLink production and Storybook static builds completed. No tests, typechecks or visual/runtime checks ran.

Chevron placement correction: Daniel clarified that the dropdown icon belongs immediately after its label, not at the far edge. The shared trigger uses a4px label/icon gap without auto margin; the whole row remains clickable. Activity log and tool/thinking disclosures follow, retaining down-closed/up-open orientation. Tests and runtime validation remain paused.

Connection ownership correction: Daniel requested connected-host status/disconnect in Status instead of Chat Settings. App portals the shared live ConnectionCard into a Status host section; both surfaces share one store. Status distinguishes Figma link from Built-in chat. Chat Settings keeps the selection shortcut; inline pairing remains available when built-in Chat needs a connection. No connection/session behavior is intentionally changed. Tests and runtime validation remain paused.

Connection placement build checkpoint: FigLink production and Storybook static builds completed. Reopen the plugin to review; no tests, typechecks or runtime/visual checks ran.

## Compact Status connections · 2026-12-09

Daniel requested clearer Figma link/Built-in chat sections without clutter. Both share one filled Connections surface with compact natural-height rows, subtle divider, aligned name/status and secondary detail. Figma link no longer stretches across blank window space. Its file detail truncates with a full-text title; redundant ready text is removed. Built-in chat uses the actual connection component's status presentation: name/status first, host version and Disconnect second, pairing/error recovery when needed. Healthy optional token details are disclosed; missing-token warnings stay actionable. Shared row classes and production fixtures support connected/disconnected, long file names, dark and narrow scenarios.

Source work and builds only. Tests, typechecks and visual/runtime validation remain paused pending permission.

Compact-status checkpoint: FigLink production and Storybook static builds completed. No tests or rendered-state checks ran. Reopen the plugin to review the compact connections panel.

Disconnect refinement: Daniel requested red resting text, text-colour-only hover and right alignment with Connected status text. The shared danger text action has no horizontal padding, background fill or underline; hover uses the semantic danger-hover text colour. This aligns both labels' right edges while preserving keyboard focus. Builds only; tests and runtime validation remain paused.

Disconnect checkpoint: FigLink production and Storybook static builds completed. No tests or rendered-state checks ran.

Empty-state icon correction: Daniel's screenshot showed an empty chat icon tile. Shared EmptyMedia dropped its children; explicitly rendering them inside the tile restores the chat icon and other empty-media content. Builds only; tests and runtime validation remain paused.

Empty-icon checkpoint: FigLink production and Storybook static builds completed. No tests or rendered-state checks ran.

Chat copy reduction: Daniel requested removing the empty-state secondary description and header folder/Ready metadata row. The empty state shows only icon/title; its optional shared description renders no empty paragraph. Working/queue/offline feedback remains at its existing task-relevant locations. Builds only; tests and runtime validation remain paused.

Session dropdown and disclosure correction: replaced the persistent session list with the shared Select dropdown. New session comes first; previous sessions show agent/time in the popup, with only the selected title in the closed control. The popup caps at384px and hides scrollbars. Details, Recent folders, Settings and Full tool input now use a reusable DisclosureSummary with an adjacent kit chevron, down closed/up open, and no native triangle. Shared stories and guidance follow the implementation. Builds only; tests and runtime validation remain paused.

Session dropdown/disclosure checkpoint: FigLink production and Storybook static builds completed. No tests, typechecks, lint or runtime/visual validation ran. Reopen the plugin to load the rebuilt artifact.

Dropdown surface/state and window resizing correction: the shared Select popup now owns a distinct filled, padded and elevated surface. Trigger active tint depends only on popup-open, with keyboard focus-visible retained independently. Moved the window resize grip outside both tab visibility boundaries, reusing its size handler/persistence and removing the Chat-only mount. Personal repository memory and synthesised UI taste now live in Fransix-Notebook; root AGENTS points there. Source inspection/builds only; tests and runtime validation remain paused.

Latest checkpoint: FigLink production and Storybook static builds completed. Personal Notion repository hub, UI taste synthesis with reviewed Claude evidence, and personal-GitHub routing preference saved and read back. Root startup pointer updated. Popup state/surface and both-tab resize changes remain unverified in the running plugin; no tests, typechecks, lint or runtime/visual checks ran.

Resize grip correction: user screenshot showed the outer SVG expanding across Status. Added intrinsic12x12 SVG dimensions and explicit inline fixed20x20 grip geometry in the native markup, plus matching bounded CSS and overflow clipping. Geometry no longer relies solely on bundled CSS. FigLink production build completed; no tests or runtime/visual validation ran.

Session marker correction: screenshot showed multiple checked Codex rows. SessionPicker now enforces single selection and supplies SelectItem's selected-row identity. Visible markers and aria-selected use the current composite agent/session key, preventing independent accumulation of stale markers. Shared SelectItem retains native indication for other consumers. FigLink production build completed; no tests or runtime validation ran.

Dropdown row refinement: removed the shared SelectItem checkmark and reserved indicator column. Options share one text inset and use filled selection. Added explicit pointer-hover and keyboard-highlight fills with contrast against the filled popup, including a distinct selected-hover treatment. Tests and runtime/visual validation remain paused.

Filled task grouping: Daniel prefers card fills and space over section divider lines. Added shared ds-task-card, separated Status connection tasks into filled cards, gave Activity log a filled disclosure container, and removed Status tab/content/footer section rules. Chat setup groups agent/folder/session/CTA as one task card with Settings separate; active-chat management and recovery use deliberate cards while keeping the message viewport continuous. Source work in progress; no tests/runtime validation authorised.

Filled-grouping checkpoint: FigLink production and Storybook static builds completed. Source integration removed the legacy setup connection padding override so its card keeps the shared inset. No tests, typechecks, lint or runtime/visual checks ran.

Dropdown trigger hover correction: removed the bg-accent hover that matched its filled parent card. Closed dropdowns retain their field surface, with subtle tint and1px inset edge on pointer hover; open/invalid/disabled states remain distinct. Daniel explicitly excepted this from the no-border default; geometry and independent keyboard focus remain unchanged. No tests or runtime validation ran.

System-wide contrast repair after filled grouping: source audit found equal parent/control fills, a global transparent-input override, legacy flat-card/selected overrides, same-fill composer chips, nonsemantic status foregrounds, and disabled whole-control opacity. Added contextual control/choice/overlay tokens; native Activity log uses filled context so actions/count retain visible surfaces. Updated fields/actions/navigation/overlays/composer/badges/attachment and quote chips/prompt panels/status indicators to use paired semantic roles; preserved intentional text-only actions. README describes composition roles. No contrast measurements, tests, typechecks, lint or runtime/visual checks have run; permission remains required after implementation.

Direction reversal: Daniel rejected the filled section-card experiment and its unnatural dark dropdown fields. Restore transparent sections separated by subtle divider lines, normal Figma secondary control fills and host hover colors; remove section-local palette inversions and mixed elevated overlay palette. Preserve concise copy, gutterless dropdowns, single selection, hover/focus fixes and resize behavior. ds-section replaces task-card grouping; README records this newer preference. No tests or runtime validation authorised.

Vertical rhythm and composer focus: Daniel requested more vertical space while scaling all relationships together. Introduced central1.25 vertical-only factor, derived vspace/vgap/inset-block tokens and applied them to native/shared sections and product layout; horizontal spacing/control geometry/type unchanged. Composer active state now retains original fill and uses a single1px focus border on its outer frame, preserving danger semantics. No tests or runtime validation authorised.

Vertical rhythm/composer focus checkpoint: FigLink production and Storybook static builds completed. No tests, typechecks, lint, contrast measurement or runtime/visual validation ran.

Comment file-link alignment correction: the popup paired a default-height input with a small button. Both now use small sizing and row centering; the input flexes to remaining width. FigLink production build completed; no tests or runtime/visual validation ran.

Monochrome interaction direction: Daniel rejected overuse of blue and requested a gray palette. Shared selected/focus/action/link/info tokens now derive from neutral host text/surfaces instead of Figma brand/selected hues. Primary and checked actions retain inverse foreground pairing; hover/pressed remain neutral. Semantic danger/warning/success remain colored. Removed direct host-brand pressed override. No tests or runtime validation authorised.

Floating-container definition: Daniel could not distinguish the settings popup's bounds. Added shared ds-floating-panel edge/elevation for popover/select/menu/dialog without changing field colors or adding page cards. Chat settings separates workspace navigation from shortcut controls with a subtle divider; shortcut value uses a full neutral fill and height matching its actions. No tests or runtime validation authorised.

Removed redundant header Stop button and its Header callback; composer Stop retains its abort handler. FigLink production build completed. No tests or runtime validation ran.

Comment-picker inset and gray-state refinement: equal12px popup padding on all four sides via compact inset option, removed empty leading checkmark gutter from comment rows so text uses width directly. Selected comments retain filled/aria-pressed state. Routine action/hover/pressed fills now use subtle gray steps rather than near-white primary fills; focus uses the host neutral strong-border color. Added missing overlay-text alias. No tests or runtime/visual validation authorised.

Equal-inset refinement: section block inset now equals its inline inset16px; popup compact inset12px is equal on all sides. The1.25 factor remains on internal vertical gaps rather than distorting enclosing padding. FigLink rebuilt with final source. No tests or runtime validation ran.

Action/tooltip refinement: Workspace & sessions becomes an explicit navigation action rather than a field-like filled button. Routine shortcut explanations use value hover/focus and accessible hidden descriptions; recording-only guidance stays task-relevant. Working-file context moves from subtitle to info control beside chat title, preserving file-link recovery. Model/reasoning/permission/transport checkmarks move to far right without leading gutters; next-message explanation moves to info tooltip by model search. Tooltip panels share visible bounds/equal padding. No tests or runtime validation authorised.

Latest UI refinement checkpoint: FigLink production and Storybook static builds completed after navigation, tooltip and trailing-check changes. No tests, typechecks, lint or runtime/visual validation ran.

Enabled-hover coverage: shared controls now distinguish base/hover/selected-hover without depending on host hover colors equaling resting fills. Fixed segmented transparent!important suppression; covered native activity actions/navigation/disclosures/resize grip, fields/choices, overlay triggers/options/close controls, model selection, chips/removal/prompt actions and shortcut value. Disabled/readonly remain inert; danger text actions keep color-only treatment. Floating popup edge now mixes10% foreground into its own background, a subtle local gray rather than near-white strong-border. No tests or runtime validation authorised.

Info-trigger hover refinement: Daniel requested icon-tone-only tooltip feedback, without filled hover tiles or borders. Shared ds-info-trigger keeps transparent background and subtle tertiary-to-secondary icon color; applied to header file context and next-message info. Raw tooltip trigger hover no longer adds fill. Keyboard focus remains available. FigLink production build completed; no tests/runtime validation ran.

Stacked queue redesign: user supplied reference of one shared queue container stacking waiting messages above the composer. Plan: align text/actions without repeated badges; provide Steer, remove and overflow Edit; use inline acknowledged edits preserving attachments/context/order; retain FIFO and truthful interrupt-and-send-next behavior. Long queues bounded, neutral surfaces and visible hover/focus, no redundant helper prose. Host snapshots must contain full editable text rather than500-character previews. Implementing source and Storybook fixtures in parallel; tests/typechecks/lint/runtime validation remain paused.

Queue integration checkpoint: one shared compact stack replaces per-message cards/badges. Host/store now acknowledge edit/steer/remove; full queue text and expectedText baseline prevent truncated/stale edits. Inline edit drafts survive errors and retain Copy/Close if dispatched mid-edit. Queue editor uses chatId to prevent stale state crossing sessions. Storybook source fixtures cover stacked, attachments, long/rejected/disabled/empty and narrow/dark. FigLink production build completed. Agent host must be restarted to load chat.edit_queued; did not restart live processes. Tests/typechecks/lint/runtime/visual validation remain paused.

Expanded tool-call header shape: collapsed headers keep all corners rounded; expanded headers square bottom corners to join the content panel, retaining top rounding. Tool/thinking and analogous prompt headers checked in parallel source-only chunks. No tests or runtime validation authorised.

Precise spacing/disclosure corrections: settings equal16px outer/row-to-divider/divider-to-heading spacing, unfilled disclosures use color-only hover without boxes, header info turns ds-text/white on hover, explicit border above populated Built-in chat fixes missing connection divider despite intervening hidden nodes. Tool activity groups defaultcollapsed with Working spinner whileactive; individualexpandedtoolheader onlytopcorners rounded. Parallel source chunks; no tests/runtime validation authorised.

Conversation proximity correction: same-turn assistant replies, tool groups and notices now use10px related spacing instead of a universal30px section gap. User→reply uses20px; new userturn boundaries keep30px. Stable row wrappers preserve disclosure state. FigLink production build completed; no tests/runtime validation ran.

Tooltip responsiveness: shared TooltipTrigger defaults to100ms hover delay for all consumers, including locally provided tooltips; per-trigger overrides remain possible. FigLink production build completed. No tests or runtime validation ran.

Markdown conversation rendering: user requested formatted sent messages/agent replies while agents still receive original Markdown source. Shared renderer migrating from limited parser to react-markdown + remark-gfm; dependencies installed with ignore-scripts (no lifecycle/tests). User/assistant/Thinking prose share renderer; tool input/results remain literal code. System context tells agents to use supported Markdown formatting only when useful. Parallel renderer/message/Storybook source chunks, no tests/typechecks/lint/runtime validation authorised.

Markdown integration: renderer supports semantic hierarchy/emphasis/nested lists/tasks/quotes/GFM tables/links/code with neutral-link colors and contained scrolling/copy. Code fills distinguish themselves within user bubbles; original messagebody/store/transport unchanged. Formatting capability guidance is in system.md and shared per-turn file-context for both transports/resumedchats. Host restart required to load file-context module; not restarted. Final FigLink production build completed. No tests/typechecks/lint/runtime validation ran.
