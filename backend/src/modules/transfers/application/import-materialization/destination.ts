// Imported bookmarks are private input, including when they have a provider identifier.
export function savesPersonalPlaces(providerKey: string): providerKey is 'naver' | 'google' {
  return providerKey === 'naver' || providerKey === 'google'
}
