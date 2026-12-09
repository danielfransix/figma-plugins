import { element, button, field, status, toolbar, pluginShell, connectionPanel } from '../src/components.js';
export default { title: 'Foundations/Tokens', tags: ['autodocs'] };
export const SemanticColors = { render: () => {
  const root = element('div', 'ds-surface ds-stack');
  for (const token of ['bg', 'bg-secondary', 'bg-hover', 'text', 'text-secondary', 'brand', 'border', 'danger', 'success', 'warning']) {
    const row = element('div', 'ds-stack'); row.style.gap = '4px';
    const swatch = element('div', 'ds-swatch'); swatch.style.background = `var(--ds-${token})`;
    row.append(swatch, element('code', 'ds-code', `--ds-${token}`)); root.append(row);
  }
  return root;
} };
export const Typography = { render: () => {
  const root = element('div', 'ds-surface ds-stack');
  root.append(element('h1', 'ds-title', '12px · Section title'), element('p', '', '11px · Body, labels and controls'), element('code', 'ds-code', '11px · Localhost:3055'));
  return root;
} };
