import type { Pool } from 'pg'

import { ImportMaterializationWorker } from '../../../application/import-materialization-worker.js'
import { MaterializeCollections } from '../../../application/import-materialization/materialize-collections.js'
import { SourcePlaceResolution } from '../../../application/import-materialization/source-place-resolution.js'
import type { VerifiedSourcePlaceMaterializerPort } from '../../../application/import-materialization/verified-source-place-materializer.js'
import type { ImportedCollectionMaterializerPort } from '../../../domain/model.js'
import { PostgresImportLease, type ImportLeaseOptions } from './postgres-import-lease.js'
import { PostgresImportMaterializer } from './postgres-import-materializer.js'
import { PostgresSourcePlaceResolution } from './postgres-source-place-resolution.js'

export class PostgresImportMaterializationWorker extends ImportMaterializationWorker {
  constructor(
    pool: Pool,
    materializer: ImportedCollectionMaterializerPort,
    placeMaterializer: VerifiedSourcePlaceMaterializerPort,
    options: ImportLeaseOptions,
  ) {
    const lease = new PostgresImportLease(pool, options)
    const places = new SourcePlaceResolution(
      new PostgresSourcePlaceResolution(pool, lease), placeMaterializer, lease,
    )
    super(lease, new MaterializeCollections(
      new PostgresImportMaterializer(pool, lease), materializer, places, lease,
    ))
  }
}
