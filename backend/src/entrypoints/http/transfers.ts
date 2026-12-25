import type { Pool } from 'pg'

import { EncryptedFileCaptureArtifactStore } from '../../modules/ingestion/index.js'
import { PostgresCollectionTransferReader } from '../../modules/library/index.js'
import {
  PostgresConnectorCaptures,
  PostgresOutboundExecutions,
  PostgresProviderTransfers,
  PostgresTransferOperations,
  PostgresWebImportAcquisitions,
  WebImportAcquisitions,
} from '../../modules/transfers/index.js'
import type { ProductAuthorizer } from '../../platform/http/product-authorization.js'
import type { HttpApplicationOptions } from './app.js'
import type { ProductionHttpConfig } from './config.js'

type Dependencies = Readonly<{
  pool: Pool
  productAuthorizer: ProductAuthorizer
  now: () => Date
  config: Pick<ProductionHttpConfig, 'importAcquisitions'>
}>

type TransferHttp = Required<Pick<HttpApplicationOptions,
  'transfers' | 'importAcquisitions' | 'transferOperations' | 'connectorTransfers' | 'outboundExecution'
>>

export function createTransferHttp({ pool, productAuthorizer, now, config }: Dependencies): TransferHttp {
  const providerTransfers = new PostgresProviderTransfers({
    pool,
    collections: new PostgresCollectionTransferReader(pool),
    // Provider-specific transfer adapters are configured independently. An empty map keeps
    // production capability responses truthful until an approved integration is composed.
    enabledConnectionAuthMethods: {},
    sources: [],
    targets: [],
    now,
  })
  const importAcquisitions = config.importAcquisitions === undefined
    ? undefined
    : new WebImportAcquisitions({
        store: new PostgresWebImportAcquisitions(pool, now),
        artifacts: new EncryptedFileCaptureArtifactStore({
          ...config.importAcquisitions.artifacts,
          now,
        }),
        artifactRetentionMilliseconds:
          config.importAcquisitions.artifactRetentionMilliseconds,
        remoteBrowserEnabled: config.importAcquisitions.remoteBrowserEnabled,
        now,
      })
  const transferOperations = new PostgresTransferOperations(pool, now)
  const connectorTransfers = new PostgresConnectorCaptures(pool, {
    grantTtlMilliseconds: 5 * 60 * 1_000,
    maximumChunkBytes: 4 * 1_024 * 1_024,
    now,
  })
  const outboundExecution = new PostgresOutboundExecutions(pool, transferOperations, {
    grantTtlMilliseconds: 5 * 60 * 1_000,
    receiptTtlMilliseconds: 60 * 60 * 1_000,
    reconciliationTtlMilliseconds: 24 * 60 * 60 * 1_000,
    maximumBytes: 128 * 1_024 * 1_024,
    maximumBatches: 1_000,
    now,
  })
  return {
    transfers: {
      authorizer: productAuthorizer,
      transfers: providerTransfers,
    },
    importAcquisitions: {
      authorizer: productAuthorizer,
      ...(importAcquisitions === undefined ? {} : { acquisitions: importAcquisitions }),
      remoteBrowserEnabled: config.importAcquisitions?.remoteBrowserEnabled ?? false,
    },
    transferOperations: {
      authorizer: productAuthorizer,
      operations: transferOperations,
    },
    connectorTransfers: {
      authorizer: productAuthorizer,
      receiver: connectorTransfers,
      maximumCaptureRequestBytes: 4 * 1_024 * 1_024 + 65_536,
    },
    outboundExecution: {
      authorizer: productAuthorizer,
      control: outboundExecution,
    },
  }
}
