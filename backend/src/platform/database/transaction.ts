import type { Pool, PoolClient } from 'pg'

export async function inTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  let discard = true
  try {
    await client.query('BEGIN')
    discard = false
    const result = await work(client)
    discard = true
    await client.query('COMMIT')
    discard = false
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // Never return an open transaction to the pool or mask the original error.
      discard = true
    }
    throw error
  } finally {
    client.release(discard)
  }
}
