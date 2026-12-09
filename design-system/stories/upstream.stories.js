import css from '@rogieking/figui3/fig.css?raw';
import js from '@rogieking/figui3/fig.js?raw';
export default { title: 'Upstream/FigUI3', parameters: { docs: { description: { component: 'Pinned upstream kit reference, including its original surface and border treatment. This is not the shared system’s current borderless default. Both registration JavaScript and styles are bundled locally in an isolated iframe. These components are not supplied by the Figma Plugin API. Verify them in an installed plugin before promoting them to production.' } } } };
export const RegisteredControls = { render: (_, context) => {
  const iframe = document.createElement('iframe');
  iframe.title = 'Registered FigUI3 controls';
  iframe.style.cssText = 'width:100%;min-height:300px;border:0;';
  iframe.srcdoc = `<!doctype html><html class="figma-${context.globals.theme === 'dark' ? 'dark' : 'light'}"><head><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body style="padding:16px"><fig-field><label>Workspace name</label><fig-input-text placeholder="Design system"></fig-input-text></fig-field><fig-button variant="primary">Connect</fig-button><fig-button>Cancel</fig-button><p>Registered kit icons</p><fig-icon name="settings"></fig-icon><fig-icon name="warning"></fig-icon><fig-icon name="copy"></fig-icon><script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
  return iframe;
} };
