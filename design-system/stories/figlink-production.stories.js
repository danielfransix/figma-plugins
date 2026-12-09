import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { FigLinkConversationPreview } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/stories/FigLinkConversationPreview.tsx';
import '../.generated/chat.css';

export default {
  title: 'Pages/FigLink production chat',
  parameters: { layout: 'centered', docs: { description: { component: 'The actual FigLink Header, MessageList and ChatComposer components with local fixture data. No host is started or connected. Send a message to exercise the composer locally. Storybook compiles the consuming application’s real Tailwind source.' } } },
};
function render(args) {
  const host = document.createElement('div');
  host.style.cssText = 'width:360px;max-width:100%;height:640px;min-width:0;';
  const root = createRoot(host);
  root.render(createElement(FigLinkConversationPreview, args));
  // HTML renderer has no framework unmount hook. Disconnect cleanup prevents
  // old fixture effects accumulating when a story/theme changes.
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}
export const Conversation = { render, args: { state: 'populated' } };
export const Empty = { render, args: { state: 'empty' } };
export const Streaming = { render, args: { state: 'busy' } };
export const Error = { render, args: { state: 'error' } };
export const LongContent = { render, args: { state: 'populated', longContent: true } };
