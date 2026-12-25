import type { Pool, PoolClient } from 'pg'
import { publicCatalogAttributions, type PublicCatalogFactSource } from '../../domain/public-catalog-attributions.js'

export class PostgresPublicCatalogAttributions {
  constructor(private readonly pool: Pool) {}

  async read(sources: readonly PublicCatalogFactSource[], database: Pick<Pool | PoolClient, 'query'> = this.pool) {
    // A valid profile may select 7 scalar, 64 taxonomy and 64 area assertions.
    if (sources.length > 135) throw new Error('Public attribution source read exceeds its bound')
    return (await this.readBatch([sources], database))[0]!
  }

  async readBatch(groups: readonly (readonly PublicCatalogFactSource[])[], database: Pick<Pool | PoolClient, 'query'> = this.pool) {
    // 100 profiles × (7 scalar + 64 taxonomy + 64 area selections) fit below 16,384 source IDs.
    if (groups.length > 100) throw new Error('Public attribution page exceeds its bound')
    const ids = [...new Set(groups.flatMap(sources => sources.map(source => source.sourceObservationId)))]
    if (ids.length === 0) return groups.map(() => [])
    if (ids.length > 16_384) throw new Error('Public attribution source read exceeds its bound')
    const rows = (await database.query<{
      id: string; source_key: string; rights_profile_key: string | null
      source_datasets: unknown; source_license_ids: unknown; acquisition_kind: unknown
    }>(`SELECT id,provider_key AS source_key,facts->'rights'->>'profileKey' AS rights_profile_key,
         facts->'attributes'->>'sourceDatasets' AS source_datasets,
         facts->'attributes'->>'sourceLicenseIds' AS source_license_ids,
         facts->'collection'->>'acquisitionKind' AS acquisition_kind
       FROM ingestion.source_observations WHERE id=ANY($1::uuid[])`, [ids])).rows
    if (rows.length !== ids.length) throw new Error('Public attribution source is unavailable')
    const observations = new Map(rows.map(row => [row.id, row]))
    return groups.map(sources => {
      const attributions = sources.flatMap(source => {
        const row = observations.get(source.sourceObservationId)!
        return publicCatalogAttributions({ sourceKey: row.source_key, rightsProfileKey: row.rights_profile_key ?? '',
          expectedRightsProfileKey: source.rightsProfileKey, sourceDatasets: row.source_datasets, sourceLicenseIds: row.source_license_ids, acquisitionKind: row.acquisition_kind })
      })
      const unique = [...new Map(attributions.map(attribution => [JSON.stringify(attribution), attribution])).values()]
      if (unique.length > 10) throw new Error('Public attribution selection exceeds its bound')
      return unique
    })
  }
}
