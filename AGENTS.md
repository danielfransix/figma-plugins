# Repository instructions

Repository: `danielfransix/figma-plugins`.

## Start here

- Confirm the actual Git root and `origin`. Read applicable folder-specific `AGENTS.md` files and optional, git-ignored `AGENTS.local.md` when present.
- Public instructions and Figlink product guidance live in this checkout. A clean clone must not require the owner's Notion account. Private supplements may add context; report unavailable private context and continue work supported by public guidance.
- Read relevant docs and current source before editing. Preserve unrelated uncommitted changes and follow the user's current scope and validation instructions.
- Use clear, simple writing. Distinguish source inspection, successful builds and verified runtime behavior. Request acceptance does not prove completion.

## Figlink guide map

- [Setup and user guide](figlink-by-danielfransix/README.md): installation, connections, chat, attachments, recovery and backups.
- [Developer guide](figlink-by-danielfransix/figlink-codebase/docs/for-developers.md): runtime, storage, diagnostics and development watching. Read before host, adapter or conversation changes.
- [Host protocol](figlink-by-danielfransix/figlink-codebase/agent-host/PROTOCOL.md) and [conversation plan](figlink-by-danielfransix/figlink-codebase/docs/conversation-modes-plan.md): identity, persistence, queues, recovery and handoffs.
- [Design-system guide](design-system/README.md) and [design principles](design-system/DESIGN_PRINCIPLES.md): read before UI, interaction, flow or reusable-component work. Preserve shared typography, icons, spacing and states; verify relevant variants/instances and report observations.
- [Browser setup](figlink-by-danielfransix/figlink-codebase/docs/opencode-browse.md): for every browser task while using Figlink, use OpenCode Browse through MCP or its CLI. Do not substitute standalone Playwright, Playwright MCP or another browser-control tool. If Browse is unavailable, report the blocker and complete setup before browsing. Explicit later user instructions may change the choice for that task. Keep Figma canvas operations on Figlink.
- [Verification record](figlink-by-danielfransix/figlink-codebase/docs/chat-verification.md): dated test evidence and remaining limits.

## Implementation boundaries

Each plugin owns its manifest, runtime and setup. Keep Figlink-only work out of other plugins. `design-system/` owns shared UI; `figlink-codebase/chat-ui/` owns React presentation and its embedding build. Edit source, not the generated chat bundle. Agent/service behavior belongs in `agent-host/`; the relay and MCP tools live in `link-server/` and `figma-mcp/`. Never add bespoke, client-specific, or hardcoded-ID operations to `tools/bulk-operations.js`; reuse existing commands first, or build generic parameterized operations and keep task-specific inputs/scripts in `temp/`.

Use semantic Figma theme variables and shared components. Preserve native CLI authentication/session ownership, conversation identity, drafts, attachment references and operation outcomes through reconnects and UI changes. Do not silently reset unreadable databases or replay uncertain operations; preserve recovery information and obtain the required decision.

Conversation data belongs in the installation's ignored `.figlink-local/`, never the selected project; `FIGLINK_DATA_DIR` is the explicit override. The host requires Node.js 22.13 or newer for built-in SQLite. Do not require ordinary users to compile a native database driver.

## Parallel work

For substantial work, use independent sub-agents when they improve speed or quality. Assign distinct files/modules; keep dependent steps sequential. The main agent integrates results and runs the required, user-authorized checks.

## Figlink capability findings

- Keep reusable Figlink command and Figma Plugin API findings in [Figlink capability findings](figlink-by-danielfransix/figlink-codebase/docs/capability-findings.md), included in the checkout for forks without Notion access.
- At each Figlink session's start, read the guide's Index, open only the matching entries, and review available chat history and tool results for new findings. Repeat before finishing. Follow the guide's verification and update instructions.

## Private context

Keep personal links, credentials, private instructions, local data, exports, authentication files and full transcripts out of tracked files. Portable product/contributor guidance belongs here; private owner memory stays in its authorized destination.
