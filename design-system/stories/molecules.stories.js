import { element, field, status } from '../src/components.js';
export default { title: 'Molecules/Field', tags: ['autodocs'] };
export const Default = { render: () => { const root = element('div', 'ds-surface'); root.append(field({ label: 'Workspace folder', placeholder: 'C:\\Projects\\your-workspace', hint: 'Your agent works inside this folder.' })); return root; } };
export const Invalid = { render: () => { const root = element('div', 'ds-surface'); root.append(field({ label: 'Pairing token', value: 'expired', error: 'Copy a new token from the running host.' })); return root; } };
