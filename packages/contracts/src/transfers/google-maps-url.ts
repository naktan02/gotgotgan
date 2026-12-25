export function isGoogleMapsUrl(url: URL): boolean {
  if (url.username || url.password || url.port || !['https:', 'http:'].includes(url.protocol)) return false
  const short = url.hostname === 'maps.app.goo.gl' && /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
  const maps = /^(www\.)?google\.(com|co\.kr)$/.test(url.hostname) && /^\/maps(?:\/|$)/.test(url.pathname)
  const legacy = /^maps\.google\.(com|co\.kr)$/.test(url.hostname) && /^\/(?:maps(?:\/|$)|$)/.test(url.pathname)
  return short || maps || legacy
}
