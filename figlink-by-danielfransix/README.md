# FigLink

FigLink connects an AI assistant to your open Figma Design file or FigJam board. Chat inside the plugin, or keep using your own terminal, IDE or MCP client. The assistant can inspect layers, work with styles and variables, make changes, and capture the result.

This is the main setup and user guide. Begin with a disposable file and a request that only reads the design. Check the resulting file after an operation: a request being accepted does not prove that the change completed.

## Contents

- [Choose how you work](#choose-how-you-work)
- [First-time setup](#first-time-setup)
- [Status and connections](#status-and-connections)
- [Workspace and sessions](#workspace-and-sessions)
- [Use the chat](#use-the-chat)
- [Models, reasoning and permissions](#models-reasoning-and-permissions)
- [Attach context](#attach-context)
- [Queue and steer messages](#queue-and-steer-messages)
- [Read tool activity](#read-tool-activity)
- [Chat settings](#chat-settings)
- [External assistants and MCP](#external-assistants-and-mcp)
- [MCP tools](#mcp-tools)
- [Figma Design, FigJam and multiple files](#figma-design-figjam-and-multiple-files)
- [Credentials and local data](#credentials-and-local-data)
- [Back up and update](#back-up-and-update)
- [Troubleshooting](#troubleshooting)
- [Developer reference](#developer-reference)

Screenshots show the complete production plugin interface, rendered headlessly with Playwright using example connection, conversation and selection data. Translucent rectangles highlight the relevant area while keeping nearby controls visible. They do not show a live private Figma connection. Figma's own window frame is outside the plugin and is not included.

## Choose how you work

| Workflow | Where you chat | Connection |
| --- | --- | --- |
| **Built-in chat** | FigLink's Chat tab | Local host running your installed Claude Code or Codex CLI |
| **External terminal or IDE** | Your own assistant | Shell tools through the local Figma bridge |
| **Local MCP** | An MCP-compatible client | Local HTTP MCP server |
| **Web MCP** | A compatible remote MCP client | Authenticated MCP server exposed through a tunnel |

These share the same imported Figma plugin. Built-in chat uses the provider login already on your computer; it does not replace the provider's authentication.

## First-time setup

### 1. Install what you need

- **Figma Desktop.** Development plugins are imported in the desktop app. See [Figma's official plugin quickstart](https://developers.figma.com/docs/plugins/plugin-quickstart-guide/).
- **Node.js and npm.** Install a supported **LTS** release from the [official Node.js download page](https://nodejs.org/en/download/), version **22.13 or newer**. Choose the installer for your operating system. Close and reopen your terminal after installing. The host uses Node's built-in SQLite; no separate database installation is needed.
- **For built-in chat:** follow the official [Claude Code terminal quickstart](https://code.claude.com/docs/en/quickstart) or [Codex CLI installation and sign-in guide](https://learn.chatgpt.com/docs/codex/cli), then sign in before using FigLink. FigLink uses your existing CLI authentication and does not install the CLI or run its login commands. Your provider may charge for usage.

If a launcher says Node.js or npm is missing, follow its download instructions, reopen the terminal and start it again. Installing Node does not sign you into an AI provider.

### 2. Download the repository

Open [danielfransix/figma-plugins on GitHub](https://github.com/danielfransix/figma-plugins). Choose **Code → Download ZIP**, then extract the ZIP into a folder you intend to keep. Do not run FigLink from inside the compressed ZIP.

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

A ZIP's outer folder may be named `figma-plugins-main`. The folders inside it are the same. Ordinary setup uses the included plugin files; you do not need to build the React UI or run Storybook.

### 3. Start FigLink

Open `figlink-by-danielfransix/figlink-codebase`.

- **Windows:** double-click `Windows Start Figlink.bat`.
- **Mac:** run `Mac Start Figlink.command`. If it is not executable, open Terminal in this folder and run `chmod +x "Mac Start Figlink.command"`. If macOS blocks the file, review the warning and use the operating system's normal approval flow. Do not disable security protection.
- **Either platform:** open a terminal in this folder and run `node start.js`.

The first start installs missing runtime dependencies using npm, so it needs an internet connection. Wait for the link server and agent host to start. Keep the terminal open while using FigLink. If dependency installation fails, resolve the displayed error before continuing.

The terminal may ask for a **Figma personal access token** for comment features. Press **Enter** to skip it. This is optional and is separate from the host's pairing token and your AI account.

Look for the **pairing token** printed by the agent host. You will paste it into the plugin shortly. Keep it private; it grants access to your local agent host.

### 4. Import the plugin into Figma

1. Open Figma Desktop and a disposable Figma Design file.
2. Open **Plugins → Development → Import plugin from manifest**. The same command is available through Figma's search/quick actions.
3. Select `figlink-by-danielfransix/figlink-codebase/figma-plugin/manifest.json` inside your downloaded repository.
4. Run **Figlink** from **Plugins → Development**.

Import the manifest once per installation location. Keep the plugin open in the file you want the assistant to use. If you move the downloaded folder, import the manifest from its new location.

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

The highlighted workspace section groups Folder, Session and Context above Start chat. The path is an example; use your own installation path.

**Current workspace limitation:** the injected CLI instructions use relative `tools/figma.js` paths. Choosing a different project folder may prevent the agent from finding those tools. Keep the first chat in `figlink-codebase`. This is a workaround, not a requirement that your design project belong in this repository.

Send a small first request:

> Check the FigLink connection and list the open file's pages. Do not create, edit or delete anything.

Confirm the answer matches your file before asking for changes. If several files are connected, identify the intended file with its Figma link. Ask the assistant to describe a proposed change before approving it. Codex runs noninteractively: Ask and Plan are read-only, and it cannot show interactive tool approval prompts. Broader permission settings have different effects; choose them deliberately.

Selection attachments are explicit. Use the selection attachment control or its configured shortcut, then inspect what is attached before sending. A screenshot is not attached to every message automatically. For a multi-layer selection screenshot, the first selected layer is captured.

## Status and connections

The **Status** tab separates two connections:

| Connection | Meaning | If disconnected |
| --- | --- | --- |
| **Figma link** | This open plugin is connected to the link server | Keep the FigLink terminal running and rerun the plugin if needed |
| **Built-in chat** | The Chat tab is paired with the local agent host | Start the host and connect with its current pairing token |

![Status tab with both connection rows highlighted](figlink-codebase/docs/images/guide/status.png)

The Figma link can work while built-in chat is disconnected. External assistants can use that bridge without starting an in-plugin chat. **Disconnect** closes the agent-host connection; it does not delete a conversation. Expand **Details** for more connection information. Resize the plugin from its corner; available height applies across tabs.

### Activity log

Expand **Activity log** for recent plugin and connection problems. **Copy logs** copies diagnostic text for a bug report; **Clear** clears the visible log. The count reflects recorded problems since the plugin opened.

![Expanded Activity log with its actions and entries highlighted](figlink-codebase/docs/images/guide/activity-log.png)

The log includes failed Figma commands, link-server disconnection and recovery, plugin notes, and errors inside the window. It retains the latest 200 entries and is lost when the plugin closes. Copied logs can include file names, file keys and diagnostic details. Remove private information and tokens before sharing. If copying fails, the UI reports that failure.

## Workspace and sessions

**Agent** chooses Claude Code or Codex for a new session. An unavailable agent must be installed and signed in separately. **Folder** is the assistant's local working directory. Enter an absolute path, then choose **Use folder** to check it. **Recent folders** reuses previously checked locations.

Changing the folder ends the active chat view. It does not move the installation's conversation database into that folder. Use `figlink-codebase` for the first built-in CLI chat because of the [current workspace limitation](#first-time-setup).

### Open or resume a session

The **Session** dropdown includes **New session** and available sessions for the chosen folder. Rows include their agent and recent activity to distinguish similar titles. Choosing an existing item changes the action to **Resume chat**.

![Session dropdown open within the full setup screen](figlink-codebase/docs/images/guide/sessions.png)

Use **New chat** in a conversation header to begin another conversation in the project. The previous chat remains in session history. Finish or stop the current turn before changing workspace or starting a new chat. A pending model switch must also finish or be cancelled first.

Provider-native history remains owned by its CLI. Whether a session appears in a particular VS Code extension depends on that extension and version; FigLink does not guarantee it. Avoid operating one native session from two places at once.

### Choose who owns the conversation

Choose **Context** when creating a session:

| Context | History ownership | Changing agent or model |
| --- | --- | --- |
| **Native session** | The provider's native session | A populated session needs a new chat for a different agent or model |
| **FigLink chat** | FigLink's managed conversation | Switch within the conversation at a safe turn boundary |

![Context mode dropdown in the full setup screen](figlink-codebase/docs/images/guide/context-mode.png)

Choose Native session for the provider's own session behavior. Choose FigLink chat when you expect to work across Claude Code and Codex in one conversation. This is a per-conversation choice, not a global rule for every chat.

A managed switch transfers available conversation context to the receiving agent. It is not shared hidden reasoning or a promise that providers process context identically. The receiving provider may consume input tokens for the transfer. If required information cannot be preserved, FigLink reports the problem instead of silently calling a partial handoff complete.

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

Open the model name at the bottom of the composer to browse agents, search models and choose supported settings. Available models and reasoning levels depend on provider, account and CLI version. Screenshots illustrate the controls, not a current provider catalog.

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

When the provider sends an approval request, review the named action and input before approving or denying it. **Codex runs noninteractively** and cannot display tool approval prompts here. **Ask first** and **Plan** are read-only for Codex, and the menu labels them accordingly. Permission modes are not interchangeable across providers. Start with a read-only request and review broader permissions before enabling them.

## Attach context

Attach only what the request needs. Check the chips in the composer before sending. Removing a draft attachment does not delete the original file or layer.

### Figma layers and screenshots

Select layers on the canvas, then use **Attach selection** in the composer or the configured selection shortcut. The count shows what is available. Built-in chat does not automatically attach selection and screenshots to every message.

![Draft attachments visible inside the composer](figlink-codebase/docs/images/guide/attachments.png)

The attachment carries layer references and available metadata. When a multi-layer selection screenshot is produced, the first selected layer is captured; it is not a composite of every selected layer. The assistant can inspect or capture additional referenced layers through the bridge when needed.

In **External agent** mode, live selections appear as wrapping chips. Choose a chip's **X** to deselect that layer on the canvas while preserving the other selected layers.

![Full FigLink External agent screen with the selected-layer chips highlighted](figlink-codebase/docs/images/guide/external-selection.png)

The highlighted chips use example layer names.

### Local files and images

Use **Attach file**, drag files onto the composer, or paste a clipboard file/image. Inspect chips or thumbnails before sending. Uploads must finish before sending. If an upload fails, the UI reports the problem; do not assume the assistant received it.

### Figma comments

Choose **Attach Figma comments** to open the searchable picker. Select one or several threads for the draft. Selecting an attached thread again removes it. Hover a comment chip to inspect the thread and replies. When pinned to a layer, **Select layer** selects and zooms to it.

![Searchable Figma comment picker open in the full chat](figlink-codebase/docs/images/guide/comments.png)

Comments use Figma's REST API and need the optional **Figma personal access token**. If the plugin cannot read the file key, paste that file's Figma link and choose **Use**. A link identifies the file; it does not grant access the token lacks.

Comment tools can read, add, reply to and delete comments. They **cannot edit existing comment text** through the REST API used here. Attaching a comment gives context; it does not change that comment.

## Queue and steer messages

Prepare the next request while the agent works. Press **Enter** or choose **Queue message** to add it. Messages stack above the composer in order, with attachment counts where applicable.

![Stacked queued messages above the composer](figlink-codebase/docs/images/guide/queue.png)

| Control | What it does |
| --- | --- |
| **Steer** | Interrupt the current turn and send this queued message next |
| **Remove** | Remove this message from the waiting queue |
| **More → Edit message** | Edit its text without changing other queued messages |

![Queued message actions menu open](figlink-codebase/docs/images/guide/queue-menu.png)

Save or cancel an edit before editing another row. If a message leaves the queue while its editor is open, FigLink keeps the edit so you can copy it. A failed save also keeps the draft and reports the failure.

To steer a new message directly from the composer, use **Ctrl+Enter** on Windows/Linux or **Cmd+Enter** on Mac. Steering interrupts work; it does not reverse completed actions.

## Read tool activity

Related calls are grouped under **Tool activity** and collapsed by default. During work the collapsed group shows **Working** and a spinner. Expand the group for individual calls, then expand a call for its input and result.

![Expanded tool activity within the conversation](figlink-codebase/docs/images/guide/tool-activity.png)

Completed, failed and unresolved results are distinct. A tool starting, being accepted or showing no recorded result is not proof that its action finished. Read failures and inspect the file before repeating a mutation that might already have happened. Tool details can contain shell output, file paths or design content; review them before sharing.

## Chat settings

Open the gear beside the title for **Workspace & sessions** and **Keyboard shortcut**. Workspace navigation is unavailable during an active turn, chat startup, disconnection or pending switch. Finish that state before changing it.

![Chat settings open beside the conversation header](figlink-codebase/docs/images/guide/settings.png)

Use **Change** to record the selection shortcut and **Reset** to restore its default. Hover information icons for help. This shortcut attaches selection to the draft; it is not the send shortcut. Connection status and **Disconnect** remain on the **Status** tab.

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

The endpoint is **`http://127.0.0.1:39399/`**, using **Streamable HTTP**. Configure it in your client's MCP settings. Formats differ by client. For clients using the common `mcpServers` layout, an entry resembles:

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

Direct `node server.js` is the local-only startup path. By default it listens on loopback and rejects requests from unrelated websites. If `FIGLINK_MCP_TOKEN` is set, configure the client to send it even locally.

The `start-mcp` launchers also support tunnelling and can enable authentication. Windows can start ngrok automatically when installed; Mac creates an MCP token. Use direct startup for the first local connection so you do not unintentionally open a tunnel.

**Current built-in MCP limitation:** agent adapters do not automatically forward `FIGLINK_MCP_TOKEN`. A token-protected server needs explicit authentication configuration; an external client connecting successfully does not configure the built-in chat. Use **CLI** transport for your first built-in chat.

### Web MCP

Use this when your remote client supports a custom HTTP MCP endpoint. Availability depends on product and account; use the client's current documentation rather than assuming every web AI can add a server.

1. Install and configure [ngrok](https://ngrok.com) using its official instructions.
2. In `figma-mcp`, run `start-mcp.bat` on Windows or `start-mcp.command` on Mac. These start the FigLink services and MCP server.
3. Keep their terminals open and run the plugin in the target file.
4. Windows starts ngrok when installed. On Mac, start it separately using the printed command:

   ```sh
   ngrok http 127.0.0.1:39399
   ```

5. Configure the remote client with the printed HTTPS forwarding URL and MCP token.

The server accepts `Authorization: Bearer <token>`, `X-Figlink-Token: <token>`, or a `?token=<token>` URL parameter. Use the method the client supports. The launcher's example includes the query parameter; treat the whole URL as a credential.

Anyone with the endpoint and valid token can operate the connected file. Keep them private and close the tunnel when finished. Tunnel requests without authentication are refused. A new token or changed ngrok URL requires updating the client configuration.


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

Figlink wraps the parts of the Plugin API that are worth a typed command and leaves the rest to `figma_execute`. New effect types (noise, texture, glass, progressive blur), shader paints and any other native paint or effect object pass straight through `create_node`, `set_node_raw`, `create_style` and `set_property`, with no allow-list in the way.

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
| `FIGLINK_PORT` | `9001` | Link server port |
| `FIGLINK_ALLOWED_ORIGINS` | none | Extra WebSocket origins the link server accepts |

## Figma Design, FigJam and multiple files

The same manifest runs in Design and FigJam. The bridge reports editor type and supported capabilities. FigJam-specific commands fail clearly in Design files instead of creating substitute objects.

| Operation | Figma Design | FigJam |
| --- | --- | --- |
| Supported node inspection, selection, sections, screenshots and exports | Yes | Yes |
| Components, variants and creating/editing styles | Yes | Not available as Design operations |
| Sticky notes, shapes with text and connectors | Not available | Yes |

Node types have different capabilities. Inspect them before applying a Design-specific operation to a board.

Run the plugin in each file you want connected. `list_connected_files` returns their keys, names and types. Pass the intended key as `fileKey`; names are not unique identifiers. The bridge uses Figma's real key when available, otherwise a persistent FigLink id. Read-only files may receive a session-only id. A duplicate file can receive a new FigLink id to avoid a collision.

If Figma does not expose the real key, a pasted link may need to be paired with the correct connected file. Give the assistant the intended file link and connected identity. Do not assume two files named Untitled are interchangeable.

## Credentials and local data

| Credential | Purpose | Where it comes from |
| --- | --- | --- |
| Pairing token | Connect the plugin's Chat tab to the local agent host | FigLink terminal |
| Figma personal access token | Optional REST comment access | Your Figma account |
| MCP token | Protect a configured MCP server, especially a tunnel | MCP launcher or your environment |
| Claude Code/Codex login | Authorise the AI provider CLI | The provider's own sign-in flow |

Do not paste these tokens into chat messages, screenshots, issues or commits. The optional Figma token is saved in ignored `figlink-codebase/.env`; a shell `FIGMA_TOKEN` takes precedence. Comments can be read, added, replied to and deleted; the Figma REST comment API used here does not edit existing comment text.

## Back up and update

FigLink creates its local data directory when needed. By default, configuration and conversations stay in `figlink-codebase/.figlink-local/`, independent of the selected project folder. `FIGLINK_DATA_DIR` selects another location; relative values resolve from `figlink-codebase`. Provider-native history and authentication remain with each provider's CLI.

Git ignores local data, but deleting the installation or replacing its folder can delete it. Before updating or moving FigLink, stop its launcher and all hosts using that data directory. From `figlink-codebase`, export to a **new, nonexistent directory outside the repository**, whose parent already exists:

```sh
node agent-host/data.js export /absolute/path/to/new-backup-folder
```

Use a path appropriate for your system and quote paths containing spaces. Exports include the conversation database, managed attachments and handoffs with a checksum manifest. They exclude pairing configuration and provider-native session files. Review conversation content before sharing an export.

For Git installations, preserve local changes, update the checkout through your usual Git workflow, then restart the launcher. For ZIP installations, extract the new download separately; keep the old installation and backup until you have checked the new one. Do not copy `node_modules` from the old download. Re-import the manifest if its location changed.

Restore is an offline operation into an empty conversation store, not a merge:

```sh
node agent-host/data.js restore /absolute/path/to/backup-folder
```

Choose a new `FIGLINK_DATA_DIR` to retain an existing store. Keep that setting when restarting the host. Configuration is left untouched; pair with the token printed by the new host. Restored managed conversations start fresh agent contexts. Exports do not restore native provider history. See [developer data and recovery details](figlink-codebase/docs/for-developers.md#export-and-restore-local-conversations) before restoring.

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

An OAuth discovery probe may receive 404 because the server uses token authentication rather than an OAuth discovery flow. Whether a client can use that authentication depends on the client. Check persistent failures rather than dismissing them as harmless.

Use **Status → Activity log → Copy logs** for diagnostics. Remove tokens, private paths and design content before reporting an issue. Include the OS, Node version, workflow and exact error. [Open an issue](https://github.com/danielfransix/figma-plugins/issues) or contact [@danielfransix](https://x.com/danielfransix).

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

Review `figlink-codebase/prompts/system.md` for agent guidance. Changed instructions do not retroactively change a provider's existing context. Check effective behavior rather than assuming every external client loads local instructions automatically.

An ignored `AGENTS.local.md` may hold personal local guidance. Public `AGENTS.md` remains enough for contributors. No personal account or private guidance is required by a clean clone.

The guide screenshots can be regenerated with the developer-only [Playwright capture script](figlink-codebase/docs/scripts/capture-guide.cjs). Ordinary setup does not need Playwright. The [capture manifest](figlink-codebase/docs/images/guide/captures.json) records the illustrated states.

Default ports: **9001** link server, **9002** agent host, **39399** MCP. `FIGLINK_AGENT_PORT` changes the host port. MCP and bridge settings are listed [above](#server-settings).

