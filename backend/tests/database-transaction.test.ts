import type { Pool } from 'pg'
import { describe, expect, it } from 'vitest'

import { inTransaction } from '../src/platform/database/transaction.js'

function connection(...failures: string[]) {
  const calls: string[] = []
  const pool = {
    async connect() {
      return {
        async query(sql: string) {
          calls.push(sql)
          if (failures.includes(sql)) throw new Error(sql)
        },
        release(discard?: boolean) { calls.push(discard ? 'discard' : 'release') },
      }
    },
  } as unknown as Pool
  return { calls, pool }
}

describe('database transaction', () => {
  it('commits a normal result before releasing the connection', async () => {
    const { calls, pool } = connection()
    expect(await inTransaction(pool, async () => 'rejected')).toBe('rejected')
    expect(calls).toEqual(['BEGIN', 'COMMIT', 'release'])
  })

  it('rolls back a failed write and preserves its error even if rollback fails', async () => {
    for (const failedRollback of [false, true]) {
      const { calls, pool } = connection(...(failedRollback ? ['ROLLBACK'] : []))
      const failure = new Error('write')
      await expect(inTransaction(pool, async () => { throw failure })).rejects.toBe(failure)
      expect(calls).toEqual(['BEGIN', 'ROLLBACK', failedRollback ? 'discard' : 'release'])
    }
  })

  it('does not retry an uncertain commit', async () => {
    const { calls, pool } = connection('COMMIT')
    await expect(inTransaction(pool, async () => 1)).rejects.toThrow('COMMIT')
    expect(calls).toEqual(['BEGIN', 'COMMIT', 'ROLLBACK', 'discard'])
  })
})
