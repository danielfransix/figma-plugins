import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { FigLinkConnectionPreview } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/stories/FigLinkConnectionPreview.tsx';
import '../.generated/chat.css';

export default {
  title: 'Pages/FigLink production connection',
  args: { state: 'disconnected', width: 360 },
  argTypes: {
    state: { control: 'select', options: ['disconnected', 'connecting', 'autherror', 'connected'] },
    width: { control: { type: 'range', min: 280, max: 640, step: 20 } },
  },
  parameters: {
    layout: 'centered',
    docs: { description: { component: 'The actual FigLink ConnectionPanel and placement/agent segmented controls, backed by local fixture state. Select options, edit a token and inspect each connection state without starting or connecting to a host. The theme menu and narrow stories expose selected-label contrast and field/action balance.' } },
  },
};

function render({ state, width }) {
  const host = document.createElement('div');
  host.style.cssText = `width:${width}px;max-width:100%;min-width:0;`;
  const root = createRoot(host);
  root.render(createElement(FigLinkConnectionPreview, { state }));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}

export const Disconnected = { render };
export const Connecting = { render, args: { state: 'connecting' } };
export const AuthenticationError = { render, args: { state: 'autherror' } };
export const Connected = { render, args: { state: 'connected' } };
export const DarkDisconnected = { render, globals: { theme: 'dark' } };
export const DarkAuthenticationError = { render, args: { state: 'autherror' }, globals: { theme: 'dark' } };
export const NarrowDisconnected = { render, args: { width: 280 } };
export const NarrowDarkConnected = { render, args: { state: 'connected', width: 280 }, globals: { theme: 'dark' } };
