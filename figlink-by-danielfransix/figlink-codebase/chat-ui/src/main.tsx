import { createRoot } from "react-dom/client";
import { App } from "./App";

// Figma adds `figma-dark` to <html> in dark mode; also follow the OS preference.
function syncTheme() {
  const root = document.documentElement;
  const figmaDark = root.classList.contains("figma-dark");
  const figmaLight = root.classList.contains("figma-light");
  const osDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const dark = figmaDark || (!figmaLight && osDark);
  // The observer watches class changes: avoid notifying it for an unchanged theme.
  if (root.classList.contains("dark") !== dark) root.classList.toggle("dark", dark);
}
syncTheme();
new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncTheme);

const el = document.getElementById("figlink-chat-root");
if (el) createRoot(el).render(<App />);
