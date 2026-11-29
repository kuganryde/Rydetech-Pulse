import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  // Only allow the configured Supabase origin (https + wss) for realtime; nothing else.
  let connect = '';
  if (env.VITE_SUPABASE_URL) {
    const u = new URL(env.VITE_SUPABASE_URL);
    connect = `https://${u.host} wss://${u.host}`;
  }
  return {
    define: {},
    build: {
      target: 'es2022',
      sourcemap: mode !== 'artifact',
      // The artifact build is inlined into one HTML file, so avoid code-splitting.
      ...(mode === 'artifact' ? { modulePreload: false, cssCodeSplit: false, rollupOptions: { output: { inlineDynamicImports: true } } } : {}),
    },
    plugins: [
      {
        name: 'csp-connect',
        transformIndexHtml: (html) => html.replace('__CSP_CONNECT__', connect),
      },
    ],
    test: {
      environment: 'jsdom',
      include: ['tests/unit/**/*.test.ts'],
    },
  };
});
