import type { FastifyReply, FastifyRequest } from 'fastify'

import { sendProductProblem } from '../../../../platform/http/product-authorization.js'
import {
  InvalidCollectionFirstInputError,
  type LibraryWriteRejection,
} from '../../domain/collection-first.js'
import { InvalidLibraryCursorError, InvalidLibraryQueryError } from '../../domain/queries.js'

export function commandStatus(rejection: LibraryWriteRejection): 404 | 409 | 422 {
  if (rejection.code === 'not-found') return 404
  if (
    rejection.code === 'version-conflict' ||
    rejection.code === 'operation-id-reused' ||
    rejection.code === 'binding-version-conflict' ||
    rejection.code === 'publication-changed'
  ) return 409
  return 422
}

export function invalid(
  request: FastifyRequest,
  reply: FastifyReply,
  message: string,
  code = 'PLACE_LIBRARY_V2_REQUEST_INVALID',
) {
  return sendProductProblem(
    request, reply, 400, code, message,
  )
}

export function unavailable(
  request: FastifyRequest,
  reply: FastifyReply,
  error: unknown,
  scope: 'collection' | 'personal' = 'collection',
) {
  if (
    error instanceof InvalidCollectionFirstInputError ||
    error instanceof InvalidLibraryCursorError || error instanceof InvalidLibraryQueryError
  ) {
    return scope === 'personal'
      ? invalid(request, reply, 'Invalid personal place request', 'PLACE_PERSONAL_PLACE_INVALID')
      : invalid(request, reply, 'Collection-first Library query is invalid')
  }
  if (scope === 'personal') {
    return sendProductProblem(request, reply, 503, 'PLACE_PERSONAL_PLACE_UNAVAILABLE', 'Personal places unavailable', true)
  }
  return sendProductProblem(
    request, reply, 503, 'PLACE_LIBRARY_V2_UNAVAILABLE',
    'Collection-first Library is temporarily unavailable', true,
  )
}
