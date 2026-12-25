export type CatalogAttribution = Readonly<{ label: string; uri?: string }>

type SelectedFactSource = Readonly<{ sourceAssertionId?: string }>
export type CatalogFactSourceSelection = Readonly<{
  displayName: SelectedFactSource
  formattedAddress: SelectedFactSource | null
  location: SelectedFactSource | null
  operationalStatus: SelectedFactSource | null
  phone?: SelectedFactSource | null
  website?: SelectedFactSource | null
  openingHours?: SelectedFactSource | null
  taxonomyAssignments: readonly SelectedFactSource[]
  areaAssignments: readonly SelectedFactSource[]
}>

export function selectedCatalogAssertionIds(profile: CatalogFactSourceSelection): readonly string[] {
  const selected = [profile.displayName, profile.formattedAddress, profile.location, profile.operationalStatus,
    profile.phone, profile.website, profile.openingHours, ...profile.taxonomyAssignments, ...profile.areaAssignments]
  return [...new Set(selected.flatMap(fact => fact?.sourceAssertionId ? [fact.sourceAssertionId] : []))]
}

export function readCatalogAttributions(value: unknown): readonly CatalogAttribution[] {
  if (!Array.isArray(value) || value.length > 10) throw new Error('Stored catalog attributions are invalid')
  return value.map(item => {
    if (item === null || typeof item !== 'object' || typeof item.label !== 'string' ||
      item.label.trim().length === 0 || item.label.length > 200 ||
      Object.keys(item).some(key => key !== 'label' && key !== 'uri')) throw new Error('Stored catalog attributions are invalid')
    if (item.uri !== undefined) {
      if (typeof item.uri !== 'string') throw new Error('Stored catalog attribution URL is invalid')
      const uri = new URL(item.uri)
      if (!['http:', 'https:'].includes(uri.protocol) || uri.username || uri.password) throw new Error('Stored catalog attribution URL is invalid')
    }
    return { label: item.label, ...(item.uri === undefined ? {} : { uri: item.uri }) }
  })
}
