export {
  InvalidSearchCursorError,
  InvalidLocalSearchProjectionError,
  type LocalPlaceSearchDocument,
  type MemberSearchSignal,
  type PlaceSearchPage,
  type PlaceSearchQuery,
  type PlaceSearchResult,
  type SearchBounds,
  type SearchFilters,
  type SearchSourceOutcome,
} from './domain/model.js'
export {
  InvalidPlaceSuggestionError,
  PlaceSuggestionReferenceUnavailableError,
  type PlaceSuggestion,
  type PlaceSuggestionCandidate,
  type PlaceSuggestionQuery,
  type PlaceSuggestionsPage,
  type StoredPlaceSuggestion,
  type SuggestionImpression,
  type SuggestionMaterializationIntent,
  type SuggestionSession,
} from './domain/suggestions.js'
export { createPlaceSearch } from './application/search-places.js'
export { createCatalogExploration, createCatalogExplorationV2 } from './application/explore-catalog.js'
export {
  createCatalogPlaceSearch,
  interpretCatalogSearch,
} from './application/search-catalog-places.js'
export { createCatalogPlaceMapSearch } from './application/search-catalog-map.js'
export { InvalidCatalogTaxonomyError } from './domain/catalog-home-search.js'
export type {
  CatalogPlaceSearchInput,
  CatalogPlaceSearchPage,
  CatalogPlaceSearchQuery,
  CatalogPlaceSummary,
  CatalogSearchInterpretation,
  CatalogSearchInterpretationToken,
} from './domain/catalog-home-search.js'
export type { CatalogPlaceSearchSource } from './application/ports/catalog-place-search-source.js'
export type { CatalogSearchVocabulary } from './application/ports/catalog-search-vocabulary.js'
export type { CatalogPlaceMapSource } from './application/ports/catalog-place-map-source.js'
export {
  catalogMapDetailZoom,
  maximumCatalogMapFeatures,
  type CatalogMapViewport,
  type CatalogPlaceMapFeature,
  type CatalogPlaceMapInput,
  type CatalogPlaceMapQuery,
  type CatalogPlaceMapResponse,
} from './domain/catalog-map.js'
export { createPlaceSuggestions } from './application/suggest-places.js'
export {
  createPlaceSuggestionSelection,
  type SuggestionObservationInput,
  type SuggestionObservationRecorder,
} from './application/select-place-suggestion.js'
export {
  createPlaceSuggestionMaterialization,
  type SuggestionMaterializationInput,
  type SuggestionMaterializer,
} from './application/materialize-place-suggestion.js'
export {
  projectLocalPlace,
  projectMemberSearchSignal,
} from './application/project-local-search.js'
export type { LocalSearchProjectionStore } from './application/ports/local-search-projection-store.js'
export type { LocalPlaceDocumentReader } from './application/ports/local-place-document-reader.js'
export type {
  PlaceSearchSource,
  SearchSourcePage,
} from './application/ports/place-search-source.js'
export type {
  PlaceSuggestionSource,
  SuggestionSourceBatch,
} from './application/ports/place-suggestion-source.js'
export type { PlaceSuggestionStore } from './application/ports/place-suggestion-store.js'
export { PostgresLocalSearch } from './adapters/persistence/postgres-local-search.js'
export { PostgresCatalogMapSearch } from './adapters/persistence/postgres-catalog-map-search.js'
export { PostgresPlaceSuggestions } from './adapters/persistence/postgres-place-suggestions.js'
export {
  registerSearchHttpRoutes,
  type SearchHttpDependencies,
} from './transport/http/register-search-http.js'
export type { SuggestionHttpDependencies } from './transport/http/register-suggestion-http.js'
export { PostgresCanonicalCatalogProjection, type CanonicalCatalogProjection } from './adapters/persistence/postgres-canonical-catalog-projection.js'
export { createCatalogPlaceMapSearchV3 } from './application/search-catalog-map-v3.js'
export { PostgresCatalogMapSearchV3 } from './adapters/persistence/postgres-catalog-map-v3.js'

export { PostgresCatalogAttributionBackfill } from './adapters/persistence/postgres-catalog-attribution-backfill.js'
export { selectedCatalogAssertionIds } from './domain/catalog-attributions.js'
