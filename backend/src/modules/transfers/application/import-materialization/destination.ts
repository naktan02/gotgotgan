// A saved Naver bookmark is private user input, even when the provider reports a match.
export function savesPersonalPlaces(providerKey: string): providerKey is 'naver' {
  return providerKey === 'naver'
}
