import { Pool } from 'pg'

import type { WorkerDatabaseConfig } from './config.js'

export function createWorkerPool(config: WorkerDatabaseConfig) {
  return new Pool({
    connectionString: config.connectionString,
    max: config.maxConnections,
    idleTimeoutMillis: config.idleTimeoutMilliseconds,
    connectionTimeoutMillis: config.connectionTimeoutMilliseconds,
    allowExitOnIdle: false,
  })
}

export async function openWorkerResources<T extends object>(
  config: WorkerDatabaseConfig,
  create: (pool: Pool) => T,
) {
  const pool = createWorkerPool(config)
  try {
    await pool.query('SELECT 1')
    return { ...create(pool), close: () => pool.end() }
  } catch (error) {
    await pool.end().catch(() => undefined)
    throw error
  }
}
