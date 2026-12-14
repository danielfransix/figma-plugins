> **Current implementation (2026-12-09):** See [README.md](README.md) for shared runtime tokens, native components and Storybook. The current default is **borderless**: tabs, fields, buttons and session rows use semantic fills, spacing and emphasis, with subtle section dividers where needed. Text-field focus uses tint and caret; non-text controls may use a keyboard-only 2px outline. This copy-paste reference preserves the earlier system for unmigrated plugins, including perimeter-border, field-focus, typography and registration guidance. FigUI3 is a separate MIT library that works only when its CSS and registration JS are bundled; Figma does not supply `fig-*` tags automatically. The installed-plugin failure below warns about missing registration; it does not prove a registered third-party kit cannot work.

# Figma Plugins — Shared Design System

**Purpose:** one reference for every plugin in this repo (`figma-linter`, `figma-selector`, `figma-relinker`, `figma-bulk-style-manipulator`, `figma-color-generator`, `figma-component-collector`, `instance-resetter`, `figma-arrow-manager`, `mosaic-grid-maker`) for one native Figma look and feel and a consistent baseline for new plugins.

**How to use this:** plugins are self-contained (`manifest.json` + `code.js` + `ui.html`, no build step, no cross-plugin imports — Figma loads each folder independently). This copy-paste reference is not a runtime dependency. Copy `components.css`'s token block and required components into your plugin's `<style>` tag.

---

## 0. Dead end, confirmed — do not use Figma's `fig-*` tags

Figma's internal UI kit markup (`fig-content`, `fig-group`, `fig-field`, `fig-button`, `fig-switch`, `fig-input-color`, `fig-slider`, `fig-footer`, sometimes called "PropsKit") appears styled and functional in AI-plugin-generation output and exported files. **It does not work in a normally-installed, normally-loaded plugin.** Shipped in `figma-arrow-manager`, every `fig-*` tag rendered as a bare, unstyled anonymous inline element: no button chrome, switch, divider, color picker or slider. JS event listeners and `postMessage` wiring still worked. Those custom elements are never registered in real plugin iframes; they belong to Figma's internal generation/preview tooling, not the documented or generally available Plugin API.

This is this repo's second such failure — see `figma-arrow-manager/PLAN.md`'s changelog for the first (an MCP-mediated `use_figma` call let `connectorNode.clone()` succeed when a real installed plugin throws on it). **Verify anything observed only through Figma's AI-assisted tooling (MCP calls, AI-generated plugin previews) in a real, manually-installed plugin before trusting it as a building block.** Do not reuse `fig-*` tags without that verification or trust "it worked when Figma's AI generated it" for other capabilities.

Build all interactive controls (buttons, switches, sliders, color inputs) as plain HTML + CSS per Section 4 below instead.

---

## 1. Core rule: match Figma's real theme, not a guess

Every color is an alias to Figma's own injected `--figma-color-*` CSS variable:

```js
// code.js
figma.showUI(__html__, { width: 360, height: 480, title: "My Plugin", themeColors: true });
```

```css
/* ui.html */
:root {
  --color-bg: var(--figma-color-bg, #2c2c2c); /* fallback only, rarely used */
  ...
}
```

This follows the user's actual Figma theme (light or dark), not a fixed dark palette. Verified end-to-end in `figma-arrow-manager`; see `components.css` for the full token block.

**Why not keep each plugin's own hand-picked accent color?** Several plugins previously used distinct accents (orange, purple, amber, green) for recognition. Here, menu name/icon and window title identify each plugin; panel chrome uses shared Figma brand blue (`--figma-color-bg-brand`) for primary actions.

## 2. Typography

- **Body/headers:** `Plus Jakarta Sans` (weights 400/500/600/700), loaded from Google Fonts.
- **Log/code text only:** `JetBrains Mono`.
- **Exactly 2 font sizes, everywhere:** a title size and a body size (see `--font-title-size` / `--font-body-size` in `components.css`, 12px/11px). Do not introduce a third size — status text, buttons, chips, log entries all use the body size.

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400&display=swap" rel="stylesheet">
```

## 3. Spacing & shape

- Border radius: 4px (small controls like color swatches), 6px (buttons, inputs, boxes), 999px (pills, toggle track).
- Section padding: `10px 16px 12px`. Container padding: `12px 16px 6px` for headers.
- No italics anywhere in plugin UI.

## 4. Component catalog

All components are ready to paste from `components.css`, with consistent cross-plugin class names. They use plain HTML + CSS; Section 0 explains why `fig-*` tags are excluded.

| Component | Class(es) | Notes |
|---|---|---|
| Primary button | `.btn-primary` | Solid brand fill, disabled state at 0.4 opacity |
| Secondary button | `.btn-secondary` | Outlined, transparent background |
| Danger button | `.btn-secondary.btn-danger` | For destructive actions |
| Toggle switch | `.switch` / `.switch-track` / `.switch-thumb` | Real `<input type="checkbox">` under the hood — accessible, no custom ARIA needed |
| Chip group | `.chip-group` / `.chip` / `.chip.active` | Single or multi-select filters |
| Status/feedback box | `.status-box` / `.ready` / `.warn` | Inline state feedback, replaces ad-hoc toasts where possible |
| Progress bar | `.progress-bar` / `.progress-bar-fill` | Set `.progress-bar-fill`'s `width` from JS |
| Step indicator | `.steps` / `.step.active` / `.step.done` | For multi-step wizards (see `figma-relinker`) |
| Section label | `.section-label` | Small uppercase heading above a group of controls |
| Brand footer | `.brand-footer` / `.brand-link` | Plugin name · version · links, consistent across all plugins |
| **Log panel** | `.log-section` / `.log-list` / `.log-entry` | See below — this is the newest, most important addition |
| Color swatch + hex | `.color-field` / `.color-swatch` / `.color-fill` / `.color-input` / `.color-hex` | A real `<input type="color">` sits opacity:0 over a `.color-fill` div that shows the picked color, next to an editable hex `<input>` synced both ways. No Figma-native picker is reachable from a plugin iframe — this is the polished wrapper around the plain browser one. Pioneered in `figma-color-generator`, standardized in `figma-arrow-manager`. |
| Numeric stepper | `.stepper` / `.stepper-btn` / `.stepper-input` | Minus button, editable text field, plus button. Use whenever the user needs to set an *exact* value, not just drag roughly — a bare `<input type="range">` alone isn't enough. Pair with a slider alongside it only for large ranges where coarse dragging is also useful (see `mosaic-grid-maker`'s uniform size, 1–2000px). See `figma-arrow-manager` (weight, 0.5–10, stepper-only) for the small-range case. |
| Scrollbars | global `::-webkit-scrollbar` rules | Every plugin should style these — the browser default renders as a chunky control with a solid white/grey track that clashes with the panel. Standard: 6px wide, transparent track, `var(--color-text-tertiary)` thumb, darkens on hover. Applies globally (`*`/`::-webkit-scrollbar`), not per scroll container. |

Copy these distinctive components from their original source rather than this reference:
- **Custom dropdown/select** (positions itself, flips up when out of space, icon + label rows) — `figma-selector/ui.html`, search for `.select-trigger`/`.select-dropdown`.
- **Inline search-picker under a row** (for "no match, pick one manually" flows) — `figma-relinker/ui.html`, search for `.inline-picker`.

## 5. Log Panel — the standard activity/error log

Every plugin should show its actions and errors in one place with one-click copying. This replaces `figma.notify()`-only feedback and supplies text for bug reports.

### HTML (place near the end of the panel, above or below a brand footer)

```html
<div class="log-section">
  <div class="log-header">
    <span class="section-label">Log</span>
    <button type="button" class="copy-btn" id="copy-log-btn">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="4" y="4" width="7" height="7" rx="1" stroke="currentColor" stroke-width="1.1"/>
        <path d="M2.5 8V2.5C2.5 1.94772 2.94772 1.5 3.5 1.5H8" stroke="currentColor" stroke-width="1.1"/>
      </svg>
      <span id="copy-log-label">Copy</span>
    </button>
  </div>
  <div class="log-list" id="log-list">
    <div class="log-empty">No actions yet.</div>
  </div>
</div>
```

### JS (ui.html `<script>`)

```js
var logList = document.getElementById('log-list');
var copyLogBtn = document.getElementById('copy-log-btn');
var copyLogLabel = document.getElementById('copy-log-label');
var logEntries = []; // { time, level, message }

copyLogBtn.addEventListener('click', copyLogs);

// Merge into your existing window.onmessage handler:
// if (msg.type === 'log') addLogEntry(msg);

function addLogEntry(entry) {
  logEntries.push(entry);
  var row = document.createElement('div');
  row.className = 'log-entry' + (entry.level === 'error' ? ' error' : '');
  var timeSpan = document.createElement('span');
  timeSpan.className = 'log-time';
  timeSpan.textContent = entry.time;
  row.appendChild(timeSpan);
  row.appendChild(document.createTextNode(entry.message));
  if (logList.querySelector('.log-empty')) logList.innerHTML = '';
  logList.appendChild(row);
  logList.scrollTop = logList.scrollHeight;
}

function copyLogs() {
  var text = logEntries.length
    ? logEntries.map(function (e) { return '[' + e.time + '] ' + (e.level === 'error' ? 'ERROR: ' : '') + e.message; }).join('\n')
    : 'No actions yet.';
  var ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  try {
    document.execCommand('copy'); // more reliable than navigator.clipboard inside Figma's plugin iframe sandbox
    copyLogLabel.textContent = 'Copied';
    copyLogBtn.classList.add('copied');
    setTimeout(function () { copyLogLabel.textContent = 'Copy'; copyLogBtn.classList.remove('copied'); }, 1200);
  } catch (e) {
    copyLogLabel.textContent = 'Failed';
  }
  document.body.removeChild(ta);
}
```

### code.js contract

```js
function log(level, message) {
  figma.ui.postMessage({ type: 'log', level, message, time: formatTime() });
}
function formatTime() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
```

Call `log('info', ...)` or `log('error', ...)` wherever the plugin calls `figma.notify(...)` or posts a result/toast to the UI. Mirror its text for a complete toast history.

## 6. Per-plugin status

| Plugin | themeColors | Font | Log panel |
|---|---|---|---|
| figma-arrow-manager | ✅ | Plus Jakarta Sans / JetBrains Mono | ✅ (pioneered here) |
| mosaic-grid-maker | ✅ | Plus Jakarta Sans | — (no error/activity feed in this plugin's spec) |
| figma-linter | migrated | migrated | added |
| figma-selector | migrated | migrated | added |
| figma-relinker | migrated | migrated | added |
| figma-bulk-style-manipulator | migrated | migrated | added |
| figma-color-generator | migrated | migrated | added |
| figma-component-collector | migrated | migrated | added, alongside its existing `.diag-log` panel |
| instance-resetter | migrated | migrated | added |

Origin: `figma-component-collector`'s existing `.diag-log` diagnostics panel inspired the standard Log Panel. Its specialized perf-debugging workflow (yield-throttling method, slow-yield timing, window focus state) remains unchanged and separate. A new standard Log Panel records general run actions/errors there, as in the other plugins.
