import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { UiStatesPreview } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/stories/UiStatesPreview.tsx';
import '../.generated/chat.css';

export default {
  title: 'Pages/FigLink UI state catalog',
  args: { category: 'all', width: 360 },
  argTypes: { category: { control: 'select', options: ['all', 'fields', 'actions', 'selection', 'overlays', 'display'] }, width: { control: { type: 'range', min: 280, max: 640, step: 20 } } },
  parameters: { layout: 'centered', docs: { description: { component: 'Actual production primitives with local state and a borderless default. Surface fills, spacing and emphasis carry hierarchy. Text focus uses tint and caret; non-text keyboard focus may show one outline. Legacy API names such as outline remain compatibility names. Hover, focus and popup interaction must be exercised normally; no CSS class pretends that they were observed. The static Storybook build passes; rendered and interaction checks are recorded separately in the verification notes.' } } },
};
function render({ category, width }) {
  const host = document.createElement('div');
  host.style.cssText = `width:${width}px;max-width:100%;min-width:0;`;
  const root = createRoot(host);
  root.render(createElement(UiStatesPreview, { category }));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}
export const All = { render };
export const Fields = { render, args: { category: 'fields' } };
export const Actions = { render, args: { category: 'actions' } };
export const Selection = { render, args: { category: 'selection' } };
export const Overlays = { render, args: { category: 'overlays' } };
export const Display = { render, args: { category: 'display' } };
export const Dark = { render, globals: { theme: 'dark' } };
export const NarrowDarkFields = { render, args: { category: 'fields', width: 280 }, globals: { theme: 'dark' } };
