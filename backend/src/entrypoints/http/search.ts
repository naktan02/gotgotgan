import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'

import {
  materializeSuggestedPlace, recordSuggestionObservation,
  type CanonicalPlaceMaterializationPort, type PostgresIngestionStore,
} from '../../modules/ingestion/index.js'
import {
  createCatalogPlaceMapSearch,
  createCatalogPlaceMapSearchV3,
  createCatalogExploration,
  createCatalogExplorationV2,
  createCatalogPlaceSearch,
  createPlaceSearch,
  createPlaceSuggestionMaterialization,
  createPlaceSuggestionSelection,
  createPlaceSuggestions,
  PostgresCatalogMapSearch,
  PostgresCatalogMapSearchV3,
  type PostgresLocalSearch,
  PostgresPlaceSuggestions,
  projectLocalPlace,
} from '../../modules/search/index.js'
import {
  PostgresAreaCatalog, reviewedKoreanPublicSbizAreaVocabulary,
  searchGeographicCatalog, searchLegacyGeographicCatalog,
} from '../../modules/areas/index.js'
import type { PostgresTaxonomyStore } from '../../modules/taxonomy/index.js'
import type { ProductAuthorizer } from '../../platform/http/product-authorization.js'
import type { HttpApplicationOptions } from './app.js'

type Dependencies = Readonly<{
  pool: Pool
  productAuthorizer: ProductAuthorizer
  now: () => Date
  localSearch: PostgresLocalSearch
  taxonomyStore: PostgresTaxonomyStore
  ingestionStore: PostgresIngestionStore
  canonicalMaterialization: CanonicalPlaceMaterializationPort
}>

export function createSearchHttp({
  pool, productAuthorizer, now, localSearch, taxonomyStore, ingestionStore, canonicalMaterialization,
}: Dependencies): NonNullable<HttpApplicationOptions['search']> {
  const placeSuggestions = new PostgresPlaceSuggestions(pool)
  const suggest = createPlaceSuggestions({
    sources: [placeSuggestions],
    store: placeSuggestions,
    nextId: randomUUID,
    now,
  })
  const selectSuggestion = createPlaceSuggestionSelection({
    store: placeSuggestions,
    now,
    recordObservation: async (input) => (
      await recordSuggestionObservation(input, ingestionStore)
    ).status,
  })
  const materializeSuggestion = createPlaceSuggestionMaterialization({
    store: placeSuggestions,
    now,
    materialize: async (input) => {
      const result = await materializeSuggestedPlace({
        input,
        ingestionStore,
        canonical: canonicalMaterialization,
      })
      if (input.location !== null) {
        await projectLocalPlace({
          placeId: result.canonicalPlaceId,
          sourceVersion: 1,
          name: input.name,
          areaLabel: input.areaLabel,
          latitude: input.location.latitude,
          longitude: input.location.longitude,
          primaryTaxonomy: null,
          taxonomyKeys: [],
          evidenceStatus: 'unverified',
          projectedAt: input.acquiredAt,
        }, localSearch)
      }
      return result
    },
  })
  const areaCatalog = new PostgresAreaCatalog(pool)
  const catalogVocabulary = {
    listAreas: async () => reviewedKoreanPublicSbizAreaVocabulary(await areaCatalog.listCurrentVersions()),
    listTaxonomies: async () => (await taxonomyStore.listCurrent())
      .filter((node) => node.active)
      .map(({ key, version, parentKey, label, kind }) => ({
        key, version, parentKey, label, kind,
      })),
  }
  return {
    authorizer: productAuthorizer,
    explore: createCatalogExploration({ source: localSearch, vocabulary: catalogVocabulary, destinations: searchLegacyGeographicCatalog }),
    exploreV2: createCatalogExplorationV2({ source: localSearch, vocabulary: catalogVocabulary, destinations: searchGeographicCatalog }),
    search: createPlaceSearch({ sources: [localSearch] }),
    catalog: createCatalogPlaceSearch({
      source: localSearch,
      vocabulary: catalogVocabulary,
    }),
    catalogMap: createCatalogPlaceMapSearch({
      source: new PostgresCatalogMapSearch(pool),
      vocabulary: catalogVocabulary,
    }),
    catalogMapV3: createCatalogPlaceMapSearchV3({
      source: new PostgresCatalogMapSearchV3(pool), vocabulary: catalogVocabulary,
      readTaxonomy: async () => (await taxonomyStore.listCurrent()).filter((node) => node.active),
    }),
    suggestions: {
      suggest,
      select: selectSuggestion,
      materialize: materializeSuggestion,
    },
  }
}
