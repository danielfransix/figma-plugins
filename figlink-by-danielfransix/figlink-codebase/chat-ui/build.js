// Bundles the chat UI and injects it into ../figma-plugin/ui.html between the FIGLINK-CHAT markers.
// Run: npm run build
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { execFileSync } = require("child_process");
const esbuild = require("esbuild");

const root = __dirname;
const systemRoot = path.resolve(root, "../../../design-system");
const uiPath = path.join(root, "..", "figma-plugin", "ui.html");
const BEGIN = "<!-- FIGLINK-CHAT:BEGIN -->";
const END = "<!-- FIGLINK-CHAT:END -->";

async function main() {
  const js = await esbuild.build({
    entryPoints: [path.join(root, "src", "main.tsx")],
    bundle: true,
    write: false,
    format: "iife",
    minify: true,
    target: "es2020",
    jsx: "automatic",
    legalComments: "inline",
    define: { "process.env.NODE_ENV": '"production"' },
    // Shared components must use the app's React instance, including subpaths.
    alias: {
      "@": path.join(root, "src"),
      "@ds": path.join(systemRoot, "src/react"),
      "react": path.join(root, "node_modules/react"),
      "react-dom": path.join(root, "node_modules/react-dom"),
    },
    nodePaths: [path.join(root, "node_modules")],
    logLevel: "warning",
  });
  // A literal </script> inside the bundle would end the tag early.
  const jsText = js.outputFiles[0].text.replace(/<\/(script)/gi, "<\\/$1");

  const cliJs = path.join(root, "node_modules", "@tailwindcss", "cli", "dist", "index.mjs");
  const cssText = execFileSync(process.execPath, [cliJs, "-i", path.join(root, "src", "styles.css"), "--minify"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).replace(/<\/(style)/gi, "<\\/$1");

  let html = fs.readFileSync(uiPath, "utf8");
  // Bundle the same source styles used by Storybook into the installed plugin.
  // Figma loads ui.html on its own, so runtime relative imports cannot be used.
  const { KIT_ICONS } = await import(pathToFileURL(path.join(systemRoot, "src/icons.js")).href);
  const iconCss = '/*! FigUI3 kit icons: MIT, Copyright (c) 2026 Rogie King. */\n' +
    ["chevron", "warning"].map((name) => {
      if (!KIT_ICONS[name]) throw new Error("Missing kit icon: " + name);
      return `.status-icon--${name}{mask-image:url("${KIT_ICONS[name]}");-webkit-mask-image:url("${KIT_ICONS[name]}")}`;
    }).join("\n");
  const systemCss = ["tokens.css", "figlink.css"]
    .map((name) => fs.readFileSync(path.join(systemRoot, name), "utf8"))
    .concat(fs.readFileSync(path.join(root, "../figma-plugin/status.css"), "utf8"), iconCss,
      "/*\n" + fs.readFileSync(path.join(systemRoot, "ICON_LICENSES.md"), "utf8").replace(/\*\//g, "* /") + "\n*/")
    .join("\n").replace(/<\/(style)/gi, "<\\/$1");
  const systemBlock = '<style id="figlink-system-css">\n' + systemCss + "\n</style>";
  const systemPattern = /<style id="figlink-system-css">[\s\S]*?<\/style>/;
  if (!systemPattern.test(html)) throw new Error("ui.html is missing figlink-system-css");
  html = html.replace(systemPattern, () => systemBlock);
  const b = html.indexOf(BEGIN);
  const e = html.indexOf(END);
  if (b < 0 || e < b) throw new Error("ui.html is missing the FIGLINK-CHAT markers");
  const block =
    BEGIN + "\n" +
    '<style id="figlink-chat-css">' + cssText.trim() + "</style>\n" +
    '<script id="figlink-chat-js">' + jsText.trim() + "</script>\n" +
    END;
  // Slice instead of String.replace so "$&" sequences in the bundle are not interpreted.
  html = html.slice(0, b) + block + html.slice(e + END.length);
  fs.writeFileSync(uiPath, html);
  console.log(`chat-ui: injected ${(jsText.length / 1024).toFixed(0)} KB js + ${(cssText.length / 1024).toFixed(0)} KB css into ui.html`);
}

main().catch((err) => { console.error(err.message || err); process.exit(1); });
