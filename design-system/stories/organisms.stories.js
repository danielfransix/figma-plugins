import { element, connectionPanel } from '../src/components.js';
export default { title: 'Organisms/Connection panel', tags: ['autodocs'] };
export const Ready = { render: () => { const root = element('div', 'ds-surface'); root.append(connectionPanel()); return root; } };
export const Failed = { render: () => { const root = element('div', 'ds-surface'); root.append(connectionPanel({ state: 'error' })); return root; } };
