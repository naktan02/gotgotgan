import { personalImportV1Schema, googleExportResultV1Schema, googleExportV1Schema } from '@place/contracts/transfers'
import type { FastifyInstance } from 'fastify'

import { requireProductMember, sendProductProblem, type ProductAuthorizer } from '../../../../platform/http/product-authorization.js'
import { InvalidPersonalImport, personalBatch, type SavePersonalBatch } from '../../application/personal-import.js'
import { googleExport } from '../../application/google-maps.js'
import type { CollectionTransferReader } from '../../domain/model.js'

export type MemberTransfers = Pick<CollectionTransferReader, 'readPersonal'> & { savePersonalBatch?: SavePersonalBatch }

export function registerPersonalImports(application: FastifyInstance, dependencies: {
  authorizer: ProductAuthorizer
  transfers: MemberTransfers
}) {
  application.post('/v1/transfers/google-exports', async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const memberId = await requireProductMember(request, reply, dependencies.authorizer, 'library.read')
    if (!memberId) return
    const parsed = googleExportV1Schema.safeParse(request.body)
    if (!parsed.success) return sendProductProblem(request, reply, 400, 'PLACE_GOOGLE_EXPORT_INVALID', 'Invalid collection')
    const { collectionId, expectedVersion, includeNames, includeLocations } = parsed.data
    try {
      const read = dependencies.transfers.readPersonal
      if (!read) throw new Error('Member export unavailable')
      const list = await read({ memberId, collectionId, includeLocations })
      if (!list) return sendProductProblem(request, reply, 404, 'PLACE_GOOGLE_EXPORT_NOT_FOUND', 'Collection not found')
      if (expectedVersion !== undefined && list.version !== expectedVersion) {
        return sendProductProblem(request, reply, 409, 'PLACE_GOOGLE_EXPORT_CHANGED', 'Collection changed')
      }
      return reply.send(googleExportResultV1Schema.parse({
        ...googleExport(list.items, includeNames), collectionVersion: list.version,
      }))
    } catch {
      return sendProductProblem(request, reply, 503, 'PLACE_GOOGLE_EXPORT_UNAVAILABLE', 'Export unavailable', true)
    }
  })

  application.post('/v1/transfers/personal-imports', { bodyLimit: 32 * 1024 * 1024 }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const memberId = await requireProductMember(request, reply, dependencies.authorizer, 'imports.write')
    if (!memberId) return
    const input = personalImportV1Schema.safeParse(request.body)
    if (!input.success) {
      return sendProductProblem(request, reply, 400, 'PLACE_PERSONAL_IMPORT_INVALID', 'Invalid member capture')
    }
    try {
      const save = dependencies.transfers.savePersonalBatch
      if (!save) throw new Error('Personal import unavailable')
      const result = await save(memberId, personalBatch(input.data))
      if (result === 'conflict') {
        return sendProductProblem(request, reply, 409, 'PLACE_PERSONAL_IMPORT_CONFLICT', 'Command ID reused')
      }
      return reply.status(result.status === 'applied' ? 201 : 200).send(result)
    } catch (error) {
      if (error instanceof InvalidPersonalImport) {
        return sendProductProblem(request, reply, 400, 'PLACE_PERSONAL_IMPORT_INCOMPLETE', 'Invalid list or item')
      }
      return sendProductProblem(request, reply, 503, 'PLACE_PERSONAL_IMPORT_UNAVAILABLE', 'Capture unavailable', true)
    }
  })
}
