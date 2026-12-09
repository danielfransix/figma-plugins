import { createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ExternalSelection } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/components/setup/ExternalSelection.tsx';
import '../.generated/chat.css';

export default {
  title: 'Pages/FigLink external selection',
  parameters: { layout: 'centered' },
};
function render({ names = [], width = 360 }) {
  const host = document.createElement('div');
  host.id = 'figlink-chat-root';
  host.style.cssText = `width:${width}px;max-width:100%;min-width:0;background:var(--ds-bg);`;
  const root = createRoot(host);
  root.render(createElement(SelectionPreview, { names }));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}
function SelectionPreview({ names }) {
  const [nodes, setNodes] = useState(() => names.map((name, index) => ({ id: `selection-${index}`, name })));
  return createElement(ExternalSelection, { nodes, onDeselect: async (nodeId) => {
    setNodes((current) => current.filter((node) => node.id !== nodeId));
    return null;
  } });
}
const names = ['Header', 'Navigation', 'Hero image', 'Primary button', 'Footer', 'ROCKYEMMY 2026–6789–(1 of 74)'];
export const Wrapping = { render, args: { names } };
export const Empty = { render, args: { names: [] } };
export const NarrowLongNames = { render, args: { width: 280, names: [...names, 'A single layer name that exceeds the width of the entire plugin container'] } };
export const Dark = { render, globals: { theme: 'dark' }, args: { names } };
