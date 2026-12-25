import type { Pool } from 'pg'
import { PostgresCanonicalPlaceKnowledgeStore } from '../../modules/places/index.js'
import { PostgresPublicCatalogAttributions } from '../../modules/ingestion/index.js'
import { PostgresCatalogAttributionBackfill, selectedCatalogAssertionIds } from '../../modules/search/index.js'

export function createCatalogAttributionBackfill(pool: Pool) {
  const documents = new PostgresCatalogAttributionBackfill(pool)
  const knowledge = new PostgresCanonicalPlaceKnowledgeStore(pool)
  const attributions = new PostgresPublicCatalogAttributions(pool)
  return {
    async runPage(afterPlaceId: string | null = null) {
      const page = await documents.readPage(afterPlaceId)
      const currentProfiles = new Map((await knowledge.readCurrentProfiles(page.map(document => document.placeId)))
        .map(profile => [profile.placeId, profile]))
      const selected = page.flatMap(document => {
        const current = currentProfiles.get(document.placeId)
        return current?.identityState === 'active' && current.revision === document.canonicalRevision
          ? [{ document, assertionIds: selectedCatalogAssertionIds(current.profile) }] : []
      })
      const assertionIds = [...new Set(selected.flatMap(selection => selection.assertionIds))]
      const factSources = await knowledge.readFactSources(assertionIds)
      const sourcesByAssertion = new Map(assertionIds.map((id, index) => [id, factSources[index]!]))
      const credits = await attributions.readBatch(selected.map(selection => selection.assertionIds.map(id => sourcesByAssertion.get(id)!)))
      const updated = await documents.write(selected.map((selection, index) => ({ ...selection.document, attributions: credits[index]! })))
      return { scanned: page.length, updated, unchangedOrSkipped: page.length - updated,
        nextCursor: page.at(-1)?.placeId ?? afterPlaceId, complete: page.length < 100 }
    },
  }
}
