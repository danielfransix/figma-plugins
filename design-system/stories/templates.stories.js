import { element, toolbar, pluginShell } from '../src/components.js';
export default { title: 'Templates/Plugin shell', tags: ['autodocs'] };
export const WithFlexibleContent = { render: () => {
  const content = element('div', 'ds-panel ds-stack');
  content.append(element('h2', 'ds-title', 'Content region'), element('p', 'ds-hint', 'The header and footer frame a flexible content region. Product recipes provide the fields, messages and actions.'));
  return pluginShell({ header: toolbar({ title: 'Plugin name', subtitle: 'Workspace context' }), content, footer: 'Plugin name · Version' });
} };
