import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// See DECISIONS.md (D-04, D-05) for the permission rationale.
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  imports: false,
  manifestVersion: 3,
  manifest: ({ mode }) => ({
    name: 'InsightFlow AI',
    short_name: 'InsightFlow',
    description: 'Read anything. Understand everything. Share meaningful insights. Local-first reading, analysis and writing assistant.',
    minimum_chrome_version: '116',
    permissions: ['activeTab', 'scripting', 'sidePanel', 'storage', 'contextMenus', 'unlimitedStorage'],
    // Per-origin access is requested at runtime only when the user asks for it
    // (re-extracting a page without clicking the toolbar, or fetching an online PDF).
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    // The e2e build (and only it) gets host access to the local fixture server and to the social hosts
    // whose pages the tests serve from local fixtures, so Playwright can drive extraction without a
    // toolbar click (which it cannot perform). Production builds never include host_permissions.
    ...(mode === 'e2e'
      ? { host_permissions: ['http://localhost/*', 'http://127.0.0.1/*', 'https://www.linkedin.com/*', 'https://x.com/*', 'https://www.reddit.com/*'] }
      : {}),
    action: {
      default_title: 'Open InsightFlow AI on this page',
      default_icon: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png' },
    },
    icons: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' },
    commands: {
      'analyse-page': {
        suggested_key: { default: 'Alt+Shift+I' },
        description: 'Analyse the current page with InsightFlow AI',
      },
    },
  }),
  vite: () => ({
    plugins: [tailwindcss()],
    build: { chunkSizeWarningLimit: 4000 },
  }),
});
