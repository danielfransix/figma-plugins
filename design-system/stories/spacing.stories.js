import { element, button, field, status } from '../src/components.js';

export default {
  title: 'Foundations/Spacing',
  tags: ['autodocs'],
  args: { annotations: true },
  argTypes: { annotations: { control: 'boolean', description: 'Show the relationship each gap communicates.' } },
  parameters: {
    docs: { description: { component: 'Use 4px for component details, 8px for related rows, 16px between fields, 24px between sections and 32px at major task transitions. The normal content inset is 16px. This borderless settings specimen uses proximity, semantic fills and text emphasis to establish hierarchy.' } },
  },
};

function stack(gap) {
  const node = element('div', 'ds-stack');
  node.style.gap = `var(${gap})`;
  return node;
}

function note(text, show) {
  const node = element('p', 'ds-hint', text);
  node.style.margin = '0';
  if (!show) node.hidden = true;
  return node;
}

export const SettingsCadence = {
  render: ({ annotations }) => {
    const screen = element('section', 'ds-surface');
    screen.setAttribute('aria-label', 'Spacing specimen: workspace settings');
    screen.style.cssText = 'width:360px;max-width:100%;padding:var(--ds-inset);';

    const major = stack('--ds-space-8');
    const settings = stack('--ds-gap-section');

    const introduction = stack('--ds-space-1');
    introduction.append(
      element('h1', 'ds-title', 'Workspace settings'),
      note('Pair your local host and choose how your agent works.', true),
      note('16px content inset · one shared alignment edge', annotations),
    );

    const connection = stack('--ds-gap-group');
    const heading = stack('--ds-space-1');
    heading.append(element('h2', 'ds-title', 'Connection'), note('4px keeps the heading and its explanation together.', annotations));
    connection.append(
      heading,
      field({ label: 'Workspace folder', value: 'C:\\Projects\\design-system', hint: 'The agent works inside this folder.' }),
      field({ label: 'Pairing token', type: 'password', value: 'local-preview-token', hint: 'Copy this from the running host.' }),
      note('4px within each field · 16px between fields', annotations),
    );

    const options = stack('--ds-gap-group');
    const optionsHeading = stack('--ds-space-1');
    optionsHeading.append(element('h2', 'ds-title', 'Agent access'), note('24px separates this section from connection settings.', annotations));
    const choices = stack('--ds-gap-related');
    for (const [text, checked] of [['Include selected layers', true], ['Ask before running tools', true]]) {
      const label = element('label', 'ds-row');
      label.style.gap = 'var(--ds-gap-related)';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = checked;
      checkbox.style.margin = '0';
      label.append(checkbox, document.createTextNode(text));
      choices.append(label);
    }
    options.append(optionsHeading, choices, note('8px joins options within one decision.', annotations), button({ label: 'Connect', variant: 'primary' }));
    settings.append(introduction, connection, options);

    const activity = stack('--ds-gap-group');
    const activityHeading = stack('--ds-space-1');
    activityHeading.append(element('h2', 'ds-title', 'Activity'), note('32px marks the transition from setup to history.', annotations));
    activity.append(activityHeading, status({ title: 'Local host ready', description: 'Waiting for a paired workspace.' }));

    major.append(settings, activity);
    screen.append(major);
    return screen;
  },
};

export const WithoutAnnotations = { ...SettingsCadence, args: { annotations: false } };
