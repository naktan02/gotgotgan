import type {
  CollectionColorCommandRequestV1,
  CollectionLifecycleCommandRequestV2,
  LibraryCollectionDetailQuery,
  LibraryCollectionListQuery,
  LibraryMapQuery,
  LibraryPlaceListQuery,
  LibraryPlaceOrganizationQuery,
  LibraryTagListQuery,
  PersonalLibraryWorkspaceRequestV2,
  PersonalLibraryMapRequestV2,
  PersonalLibraryMapRequestV3,
  PersonalLibraryMapRequestV4,
  PlaceFilingCommandRequestV2,
  PlaceFilingRequestV2,
  PublishedCollectionCopyCommandRequestV2,
} from '@place/contracts/library'

import {
  requestFixedBackend,
  type BackendEnvironment,
  type BackendFetcher,
} from '../backend-http/fixed-backend'

export type LibraryBackendClientConfig = Readonly<{
  environment?: BackendEnvironment
  fetcher?: BackendFetcher
  timeoutMilliseconds?: number
}>

function queryString(query: Readonly<{ cursor?: string; limit: number }>): URLSearchParams {
  const parameters = new URLSearchParams({ limit: String(query.limit) })
  if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
  return parameters
}

function mapQueryString(query: LibraryMapQuery): URLSearchParams {
  const parameters = new URLSearchParams({
    scope: query.scope,
    west: String(query.west),
    south: String(query.south),
    east: String(query.east),
    north: String(query.north),
    zoom: String(query.zoom),
  })
  if (query.scope === 'collection') {
    parameters.set('collectionId', query.collectionId)
    return parameters
  }
  parameters.set('state', query.state)
  parameters.set('tagMatch', query.tagMatch)
  for (const tagId of query.tagIds) parameters.append('tagIds', tagId)
  for (const areaKey of query.areaKeys) parameters.append('areaKeys', areaKey)
  for (const taxonomyKey of query.taxonomyKeys) parameters.append('taxonomyKeys', taxonomyKey)
  return parameters
}

function workspaceQueryString(query: PersonalLibraryWorkspaceRequestV2): URLSearchParams {
  const parameters = new URLSearchParams({
    rating: query.ratingFilter.kind,
    tagMatch: query.tagMatch,
    limit: String(query.limit),
  })
  if (query.favoriteScope.kind === 'collection') {
    parameters.set('collectionId', query.favoriteScope.collectionId)
  }
  for (const tagId of query.tagIds) parameters.append('tagIds', tagId)
  for (const areaKey of query.areaKeys) parameters.append('areaKeys', areaKey)
  for (const taxonomyKey of query.taxonomyKeys) parameters.append('taxonomyKeys', taxonomyKey)
  if (query.collectionCursor !== undefined) {
    parameters.set('collectionCursor', query.collectionCursor)
  }
  if (query.placeCursor !== undefined) parameters.set('placeCursor', query.placeCursor)
  if (query.collectionQuery !== undefined) parameters.set('collectionQuery', query.collectionQuery)
  if (query.placeQuery !== undefined) parameters.set('placeQuery', query.placeQuery)
  if (query.includeSelectedCollection === true) parameters.set('includeSelectedCollection', 'true')
  return parameters
}

export function createLibraryBackendClient(config: LibraryBackendClientConfig = {}) {
  const environment = config.environment ?? process.env
  const fetcher = config.fetcher ?? fetch
  const timeoutMilliseconds = config.timeoutMilliseconds ?? 5_000
  if (!Number.isInteger(timeoutMilliseconds) || timeoutMilliseconds <= 0 || timeoutMilliseconds > 60_000) {
    throw new Error('Library backend configuration is invalid')
  }

  function send(
    pathname: string,
    accessToken: string,
    signal: AbortSignal,
    method: 'GET' | 'POST' = 'GET',
    body?: unknown,
  ): Promise<Response> {
    return requestFixedBackend(pathname, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMilliseconds)]),
    }, environment, fetcher)
  }

  return {
    personalQuery(token: string, body: unknown, signal: AbortSignal) {
      return send('/v1/library/personal-places/query', token, signal, 'POST', body)
    },
    personalCommand(token: string, body: unknown, signal: AbortSignal) {
      return send('/v1/library/personal-places/commands', token, signal, 'POST', body)
    },
    googleExport(token: string, body: unknown, signal: AbortSignal) {
      return send('/v1/transfers/google-exports', token, signal, 'POST', body)
    },
    workspaceMap(accessToken: string, query: PersonalLibraryMapRequestV2, signal: AbortSignal) {
      const parameters = workspaceQueryString({ ...query, limit: 20 })
      parameters.delete('limit')
      for (const key of ['west', 'south', 'east', 'north', 'zoom'] as const) parameters.set(key, String(query[key]))
      return send(`/v2/library/workspace/map?${parameters}`, accessToken, signal)
    },
    workspaceMapV3(accessToken: string, query: PersonalLibraryMapRequestV3, signal: AbortSignal) {
      const parameters = workspaceQueryString({ ...query, limit: 20 })
      parameters.delete('limit')
      for (const key of ['west', 'south', 'east', 'north', 'zoom'] as const) {
        parameters.set(key, String(query[key]))
      }
      if (query.selectedPlaceId !== undefined) parameters.set('selectedPlaceId', query.selectedPlaceId)
      return send(`/v3/library/workspace/map?${parameters}`, accessToken, signal)
    },
    workspaceMapV4(accessToken: string, query: PersonalLibraryMapRequestV4, signal: AbortSignal) {
      const parameters = new URLSearchParams({
        scope: query.selection.kind === 'all' ? 'all' : 'collections',
        rating: query.ratingFilter.kind,
        tagMatch: query.tagMatch,
        west: String(query.west),
        south: String(query.south),
        east: String(query.east),
        north: String(query.north),
        zoom: String(query.zoom),
      })
      if (query.selection.kind === 'collections') {
        for (const collectionId of query.selection.collectionIds) parameters.append('collectionIds', collectionId)
      }
      for (const tagId of query.tagIds) parameters.append('tagIds', tagId)
      for (const areaKey of query.areaKeys) parameters.append('areaKeys', areaKey)
      for (const taxonomyKey of query.taxonomyKeys) parameters.append('taxonomyKeys', taxonomyKey)
      if (query.placeQuery !== undefined) parameters.set('placeQuery', query.placeQuery)
      if (query.selectedPlaceId !== undefined) parameters.set('selectedPlaceId', query.selectedPlaceId)
      return send(`/v4/library/workspace/map?${parameters}`, accessToken, signal)
    },
    publicationCopyCommand(
      accessToken: string,
      body: PublishedCollectionCopyCommandRequestV2,
      signal: AbortSignal,
    ) {
      return send('/v1/library/publication-copy-commands', accessToken, signal, 'POST', body)
    },
    collectionCommand(
      accessToken: string,
      body: CollectionLifecycleCommandRequestV2,
      signal: AbortSignal,
    ) {
      return send('/v1/library/collection-commands', accessToken, signal, 'POST', body)
    },
    collectionColorCommand(
      accessToken: string,
      body: CollectionColorCommandRequestV1,
      signal: AbortSignal,
    ) {
      return send('/v1/library/collection-color-commands', accessToken, signal, 'POST', body)
    },
    workspace(
      accessToken: string,
      query: PersonalLibraryWorkspaceRequestV2,
      signal: AbortSignal,
    ) {
      return send(`/v1/library/workspace?${workspaceQueryString(query)}`, accessToken, signal)
    },
    filing(
      accessToken: string,
      placeId: string,
      query: PlaceFilingRequestV2,
      signal: AbortSignal,
    ) {
      return send(
        `/v1/library/places/${placeId}/filing?${queryString(query)}`,
        accessToken,
        signal,
      )
    },
    filingCommand(
      accessToken: string,
      body: PlaceFilingCommandRequestV2,
      signal: AbortSignal,
    ) {
      return send('/v1/library/filing-commands', accessToken, signal, 'POST', body)
    },
    map(accessToken: string, query: LibraryMapQuery, signal: AbortSignal) {
      return send(`/v1/library/map?${mapQueryString(query)}`, accessToken, signal)
    },
    places(accessToken: string, query: LibraryPlaceListQuery, signal: AbortSignal) {
      const parameters = queryString(query)
      parameters.set('state', query.state)
      parameters.set('tagMatch', query.tagMatch)
      for (const tagId of query.tagIds) parameters.append('tagIds', tagId)
      for (const areaKey of query.areaKeys) parameters.append('areaKeys', areaKey)
      for (const taxonomyKey of query.taxonomyKeys) parameters.append('taxonomyKeys', taxonomyKey)
      return send(`/v1/library/places?${parameters}`, accessToken, signal)
    },
    facets(accessToken: string, signal: AbortSignal) {
      return send('/v1/library/place-facets', accessToken, signal)
    },
    organization(
      accessToken: string,
      placeId: string,
      query: LibraryPlaceOrganizationQuery,
      signal: AbortSignal,
    ) {
      return send(
        `/v1/library/places/${placeId}/organization?${queryString(query)}`,
        accessToken,
        signal,
      )
    },
    collections(accessToken: string, query: LibraryCollectionListQuery, signal: AbortSignal) {
      return send(`/v1/library/collections?${queryString(query)}`, accessToken, signal)
    },
    collection(
      accessToken: string,
      collectionId: string,
      query: LibraryCollectionDetailQuery,
      signal: AbortSignal,
    ) {
      return send(
        `/v1/library/collections/${collectionId}?${queryString(query)}`,
        accessToken,
        signal,
      )
    },
    tags(accessToken: string, query: LibraryTagListQuery, signal: AbortSignal) {
      return send(`/v1/library/tags?${queryString(query)}`, accessToken, signal)
    },
    command(accessToken: string, body: unknown, signal: AbortSignal) {
      return send('/v1/library/commands', accessToken, signal, 'POST', body)
    },
    place(accessToken: string, placeId: string, signal: AbortSignal) {
      return send(`/v1/places/${placeId}`, accessToken, signal)
    },
    memberPlace(accessToken: string, placeId: string, signal: AbortSignal) {
      return send(`/v2/places/${placeId}`, accessToken, signal)
    },
  }
}

export type LibraryBackendClient = ReturnType<typeof createLibraryBackendClient>
