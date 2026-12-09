import { element, button, field, status, toolbar, pluginShell, connectionPanel } from '../src/components.js';

const wrap = (...children) => { const root = element('div', 'ds-surface ds-stack'); root.append(...children); return root; };
const controls = () => wrap(button({ label: 'Connect', variant: 'primary' }), button({ label: 'Copy log' }), button({ label: 'Cancel', variant: 'ghost' }), button({ label: 'Disconnect', variant: 'danger' }), button({ label: 'Connecting…', variant: 'primary', disabled: true }));
export default { title: 'Atoms/Buttons', tags: ['autodocs'], render: controls, parameters: { docs: { description: { component: 'Borderless native buttons use semantic surface fills and emphasis. Primary is reserved for the next action. Disabled controls preserve their label. Non-text keyboard focus may show one 2px outline. Reuse these same .ds-button classes in plugin HTML or framework components.' } } } };
export const Variants = {};
export const LongLabel = { render: () => wrap(button({ label: 'Reconnect to the local workspace host' })) };

export const InputStates = { name: 'Field states', render: () => wrap(field({ label: 'Folder', value: 'C:\\Projects\\design-system' }), field({ label: 'Pairing token', hint: 'Paste the token shown in your local terminal.' }), field({ label: 'Pairing token', value: 'expired-token', error: 'This token has expired. Copy the current token from your terminal.' }), field({ label: 'Unavailable folder', value: 'Select a session first', disabled: true })) };
