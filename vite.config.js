import { defineConfig } from 'vite';

// The app itself (main.js) is loaded by boot.js once the settings are read, so the browser only learned of its files
// then. Named in the page, they are fetched while the settings load (decision 561). They are not run any earlier.
const preloadMain = {
  name: 'preload-main',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      const main = Object.values(bundle || {}).find((c) => c.type === 'chunk' && c.facadeModuleId?.endsWith('/src/main.js'));
      if (!main) throw new Error('preload-main: the chunk of src/main.js was not found');
      return [main.fileName, ...main.imports]
        .filter((f) => !html.includes(f))
        .map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + f }, injectTo: 'head' }));
    },
  },
};

export default defineConfig({ base: './', build: { outDir: 'dist', target: 'es2020' }, worker: { format: 'es' }, plugins: [preloadMain] });
