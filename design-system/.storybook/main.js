import path from 'node:path';
import { fileURLToPath } from 'node:url';
const chat = fileURLToPath(new URL('../../figlink-by-danielfransix/figlink-codebase/chat-ui/', import.meta.url));

const bare = ['@base-ui/react','class-variance-authority','clsx','tailwind-merge','@phosphor-icons/react','react-markdown','remark-gfm','motion'];
export default {
  stories: ['../stories/**/*.stories.js'],
  framework: '@storybook/html-vite',
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  core: { disableTelemetry: true },
  async viteFinal(config) {
    config.resolve ??= {};
    config.resolve.alias = {
      ...config.resolve.alias,
      ...Object.fromEntries(bare.map((p) => [p, path.join(chat, "node_modules", p)])),
      "@ds": path.join(chat, "../../../design-system/src/react"),
      '@': path.join(chat, 'src'),
      'react-dom/client': path.join(chat, 'node_modules/react-dom/client.js'),
      'react/jsx-runtime': path.join(chat, 'node_modules/react/jsx-runtime.js'),
      'react/jsx-dev-runtime': path.join(chat, 'node_modules/react/jsx-dev-runtime.js'),
      'react-dom': path.join(chat, 'node_modules/react-dom/index.js'),
      'react': path.join(chat, 'node_modules/react/index.js'),
    };
    config.esbuild = { ...config.esbuild, jsx: 'automatic' };
    // These are browser-only stories, so React server/client boundary markers
    // carry no meaning. Preserve all other Rollup warnings.
    config.build ??= {};
    config.build.rollupOptions ??= {};
    config.build.rollupOptions.onwarn = (warning, warn) => {
      if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client')) return;
      warn(warning);
    };
    return config;
  },
};
