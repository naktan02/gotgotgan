import proj4 from 'proj4'
import type { GeoPoint } from '../../domain/model.js'

// Korean 1985 / Modified Central Belt with an explicit seven-parameter operation.
const epsg5174 = '+proj=tmerc +lat_0=38 +lon_0=127.002890277778 +k=1 +x_0=200000 +y_0=500000 +ellps=bessel +towgs84=-145.907,505.034,685.756,-1.162,2.347,1.592,6.342 +units=m +no_defs'
const toWgs84 = proj4(epsg5174, 'WGS84')

function finiteNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  if (typeof value === 'string' && value.trim() === '') return undefined
  const result = Number(value)
  return Number.isFinite(result) ? result : undefined
}

export function publicCatalogWgs84(latitude: unknown, longitude: unknown): GeoPoint | undefined {
  const lat = finiteNumber(latitude)
  const lon = finiteNumber(longitude)
  if (lat === undefined || lon === undefined || (lat === 0 && lon === 0)) return undefined
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return undefined
  return { latitude: lat, longitude: lon }
}

export function publicCatalogEpsg5174(x: unknown, y: unknown): GeoPoint | undefined {
  const easting = finiteNumber(x)
  const northing = finiteNumber(y)
  if (easting === undefined || northing === undefined || (easting === 0 && northing === 0)) return undefined
  // Reject geographic degrees accidentally presented as projected metres.
  if (Math.abs(easting) <= 180 && Math.abs(northing) <= 90) return undefined
  try {
    const [longitude, latitude] = toWgs84.forward([easting, northing])
    const point = publicCatalogWgs84(latitude, longitude)
    if (point === undefined) return undefined
    return point
  } catch {
    return undefined
  }
}
