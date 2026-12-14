import { KIT_ICONS } from '../src/icons.js';
import { element } from '../src/components.js';
import chatSvg from '@phosphor-icons/core/assets/bold/chat-circle-bold.svg?raw';
export default { title: 'Foundations/Icons', tags: ['autodocs'], parameters: { docs: { description: { component: 'Use the kit asset when it expresses the intended purpose. FigUI3 kit assets are MIT by Rogie King; Figma authorship is not established. When the kit has no matching purpose, use Phosphor bold SVGs at compact control sizes; use regular for larger standalone illustrations. Bundle SVG paths or CSS masks locally; do not load icon fonts or CDNs.' } } } };
export const KitFirst = { render: () => {
  const root = element('div', 'ds-surface ds-stack');
  for (const [name, data] of Object.entries(KIT_ICONS)) {
    const row = element('div', 'ds-row');
    const icon = element('span', 'ds-kit-icon');
    icon.style.maskImage = `url("${data}")`; icon.style.webkitMaskImage = `url("${data}")`; icon.setAttribute('aria-hidden', 'true');
    row.append(icon, element('span', '', name)); root.append(row);
  }
  return root;
} };
export const PhosphorFallback = { render: () => {
  const root = element('div', 'ds-surface ds-row');
  const icon = element('span', 'ds-kit-icon');
  const data = `data:image/svg+xml,${encodeURIComponent(chatSvg)}`;
  icon.style.maskImage = `url("${data}")`; icon.style.webkitMaskImage = `url("${data}")`; icon.setAttribute('aria-hidden', 'true');
  root.append(icon, element('span', '', 'Chat · Phosphor fallback because the kit has no chat icon'));
  return root;
} };

