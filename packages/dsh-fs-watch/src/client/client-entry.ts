/**
 * The browser bundle's factory body.
 *
 * The harness module table accepts only `window.__ModuleLoader__.load({ id, factory })`
 * registrations, and an ESM import graph cannot live inside a factory (its
 * imports would run at script execution, not at materialization). So this module
 * is bundled to CommonJS and `scripts/wrap-client.mjs` places that bundle inside
 * the factory, where its `require(...)` calls resolve through the factory's own
 * `require`. What this module exports is exactly what the factory returns.
 * @module dsh-fs-watch/client-entry
 */

export { apply, inject } from './index'
