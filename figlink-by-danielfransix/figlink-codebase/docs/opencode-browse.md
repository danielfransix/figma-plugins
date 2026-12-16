# Browser work with OpenCode Browse

For Figlink tasks, **use OpenCode Browse for all browsing and browser automation**: inspiration, reference sites, web apps, website screenshots and local previews. Use Figlink for the Figma canvas.

Use exposed Browse MCP tools or the same installation's `browse` CLI. Do not substitute standalone Playwright, Playwright MCP or another browser-control tool. Report missing Browse setup and complete it before browser work. An explicit later user instruction can change the choice for that task.

## Install

OpenCode Browse is a separate connection, not bundled or automatically installed by Figlink. It works with Claude Code and Codex without switching providers to OpenCode.

1. Open the [official Browse page](https://opencode.ai/product/browse) and choose **Add to Chrome**. The Chromium extension also supports Microsoft Edge. Complete setup in the agent's intended browser profile.
2. If the extension has not installed the native CLI, use an [upstream installation method](https://github.com/anomalyco/browse#install):

Windows PowerShell:

```powershell
irm https://opencode.ai/browse/install.ps1 | iex
```

macOS or Linux:

```sh
curl -fsSL https://opencode.ai/browse/install | bash
```

Or use npm with Node.js 22 or newer on either platform:

```sh
npm install -g @opencode/browse
browse install
```

3. Choose your Figlink agents in the installer. To configure Claude Code and Codex explicitly:

```sh
browse install -a claude codex
```

4. Pair the intended browser through the one-time setup page. Keep pairing codes and browser credentials out of the repository.
5. After active work finishes, restart the agent or reload MCP to discover the tools. A running Figlink provider may retain its old tool list until its runtime reopens; restarting only the launcher does not prove Browse loaded.

The installer manages user-level agent configuration. Browse adds web access; Figlink's MCP connection still handles Figma. Preserve existing Figlink endpoint and token settings.

## Check the connection

```sh
browse --version
browse status
browse tools
```

Confirm the relay is running and the expected browser extension is connected; a CLI on PATH is insufficient. If checks pass but MCP tools are missing, use the Browse CLI through the same connection.

For a read-only check, open a new tab and keep its returned ID:

```sh
browse navigate https://example.com --group figlink-check
browse snapshot --tab <returned-tab-id>
browse tabs close --tab <returned-tab-id>
```

Replace the placeholder with that ID. Close only your tab; return borrowed user tabs through Browse's handoff flow.

## Find and capture inspiration

Open references in a named task group. Read a fresh snapshot before selecting an element. Wait for relevant content, dismiss ordinary overlays where appropriate, then capture. Record each reference's source URL and shown state. Keep captures outside tracked source unless intended as project assets.

```sh
browse navigate https://example.com --group figlink-inspiration
browse snapshot --tab <returned-tab-id>
browse screenshot --tab <returned-tab-id> --output reference.png
```

Check installed options with `browse <tool> --help`. For longer flows, `browse execute --file task.js --tab <returned-tab-id>` runs Browse's JavaScript API. Its familiar `page` locator syntax controls the connected browser through Browse; do not import Playwright or create separate browser sessions.

On Browse 0.4.0, a long desktop page saved through `browse.screenshot({ fullPage: true, path: files.path('capture.jpg'), format: 'jpeg' })` inside Execute retained up to 16,384 pixels on its long edge. The CLI `--output` path in the same test received a version capped at 8,000 pixels. Check the image dimensions and the last visible section to distinguish scaling from missing content. For a page taller than that limit, viewport captures can retain the original resolution. Record the actual scroll offset and crop overlap from the final viewport before stacking the images. For a scroll-pinned section, capture the viewport while the section is visible. A full-page capture taken from the top may show its reserved scroll area without the pinned content.

For login, 2FA or another user-only step, explain the action and use Browse's handoff. Resume after completion. Keep browser credentials, cookies and private account content out of prompts and reference galleries.

### Batch public route reads

On 14 December 2026, Browse 0.4.0 read public routes through a single connected Edge tab. A Node script passed JavaScript to `browse execute --file - --tab <id>` using stdin. The outer Browse script rejected `new URL(...)` with `ReferenceError: URL is not defined`. Compare the tab URL with the expected origin there and put URL parsing, DOMParser, and same-origin public fetches inside `page.evaluate`. Pass `credentials: "omit"` for anonymous source reads. A verified run read the homepage and eight pricing and contact routes in order.

Static HTML can omit hydrated forms and SPA content. For those routes, check the rendered page with Browse and read the visible controls or sections directly. A control can trigger a state change as soon as it is clicked. Read the control and nearby help before interacting.

## Troubleshooting and limits

On Windows, if a public page renders in Chromium but Browse screenshots repeatedly return `Detached while handling command`, try Browse's dedicated Firefox backend if Firefox is already installed. On 15 December 2026, Browse 0.4.0 found the Microsoft Store build when passed its executable explicitly:

```powershell
$browseFirefox = Join-Path (Get-AppxPackage 'Mozilla.Firefox').InstallLocation 'VFS/ProgramFiles/Firefox Package Root/firefox.exe'
browse firefox --app $browseFirefox --dedicated --headless
```

Navigate in that Browse connection with `--browser firefox`. A desktop page that detached during Chromium screenshots produced a verified 1440 × 8041 capture in Firefox. Close the dedicated connection with `browse disconnect firefox` once all agents using it have finished.

- **Command missing:** reopen the terminal after installation and check PATH, then rerun `browse status`.
- **Extension disconnected:** open the configured browser profile and follow `browse install` or the extension setup flow.
- **Agent tools missing:** configure that agent, then restart its runtime or reload MCP. Another agent's setup does not configure every Figlink provider.
- **Browser-only restriction or blocked page:** report it and use Browse's handoff where appropriate. Do not silently substitute standalone Playwright.
- **Figma plugin iframe:** Browse controls web browsers. Web previews do not verify installed Figma Desktop behavior; check the plugin separately when required and report unavailable checks.

Commands were checked with installed Browse 0.4.0 on Windows on 13 December 2026. Use the official upstream guide for supported platforms and installation changes. That check did not verify clean macOS/Linux installation or discovery in every supported Figlink provider.
