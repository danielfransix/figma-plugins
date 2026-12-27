# FigLink

FigLink connects an AI assistant to your open Figma Design file or FigJam board. Chat in the plugin or your terminal, IDE or MCP client. The assistant can inspect layers, work with styles and variables, make changes and capture results.

This is the main setup and user guide. Begin with a disposable file and a read-only request. Check the file after each operation: acceptance does not prove completion.

Product and contributor guidance ships in this repository; no access to the owner's Notion is required. Contributors start with [repository instructions](../AGENTS.md), [UI principles](../design-system/DESIGN_PRINCIPLES.md) and the [developer guide](figlink-codebase/docs/for-developers.md).

## Contents

- [Choose how you work](#choose-how-you-work)
- [First-time setup](#first-time-setup)
- [Status and connections](#status-and-connections)
- [Workspace and sessions](#workspace-and-sessions)
- [Use the chat](#use-the-chat)
- [Models, reasoning and permissions](#models-reasoning-and-permissions)
- [Attach context](#attach-context)
- [Browser work and inspiration](#browser-work-and-inspiration)
- [Queue and steer messages](#queue-and-steer-messages)
- [Read tool activity](#read-tool-activity)
- [Chat settings](#chat-settings)
- [External assistants and MCP](#external-assistants-and-mcp)
- [MCP tools](#mcp-tools)
- [Figma Design, FigJam and multiple files](#figma-design-figjam-and-multiple-files)
- [Credentials and local data](#credentials-and-local-data)
- [Back up and update](#back-up-and-update)
- [Development watch mode](#development-watch-mode)
- [Troubleshooting](#troubleshooting)
- [Developer reference](#developer-reference)

Existing screenshots used a legacy headless capture harness with example connection, conversation and selection data. Current Figlink browser work requires OpenCode Browse. Translucent rectangles highlight relevant areas while leaving nearby controls visible. Images exclude live private Figma connections and Figma's own window frame, which is outside the plugin.

## Browser work and inspiration

Figlink agents must use **OpenCode Browse** for inspiration research, website screenshots, web interactions and local browser QA. Install and pair it separately with the [OpenCode Browse guide](figlink-codebase/docs/opencode-browse.md). It connects your browser to Claude Code, Codex and other MCP clients; Figlink handles the Figma canvas. Report unavailable Browse setup before continuing browser work.

## Choose how you work

| Workflow | Where you chat | Connection |
| --- | --- | --- |
| **Built-in chat** | FigLink's Chat tab | Local host running your installed Claude Code or Codex CLI |
| **External terminal or IDE** | Your own assistant | Shell tools through the local Figma bridge |
| **Local MCP** | An MCP-compatible client | Local HTTP MCP server |
| **Web MCP** | A compatible remote MCP client | Authenticated MCP server exposed through a tunnel |

All workflows share the imported Figma plugin. Built-in chat uses your existing local provider login and authentication.

## First-time setup

### 1. Install what you need

- **Figma Desktop.** Development plugins are imported in the desktop app. See [Figma's official plugin quickstart](https://developers.figma.com/docs/plugins/plugin-quickstart-guide/).
- **Node.js and npm.** Install a supported **LTS** release, version **22.13 or newer**, from the [official Node.js download page](https://nodejs.org/en/download/). Choose your operating system's installer, then reopen the terminal. The host uses Node's built-in SQLite; no separate database installation is needed.
- **For built-in chat:** follow the official [Claude Code terminal quickstart](https://code.claude.com/docs/en/quickstart) or [Codex CLI installation and sign-in guide](https://learn.chatgpt.com/docs/codex/cli), then sign in. FigLink uses existing CLI authentication; it neither installs the CLI nor runs login commands. Provider usage charges may apply.

If a launcher says Node.js or npm is missing, follow its download instructions, reopen the terminal and start it again. Installing Node does not sign you into an AI provider.

### 2. Download the repository

Open [danielfransix/figma-plugins on GitHub](https://github.com/danielfransix/figma-plugins), choose **Code → Download ZIP**, then extract it to a permanent folder. Do not run FigLink inside the ZIP.

If you use Git instead:

```sh
git clone https://github.com/danielfransix/figma-plugins.git
```

Find this folder inside the extracted or cloned repository:

```text
figma-plugins/
  figlink-by-danielfransix/
    figlink-codebase/
      Windows Start Figlink.bat
      Mac Start Figlink.command
      start.js
      figma-plugin/
        manifest.json
```

A ZIP's outer folder may be named `figma-plugins-main`; its inner folders are unchanged. Ordinary setup uses the included plugin files without building the React UI or running Storybook.

### 3. Start FigLink

Open `figlink-by-danielfransix/figlink-codebase`.

- **Windows:** double-click `Windows Start Figlink.bat`.
- **Mac:** run `Mac Start Figlink.command`. If it is not executable, open Terminal here and run `chmod +x "Mac Start Figlink.command"`. If macOS blocks it, review the warning and follow the normal approval flow. Do not disable security protection.
- **Either platform:** open a terminal in this folder and run `node start.js`.

First start uses npm to install missing runtime dependencies and needs internet access. Wait for the link server and agent host, then keep the terminal open while using FigLink. Resolve installation errors before continuing.

The terminal may request an optional **Figma personal access token** for comments; press **Enter** to skip. This differs from the host's pairing token and your AI account.

Find the host's printed **pairing token** to paste into the plugin. Keep it private: it grants access to your local agent host.

### 4. Import the plugin into Figma

1. Open Figma Desktop and a disposable Figma Design file.
2. Open **Plugins → Development → Import plugin from manifest**. The same command is available through Figma's search/quick actions.
3. Select `figlink-by-danielfransix/figlink-codebase/figma-plugin/manifest.json` inside your downloaded repository.
4. Run **Figlink** from **Plugins → Development**.

Import the manifest once per installation location and again if you move the downloaded folder. Keep the plugin open in the assistant's target file.

### 5. Connect your first built-in chat

1. Open the plugin's **Chat** tab and choose **Built-in chat**.
2. Paste the terminal's **pairing token** into **Pairing token**, then choose **Connect**.
3. Under **Agent**, choose an installed, signed-in agent.
4. Set **Folder** to the absolute path of your `figlink-codebase` folder and check it.
5. Choose a new session. Under **Context**, **Native session** keeps one agent and model. **FigLink chat** keeps a managed conversation and can switch agents at a safe turn boundary.
6. Choose **Start chat**, then open the model menu in the composer and inspect permissions and transport. Start with **Ask first** or **Plan** and **CLI** transport. An existing session instead shows **Resume chat**.

![Full FigLink Chat screen with the Pairing token section highlighted](figlink-codebase/docs/images/guide/pairing.png)

Choose Built-in chat, then paste your terminal's token into the highlighted Pairing token field and choose Connect. The example field is empty.

![Full FigLink Chat screen with Folder, Session, Context and Start chat highlighted](figlink-codebase/docs/images/guide/workspace.png)

The highlighted workspace groups Folder, Session and Context above Start chat. Replace the example path with your installation path.

**Current workspace limitation:** injected CLI instructions use relative `tools/figma.js` paths, so another project folder may hide those tools from the agent. Keep the first chat in `figlink-codebase` as a workaround; your design project need not belong in this repository.

Send a small first request:

> Check the FigLink connection and list the open file's pages. Do not create, edit or delete anything.

Confirm the answer matches your file before requesting changes. Identify the target with its Figma link when several files are connected. Review the assistant's proposed change before approval. Codex runs noninteractively: Ask and Plan are read-only, without interactive tool approval prompts. Choose broader permissions deliberately; their effects differ.

Attach selections explicitly with the selection control or configured shortcut, then inspect them before sending. Screenshots are not automatic for every message. A multi-layer selection screenshot captures the first selected layer.

### Connect another Figma desktop app

Figma Desktop and Figma Beta can share a running FigLink host. Its pairing token belongs to the local host, not the signed-in Figma account. Keep the launcher running while connecting the second plugin.

Double-click **Windows Copy Figlink Token.bat** or **Mac Copy Figlink Token.command** in `figlink-codebase/`. The helper checks the token against the running host and copies it to the clipboard. Paste it into the second plugin's Connect field. This does not restart the host, rotate the token or interrupt conversations.

In another terminal in `figlink-codebase/`, run the equivalent `node agent-host/pairing.js --copy`. Use `--show` only to display the token deliberately in a private terminal. Match the running host's installation and `FIGLINK_DATA_DIR`/`FIGLINK_AGENT_PORT` overrides. Keep the token private; it grants host access.

Terminal output shows connection notices and errors, not every streamed chat snapshot. For detailed diagnostics, set `FIGLINK_DEBUG_LOGS=1` before a future start; do not restart active work just to change logging.

## Status and connections

The **Status** tab separates two connections:

| Connection | Meaning | If disconnected |
| --- | --- | --- |
| **Figma link** | This open plugin is connected to the link server | Keep the FigLink terminal running and rerun the plugin if needed |
| **Built-in chat** | The Chat tab is paired with the local agent host | Start the host and connect with its current pairing token |

![Status tab with both connection rows highlighted](figlink-codebase/docs/images/guide/status.png)

The Figma link can serve external assistants while built-in chat is disconnected. **Disconnect** closes the agent-host connection without deleting conversations. Expand **Details** for connection information. Resize from the plugin's corner; available height applies across tabs.

### Activity log

Expand **Activity log** for recent plugin and connection problems. **Copy logs** copies diagnostic text for a bug report; **Clear** clears the visible log. The count reflects recorded problems since the plugin opened.

![Expanded Activity log with its actions and entries highlighted](figlink-codebase/docs/images/guide/activity-log.png)

The log records failed Figma commands, link-server disconnection/recovery, plugin notes and window errors. It keeps the latest 200 entries until the plugin closes. Copies may contain file names, file keys and diagnostic details; remove private information and tokens before sharing. The UI reports copy failures.

## Workspace and sessions

**Agent** chooses Claude Code or Codex for a new session. An unavailable agent must be installed and signed in separately. **Folder** is the assistant's local working directory. Enter an absolute path, then choose **Use folder** to check it. **Recent folders** reuses previously checked locations.

Changing the folder ends the active chat view. It does not move the installation's conversation database into that folder. Use `figlink-codebase` for the first built-in CLI chat because of the [current workspace limitation](#first-time-setup).

### Open or resume a session

The **Session** dropdown lists **New session** and available sessions for the chosen folder. Agent and recent-activity details distinguish similar titles. Choosing an existing session changes the action to **Resume chat**.

![Session dropdown open within the full setup screen](figlink-codebase/docs/images/guide/sessions.png)

Use **New chat** in a conversation header to begin another conversation in the project. The previous chat remains in session history. Finish or stop the current turn before changing workspace or starting a new chat. A pending model switch must also finish or be cancelled first.

Each CLI owns its provider-native history. VS Code session visibility depends on the extension and version; FigLink does not guarantee it. Avoid using one native session from two places simultaneously.

### Choose who owns the conversation

Choose **Context** when creating a session:

| Context | History ownership | Changing agent or model |
| --- | --- | --- |
| **Native session** | The provider's native session | A populated session needs a new chat for a different agent or model |
| **FigLink chat** | FigLink's managed conversation | Switch within the conversation at a safe turn boundary |

![Context mode dropdown in the full setup screen](figlink-codebase/docs/images/guide/context-mode.png)

Choose Native session for provider-owned behavior, or FigLink chat to work across Claude Code and Codex in one conversation. This choice applies per conversation, not globally.

A managed switch transfers available conversation context, not hidden reasoning. Providers may process it differently and consume input tokens for the transfer. FigLink reports information it cannot preserve rather than silently declaring a partial handoff complete.

## Use the chat

The title and actions sit at the top, the conversation scrolls in the middle, and the composer stays at the bottom. The information icon beside the title exposes file context. **Latest** returns to recent messages when you have scrolled away.

![Empty chat with the conversation area and composer visible](figlink-codebase/docs/images/guide/chat-empty.png)

Write a clear request, attach relevant evidence and send it. User and assistant messages render Markdown: headings, **bold**, lists, links, tables and code blocks. The composer keeps your typed text; the sent message displays its formatted preview. Code blocks include a copy control. The agent can use Markdown when it helps explain a result.

![Conversation showing a formatted request and response](figlink-codebase/docs/images/guide/chat.png)

For example, send:

```markdown
## Review this selection
- Check spacing and hierarchy.
- Keep existing component names.
- Explain the proposed changes **before editing**.
```

| Action | Windows / Linux | Mac |
| --- | --- | --- |
| Send when idle; queue when working | Enter | Enter |
| Add a new line | Shift+Enter | Shift+Enter |
| Send and steer the current turn | Ctrl+Enter | Cmd+Enter |

The send button becomes **Queue message** while the agent works. When the composer is empty during work, its action becomes **Stop**. Stopping interrupts the current turn; it does not undo changes already made. Inspect the file and recorded results before retrying an uncertain operation.

If disconnected or a send fails, keep the preserved draft and reconnect rather than assuming delivery. Sending cannot continue while an attachment upload is unfinished.

## Models, reasoning and permissions

Open the model name at the composer's bottom to browse agents, search models and choose settings. Models and reasoning levels depend on provider, account and CLI version. Screenshots illustrate controls, not the current provider catalog.

![Model menu open above the composer](figlink-codebase/docs/images/guide/model-menu.png)

- **Agent and model:** in a FigLink chat, choose the receiving agent and model. A busy turn can leave the switch pending until a safe boundary. **Cancel switch** is available while pending. The active model changes after the host confirms the switch.
- **Native session:** changing agent or model after messages exist asks to start a new chat. The original stays in history.
- **More models:** Claude's menu can accept a full model name missing from the visible list. The provider still decides whether it is available.
- **Reasoning:** shown when that model exposes supported effort levels. **Default** uses the provider default.
- **Permissions:** choose the provider's tool approval behavior deliberately before asking for edits.
- **Transport:** **CLI** runs FigLink shell commands; **MCP** uses the MCP server. Choosing MCP does not start that server or configure its authentication.

### Permission choices

| Choice | Intended behavior |
| --- | --- |
| **Ask first** | Ask before tools that are not already allowed |
| **Accept edits** | Allow edits; ask for other tools as the provider supports |
| **Auto** | Use the provider's automatic approval behavior |
| **Full access** | Run without normal approval checks |
| **Plan** | Inspect and propose work before edits |

![An example permission request within the full chat](figlink-codebase/docs/images/guide/permission-request.png)

Review an approval request's named action and input before approving or denying it. **Codex runs noninteractively**, without tool approval prompts here; its **Ask first** and **Plan** modes are labeled read-only. Modes differ across providers. Start read-only and review broader permissions before enabling them.

## Attach context

Attach only what the request needs. Check the chips in the composer before sending. Removing a draft attachment does not delete the original file or layer.

### Figma layers and screenshots

Select canvas layers, then click **Attach** beside the composer's selection-plus icon. Attachments accumulate in the draft, with repeated layers deduplicated. Chips appear at the caret; the count shows available selections. Built-in chat does not attach selections or screenshots automatically to every message.

![Draft attachments visible inside the composer](figlink-codebase/docs/images/guide/attachments.png)

Attachments carry layer references and available metadata. A multi-layer selection screenshot captures the first selected layer, not a composite. The assistant can inspect or capture other referenced layers through the bridge as needed.

In **External agent** mode, live selections appear as wrapping chips. Choose a chip's **X** to deselect that layer on the canvas while preserving the other selected layers.

![Full FigLink External agent screen with the selected-layer chips highlighted](figlink-codebase/docs/images/guide/external-selection.png)

The highlighted chips use example layer names.

### Local files and images

Use **Attach file**, drag files onto the composer, or paste a clipboard file/image. Inspect chips or thumbnails and wait for uploads before sending. The UI reports upload failures; do not assume failed uploads reached the assistant.

### Figma comments

Choose **Attach Figma comments** to open the searchable picker. Select one or several threads for the draft. Selecting an attached thread again removes it. Hover a comment chip to inspect the thread and replies. When pinned to a layer, **Select layer** selects and zooms to it.

![Searchable Figma comment picker open in the full chat](figlink-codebase/docs/images/guide/comments.png)

Comments use Figma's REST API and the optional **Figma personal access token**. If the file key is unreadable, paste the file's Figma link and choose **Use**. The link identifies the file without expanding token access.

Comment tools can read, add, reply to and delete comments. They **cannot edit existing comment text** through the REST API used here. Attaching a comment gives context; it does not change that comment.

## Queue and steer messages

Prepare the next request while the agent works. Press **Enter** or choose **Queue message** to add it. Messages stack above the composer in order, with attachment counts where applicable.

Accepted queued messages retain text, attachments and order in the local conversation SQLite database. Reopen the conversation after a plugin reload or host restart to restore them. If work was unfinished, review the outcome and choose **Resume queued messages**. Only unstarted messages run; interrupted messages are never automatically replayed.

![Stacked queued messages above the composer](figlink-codebase/docs/images/guide/queue.png)

| Control | What it does |
| --- | --- |
| **Steer** | Block further FigLink calls, let calls already running finish, then send this message for the agent to reconsider |
| **Remove** | Remove this message from the waiting queue |
| **More → Edit message** | Edit its text without changing other queued messages |

![Queued message actions menu open](figlink-codebase/docs/images/guide/queue-menu.png)

Save or cancel an edit before editing another row. If a message leaves the queue while its editor is open, FigLink keeps the edit so you can copy it. A failed save also keeps the draft and reports the failure.

Steer from the composer with **Ctrl+Enter** on Windows/Linux or **Cmd+Enter** on Mac. Steering immediately blocks further FigLink calls from the old instruction; admitted calls finish and retain their results. FigLink then interrupts the old turn through its native control channel and sends your message in the same session with a fresh execution gate. Completed actions remain. Use Stop for immediate interruption; unfinished operations may need review.

The gate covers FigLink CLI tools and the configured FigLink MCP connection, not arbitrary shell commands, unrelated MCP servers or separately launched agents. An active Figma script finishes as one call, including its edits; existing parallel calls also finish. Unconfirmed results or native interruptions hold queued messages for review rather than replay. Codex requires CLI App Server support, with no automatic process-kill steering fallback.

## Read tool activity

Related calls are grouped under **Tool activity** and collapsed by default. During work the collapsed group shows **Working** and a spinner. Expand the group for individual calls, then expand a call for its input and result.

![Expanded tool activity within the conversation](figlink-codebase/docs/images/guide/tool-activity.png)

Completed, failed and unresolved results are distinct. A started or accepted tool, or one without a recorded result, does not prove completion. Read failures and inspect the file before repeating a possibly completed mutation. Review tool details before sharing: they may contain shell output, file paths or design content.

## Inspect subagents

When the provider reports a subagent, its task appears in the parent conversation. Open it to inspect its public progress, tool calls, results and final report. Use the breadcrumb to return to the parent or main chat. Nested subagents appear inside their own parent view.

These read-only views have no composer, queue or Steer control; change instructions in the main conversation. Navigation neither sends instructions nor interrupts work. Private reasoning stays hidden. Detail depends on forwarded child events; missing activity is never reconstructed or invented. Saved event relationships restore history on reattachment. An ended provider stream does not prove a background child completed.

## Chat settings

Open the gear beside the title for **Workspace & sessions**. Workspace navigation is unavailable during an active turn, chat startup, disconnection or pending switch. Finish that state before changing it.

![Chat settings open beside the conversation header](figlink-codebase/docs/images/guide/settings.png)

Connection status and **Disconnect** remain on the **Status** tab.

## External assistants and MCP

Choose **External agent** when you prefer your own IDE, terminal or MCP client. Keep the FigLink launcher running and the plugin open in the intended file. Check **Status → Figma link** first.

### Terminal or IDE tools

Use `figlink-codebase` as the assistant's working folder. From another folder, give it the absolute path to `figlink-codebase/tools/figma.js` and ask it to use that path. Begin by asking it to check the connection and list pages without changes.

Useful requests include inspecting spacing before edits, comparing variables with a local token file, renaming a selection, binding existing styles, exporting frames, or copying variables between explicitly identified connected files. These prompts are not guarantees that every operation is available in every file.

### Local MCP

MCP exposes structured Figma tools to a compatible client. Keep `node start.js` running in `figlink-codebase`. In another terminal, open sibling `figlink-by-danielfransix/figma-mcp` and run:

```sh
npm ci
node server.js
```

Configure **`http://127.0.0.1:39399/`** with **Streamable HTTP** in your client's MCP settings. Formats vary; a common `mcpServers` entry resembles:

```json
{
  "mcpServers": {
    "figlink": {
      "url": "http://127.0.0.1:39399/",
      "transport": "streamable-http"
    }
  }
}
```

Direct `node server.js` starts locally, listening on loopback and rejecting unrelated websites by default. If `FIGLINK_MCP_TOKEN` is set, the client must send it even locally.

The `start-mcp` launchers support tunnelling and authentication. Windows can start installed ngrok automatically; Mac creates an MCP token. Use direct startup for the first local connection to avoid opening a tunnel unintentionally.

**Current built-in MCP limitation:** agent adapters do not automatically forward `FIGLINK_MCP_TOKEN`. A token-protected server needs explicit authentication configuration; an external client connecting successfully does not configure the built-in chat. Use **CLI** transport for your first built-in chat.

### Web MCP

Use Web MCP with a remote client supporting custom HTTP MCP endpoints. Availability depends on product and account; check current client documentation rather than assuming every web AI supports servers.

1. Install and configure [ngrok](https://ngrok.com) using its official instructions.
2. In `figma-mcp`, run `start-mcp.bat` on Windows or `start-mcp.command` on Mac. These start the FigLink services and MCP server.
3. Keep their terminals open and run the plugin in the target file.
4. Windows starts ngrok when installed. On Mac, start it separately using the printed command:

   ```sh
   ngrok http 127.0.0.1:39399
   ```

5. Configure the remote client with the printed HTTPS forwarding URL and MCP token.

The server accepts `Authorization: Bearer <token>`, `X-Figlink-Token: <token>`, or `?token=<token>`. Use a client-supported method. The launcher example uses the query parameter; treat the whole URL as a credential.

Anyone with the endpoint and valid token can operate the connected file. Keep both private and close the tunnel afterward. Unauthenticated tunnel requests are refused. Update client configuration when the token or ngrok URL changes.

For a compatible Notion AI account, follow the [Notion-side MCP connection guide](figlink-codebase/docs/notion-mcp.md). It covers connection review, the ngrok warning header, testing and wrapper argument limits without embedding an installation-specific endpoint.


## MCP tools

The MCP server groups related actions into a small tool list. Call a tool with `{ action, params, fileKey? }`; `action: "help"` returns the full parameter documentation.

| Tool | What it covers |
|------|----------------|
| `figma_session` | Connection, pages (create / delete / switch), selection, viewport, save a named version |
| `figma_inspect` | Node trees, find by type / name / text, CSS, annotations and categories, plugin data, fonts |
| `figma_edit` | Create, change, group, boolean-combine, flatten, outline strokes, delete; text; images; annotations |
| `figma_board` | Sticky notes, shapes with text and connectors (FigJam files only); sections (any file) |
| `figma_capture` | Screenshots (node, selection, link, page, viewport), export as PNG / JPG / SVG / PDF / SVG text / REST JSON |
| `figma_styles` | Paint, text, effect and grid styles: read, create, apply, edit, bind variables, delete |
| `figma_variables` | Collections, variables, modes, scopes, code syntax, bindings, library imports |
| `figma_components` | Search and inspect components; properties; swap, detach, reset and set instance properties; variants |
| `figma_comments` | Read, add, reply to and delete file comments via the Figma REST API (needs `FIGMA_TOKEN`; comments cannot be edited) |
| `figma_execute` | Run any Plugin API code. Reaches everything not wrapped above (for example motion and custom animation styles) |

Prefer one tool per action (the v1 layout)? Start the server with `FIGLINK_MCP_TOOLS=granular`. Every v1 tool name (`figma_ping`, `figma_create_node`, …) is kept, and additional actions appear as `figma_find_nodes`, `figma_get_css`, and so on.

### Figma Plugin API coverage

Figlink provides typed commands for selected Plugin APIs and `figma_execute` for the rest. New effects (noise, texture, glass, progressive blur), shader paints and other native paint/effect objects pass through `create_node`, `set_node_raw`, `create_style` and `set_property` without an allow-list.

See [Figlink capability findings](figlink-codebase/docs/capability-findings.md) for methods that worked in practice, observed limits and how to share new findings.

| Area | Typed actions |
|------|---------------|
| Nodes | create (frame, component, rectangle, ellipse, line, text, vector, section, star, polygon), tree create with rollback, clone, move, resize, group / ungroup, boolean ops, flatten, outline stroke, create component from node |
| Query | `find_nodes` (indexed type search, name, text), `get_css`, plugin data, annotations and categories, fonts |
| Components | properties, instance properties, swap, detach, reset overrides, variant analysis |
| Styles | create and apply paint / text / effect / grid styles |
| Variables | CRUD, modes, scopes, code syntax, description, publishing visibility, binding on fills, strokes and effects |
| Export | PNG, JPG, SVG, PDF, `SVG_STRING`, `JSON_REST_V1` |
| File | pages, selection, viewport, version history |

### Server settings

| Variable | Default | Purpose |
|----------|---------|---------|
| `FIGLINK_MCP_TOKEN` | none | Require this token on every request (needed for tunnels) |
| `FIGLINK_MCP_TOOLS` | `grouped` | `granular` for one tool per action |
| `FIGLINK_MCP_PORT` / `PORT` | `39399` | HTTP port |
| `FIGLINK_MCP_HOST` | `127.0.0.1` | Interface to listen on |
| `FIGLINK_MCP_ALLOWED_ORIGINS` | none | Extra browser origins allowed without a token |
| `FIGLINK_MCP_ALLOWED_HOSTS` | none | Extra Host names allowed without a token |
| `FIGLINK_MCP_MAX_RESULT_CHARS` | `400000` | Longest text result before it is truncated with a hint |
| `FIGLINK_URL` | `ws://localhost:9001` | Where the link server is |
| `FIGLINK_PORT` | `9001` | Link server port for the launcher, CLI and MCP. The Figma plugin window always connects to 9001, so leave this unchanged if you use the plugin |
| `FIGLINK_ALLOWED_ORIGINS` | none | Extra WebSocket origins the link server accepts |

## Figma Design, FigJam and multiple files

The same manifest runs in Design and FigJam. The bridge reports editor type and supported capabilities. FigJam-specific commands fail clearly in Design files instead of creating substitute objects.

| Operation | Figma Design | FigJam |
| --- | --- | --- |
| Supported node inspection, selection, sections, screenshots and exports | Yes | Yes |
| Components, variants and creating/editing styles | Yes | Not available as Design operations |
| Create sticky notes, shapes with text and connectors | Not available | Yes |
| Attach an existing native connector to layers | Yes | Yes |

Node types have different capabilities. Inspect them before applying a Design-specific operation to a board.

Run the plugin in each target file. `list_connected_files` returns keys, names and types. Pass the intended `fileKey`; names are not unique. The bridge uses Figma's real key when available, otherwise a persistent FigLink id. Read-only files may get session-only ids; duplicates may get new FigLink ids to avoid collisions.

If Figma does not expose the real key, a pasted link may need to be paired with the correct connected file. Give the assistant the intended file link and connected identity. Do not assume two files named Untitled are interchangeable.

### Connect two layers with an existing arrow

Select the native connector and both layers, then attach the selection to a Figlink chat. Tell Figlink which layer is the start and which is the end. For example, “Use this arrow to connect Spec 1 to Spec 2.” This works with native Spec blocks in Figma Design and with supported layers in FigJam. The original arrow keeps its label and style.

From the `figlink-codebase` folder, you can also run the saved operation directly. Use the connector ID first, followed by the start and end layer IDs.

```bash
node tools/bulk-operations.js --file <fileKey> attach_connector <connectorId> <startId> <endId> [startMagnet] [endMagnet]
```

Figlink chooses the facing edges along the dominant axis by default. To set the anchors yourself, supply both magnets using `AUTO`, `TOP`, `RIGHT`, `BOTTOM`, or `LEFT`.

## Credentials and local data

| Credential | Purpose | Where it comes from |
| --- | --- | --- |
| Pairing token | Connect the plugin's Chat tab to the local agent host | FigLink terminal |
| Figma personal access token | Optional REST comment access | Your Figma account |
| MCP token | Protect a configured MCP server, especially a tunnel | MCP launcher or your environment |
| Claude Code/Codex login | Authorise the AI provider CLI | The provider's own sign-in flow |

The link server listens on loopback only and accepts plugin registrations from the opaque `null` origin, because Figma plugin windows use it. While FigLink runs, a sandboxed page in your browser could therefore register as a plugin, so keep untrusted pages closed. A pairing-secret check for plugin registration is not implemented.

Do not paste these tokens into chat messages, screenshots, issues or commits. The optional Figma token is saved in ignored `figlink-codebase/.env`; a shell `FIGMA_TOKEN` takes precedence. Comments can be read, added, replied to and deleted; the Figma REST comment API used here does not edit existing comment text.

## Back up and update

FigLink creates local data storage when needed. Configuration and conversations default to `figlink-codebase/.figlink-local/`, independent of the selected project. `FIGLINK_DATA_DIR` overrides it; relative values resolve from `figlink-codebase`. Each provider's CLI retains native history and authentication.

Git ignores local data, but deleting the installation or replacing its folder can delete it. Before updating or moving FigLink, stop its launcher and all hosts using that data directory. From `figlink-codebase`, export to a **new, nonexistent directory outside the repository**, whose parent already exists:

```sh
node agent-host/data.js export /absolute/path/to/new-backup-folder
```

Use a system-appropriate path; quote spaces. Exports contain the conversation database, managed attachments, handoffs and a checksum manifest, excluding pairing configuration and provider-native session files. Review conversation content before sharing.

For Git, preserve local changes, update through your usual Git workflow, then restart the launcher. For ZIPs, extract separately and retain the old installation and backup until the new one is checked. Do not copy old `node_modules`. Re-import a relocated manifest.

Restore is an offline operation into an empty conversation store, not a merge:

```sh
node agent-host/data.js restore /absolute/path/to/backup-folder
```

To retain an existing store, choose a new `FIGLINK_DATA_DIR` and keep it when restarting the host. Configuration is untouched; pair with the new host's printed token. Restored managed conversations start fresh agent contexts; exports do not restore native provider history. Read [developer data and recovery details](figlink-codebase/docs/for-developers.md#export-and-restore-local-conversations) first.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| **Node missing or older than 22.13** | Install supported Node LTS, reopen the terminal and rerun the launcher |
| **npm missing** | Repair the Node installation, then reopen the terminal |
| **Dependency installation failed** | Read the error and check network access before continuing |
| **Cannot find an agent** | Install and sign in to that CLI separately; restart FigLink to pick up PATH changes |
| **Chat disconnected** | Check the agent-host terminal and current pairing token |
| **Figma link disconnected / Link not running** | Keep `node start.js` running and the plugin open in the intended file |
| **Plugin closed** | Run Figlink again from Figma's Development menu |
| **Update available** | Close and reopen the plugin to load the changed bundle |
| **Cannot find `tools/figma.js`** | Use `figlink-codebase` for the first built-in CLI workspace, or give an external assistant the absolute tool path |
| **Multiple files connected** | List them and pass the intended `fileKey` |
| **Comments need a token** | Set `FIGMA_TOKEN` in ignored `.env`, restart the host and confirm access to the file |
| **Comments need a file key** | Paste the intended file link into the picker and choose Use |
| **MCP 401** | Configure client authentication; a bare URL is insufficient for a token-protected server |
| **MCP cannot connect** | Check both running services, endpoint, transport, token and ports |
| **ngrok URL or token changed** | Update the remote client's endpoint/authentication |
| **Send or queue edit unconfirmed** | Keep the preserved draft, reconnect and check the queue before retrying |
| **Tool failed or result unknown** | Read Tool activity and inspect the file before repeating an operation |

OAuth discovery probes may receive 404 because the server uses token authentication. Client support for that authentication varies. Investigate persistent failures rather than dismissing them.

Use **Status → Activity log → Copy logs** for diagnostics. Remove tokens, private paths and design content before reporting an issue. Include the OS, Node version, workflow and exact error. [Open an issue](https://github.com/danielfransix/figma-plugins/issues) or contact [@danielfransix](https://x.com/danielfransix).

## Development watch mode

When editing Figlink, start the development watcher from `figlink-by-danielfransix`:

```sh
npm run dev
```

Alternatively, run `node start.js --watch` inside `figlink-codebase` or set `FIGLINK_DEV_WATCH=1`. Keep this launcher running while editing; ordinary launchers retain their behavior.

Let an older launcher's active work finish, stop it, then start watch mode. A watcher started beside an existing host does not own that host.

UI saves rebuild the embedded bundle. Host changes request a cooperative restart after running turns, queued work, tool calls, approvals and subagents finish. Saved chats and provider session identities survive reconnect; messages and uncertain operations are not replayed. Validation/build failures keep current services running.

Updates wait for safe boundaries; they may take longer than one second or be deferred by busy work. Other launchers' services are untouched. Relay edits require a manual launcher restart after work finishes; the watcher reports this without disconnecting live Figma calls. Figma cannot hot-replace an open plugin's JavaScript or HTML: close and rerun Figlink after notification to load the bundle. Launcher/watcher edits also need a manual launcher restart. See [developer details](figlink-codebase/docs/for-developers.md#development-watch-mode).

## Developer reference

Ordinary users do not need to build the plugin. For architecture, host behavior and persistence details, read the [developer guide](figlink-codebase/docs/for-developers.md), [technical architecture](TECHNICAL_ARCHITECTURE.md) and [conversation-mode plan](figlink-codebase/docs/conversation-modes-plan.md).

| Path | Purpose |
| --- | --- |
| `figlink-codebase/figma-plugin/` | Figma runtime, manifest and bundled UI |
| `figlink-codebase/chat-ui/` | React source and bundle build |
| `figlink-codebase/agent-host/` | Local Claude Code / Codex host and conversation service |
| `figlink-codebase/link-server/` | Local WebSocket relay |
| `figlink-codebase/prompts/` | Agent instructions and prompt library |
| `figlink-codebase/tools/` | Shell tools and bulk operations |
| `figma-mcp/` | HTTP MCP server and operation registry |
| `tests/` | Automated tests |
| `../design-system/` | Shared tokens, components, icons and Storybook |

Read `figlink-codebase/prompts/system.md` for agent guidance. Changes do not retroactively update provider context. Verify behavior; external clients may not load local instructions automatically.

An ignored `AGENTS.local.md` may hold personal local guidance. Public `AGENTS.md` remains enough for contributors. No personal account or private guidance is required by a clean clone.

Capture new guide screenshots from local component fixtures with [OpenCode Browse](figlink-codebase/docs/opencode-browse.md). The old `docs/scripts/capture-guide.cjs` remains as historical capture code, not a current Figlink workflow. The [capture manifest](figlink-codebase/docs/images/guide/captures.json) records existing illustrated states.

Default ports: **9001** link server, **9002** agent host, **39399** MCP. `FIGLINK_AGENT_PORT` changes the host port. MCP and bridge settings are listed [above](#server-settings).

