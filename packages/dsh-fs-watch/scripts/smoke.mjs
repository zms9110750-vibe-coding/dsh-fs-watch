/**
 * Post-build smoke check for the two artifacts.
 *
 * It does not boot the harness: it proves the host bundle is importable ESM with
 * the expected exports and defaults, and that the browser artifact carries the
 * module-table registration shell the shell requires. Anything about live
 * behaviour belongs in a real profile run, not here.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const host = await import(new URL('../lib/index.mjs', import.meta.url).href)

assert.equal(host.name, 'fs-watch', 'host bundle must export name = fs-watch')
assert.ok(Array.isArray(host.inject), 'host bundle must export an inject array')
assert.ok(host.inject.includes('tools'), 'host inject must include tools')
assert.ok(host.inject.includes('skills'), 'host inject must include skills')
assert.equal(typeof host.apply, 'function', 'host bundle must export apply')
assert.equal(typeof host.Config, 'function', 'host bundle must export Config')

const config = host.Config()
assert.equal(config.trackLimit.get(), 1024, 'default trackLimit must be 1024')
assert.equal(config.ruleMode.get(), 'scan', 'default ruleMode must be scan')

const client = await readFile(join(root, 'lib', 'client.js'), 'utf8')
assert.ok(
  client.startsWith('window.__ModuleLoader__.load('),
  'client bundle must start with the module-table registration',
)
assert.ok(
  client.includes('id: "dsh-fs-watch"'),
  'client registration id must be the package name',
)
assert.ok(
  client.includes('return module.exports;'),
  'client factory must return its module exports',
)

console.log('smoke: host exports ok; client registration ok')
