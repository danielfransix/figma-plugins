# Figlink for Designers

Figlink lets an AI assistant read and change an open Figma file. Follow the [first-time setup and user guide](../../README.md#first-time-setup): install Figma Desktop and supported Node.js LTS (22.13 or newer), download this repository and import the plugin. Built-in chat also requires separately installed, signed-in Claude Code or Codex.

---

## Browser references and inspiration

Figlink agents must use **OpenCode Browse** for inspiration, reference websites, web apps and website screenshots. Follow the [installation and usage guide](opencode-browse.md): install for your agent, connect the intended browser profile and verify it. Finish unavailable setup before browser work; do not substitute standalone Playwright. Use Figlink for Figma canvas changes.

---

## The problem it solves

Figma maintenance can take half your day without creative thought: rebinding renamed variables, renaming 200 layers to a new convention, styling every heading across 15 screens, or checking contrast on 40 components.

Figlink gives that maintenance to AI while you make design decisions.

---

## Use cases

### Connecting a file to your design system

Inherited hardcoded hex values and detached text layers can take hours to find and rebind individually.

With Figlink:
> *"Look at the styles and variables in this file, then bind every fill to the closest color variable and every text layer to the closest text style."*

The AI compares each fill's RGB value with your color variables, binds matches and flags uncertain ones.

---

### Keeping Figma in sync with your codebase

A design system in the repo's `tokens.json` or `tailwind.config.js` can leave Figma outdated when a developer changes spacing or renames a color token.

With Figlink, your AI can read both:
> *"Read `tailwind.config.js` and compare its spacing scale to the auto-layout gaps in this file. Update the Figma values to match exactly."*

> *"The team renamed `color-brand-primary` to `color-interactive-primary` in the token file. Find every variable binding in this file that uses the old name and update it."*

---

### Localizing an entire product

Translating 40 screens into 6 languages means opening each text layer, replacing content and adjusting overflowing frames.

With Figlink:
> *"Translate all text layers in these screens to German. Where the translated text overflows its frame, convert the parent to auto-layout so it expands to fit."*

One prompt covers every screen, including overflow handling.

---

### Accessibility auditing

Manual product-wide WCAG contrast checks are tedious and often skipped. Figlink can make them routine:

> *"Scan this entire page for WCAG AA contrast violations. Adjust the lightness of failing text until each one passes, and give me a list of every change you made."*

---

### Bulk component cleanup after a system update

A button-variant rename from `Type=Primary` to `Variant=Primary` can leave half your file's instances pointing to the wrong variant.

With Figlink:
> *"Swap all button instances in this file to use the new component set. Match variants intelligently — if the old instance was 'Primary / Large', find the equivalent in the new set."*

---

### Prototyping navigation flows

Manually selecting buttons, dragging connections to target frames and setting interactions scales poorly across large prototype files.

With Figlink:
> *"Find every button labeled 'Next' and connect it to the next frame on the page. Find every 'Back' button and connect it to the frame that logically precedes the current screen in the user flow, not just the previous frame on the canvas."*

---

### Rebuilding a live design from a website

For a live-product redesign, AI can extract the existing design language and build it in Figma instead of starting components from scratch:

> *"Go to this URL, extract all the color tokens, font sizes, and spacing values, then apply them to the selected frames and create text styles for each type size you find."*

---

### Enforcing naming conventions across a file

Before developer handoff, Figlink can clean up all layer names using your rules:

> *"Rename every frame to match the first text layer inside it. Rename every text layer to the first 30 characters of its content. Rename any unnamed group to 'Group'."*

---

## What it feels like to use

Work normally in Figma while AI runs in your IDE (Cursor, Windsurf, Claude, etc.) alongside the open repository folder. Describe the task; the AI sends file instructions and changes appear in real time.

Undo unwanted changes in Figma. The AI can read and explain the file at any time.

Describe the task without special syntax.

---

## Chat inside the plugin

Follow the [setup guide](../../README.md#5-connect-your-first-built-in-chat): start the local host, open Chat, choose **Built-in chat**, paste its **pairing token** and choose **Connect**. The optional Figma personal access token serves comments and differs from pairing and provider login.

For the first CLI chat, use the absolute `figlink-codebase` project path; current relative Figma tool paths may be unavailable in another workspace. Choose **Ask** or **Plan** and first request a read-only page listing.

**Native session** keeps one agent and model. **FigLink chat** stores a managed conversation with agent switching at safe turn boundaries. Attach selections explicitly with the selection control and inspect them before sending. Each selected layer gets its own screenshot; messages do not capture automatically. Click a saved layer chip to jump to its Figma layer, or its screenshot to preview the image. The draft identifies layers whose capture failed.

Approval varies by agent. Claude can request it; Codex's noninteractive runner has no approval prompts and uses read-only Ask and Plan. Review broader permissions before enabling them.

Conversations and configuration default to the installation's `.figlink-local/`, independent of the selected project. Providers own native sessions; visibility in a particular VS Code extension is not guaranteed. Use each native session in one place at a time. Back up before moving or replacing the installation; see [back up and update](../../README.md#back-up-and-update).

---

## What makes this different from other Figma AI tools

Most Figma AI tools offer fixed actions such as resizing, color suggestions or layout generation. Figlink has no preset menu: assistants use bridge-exposed Figma operations, subject to the file, plugin APIs and chosen permissions. Review proposals and resulting designs.

The AI can add missing capabilities by modifying the underlying code; this is expected behavior, not a workaround.
