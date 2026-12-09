/**
 * Browser half of dsh-fs-watch: one right-Sidebar tab that edits the session's
 * tracking rules.
 *
 * Two registrations and one mount:
 * - the tab type into `ctx.sidebarRightTabs` (stage one), with a guide entry so
 *   the tab is reachable from the Sidebar's guide page;
 * - the body and chip title into the keyed `sidebar.right.pane.tab` and
 *   `sidebar.right.pane.tab.title` seats under the same id (stage two);
 * - the Remote descriptor into the Gateway, so the panel can reach the host's
 *   `fsWatchRule` namespace.
 *
 * The face handed to the panel stays usable before the mount settles: every
 * call awaits the mount first, so a fast click cannot hit a missing namespace.
 * @module dsh-fs-watch/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { CONTRIBUTION, RULE_REMOTE_NAMESPACE } from './contribution'
import { BUNDLE_ROW_ID, CONFIG_SETTINGS_ENTRY_ID, CONFIG_SETTINGS_NAMESPACE, CONFIG_VIEW_KEY, ConfigView } from './config-view'
import type { RuleRemoteFace } from './remote-face'
import { RULE_PANEL_ID, RulePanel, RuleTitle } from './rule-panel'

/** Services the browser half needs: the slots, the tab registry, and the Client Remote. */
export const inject = ['slots', 'sidebarRightTabs', 'remote', 'configForms']

/** Client service key of the mounted namespace. */
const NAMESPACE_SERVICE_KEY = `remote.${RULE_REMOTE_NAMESPACE}`

/**
 * Resolve the mounted namespace service, or fail with a readable message.
 *
 * A missing namespace means the descriptor never mounted, so every call would
 * otherwise fail with an unrelated "not a function". The message names the exact
 * key so a wiring problem is diagnosable from the panel's error line.
 * @param ctx - client root context.
 * @returns the namespace service.
 * @throws when the namespace is not mounted.
 */
function requireNamespace(ctx: ClientContext): RuleRemoteFace {
  const get = ctx.get as unknown as (name: string) => unknown
  const namespace = get(NAMESPACE_SERVICE_KEY)
  if (namespace === null || typeof namespace !== 'object') {
    throw new Error(`fs-watch: remote namespace ${NAMESPACE_SERVICE_KEY} unavailable`)
  }
  return namespace as RuleRemoteFace
}

/**
 * Register the tab and mount the Remote descriptor.
 * @param ctx - client root context carrying the slot registry, the tab registry, and the Remote.
 */
export function apply(ctx: ClientContext): void {
  const mounted = ctx.remote.$mount(CONTRIBUTION)
  ctx.effect(() => () => {
    void mounted.then((dispose: () => unknown) => { dispose() })
  }, 'fs-watch: remote mount')

  const remote: RuleRemoteFace = {
    getRule: async (sessionId) => {
      await mounted
      return requireNamespace(ctx).getRule(sessionId)
    },
    setRule: async (sessionId, rules) => {
      await mounted
      return requireNamespace(ctx).setRule(sessionId, rules)
    },
  }

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: RULE_PANEL_ID,
    kind: 'fs-watch-rule',
    title: () => '追踪规则',
    guide: [{
      id: 'rule',
      order: 40,
      title: () => '追踪规则',
      description: () => '编辑本会话的追踪规则',
    }],
  }), 'fs-watch: rule tab type')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    {
      name: 'sidebar.right.pane.tab',
      key: RULE_PANEL_ID,
      inject: (sessionId: string) => ({ sessionId, remote }),
    },
    RulePanel,
  )), 'fs-watch: rule tab body')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: RULE_PANEL_ID },
    RuleTitle,
  )), 'fs-watch: rule tab title')

  // The plugin detail page's configuration seat. The page supplies the Host-backed
  // form as owner props; the key is the bundle package name plus the row id the
  // patch declares, which is how the Plugins page finds this contribution.
  ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register(
    { name: 'plugins.row.config', key: CONFIG_VIEW_KEY },
    ConfigView,
  )), 'fs-watch: configuration page')

  // The bundle page's own configuration seat: same component, but this seat passes
  // no form, so the plugin supplies the controller itself. `whileServed` is the
  // Settings provider's supported way to wait for the Host namespace: it registers
  // only while the namespace is actually served and hands back the served ids, so
  // the page shows this section exactly when there is something to edit.
  ctx.effect(() => ctx.configForms.whileServed(
    [CONFIG_SETTINGS_NAMESPACE, CONFIG_SETTINGS_ENTRY_ID],
    (served) => {
      const namespace = served.has(CONFIG_SETTINGS_NAMESPACE) ? CONFIG_SETTINGS_NAMESPACE : CONFIG_SETTINGS_ENTRY_ID
      const controller = ctx.configForms.get<Record<string, unknown>>(namespace)
      return ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
        { name: 'plugins.bundle.config', key: BUNDLE_ROW_ID, inject: () => ({ controller }) },
        ConfigView,
      ))
    },
  ), 'fs-watch: bundle configuration page')
}
