import { element, button, field, status } from '../src/components.js';

export default {
  title: 'Atoms/Native state catalog',
  tags: ['autodocs'],
  parameters: { docs: { description: { component: 'Borderless shared native controls use semantic fills, spacing and emphasis, with real disabled, busy, invalid and selected attributes. Text focus uses tint and caret; non-text keyboard focus may show one outline. Hover and focus remain actual browser interaction states: use the pointer and Tab key. These source examples have not been executed or visually validated in the current audit.' } } },
};

function render() {
  const root = element('div', 'ds-surface ds-stack');
  root.style.gap = 'var(--ds-gap-section)';
  root.style.maxWidth = '360px';

  const actions = element('section', 'ds-stack');
  actions.append(element('h2', 'ds-title', 'Actions'));
  for (const variant of ['primary', 'secondary', 'ghost', 'danger']) actions.append(button({ label: `${variant} action`, variant }));
  actions.append(button({ label: 'Disabled action', disabled: true }));
  const busy = button({ label: 'Connecting…', variant: 'primary', disabled: true });
  busy.setAttribute('aria-busy', 'true');
  actions.append(busy);

  const fields = element('section', 'ds-stack');
  fields.append(element('h2', 'ds-title', 'Fields'));
  fields.append(field({ label: 'Default field', placeholder: 'Type a workspace path' }));
  fields.append(field({ label: 'Disabled field', value: 'Waiting for a host', disabled: true }));
  fields.append(field({ label: 'Invalid field', value: 'Expired token', error: 'Copy the current token from your terminal.' }));

  const selected = element('section', 'ds-stack');
  selected.append(element('h2', 'ds-title', 'Selection'));
  const tabs = element('div', 'ds-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Native example tabs');
  const panels = [];
  const controls = [];
  const scope = `native-state-${Math.random().toString(36).slice(2)}`;
  function activate(index) {
    controls.forEach((control, item) => { control.setAttribute('aria-selected', String(item === index)); control.tabIndex = item === index ? 0 : -1; panels[item].hidden = item !== index; });
  }
  ['Status', 'Chat'].forEach((label, index) => {
    const control = element('button', 'ds-tab', label);
    control.type = 'button';
    control.id = `${scope}-tab-${index}`;
    control.setAttribute('role', 'tab');
    control.setAttribute('aria-controls', `${scope}-panel-${index}`);
    const panel = element('p', 'ds-hint', `${label} content`);
    panel.id = `${scope}-panel-${index}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', control.id);
    control.addEventListener('click', () => activate(index));
    control.addEventListener('keydown', event => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
        activate(next); controls[next].focus();
      }
    });
    tabs.append(control); controls.push(control); panels.push(panel);
  });
  activate(0);
  selected.append(tabs, ...panels);

  const feedback = element('section', 'ds-stack');
  feedback.append(element('h2', 'ds-title', 'Feedback'));
  feedback.append(status({ title: 'Connected', tone: 'success' }), status({ title: 'Connecting', tone: 'warning' }), status({ title: 'Connection failed', tone: 'danger', description: 'Start the host and try again.' }));
  root.append(actions, fields, selected, feedback);
  return root;
}

export const NativeControls = { render };
export const DarkNativeControls = { render, globals: { theme: 'dark' } };
