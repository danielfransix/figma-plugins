import { createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { NodeChip } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/components/chat-view/NodeChip.tsx';
import { ImageChip } from '../../figlink-by-danielfransix/figlink-codebase/chat-ui/src/components/chat-view/ImageChip.tsx';
import '../.generated/chat.css';

export default {
  title: 'Molecules/FigLink sent attachment navigation',
  parameters: {
    layout: 'centered',
    docs: { description: { component: 'Production layer and screenshot chips side by side. Layer navigation uses a local fixture callback; no host or Figma message is sent. Screenshots retain hover and dialog previews. The unavailable-layer examples click the layer automatically to show its recoverable error and Retry action.' } },
  },
};

function AttachmentNavigationPreview({ unavailable = false }) {
  const [status, setStatus] = useState('');
  const name = unavailable ? 'Deleted frame' : 'Settings panel';
  const image = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300"><rect width="480" height="300" fill="#dce7ec"/><rect x="32" y="32" width="416" height="236" rx="16" fill="#fff"/><rect x="56" y="56" width="160" height="20" rx="5" fill="#40545f"/><rect x="56" y="104" width="368" height="48" rx="8" fill="#edf2f5"/><rect x="56" y="172" width="224" height="72" rx="8" fill="#edf2f5"/></svg>')}`;
  const chipClass = 'me-1 inline-flex h-6 max-w-40 min-w-0 align-middle rounded-md text-xs leading-none font-normal sm:h-6 sm:text-xs [--ds-control-bg:var(--ds-bg)]';
  return createElement('div', { id: 'figlink-chat-root', className: 'flex min-w-0 flex-col gap-3 text-sm' },
    createElement('div', { className: 'min-w-0 rounded-lg rounded-br-sm bg-muted px-3 py-3 text-foreground leading-7' },
      'Update ',
      createElement(NodeChip, {
        name, nodeType: 'FRAME', className: chipClass,
        target: { nodeId: '10:20', fileKey: 'FixtureFile', pageId: '0:1' },
        onNavigate: async () => {
          if (unavailable) return 'That layer no longer exists in this file. Reattach its replacement to continue.';
          setStatus('Selected Settings panel (local fixture).');
          return null;
        },
      }),
      'using this screenshot ',
      createElement(ImageChip, { src: image, name: 'Settings panel.png', className: chipClass }),
      '.',
    ),
    status && createElement('span', { role: 'status', className: 'text-xs text-muted-foreground' }, status),
  );
}

function render(args) {
  const host = document.createElement('div');
  host.style.cssText = 'width:360px;max-width:100%;min-width:0;';
  const root = createRoot(host);
  root.render(createElement(AttachmentNavigationPreview, args));
  let mounted = false;
  const observer = new MutationObserver(() => {
    if (host.isConnected) mounted = true;
    else if (mounted) { observer.disconnect(); root.unmount(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return host;
}

async function showUnavailableLayer({ canvasElement }) {
  // React mounts asynchronously under the HTML renderer; wait for this exact
  // control rather than assuming a fixed delay or reaching outside the story.
  const label = 'Show Deleted frame in Figma';
  let button = canvasElement.querySelector(`[aria-label="${label}"]`);
  if (!button) button = await new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      const target = canvasElement.querySelector(`[aria-label="${label}"]`);
      if (target) { clearTimeout(timer); observer.disconnect(); resolve(target); }
    });
    const timer = setTimeout(() => { observer.disconnect(); reject(new Error('The layer navigation fixture did not mount.')); }, 2000);
    observer.observe(canvasElement, { childList: true, subtree: true });
  });
  button.click();
}

export const LayerAndScreenshot = { render };
export const DarkLayerAndScreenshot = { render, globals: { theme: 'dark' } };
export const UnavailableLayer = { render, args: { unavailable: true }, play: showUnavailableLayer };
export const DarkUnavailableLayer = { render, args: { unavailable: true }, globals: { theme: 'dark' }, play: showUnavailableLayer };
