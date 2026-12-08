/**
 * The Client-side descriptor for the host's `fsWatchRule` Remote namespace.
 *
 * The harness generates this file for first-party packages, but a bundle that
 * only needs two string-in/string-out endpoints can hand-write it: the Gateway
 * receives the same `{ package, descriptors }` shape and mounts one namespace
 * service per descriptor. Shape copied from a working third-party bundle
 * (`dsh-skill-mcp-panel`), which authors its contribution the same way.
 *
 * The codecs are passthrough parsers: every value here is a plain string or a
 * small JSON object, so strict mode has nothing to narrow.
 * @module dsh-fs-watch/client/contribution
 */

import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'

/** Wire namespace; must equal the host service key. */
export const RULE_REMOTE_NAMESPACE = 'fsWatchRule'

/** Package that owns the endpoints. */
const PACKAGE = 'dsh-fs-watch'

/** Passthrough codec for one generated type symbol. */
function codec(typeSymbol: string): {
  readonly mode: 'strict'
  readonly typeSymbol: string
  readonly create: () => { readonly parse: (value: unknown) => unknown }
} {
  return { mode: 'strict', typeSymbol, create: () => ({ parse: (value: unknown) => value }) }
}

/** One string parameter named the same on the wire as in the host method. */
function stringParameter(name: string): {
  readonly name: string
  readonly wire: string
  readonly source: 'json'
  readonly codec: ReturnType<typeof codec>
} {
  return { name, wire: name, source: 'json', codec: codec(`${PACKAGE}#${name}`) }
}

/** The contribution mounted with `ctx.remote.$mount`. */
export const CONTRIBUTION: TypertRemoteContribution = {
  package: PACKAGE,
  descriptors: [
    {
      id: `${PACKAGE}#${RULE_REMOTE_NAMESPACE}/getRule`,
      service: RULE_REMOTE_NAMESPACE,
      namespace: RULE_REMOTE_NAMESPACE,
      method: 'getRule',
      invocation: { kind: 'direct' },
      parameters: [stringParameter('sessionId')],
      result: codec(`${PACKAGE}#RuleSnapshot`),
    },
    {
      id: `${PACKAGE}#${RULE_REMOTE_NAMESPACE}/setRule`,
      service: RULE_REMOTE_NAMESPACE,
      namespace: RULE_REMOTE_NAMESPACE,
      method: 'setRule',
      invocation: { kind: 'direct' },
      parameters: [stringParameter('sessionId'), stringParameter('rules')],
      result: codec(`${PACKAGE}#RuleWriteResult`),
    },
  ],
}
