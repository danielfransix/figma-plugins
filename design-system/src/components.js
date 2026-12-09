/** Framework-independent HTML factories. Business state stays with each plugin. */
export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button({ label, variant = 'secondary', disabled = false, onClick, icon } = {}) {
  const node = element('button', `ds-button ds-button--${variant}`);
  node.type = 'button';
  node.disabled = disabled;
  if (icon) node.append(icon);
  node.append(document.createTextNode(label ?? 'Action'));
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

let fieldId = 0;
export function field({ label, value = '', placeholder, hint, error, disabled = false, type = 'text' }) {
  const id = `ds-field-${++fieldId}`;
  const node = element('div', 'ds-field');
  const title = element('label', 'ds-label', label);
  title.htmlFor = id;
  const input = element('input', 'ds-input');
  input.id = id;
  input.type = type;
  input.value = value;
  input.disabled = disabled;
  if (placeholder) input.placeholder = placeholder;
  node.append(title, input);
  if (hint || error) {
    const description = element('p', error ? 'ds-error' : 'ds-hint', error || hint);
    description.id = `${id}-description`;
    input.setAttribute('aria-describedby', description.id);
    if (error) input.setAttribute('aria-invalid', 'true');
    node.append(description);
  }
  return node;
}

export function status({ tone = 'success', title = 'Connected', description = '' } = {}) {
  const node = element('div', `ds-status ds-status--${tone}`);
  node.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
  const dot = element('span', 'ds-status__dot');
  dot.setAttribute('aria-hidden', 'true');
  const content = element('div', 'ds-stack');
  content.style.gap = '4px';
  content.append(element('strong', '', title));
  if (description) content.append(element('p', 'ds-hint', description));
  node.append(dot, content);
  return node;
}

export function toolbar({ title = 'FigLink', subtitle = 'Agent workspace', action } = {}) {
  const node = element('header', 'ds-toolbar');
  const text = element('div', 'ds-stack');
  text.style.gap = '2px';
  text.append(element('h1', 'ds-title ds-truncate', title), element('span', 'ds-hint ds-truncate', subtitle));
  node.append(text);
  if (action) node.append(action);
  return node;
}

export function pluginShell({ header, content, footer } = {}) {
  const node = element('section', 'ds-surface ds-plugin');
  node.setAttribute('aria-label', 'Plugin preview');
  if (header) node.append(header);
  const main = element('main', 'ds-plugin__content');
  if (content) main.append(content);
  node.append(main);
  if (footer) node.append(element('footer', 'ds-plugin__footer', footer));
  return node;
}

export function connectionPanel({ state = 'ready', longContent = false } = {}) {
  const node = element('div', 'ds-panel ds-stack');
  node.append(field({ label: 'Folder', value: longContent ? 'C:\\Users\\Daniel\\Projects\\a-very-long-workspace-folder-with-many-segments\\design-system' : 'C:\\Projects\\design-system' }));
  node.append(field({ label: 'Pairing token', type: 'password', placeholder: 'Paste token', error: state === 'error' ? 'The token did not match. Copy it again from the host terminal.' : undefined }));
  node.append(button({ label: state === 'connecting' ? 'Connecting…' : state === 'error' ? 'Try again' : 'Connect', variant: 'primary', disabled: state === 'connecting' }));
  return node;
}
