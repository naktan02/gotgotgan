import type { Pool } from 'pg'
import { PostgresIngestionStore, type SbizRegionApplicationDependencies } from '../../modules/ingestion/index.js'
import { resolveKoreanPublicSbizProvince } from '../../modules/areas/index.js'
import { PostgresCanonicalResolutionStore, PostgresCanonicalPlaceKnowledgeStore, createCanonicalPlaceKnowledge } from '../../modules/places/index.js'
import { createCanonicalCatalogProjection } from './canonical-catalog-projection.js'

export function createSbizRegionApplication(pool: Pool): SbizRegionApplicationDependencies {
  const ingestion = new PostgresIngestionStore(pool)
  const resolution = new PostgresCanonicalResolutionStore(pool)
  const knowledgeStore = new PostgresCanonicalPlaceKnowledgeStore(pool)
  const knowledge = createCanonicalPlaceKnowledge(knowledgeStore)
  const projection = createCanonicalCatalogProjection(pool)
  return {
    ingestion, knowledge,
    readSourceObservation: async id => (await ingestion.readSourceObservations([id]))[0],
    readFactSources: ids => knowledgeStore.readFactSources(ids),
    resolveProviderIdentity: identity => resolution.resolveProviderIdentity(identity),
    resolveProvince: resolveKoreanPublicSbizProvince,
    projectProfile: profile => projection.projectProfile(profile),
  }
}
