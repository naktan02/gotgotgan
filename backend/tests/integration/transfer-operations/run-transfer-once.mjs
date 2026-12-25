import { runTransferMaterialization } from '../../../dist/entrypoints/transfer-materialization-runtime.js'

export async function runTransferOnce(runtimeUrl) {
  return (await runTransferMaterialization({
    database: { connectionString: runtimeUrl, maxConnections: 2, idleTimeoutMilliseconds: 30000,
      connectionTimeoutMilliseconds: 5000 },
    workerId: 'test-naver-import', sweepLimit: 10, leaseMilliseconds: 30000, maximumBackoffMilliseconds: 60000,
  }, { continuous: false, signal: new AbortController().signal })).lastResult
}
