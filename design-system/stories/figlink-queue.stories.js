import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueuedMessagesPreview } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/stories/QueuedMessagesPreview.tsx';
import '../.generated/chat.css';

export default {
  title: 'Pages/FigLink production queued messages',
  args: { scenario: 'stacked', editOutcome: 'save', disabled: false, width: 420 },
  argTypes: {
    scenario: { control: 'select', options: ['stacked', 'attachments', 'long', 'empty'] },
    editOutcome: { control: 'select', options: ['save', 'reject'] },
    disabled: { control: 'boolean' },
    notice: { control: 'text' },
    width: { control: { type: 'range', min: 280, max: 640, step: 20 } },
  },
  parameters: {
    layout: 'centered',
    docs: { description: { component: 'Actual QueuedMessages with a single stacked container and its production steer/delete/edit controls. All callbacks act only on local fixture data. Editing updates the chosen message only when the async callback returns true; Reject edits exposes the real failure handling. Long and attachments-only examples preserve real content instead of forcing display-state classes. Open menus and edit normally after runtime review is authorized. This source fixture has not been run, built or visually checked in the current pass.' } },
  },
};

function render({ scenario, editOutcome, disabled, notice, width }) {
  const host = document.createElement('div');
  host.style.cssText = `width:${width}px;max-width:100%;min-width:0;`;
  const root = createRoot(host);
  root.render(createElement(QueuedMessagesPreview, { scenario, editOutcome, disabled, notice }));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}

export const StackedMessages = { render };
export const AttachmentsOnly = { render, args: { scenario: 'attachments' } };
export const LongText = { render, args: { scenario: 'long' } };
export const RejectEdits = { render, args: { editOutcome: 'reject' } };
export const Disabled = { render, args: { disabled: true } };
export const Empty = { render, args: { scenario: 'empty' } };
export const DarkStack = { render, globals: { theme: 'dark' } };
export const NarrowLongText = { render, args: { scenario: 'long', width: 280 } };
export const NarrowDarkAttachments = { render, args: { scenario: 'attachments', width: 280 }, globals: { theme: 'dark' } };
