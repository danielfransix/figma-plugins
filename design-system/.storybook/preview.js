import '../tokens.css';
import '../figlink.css';

export default {
  initialGlobals: { theme: 'light' },
  globalTypes: {
    theme: { description: 'Preview fallback theme (Figma injects the live theme)', toolbar: { icon: 'circlehollow', items: ['light', 'dark', { value: 'figjam', title: 'FigJam light' }], dynamicTitle: true } },
  },
  decorators: [(story, context) => {
    document.documentElement.dataset.dsTheme = context.globals.theme;
    document.documentElement.classList.toggle('dark', context.globals.theme === 'dark');
    return story();
  }],
  parameters: {
    layout: 'padded',
    options: { storySort: { order: ['Foundations', 'Atoms', 'Molecules', 'Organisms', 'Templates', 'Pages', 'Upstream'] } },
    a11y: { test: 'error' },
    viewport: { options: { plugin: { name: 'Plugin · 360px', styles: { width: '360px', height: '640px' } }, compact: { name: 'Compact · 280px', styles: { width: '280px', height: '560px' } }, wide: { name: 'Wide · 640px', styles: { width: '640px', height: '800px' } } } },
  },
};
