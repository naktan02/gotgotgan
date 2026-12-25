import { personalImportV1Schema } from '@place/contracts/transfers'
import type { FastifyInstance } from 'fastify'

import { requireProductMember, sendProductProblem, type ProductAuthorizer } from '../../../../platform/http/product-authorization.js'
import { InvalidPersonalImport, personalBatch } from '../../application/personal-import.js'
import type { SavePersonalBatch } from '../../application/personal-import.js'

export function registerPersonalImports(application: FastifyInstance, dependencies: {
  authorizer: ProductAuthorizer
  transfers: { savePersonalBatch?: SavePersonalBatch }
}) {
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
