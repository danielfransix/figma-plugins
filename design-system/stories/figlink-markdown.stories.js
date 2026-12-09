import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MarkdownPreview } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/stories/MarkdownPreview.tsx';
import '../.generated/chat.css';

export default {
  title: 'Pages/FigLink production Markdown',
  args: { sample: 'mixed', surface: 'conversation', width: 420 },
  argTypes: {
    sample: { control: 'select', options: ['mixed', 'lists', 'table', 'code', 'long'] },
    surface: { control: 'select', options: ['conversation', 'user', 'assistant'] },
    width: { control: { type: 'range', min: 280, max: 640, step: 20 } },
  },
  parameters: {
    layout: 'centered',
    docs: { description: { component: 'Actual MessageItem user bubbles and assistant prose using the shared Markdown renderer. Samples cover headings, emphasis, nested and task lists, links, quotes, GFM tables, fenced/inline code and long content. Original strings are passed intact to presentation; the fixture sends no messages and starts no agent or host. Rendering, link behavior, copy actions and overflow have not been run or checked in this source-only pass.' } },
  },
};

function render({ sample, surface, width }) {
  const host = document.createElement('div');
  host.style.cssText = `width:${width}px;max-width:100%;min-width:0;`;
  const root = createRoot(host);
  root.render(createElement(MarkdownPreview, { sample, surface }));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}

export const Conversation = { render };
export const UserBubble = { render, args: { surface: 'user' } };
export const AgentProse = { render, args: { surface: 'assistant' } };
export const NestedAndTaskLists = { render, args: { sample: 'lists' } };
export const Table = { render, args: { sample: 'table', surface: 'assistant', width: 640 } };
export const Code = { render, args: { sample: 'code' } };
export const LongContent = { render, args: { sample: 'long' } };
export const DarkUserBubble = { render, args: { surface: 'user' }, globals: { theme: 'dark' } };
export const NarrowUserTable = { render, args: { sample: 'table', surface: 'user', width: 280 } };
export const NarrowDarkAgentCode = { render, args: { sample: 'code', surface: 'assistant', width: 280 }, globals: { theme: 'dark' } };
