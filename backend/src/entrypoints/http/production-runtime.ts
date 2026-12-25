import { randomUUID } from 'node:crypto'

import { Pool } from 'pg'

import {
  authorizeAndAudit,
  createRemotePlatformEntitlementSource,
  createRemoteOidcPrincipalVerifier,
  PostgresAccessStore,
  resolveAccessSubject,
  synchronizePlatformOwner,
  UnregisteredPrincipalError,
  type OidcPrincipalVerifierConfig,
  type PrincipalVerifier,
} from '../../modules/access/index.js'
import {
  InvalidLibraryCursorError,
  PostgresCollectionLifecycle,
  PostgresCollectionTransferReader,
  PostgresCollectionOrder,
  PostgresLibraryQueries,
  PostgresPersonalPlaces,
  PostgresLibraryStore,
  PostgresPersonalLibraryWorkspace,
  PostgresPlaceFiling,
  PostgresPublicCollectionDiscovery,
  PostgresPublishedCollectionExchange,
  saveImportedPlace,
} from '../../modules/library/index.js'
import {
  materializeSuggestedPlace,
  EncryptedFileCaptureArtifactStore,
  PostgresConnectorImports,
  PostgresImportManagement,
  PostgresImportQueries,
  PostgresImportQueue,
  PostgresImportReview,
  PostgresIngestionStore,
  recordSuggestionObservation,
  type CanonicalPlaceMaterializationPort,
} from '../../modules/ingestion/index.js'
import {
  applyCanonicalResolution,
  createPlaceDetailReader,
  createMemberPlaceDetailReader,
  PostgresCanonicalResolutionStore,
  PostgresMinimumPlaceCatalog,
} from '../../modules/places/index.js'
import {
  InvalidPublicProfileCursorError,
  PostgresPublicProfileAppealStore,
  PostgresPublicProfileSafetyStore,
  PostgresPublicProfileStore,
} from '../../modules/profiles/index.js'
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
  PostgresLocalSearch,
  PostgresPlaceSuggestions,
  projectLocalPlace,
} from '../../modules/search/index.js'
import { PostgresAreaCatalog, reviewedKoreanPublicSbizAreaVocabulary, searchGeographicCatalog, searchLegacyGeographicCatalog } from '../../modules/areas/index.js'
import { PostgresTaxonomyStore } from '../../modules/taxonomy/index.js'
import {
  PostgresConnectorCaptures,
  PostgresMemberImportedPlaces,
  PostgresOutboundExecutions,
  PostgresProviderTransfers,
  PostgresTransferOperations,
  PostgresWebImportAcquisitions,
  WebImportAcquisitions,
} from '../../modules/transfers/index.js'
import { PostgresVisitQueries, PostgresVisitStore } from '../../modules/visits/index.js'
import { PostgresWritingQueries, PostgresWritingStore } from '../../modules/writing/index.js'
import type { ProductAuthorizer } from '../../platform/http/product-authorization.js'
import { buildHttpApplication } from './app.js'
import type { ProductionHttpConfig } from './config.js'
import { createCanonicalLibrarySummaryReader } from '../catalog/library-place-summaries.js'

type ProductionRuntimeDependencies = Readonly<{
  createPrincipalVerifier?: (config: OidcPrincipalVerifierConfig) => PrincipalVerifier
  nextMembershipId?: () => string
  now?: () => Date
}>

export async function createProductionHttpRuntime(
  config: ProductionHttpConfig,
  dependencies: ProductionRuntimeDependencies = {},
) {
  const principalVerifier = (
    dependencies.createPrincipalVerifier ?? createRemoteOidcPrincipalVerifier
  )(config.authentication.oidc)
  const pool = new Pool({
    connectionString: config.database.connectionString,
    max: config.database.maxConnections,
    idleTimeoutMillis: config.database.idleTimeoutMilliseconds,
    connectionTimeoutMillis: config.database.connectionTimeoutMilliseconds,
    allowExitOnIdle: false,
  })
  let closePromise: Promise<void> | undefined
  let profileReportCleanupTimer: NodeJS.Timeout | undefined

  try {
    await pool.query('SELECT 1')
    const store = new PostgresAccessStore(pool)
    const now = dependencies.now ?? (() => new Date())
    const platformEntitlementSource = config.platformAccess === undefined
      ? undefined
      : createRemotePlatformEntitlementSource({
          endpoint: config.platformAccess.endpoint,
          jwksUri: config.platformAccess.jwksUri,
          assertionIssuer: config.platformAccess.assertionIssuer,
          audience: config.platformAccess.audience,
          ...(config.authentication.mode === 'oidc' && config.authentication.oidc.adminAudience
            ? { adminAudience: config.authentication.oidc.adminAudience } : {}),
          timeoutMs: config.platformAccess.timeoutMilliseconds,
        })
    const productAuthorizer: ProductAuthorizer = async (authorization, permission) => {
      const token = /^Bearer ([^\s]+)$/i.exec(authorization ?? '')?.[1]
      if (token === undefined) return { status: 'authentication-required' }
      let principal
      try {
        principal = await principalVerifier.verify(token)
      } catch {
        return { status: 'authentication-required' }
      }
      try {
        if (platformEntitlementSource !== undefined) {
          const evidence = await platformEntitlementSource.evaluate({
            accessToken: token,
            principal,
          })
          await synchronizePlatformOwner({ principal, evidence, store, now })
        }
        const subject = await resolveAccessSubject(principal, store)
        const decision = await authorizeAndAudit({ subject, request: { permission }, auditSink: store, now })
        return decision.allowed && subject.kind === 'member'
          ? { status: 'authorized', memberId: subject.membership.id }
          : { status: 'access-denied' }
      } catch (error) {
        if (error instanceof UnregisteredPrincipalError) return { status: 'access-denied' }
        throw error
      }
    }
    const libraryStore = new PostgresLibraryStore(pool)
    const visitStore = new PostgresVisitStore(pool)
    const visitQueries = new PostgresVisitQueries(pool)
    const writingStore = new PostgresWritingStore(pool)
    const writingQueries = new PostgresWritingQueries(pool)
    const localSearch = new PostgresLocalSearch(pool)
    const minimumCatalog = new PostgresMinimumPlaceCatalog(pool)
    const taxonomyStore = new PostgresTaxonomyStore(pool)
    const readCanonicalLibrarySummaries = createCanonicalLibrarySummaryReader(minimumCatalog, localSearch, taxonomyStore)
    const toLibraryPlaceSummary = (document: Awaited<ReturnType<typeof localSearch.getPlaceDocuments>>[number]) => ({
      placeId: document.placeId,
      name: document.name,
      areaLabel: document.areaLabel,
      location: { latitude: document.latitude, longitude: document.longitude },
      primaryTaxonomy: document.primaryTaxonomy,
      taxonomyKeys: document.taxonomyKeys,
      evidence: {
        status: document.evidenceStatus,
        projectedAt: document.projectedAt,
      },
    })
    const libraryQueries = new PostgresLibraryQueries(
      pool,
      async (placeIds) => (await localSearch.getPlaceDocuments(placeIds)).map(toLibraryPlaceSummary),
      async (input) => {
        const read = await localSearch.getPlaceDocumentsInBounds(input.placeIds, input.bounds)
        return {
          places: read.documents.map(toLibraryPlaceSummary),
          unprojectedPlaceCount: read.unprojectedPlaceCount,
        }
      },
    )
    const memberImportedPlaces = new PostgresMemberImportedPlaces(pool)
    const importQueries = new PostgresImportQueries(pool)
    const readMemberImportedPlaces = async (memberId: string, placeIds: readonly string[]) => {
      const [legacy, current] = await Promise.all([
        importQueries.readAppliedPlaces(memberId, placeIds),
        memberImportedPlaces.read(memberId, placeIds),
      ])
      // Both readers enforce their own member provenance. Newer observations win without
      // publishing personal names or making provider classification a canonical taxonomy.
      return [...new Map([...legacy, ...current]
        .sort((left, right) => left.capturedAt.localeCompare(right.capturedAt))
        .map((item) => [item.placeId, item])).values()]
    }
    const personalLibraryWorkspace = new PostgresPersonalLibraryWorkspace(
      pool,
      readCanonicalLibrarySummaries,
      async (memberId, placeIds) => (await readMemberImportedPlaces(memberId, placeIds)).map((item) => ({
        summary: {
          placeId: item.placeId,
          name: item.observedName,
          areaLabel: null,
          location: item.observedLocation,
          primaryTaxonomy: null,
          taxonomyKeys: [],
          evidence: { status: 'unverified' as const, projectedAt: item.capturedAt },
        },
        sourceObservedSearchText: [item.observedAddress, item.observedCategory].filter(Boolean).join(' '),
      })),
      async () => (await taxonomyStore.listCurrent()).filter((node) => node.active),
    )
    const publicCollectionDiscovery = new PostgresPublicCollectionDiscovery(
      pool,
      async (placeIds) => (await localSearch.getCatalogPlaceDocuments(placeIds)).map((document) => ({
        placeId: document.placeId,
        name: document.name,
        areaLabel: document.area?.label ?? null,
        location: document.location,
        primaryTaxonomy: document.primaryTaxonomy === null
          ? null
          : { key: document.primaryTaxonomy.key, label: document.primaryTaxonomy.label },
        taxonomyKeys: document.taxonomyReferences.map((reference) => reference.key),
        evidence: { status: document.evidenceStatus, projectedAt: document.projectedAt },
      })),
    )
    const publicProfileStore = new PostgresPublicProfileStore(pool)
    const publicProfileSafetyStore = new PostgresPublicProfileSafetyStore(pool)
    const publicProfileAppealStore = new PostgresPublicProfileAppealStore(pool)
    const placeSuggestions = new PostgresPlaceSuggestions(pool)
    const ingestionStore = new PostgresIngestionStore(pool)
    const connectorImports = new PostgresConnectorImports(pool)
    const importQueue = new PostgresImportQueue(pool)
    const importManagement = new PostgresImportManagement(pool)
    const importReview = new PostgresImportReview(pool)
    const canonicalStore = new PostgresCanonicalResolutionStore(pool)
    const readPlaceDetail = createPlaceDetailReader({
      canonical: canonicalStore,
      readDocument: async (placeId) => {
        const document = (await readCanonicalLibrarySummaries([placeId]))[0]
        return document === undefined ? undefined : {
          placeId: document.placeId,
          name: document.name,
          areaLabel: document.areaLabel,
          location: document.location,
          primaryTaxonomy: document.primaryTaxonomy,
          taxonomyKeys: document.taxonomyKeys,
          evidenceStatus: document.evidence.status,
          projectedAt: document.evidence.projectedAt,
        }
      },
      readPersonal: async (memberId, placeId) => {
        const [preferences, visits] = await Promise.all([
          libraryStore.getPlacePreferences(memberId, placeId),
          visitStore.summarize(memberId, placeId),
        ])
        return {
          ...(preferences === undefined ? {} : { preferences }),
          visits,
        }
      },
    })
    const readMemberPlaceDetail = createMemberPlaceDetailReader({
      read: readPlaceDetail,
      readSourceObservedPlace: async (memberId, placeId) => {
        const item = (await readMemberImportedPlaces(memberId, [placeId]))[0]
        return item === undefined ? undefined : {
          name: item.observedName, address: item.observedAddress,
          categoryLabel: item.observedCategory, location: item.observedLocation,
          capturedAt: item.capturedAt,
        }
      },
    })
    const canonicalMaterialization: CanonicalPlaceMaterializationPort = {
      resolveProviderIdentity: (identity) => canonicalStore.resolveProviderIdentity(identity),
      apply: (attempt) => applyCanonicalResolution({ ...attempt, store: canonicalStore }),
    }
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
    const providerTransfers = new PostgresProviderTransfers({
      pool,
      collections: new PostgresCollectionTransferReader(pool),
      // Provider-specific transfer adapters are configured independently. An empty map keeps
      // production capability responses truthful until an approved integration is composed.
      enabledConnectionAuthMethods: {},
      sources: [],
      targets: [],
      now,
    })
    const importAcquisitions = config.importAcquisitions === undefined
      ? undefined
      : new WebImportAcquisitions({
          store: new PostgresWebImportAcquisitions(pool, now),
          artifacts: new EncryptedFileCaptureArtifactStore({
            ...config.importAcquisitions.artifacts,
            now,
          }),
          artifactRetentionMilliseconds:
            config.importAcquisitions.artifactRetentionMilliseconds,
          remoteBrowserEnabled: config.importAcquisitions.remoteBrowserEnabled,
          now,
        })
    const transferOperations = new PostgresTransferOperations(pool, now)
    const connectorTransfers = new PostgresConnectorCaptures(pool, {
      grantTtlMilliseconds: 5 * 60 * 1_000,
      maximumChunkBytes: 4 * 1_024 * 1_024,
      now,
    })
    const outboundExecution = new PostgresOutboundExecutions(pool, transferOperations, {
      grantTtlMilliseconds: 5 * 60 * 1_000,
      receiptTtlMilliseconds: 60 * 60 * 1_000,
      reconciliationTtlMilliseconds: 24 * 60 * 60 * 1_000,
      maximumBytes: 128 * 1_024 * 1_024,
      maximumBatches: 1_000,
      now,
    })
    const application = buildHttpApplication({
      access: {
        principalVerifier,
        membershipDirectory: store,
        auditSink: store,
        onboarding: {
          policy: config.membershipPolicy,
          store,
          nextMembershipId: dependencies.nextMembershipId ?? randomUUID,
        },
        authorityManagement: { store },
        ...(platformEntitlementSource === undefined ? {} : {
          platformAccess: { source: platformEntitlementSource, store },
        }),
        now,
      },
      library: {
        authorizer: productAuthorizer,
        mapV3: personalLibraryWorkspace,
        mapV4: personalLibraryWorkspace,
        store: libraryStore,
        personalPlaces: new PostgresPersonalPlaces(pool),
        queries: libraryQueries,
        now,
        collectionFirst: {
          workspace: personalLibraryWorkspace,
          filing: new PostgresPlaceFiling(pool),
          order: new PostgresCollectionOrder(pool),
          lifecycle: new PostgresCollectionLifecycle(pool),
        },
        publicCollections: {
          discovery: publicCollectionDiscovery,
          exchange: new PostgresPublishedCollectionExchange(pool),
        },
      },
      imports: {
        authorizer: productAuthorizer,
        requestStore: importQueue,
        managementStore: importManagement,
        queries: importQueries,
        connectionStore: connectorImports,
        nextBatchId: randomUUID,
        nextJobId: randomUUID,
        now,
        review: {
          store: importReview,
          ingestionStore,
          canonical: canonicalMaterialization,
          library: {
            saveImportedPlace: (input) => saveImportedPlace({ ...input, store: libraryStore }),
          },
        },
      },
      places: {
        authorizer: productAuthorizer,
        read: readPlaceDetail,
        readMember: readMemberPlaceDetail,
      },
      profiles: {
        authorizer: productAuthorizer,
        store: publicProfileStore,
        safety: publicProfileSafetyStore,
        appeals: publicProfileAppealStore,
        collections: async (input) => {
          try {
            return await libraryQueries.listPublicCollectionsByOwner(input)
          } catch (error) {
            if (error instanceof InvalidLibraryCursorError) {
              throw new InvalidPublicProfileCursorError('Public Profile cursor is invalid')
            }
            throw error
          }
        },
        now,
      },
      search: {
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
      },
      taxonomy: { store: taxonomyStore },
      transfers: {
        authorizer: productAuthorizer,
        transfers: providerTransfers,
      },
      importAcquisitions: {
        authorizer: productAuthorizer,
        ...(importAcquisitions === undefined ? {} : { acquisitions: importAcquisitions }),
        remoteBrowserEnabled: config.importAcquisitions?.remoteBrowserEnabled ?? false,
      },
      transferOperations: {
        authorizer: productAuthorizer,
        operations: transferOperations,
      },
      connectorTransfers: {
        authorizer: productAuthorizer,
        receiver: connectorTransfers,
        maximumCaptureRequestBytes: 4 * 1_024 * 1_024 + 65_536,
      },
      outboundExecution: {
        authorizer: productAuthorizer,
        control: outboundExecution,
      },
      visits: {
        authorizer: productAuthorizer,
        store: visitStore,
        queries: visitQueries,
        now,
      },
      writing: {
        authorizer: productAuthorizer,
        store: writingStore,
        queries: writingQueries,
        now,
      },
      readiness: async () => {
        await pool.query('SELECT 1')
        return true
      },
    })

    const cleanupExpiredProfileReports = async () => {
      await publicProfileSafetyStore.deleteExpiredReports({
        now: now().toISOString(),
        limit: 500,
      })
    }
    await cleanupExpiredProfileReports()
    profileReportCleanupTimer = setInterval(() => {
      void cleanupExpiredProfileReports().catch(() => undefined)
    }, 60 * 60 * 1_000)
    profileReportCleanupTimer.unref()

    const close = (): Promise<void> => {
      closePromise ??= (async () => {
        if (profileReportCleanupTimer !== undefined) {
          clearInterval(profileReportCleanupTimer)
          profileReportCleanupTimer = undefined
        }
        await application.close()
        await pool.end()
      })()
      return closePromise
    }

    return {
      application,
      listen: () => application.listen(config.listener),
      close,
    }
  } catch (error) {
    if (profileReportCleanupTimer !== undefined) clearInterval(profileReportCleanupTimer)
    await pool.end().catch(() => undefined)
    throw error
  }
}
