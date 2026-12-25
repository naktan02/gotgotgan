import type { Pool } from 'pg'
import {
  PostgresMinimumPlaceCatalog,
  PostgresCanonicalPlaceKnowledgeStore,
  type MinimumPlacePublication,
  type SharedCatalogContributionPort,
} from '../../modules/places/index.js'
import { createCanonicalCatalogProjection } from './canonical-catalog-projection.js'

export function createMinimumPlacePublication(pool: Pool) {
  const projection = createCanonicalCatalogProjection(pool)
  const catalog = new PostgresMinimumPlaceCatalog(pool, (placeId, database) => projection.requestRepair(placeId, database))
  const contribute: SharedCatalogContributionPort['contribute'] = async (input) => {
    const result = await catalog.publish(input)
    // A failure is retryable: the immutable profile survives; replay repairs only the index.
    await projection.project(result.current)
    return result
  }
  return {
    catalog,
    contribute,
    /** Compatibility alias for callers that still use the publication vocabulary. */
    publish: (input: MinimumPlacePublication) => contribute(input),
    rebuild(options: Readonly<{ fromStart?: boolean }> = {}) {
      const knowledge = new PostgresCanonicalPlaceKnowledgeStore(pool)
      return projection.rebuild((placeIds, database) => knowledge.readCurrentProfiles(placeIds, database), options)
    },
  }
}
