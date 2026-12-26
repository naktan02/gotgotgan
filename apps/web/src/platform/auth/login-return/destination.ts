const loginStart = '/api/auth/oidc/start'
const destinations = /^\/(?:browse|library|profile|settings|search|exports|imports|organize|discover|catalog|places\/[a-f0-9-]{36}|people\/[A-Za-z0-9_-]+|share\/(?:collections|writing)\/[A-Za-z0-9_-]+)?$/
const settingsTabs = new Set(['account', 'connections', 'import', 'export', 'history', 'profile'])

export function loginDestination(value: string | null): string | undefined {
  if (!value || value.length > 255 || /[\\#\u0000-\u001f\u007f]/.test(value)) return
  const queryIndex = value.indexOf('?')
  const path = queryIndex === -1 ? value : value.slice(0, queryIndex)
  if (!destinations.test(path)) return
  if (path === '/settings' && queryIndex !== -1) {
    const tabs = new URLSearchParams(value.slice(queryIndex + 1)).getAll('tab')
    if (tabs.length === 1 && settingsTabs.has(tabs[0]!)) return path + '?tab=' + tabs[0]
  }
  return path
}

export function loginHref(destination: string | null): string {
  const path = loginDestination(destination)
  return path === undefined ? loginStart : loginStart + '?' + new URLSearchParams({returnTo: path})
}
