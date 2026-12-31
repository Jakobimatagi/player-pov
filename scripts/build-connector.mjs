/**
 * Bundles src/agent/server.ts into supabase/functions/mcp/connector.js, which is not committed.
 * Edge Functions can't follow the app's extensionless imports, and bundling keeps one copy
 * of the play rules. Run it before `supabase functions serve` or `deploy`.
 */
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const path = (rel) => fileURLToPath(new URL(rel, import.meta.url))

await build({
  configFile: false,
  logLevel: 'warn',
  resolve: { alias: { '@': path('../src') } },
  build: {
    lib: { entry: path('../src/agent/server.ts'), formats: ['es'], fileName: () => 'connector.js' },
    outDir: path('../supabase/functions/mcp'),
    // The folder also holds index.ts.
    emptyOutDir: false,
    copyPublicDir: false,
    target: 'es2022',
    minify: false,
  },
})
