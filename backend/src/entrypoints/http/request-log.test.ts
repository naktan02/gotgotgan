import { expect, test } from 'vitest'

import { buildHttpApplication } from './app.js'

test('completion records use server IDs, selected templates and no client text', async () => {
  const events: unknown[] = []
  const app = buildHttpApplication({ onRequestCompleted: event => events.push(event) })
  app.get('/sample/:id', async (request, reply) => {
    const status = Number((request.params as { id: string }).id)
    if (status === 500) throw new Error('private-value')
    return reply.code(status).send({ value: 'private-value' })
  })
  try {
    const statuses = [200, 401, 403, 404, 409, 422, 500, 503, 404]
    for (const [index, status] of statuses.entries()) {
      const missing = index === statuses.length - 1
      const route = missing ? '/private-value' : '/sample/' + status
      const response = await app.inject({
        method: 'GET', url: route + '?q=private-value',
        headers: { authorization: 'private-value', 'request-id': 'private-value', 'x-request-id': 'private-value' },
      })
      expect(response.statusCode).toBe(status)
      expect(response.headers['x-request-id']).toBeTruthy()
      expect(events.at(-1)).toMatchObject({
        event: 'http.request.completed', http_status: status, duration_ms: expect.any(Number),
        request_id: response.headers['x-request-id'], route: missing ? 'unmatched' : '/sample/:id',
        outcome: status >= 500 ? 'failed' : status >= 400 ? 'rejected' : 'succeeded',
        ...(status === 404 ? { error_code: missing ? 'route_not_found' : 'resource_not_found' } : {}),
      })
    }
    expect(events).toHaveLength(statuses.length)
    expect(JSON.stringify(events)).not.toContain('private-value')
  } finally {
    await app.close()
  }
})
