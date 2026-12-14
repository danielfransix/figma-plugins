import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { DisclosureSummary } from '../src/react/ui/disclosure.tsx';
import '../.generated/chat.css';

export default {
  title: 'Molecules/Disclosure',
  args: { open: false },
  argTypes: { open: { control: 'boolean' } },
  parameters: { docs: { description: { component: 'Actual DisclosureSummary inside native details. The label and adjacent decorative kit chevron share one clickable summary; the open attribute drives the up/down icon treatment. This source example has not been run or visually checked in the current pass.' } } },
};

function render({ open }) {
  const host = document.createElement('div');
  host.id = 'figlink-chat-root';
  host.className = 'ds-surface';
  host.style.cssText = 'width:320px;max-width:100%;padding:var(--ds-inset);';
  const root = createRoot(host);
  root.render(createElement('details', { open }, createElement(DisclosureSummary, null, 'Settings'), createElement('div', { className: 'ds-hint mt-2' }, 'Display preferences')));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}

export const Closed = { render };
export const Open = { render, args: { open: true } };
export const DarkOpen = { render, args: { open: true }, globals: { theme: 'dark' } };
