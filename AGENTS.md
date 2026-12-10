# Repository instructions

Repository: `danielfransix/figma-plugins`.

## Start here

- Confirm the actual Git root and `origin` before changing code. Read any folder-specific `AGENTS.md` that applies to the task.
- If an `AGENTS.local.md` is present, read it for local preferences and private context. It is optional; a clean clone must work without it or any private Notion account.
- Before changing the agent host, its adapters or the agent prompt, or before debugging a FigLink chat, read the repository memory's page on FigLink host and FigJam scripting failure lessons if you can reach it through `AGENTS.local.md`. It records how to inspect a chat database safely, known failure causes and decisions not to reverse. Without it, rely on the developer guide and the current source.
- Keep personal links, credentials, local instructions and generated conversation data out of tracked files. Do not copy private guidance into public documentation.
- Read the relevant local docs and current source. Preserve unrelated uncommitted changes. Follow the user's current scope and instructions about builds, tests and validation.
- Use clear, simple writing. State what changed and distinguish source inspection, a successful build and verified runtime behavior.

## Repository layout

Each plugin folder keeps its own manifest, runtime and installation instructions. Do not migrate other plugins as part of a FigLink-only task.

- `design-system/`: shared theme tokens, UI styles, icons and Storybook. Read `design-system/README.md` before UI changes.
- `figlink-by-danielfransix/figlink-codebase/figma-plugin/`: Figma plugin runtime and bundled HTML.
- `figlink-by-danielfransix/figlink-codebase/chat-ui/`: React source and the build that embeds it into the plugin HTML. Edit the source, not the generated chat bundle.
- `figlink-by-danielfransix/figlink-codebase/agent-host/`: local Claude Code/Codex host and conversation service.
- `figlink-by-danielfransix/figlink-codebase/link-server/` and `figlink-by-danielfransix/figma-mcp/`: the Figma bridge and MCP tools.
- `figlink-by-danielfransix/figlink-codebase/docs/`: developer guidance and the conversation-mode implementation plan. Read those before changing conversation behavior or persistence.

## Implementation boundaries

- Prefer shared components and semantic Figma theme variables. Preserve the design system's typography, icon policy, spacing and interaction states.
- Keep presentation in UI components and agent/service behavior in the host. Do not silently replace native CLI authentication or native session ownership.
- Conversation data belongs to the FigLink installation's ignored `.figlink-local/` directory, never to the selected project. `FIGLINK_DATA_DIR` is the explicit override; see the developer guide.
- Preserve conversation identity, drafts, attachment references and operation outcomes through incidental UI changes and reconnects. An accepted request is not proof that its action completed.
- Do not silently reset unreadable databases or replay uncertain external operations. Keep recovery information and ask for the required decision.
- Use Node.js 22.13 or newer for the host's built-in SQLite support. Do not add a dependency that makes ordinary users compile a native database driver.

## Parallel work

For substantial code work, use independent sub-agents where that improves speed or quality. Give each a distinct file or module boundary. Keep dependent changes sequential. The main agent integrates the work and performs only the checks authorized by the user.

## Optional private configuration

A local `AGENTS.local.md` may contain account-specific memory links and preferences. It must stay ignored. Its absence is normal and must not block contributors. Never include secrets in examples or commit local data, exports or authentication files.
