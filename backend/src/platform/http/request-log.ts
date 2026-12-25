import type { FastifyInstance } from 'fastify'

function failureCode(status: number, route: string) {
  switch (status) {
    case 400: return 'invalid_request'
    case 401: return 'authentication_required'
    case 403: return 'permission_denied'
    case 404: return route === 'unmatched' ? 'route_not_found' : 'resource_not_found'
    case 409: return 'conflict'
    case 413: return 'payload_too_large'
    case 422: return 'validation_failed'
    case 503: return 'service_unavailable'
    default: return status >= 500 ? 'internal_error' : 'request_rejected'
  }
}

type Completion = Readonly<{
  schema_version: 1
  event: 'http.request.completed'
  timestamp: string
  level: 'ERROR' | 'INFO'
  outcome: 'succeeded' | 'rejected' | 'failed'
  request_id: string
  method: string
  route: string
  http_status: number
  duration_ms: number
  error_code?: string
}>
export type HttpCompletionSink = (event: Completion) => void

export function registerRequestLog(app: FastifyInstance, write?: HttpCompletionSink) {
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id)
  })
  if (!write) return
  app.addHook('onResponse', async (request, reply) => {
    // Never fall back to the raw URL, query, body, headers or exception message.
    const route = request.routeOptions.url ?? 'unmatched'
    const status = reply.statusCode
    write({
      schema_version: 1, event: 'http.request.completed', timestamp: new Date().toISOString(),
      level: status >= 500 ? 'ERROR' : 'INFO',
      outcome: status >= 500 ? 'failed' : status >= 400 ? 'rejected' : 'succeeded',
      request_id: request.id, method: request.method, route,
      http_status: status, duration_ms: Math.round(reply.elapsedTime),
      ...(status >= 400 ? { error_code: failureCode(status, route) } : {}),
    })
  })
}

export function createHttpCompletionSink(env: NodeJS.ProcessEnv): HttpCompletionSink {
  const context = {
    service: 'place',
    service_version: env.PLACE_RELEASE_REVISION ?? env.npm_package_version ?? 'unknown',
    environment: env.NODE_ENV ?? 'unknown',
  }
  return event => { process.stdout.write(JSON.stringify({ ...context, ...event }) + '\n') }
}
