/**
 * Bundler configuration for the two shipped artifacts.
 *
 * Host: the entry is the **TypeScript-emitted** graph in `build-tmp/`, not the
 * sources. TypeScript must own the decorator emit: `@Remote` is a standard
 * method decorator, and this bundler version leaves `@Remote` untouched (it
 * emits the `@` syntax verbatim, which no JS engine accepts). `tsc` lowers it to
 * the standard decorator helpers, after which bundling is a plain ESM job.
 * The emitted graph is CommonJS-free and keeps extensionless relative imports,
 * which the bundler resolves.
 *
 * Client: CommonJS at `lib/client.bundle.cjs`, then wrapped into the harness
 * module-table registration (`lib/client.js`) by `scripts/wrap-client.mjs`. CJS
 * is the only format that fits a factory whose `require` comes from the page's
 * module table; an ESM bundle's imports would run at script load.
 *
 * `@deepseek-ai/*` stays external in both: the host resolves them from the
 * installation, the browser from the module table.
 * @module dsh-fs-watch/tsdown.config
 */
import { defineConfig } from 'tsdown'

export default defineConfig([
  {
    entry: { index: 'build-tmp/index.js' },
    outDir: 'lib',
    format: 'esm',
    platform: 'node',
    target: 'node22',
    dts: false,
    clean: true,
    // The manifest exports `./lib/index.mjs`; emit that exact extension.
    outExtensions: () => ({ js: '.mjs' }),
    external: [/^@deepseek-ai\//],
  },
  {
    entry: { client: 'src/client/client-entry.ts' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    dts: false,
    clean: false,
    outExtensions: () => ({ js: '.bundle.cjs' }),
    external: [/^@deepseek-ai\//, 'react', 'react/jsx-runtime', 'react-dom'],
  },
])

