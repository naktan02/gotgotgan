import { SourcePlaceMaterializationError } from './import-materialization/verified-source-place-materializer.js'
import {
  ImportMaterializationLeaseLostError,
  type ClaimedImportOperation,
  type ImportMaterializationResult,
  type ImportLease,
} from './import-materialization/lease.js'

export class ImportMaterializationWorker {
  constructor(
    private readonly lease: ImportLease,
    private readonly materializer: {
      run(operation: ClaimedImportOperation): Promise<'completed' | 'blocked' | 'cancelled'>
    },
  ) {}

  async runOnce(): Promise<ImportMaterializationResult> {
    const claim = await this.lease.claim()
    if (claim === undefined) return 'idle'
    if (claim.kind === 'cancelled') return 'cancelled'
    const operation = claim.operation
    try {
      return await this.materializer.run(operation)
    } catch (error) {
      if (error instanceof ImportMaterializationLeaseLostError) return 'lease-lost'
      const retryable = error instanceof SourcePlaceMaterializationError
        ? error.retryable
        : !(error instanceof Error && error.message === 'import-invariant-violated')
      await this.lease.recordFailure(operation, error, retryable)
      return retryable ? 'retry-scheduled' : 'blocked'
    }
  }
}
