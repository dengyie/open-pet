const { CREATOR_STUDIO_REPAIR_FRAGMENT } = require('./creator-studio-repair-auth')

const CREATOR_STUDIO_PLUGIN_ID = 'openpet.creator-studio'
const CREATOR_STUDIO_DASHBOARD_ID = 'main'
const CREATOR_STUDIO_DASHBOARD_ORIGIN = 'http://127.0.0.1:8794'
const LOOPBACK_DASHBOARD_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const isLoopbackDashboardHost = (hostname = '') => (
  LOOPBACK_DASHBOARD_HOSTS.has(String(hostname || '').trim().toLowerCase())
)

const findPluginDashboardEntry = (plugin, dashboardId) => {
  const dashboards = Array.isArray(plugin?.manifest?.entries?.dashboards)
    ? plugin.manifest.entries.dashboards
    : []
  const dashboard = dashboards.find((entry) => entry.id === dashboardId)
  if (!dashboard) throw new Error(`Plugin dashboard not found: ${dashboardId}`)
  return dashboard
}

const normalizeDashboardQuery = (query) => {
  if (!query || typeof query !== 'object' || Array.isArray(query)) return []
  const entries = []
  for (const [key, value] of Object.entries(query)) {
    const normalizedKey = String(key || '').trim()
    const normalizedValue = String(value || '').trim()
    if (!normalizedKey || !normalizedValue) continue
    entries.push([normalizedKey, normalizedValue])
  }
  return entries
}

const validateDashboardUrl = (rawUrl, { requireLoopback = true } = {}) => {
  let dashboardUrl
  try {
    dashboardUrl = rawUrl instanceof URL ? new URL(rawUrl.toString()) : new URL(String(rawUrl || ''))
  } catch (_) {
    throw new Error('Plugin dashboard URL is invalid')
  }
  if (!['http:', 'https:'].includes(dashboardUrl.protocol)) {
    throw new Error('Plugin dashboard URL must use HTTP or HTTPS')
  }
  if (dashboardUrl.username || dashboardUrl.password) {
    throw new Error('Plugin dashboard URL must not include credentials')
  }
  if (requireLoopback && !isLoopbackDashboardHost(dashboardUrl.hostname)) {
    throw new Error('Plugin dashboard URL must use a loopback host')
  }
  return dashboardUrl
}

const buildDashboardUrl = (rawUrl, options = {}) => {
  const dashboardUrl = validateDashboardUrl(rawUrl, options)
  for (const [key, value] of normalizeDashboardQuery(options.query)) {
    dashboardUrl.searchParams.set(key, value)
  }
  return dashboardUrl
}

const isCreatorStudioRepairDashboard = ({ pluginId, dashboardId, dashboardUrl }) => (
  pluginId === CREATOR_STUDIO_PLUGIN_ID &&
  dashboardId === CREATOR_STUDIO_DASHBOARD_ID &&
  dashboardUrl.origin === CREATOR_STUDIO_DASHBOARD_ORIGIN &&
  !dashboardUrl.username &&
  !dashboardUrl.password
)

const buildDashboardLaunchDescriptor = ({
  pluginId,
  dashboardId,
  dashboard,
  options = {},
  getCreatorStudioRepairToken = null
}) => {
  const dashboardUrl = buildDashboardUrl(dashboard?.url, options)
  const publicUrl = dashboardUrl.toString()
  if (isCreatorStudioRepairDashboard({ pluginId, dashboardId, dashboardUrl })) {
    const repairToken = getCreatorStudioRepairToken?.()
    if (!repairToken) {
      throw new Error('Creator Studio repair authorization is not ready; try opening the dashboard again')
    }
    const launchUrl = new URL(publicUrl)
    launchUrl.hash = new URLSearchParams({ [CREATOR_STUDIO_REPAIR_FRAGMENT]: repairToken }).toString()
    return {
      publicUrl,
      launchUrl: launchUrl.toString(),
      isCreatorStudioRepair: true
    }
  }
  return {
    publicUrl,
    launchUrl: publicUrl,
    isCreatorStudioRepair: false
  }
}

/**
 * Create dashboard resolution, loopback URL validation, and launch helpers.
 */
const createPluginDashboardLauncher = ({
  getPluginDefinition,
  assertPluginAllowed = () => {},
  isPluginEnabled = () => true,
  openExternal = async () => { throw new Error('Dashboard opener is not available') },
  getCreatorStudioRepairToken = null,
  appendLog = () => {}
}) => {
  const openDashboard = async (pluginId, dashboardId, options = {}) => {
    const commandId = `dashboard:${dashboardId || ''}`
    try {
      const plugin = getPluginDefinition(pluginId)
      if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
      assertPluginAllowed(plugin.manifest)
      if (!isPluginEnabled(pluginId)) throw new Error('Plugin is disabled')
      const dashboard = findPluginDashboardEntry(plugin, dashboardId)
      const descriptor = buildDashboardLaunchDescriptor({
        pluginId,
        dashboardId,
        dashboard,
        options,
        getCreatorStudioRepairToken
      })
      if (descriptor.isCreatorStudioRepair) {
        try {
          await openExternal(descriptor.launchUrl)
        } catch (_) {
          throw new Error('Creator Studio dashboard could not be opened')
        }
      } else {
        await openExternal(descriptor.launchUrl)
      }
      appendLog({ pluginId, commandId, level: 'info', message: 'Dashboard opened' })
      return {
        ok: true,
        pluginId,
        dashboardId,
        url: descriptor.publicUrl
      }
    } catch (error) {
      appendLog({
        pluginId,
        commandId,
        level: 'error',
        message: error.message || 'Dashboard open failed'
      })
      throw error
    }
  }

  return { openDashboard }
}

module.exports = {
  CREATOR_STUDIO_PLUGIN_ID,
  CREATOR_STUDIO_DASHBOARD_ID,
  CREATOR_STUDIO_DASHBOARD_ORIGIN,
  LOOPBACK_DASHBOARD_HOSTS,
  isLoopbackDashboardHost,
  findPluginDashboardEntry,
  normalizeDashboardQuery,
  validateDashboardUrl,
  buildDashboardUrl,
  isCreatorStudioRepairDashboard,
  buildDashboardLaunchDescriptor,
  createPluginDashboardLauncher
}
