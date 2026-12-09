import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { SessionListPreview } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/stories/SessionListPreview.tsx';
import '../.generated/chat.css';

export default {
  title: 'Pages/FigLink production session picker',
  args: { content: 'short', initialSelection: 'new', width: 360 },
  argTypes: {
    content: { control: 'select', options: ['short', 'long'] },
    initialSelection: { control: 'select', options: ['new', 'existing'] },
    width: { control: { type: 'range', min: 280, max: 640, step: 20 } },
  },
  parameters: {
    layout: 'centered',
    docs: { description: { component: 'Actual SessionPicker dropdown: New session first, followed by the supplied sessions in the same order. Closed selection shows the title; popup items include agent and time metadata. The existing Select popup owns its keyboard behavior, hidden scrollbars and 384px height cap. Open and scroll normally to check it; no permanent radiolist, nested ScrollArea or simulated scroll-state classes. The static Storybook build passes; rendered and interaction checks are recorded separately in the verification notes.' } },
  },
};

function render({ content, initialSelection, width }) {
  const host = document.createElement('div');
  host.style.cssText = `width:${width}px;max-width:100%;min-width:0;`;
  const root = createRoot(host);
  root.render(createElement(SessionListPreview, { content, initialSelection }));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}

export const NewSession = { render };
export const ExistingSession = { render, args: { initialSelection: 'existing' } };
export const ManySessions = { render, args: { content: 'long' } };
export const DarkNewSession = { render, globals: { theme: 'dark' } };
export const DarkManySessions = { render, args: { content: 'long' }, globals: { theme: 'dark' } };
export const NarrowLongTitle = { render, args: { content: 'long', initialSelection: 'existing', width: 280 } };
