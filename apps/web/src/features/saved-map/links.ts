import { buildProviderOpenLinks } from '@/platform/maps/public'
import type { Saved } from './client'

export function mapLinks(place: Saved) {
  return buildProviderOpenLinks({
    name: place.name ?? place.address ?? '', address: place.address ?? null, location: place.location ?? null,
    providerKey: 'naver', ...(place.naverPlaceId ? { providerPlaceId: place.naverPlaceId } : {}),
  })
}
