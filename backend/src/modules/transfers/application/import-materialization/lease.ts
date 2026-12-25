export type ClaimedImportOperation = Readonly<{
  id: string
  owner_membership_id: string
  resource_id: string
  attempt_count: number
  lease_generation: string
  created_at: Date
}>

export type ImportMaterializationResult =
  | 'idle'
  | 'completed'
  | 'blocked'
  | 'cancelled'
  | 'retry-scheduled'
  | 'lease-lost'

export class ImportMaterializationLeaseLostError extends Error {
  override readonly name = 'ImportMaterializationLeaseLostError'
}

export type ClaimResult =
  | Readonly<{ kind: 'claimed'; operation: ClaimedImportOperation }>
  | Readonly<{ kind: 'cancelled' }>

export interface ImportLease {
  claim(): Promise<ClaimResult | undefined>
  state(operation: ClaimedImportOperation): Promise<'active' | 'cancel-requested' | 'lost'>
  acknowledgeCancel(operation: ClaimedImportOperation): Promise<'cancelled'>
  withHeartbeat<T>(operation: ClaimedImportOperation, run: () => Promise<T>): Promise<T>
  recordFailure(operation: ClaimedImportOperation, error: unknown, retryable: boolean): Promise<void>
}
