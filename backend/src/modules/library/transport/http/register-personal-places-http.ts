import {
  personalPlaceCommandResultSchema, personalPlaceCommandSchema,
  personalPlacePageSchema, personalPlaceQuerySchema,
} from '@place/contracts/library'
import type { FastifyInstance } from 'fastify'

import {
  requireProductMember, sendProductProblem, type ProductAuthorizer,
} from '../../../../platform/http/product-authorization.js'
import type { PersonalPlaces } from '../../application/personal-places/commands.js'
import { asOpaqueVersion } from '../../application/validate-collection-first.js'
import { commandStatus, invalid, unavailable } from './library-http-results.js'

type Dependencies = Readonly<{ places: PersonalPlaces; authorizer: ProductAuthorizer; now: () => Date }>

export function registerPersonalPlacesHttpRoutes(application: FastifyInstance, deps: Dependencies): void {
  application.post('/v1/library/personal-places/query', async (request, reply) => {
    const memberId = await requireProductMember(request, reply, deps.authorizer, 'library.read')
    if (memberId === undefined) return
    const parsed = personalPlaceQuerySchema.safeParse(request.body)
    if (!parsed.success) return invalid(request, reply, 'Invalid personal place query', 'PLACE_PERSONAL_PLACE_INVALID')
    const input = parsed.data
    const page = {
      memberId,
      ...(input.limit === undefined ? {} : { limit: input.limit }),
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    }
    try {
      if (input.scope === 'shared') {
        const result = await deps.places.shared({ ...page, publicationId: input.publicationId })
        if (!result) return sendProductProblem(request, reply, 404, 'PLACE_LIBRARY_RESOURCE_NOT_FOUND', 'List not found')
        return reply.header('cache-control', 'no-store').send(personalPlacePageSchema.parse({
          schemaVersion: 'personal-place-page.v1', scope: input.scope, ...result,
        }))
      }
      const result = 'collectionId' in input
        ? await deps.places.list({
            ...page, collectionId: input.collectionId,
            ...(input.scope === 'review' ? {
              reviewIds: input.reviewIds ?? 'all',
              ...(input.importPlanId ? { importPlanId: input.importPlanId } : {}),
            } : {}),
          })
        : input.scope === 'find'
          ? await deps.places.search({ ...page, scope: input.scope, filters: input.filters,
              collectionIds: input.collectionIds, matchLists: input.matchLists, order: input.order })
          : input.scope === 'menu'
          ? await deps.places.search({ ...page, scope: 'menu', query: input.query,
              ...(input.inCollectionId ? { inCollectionId: input.inCollectionId } : {}) })
          : await deps.places.search({ ...page, scope: input.scope, query: input.query ?? '' })
      if (!result) return sendProductProblem(request, reply, 404, 'PLACE_LIBRARY_RESOURCE_NOT_FOUND', 'List not found')
      const response = personalPlacePageSchema.parse({
        schemaVersion: 'personal-place-page.v1', scope: input.scope,
        ...('version' in result ? { collectionRevision: result.version } : {}),
        items: result.items, nextCursor: result.nextCursor,
      })
      return reply.header('cache-control', 'no-store').send(response)
    } catch (error) {
      return unavailable(request, reply, error, 'personal')
    }
  })

  application.post('/v1/library/personal-places/commands', { bodyLimit: 16 * 1024 * 1024 }, async (request, reply) => {
    const parsed = personalPlaceCommandSchema.safeParse(request.body)
    const permission = parsed.success && parsed.data.kind === 'share-labels' ? 'library.share' : 'library.write'
    const memberId = await requireProductMember(request, reply, deps.authorizer, permission)
    if (memberId === undefined) return
    if (!parsed.success) return invalid(request, reply, 'Invalid personal place command', 'PLACE_PERSONAL_PLACE_INVALID')
    const input = parsed.data
    try {
      const context = { memberId, operationId: input.commandId, occurredAt: deps.now().toISOString() }
      const result = await deps.places.change(input.kind === 'compose' ? {
        context, kind: input.kind, collectionId: input.collectionId, name: input.name, mode: input.mode,
        sources: input.sources, filters: input.filters, placeIds: input.placeIds,
      } : {
        context,
        collectionId: input.collectionId, expectedVersion: asOpaqueVersion(input.expectedCollectionRevision),
        ...(input.kind === 'save'
          ? { kind: input.kind, items: input.items.map(({ name, note, address, category, location }) => ({
              name, ...(note === undefined ? {} : { note }), ...(address ? { address } : {}),
              ...(category ? { category } : {}), ...(location ? { location } : {}),
            })) }
          : input.kind === 'share-labels'
            ? { kind: input.kind, publicationId: input.publicationId, labels: input.labels }
          : input.kind === 'edit'
            ? { kind: input.kind, placeId: input.placeId, expectedPlaceRevision: input.expectedPlaceRevision,
                name: input.name, note: input.note, address: input.address, category: input.category, location: input.location }
          : input.kind === 'classify'
            ? { kind: input.kind, placeId: input.placeId, expectedPlaceRevision: input.expectedPlaceRevision,
                tagIds: input.tagIds, rating: input.rating }
          : 'placeIds' in input ? { kind: input.kind, placeIds: input.placeIds }
            : { kind: input.kind, placeId: input.placeId, label: input.label,
                ...(input.kind === 'confirm-menu' && input.priceKrw !== undefined ? { priceKrw: input.priceKrw } : {}) }),
      })
      const schemaVersion = 'personal-place-command-result.v1'
      const response = personalPlaceCommandResultSchema.parse(result.status === 'rejected'
        ? { schemaVersion, outcome: 'rejected', commandId: input.commandId, rejection: result.rejection }
        : {
            schemaVersion, outcome: 'accepted', receipt: { commandId: input.commandId, status: result.status },
            added: result.value.added, removed: result.value.removed, review: result.value.review,
            collectionRevision: result.value.version,
          })
      const status = result.status === 'rejected' ? commandStatus(result.rejection)
        : result.status === 'applied' ? 201 : 200
      return reply.header('cache-control', 'no-store').status(status).send(response)
    } catch (error) {
      return unavailable(request, reply, error, 'personal')
    }
  })
}
