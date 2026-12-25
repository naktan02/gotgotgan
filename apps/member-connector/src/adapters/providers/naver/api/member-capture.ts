import type { PersonalImportV1 } from '@place/contracts/transfers'

import type { NaverSavedPlaceCollection } from './saved-place-collector.js'

// The browser session, URLs and activity timestamps never enter the member API.
export function naverCapture(data: NaverSavedPlaceCollection, commandId: string): PersonalImportV1 {
  return {
    schemaVersion: 'personal-import.v1', commandId, providerKey: 'naver',
    lists: data.lists.map(({ listId, name, bookmarks }) => ({
      listId, name, bookmarks: bookmarks.map(b => ({
        bookmarkId: b.bookmarkId, name: b.displayName?.trim() || b.name,
        ...(b.providerPlaceId ? { providerPlaceId: b.providerPlaceId } : {}),
        ...(b.memo?.trim() ? { note: b.memo } : {}),
        ...(b.comment?.trim() ? { comment: b.comment } : {}),
        ...(b.address?.trim() ? { address: b.address } : {}),
        ...(b.categoryLabel?.trim() ? { category: b.categoryLabel } : {}),
        ...(b.latitude !== undefined && b.longitude !== undefined
          ? { location: { latitude: b.latitude, longitude: b.longitude } } : {}),
      })),
    })),
  }
}
