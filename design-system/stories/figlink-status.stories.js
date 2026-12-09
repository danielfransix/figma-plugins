import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { StatusConnectionsPreview } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/stories/StatusConnectionsPreview.tsx';
import '../.generated/chat.css';

export default {
  title: 'Pages/FigLink production status connections',
  args: { scenario: 'connected', width: 360 },
  argTypes: {
    scenario: { control: 'select', options: ['connected', 'disconnected', 'longfilename'] },
    width: { control: { type: 'range', min: 280, max: 640, step: 20 } },
  },
  parameters: {
    layout: 'centered',
    docs: { description: { component: 'Faithful native Figma-link markup and the actual ConnectionPanel status presentation, grouped inside one borderless filled container. Compact rows use natural content height, status text beside its dot, and concise details. Disconnect and pairing only change fixture state. Long file names truncate with a full title. No host, plugin or service is contacted. This source example has not been run or visually checked in the current pass.' } },
  },
};

function render({ scenario, width }) {
  const host = document.createElement('div');
  host.style.cssText = `width:${width}px;max-width:100%;min-width:0;`;
  const root = createRoot(host);
  root.render(createElement(StatusConnectionsPreview, { scenario }));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}

export const Connected = { render };
export const Disconnected = { render, args: { scenario: 'disconnected' } };
export const LongFilename = { render, args: { scenario: 'longfilename' } };
export const DarkConnected = { render, globals: { theme: 'dark' } };
export const NarrowLongFilename = { render, args: { scenario: 'longfilename', width: 280 } };
