import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import '../../.generated/chat.css';

/** Render a React example twice, side by side, each inside its own token scope (light and dark). */
export function themedPair(Component) {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start';
  const roots = [];
  for (const theme of ['light', 'dark']) {
    const cell = document.createElement('div');
    cell.style.cssText = 'display:flex;flex-direction:column;gap:8px;min-width:0';
    const label = document.createElement('span');
    label.textContent = theme === 'light' ? 'Light' : 'Dark';
    label.style.cssText = 'font:600 11px/16px var(--ds-font, system-ui);opacity:.6';
    const panel = document.createElement('div');
    panel.setAttribute('data-ds-scope', '');
    panel.dataset.dsTheme = theme;
    panel.className = `ds-surface ${theme === 'dark' ? 'dark' : ''}`;
    panel.style.cssText = 'padding:16px;border-radius:8px;outline:1px solid rgba(128,128,128,.25);min-width:0';
    cell.append(label, panel);
    wrap.append(cell);
    const root = createRoot(panel);
    root.render(createElement(Component));
    roots.push(root);
  }
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (wrap.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); roots.forEach((r) => r.unmount()); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return wrap;
}
