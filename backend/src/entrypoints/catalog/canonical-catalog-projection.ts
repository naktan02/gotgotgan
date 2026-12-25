import type { Pool } from 'pg'
import { PostgresCanonicalPlaceKnowledgeStore } from '../../modules/places/index.js'
import { PostgresPublicCatalogAttributions } from '../../modules/ingestion/index.js'
import { PostgresCanonicalCatalogProjection } from '../../modules/search/index.js'

export function createCanonicalCatalogProjection(pool: Pool) {
  const knowledge = new PostgresCanonicalPlaceKnowledgeStore(pool)
  const attributions = new PostgresPublicCatalogAttributions(pool)
  return new PostgresCanonicalCatalogProjection(pool, async (assertionIds, database) =>
    attributions.read(await knowledge.readFactSources(assertionIds, database), database))
}
