# Figma plugins

A collection of Figma plugin projects. Each project keeps its own manifest, source files and installation instructions.

## Figma to ProtoPie

[Figma to ProtoPie](figma-to-protopie/README.md) imports editable Figma designs into ProtoPie Studio and updates linked layers. The current version is **0.3.4**.

From this repository's root:

```sh
cd figma-to-protopie
npm ci
npm run build
npm start
```

In Figma desktop, register `figma-to-protopie/figma-plugin/manifest.json` through Plugins > Development > Import plugin from manifest. See the [installation guide](figma-to-protopie/docs/installation.md), [QA results](figma-to-protopie/docs/validation.md) and [release checklist](figma-to-protopie/docs/release-checklist.md).

## Other projects

### FigLink

[FigLink](figlink-by-danielfransix/README.md) connects an AI assistant to Figma, including a chat inside the plugin. Start with the [illustrated setup and user guide](figlink-by-danielfransix/README.md#first-time-setup). You need Figma Desktop and Node.js 22.13 or newer; built-in chat also needs an installed, signed-in Claude Code or Codex CLI.

After cloning this repository, start its local services:

```sh
cd figlink-by-danielfransix/figlink-codebase
node start.js
```

The launcher installs missing runtime dependencies. Import `figlink-by-danielfransix/figlink-codebase/figma-plugin/manifest.json` into Figma Desktop. The FigLink guide explains downloading without Git, pairing, a safe first prompt, current limitations and backups.

### Shared design system and other plugins

The [shared design system](design-system/DESIGN_SYSTEM.md) provides Figma theme tokens, reusable UI and a Storybook workshop arranged by Atomic Design level. FigLink is the first consumer; other plugins retain their existing interfaces.

```sh
npm ci --prefix figlink-by-danielfransix/figlink-codebase/chat-ui
cd design-system
npm ci
npm run storybook
```

Storybook runs at `http://localhost:6006`. Use `npm run build-storybook` for a static build. To rebuild FigLink with the shared styles, run `npm run build` in `figlink-by-danielfransix/figlink-codebase/chat-ui` after installing its dependencies.

- [Design system](design-system/)
- [Figlink](figlink-by-danielfransix/)
- [Arrow Manager](figma-arrow-manager/)
- [Bulk Style Manipulator](figma-bulk-style-manipulator/)
- [Color Generator](figma-color-generator/)
- [Component Collector](figma-component-collector/)
- [Linter](figma-linter/)
- [Relinker](figma-relinker/)
- [Selector](figma-selector/)
- [Mosaic Grid Maker](mosaic-grid-maker/)
- [Property Resetter](property%20resetter%20plugin%20for%20figma/)
