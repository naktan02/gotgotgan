import type { Pool } from 'pg'
import { readCatalogAttributions, type CatalogAttribution } from '../../domain/catalog-attributions.js'

export type CatalogAttributionBackfillDocument = Readonly<{ placeId: string; canonicalRevision: number }>
export type CatalogAttributionBackfillUpdate = CatalogAttributionBackfillDocument & Readonly<{ attributions: readonly CatalogAttribution[] }>

/** Bounded repair of source notices without rebuilding searchable facts or consuming the change feed. */
export class PostgresCatalogAttributionBackfill {
  constructor(private readonly pool: Pool) {}

  async readPage(afterPlaceId: string | null = null): Promise<readonly CatalogAttributionBackfillDocument[]> {
    const rows = (await this.pool.query<{ place_id: string; revision: string }>(
      `SELECT place_id,canonical_profile_revision::text AS revision FROM search.place_documents
       WHERE is_visible AND attributions='[]'::jsonb AND canonical_profile_revision IS NOT NULL
         AND ($1::uuid IS NULL OR place_id>$1::uuid) ORDER BY place_id LIMIT 100`, [afterPlaceId],
    )).rows
    return rows.map(row => ({ placeId: row.place_id, canonicalRevision: Number(row.revision) }))
  }

  async write(updates: readonly CatalogAttributionBackfillUpdate[]): Promise<number> {
    if (updates.length === 0) return 0
    if (updates.length > 100) throw new Error('Catalog attribution update exceeds its page bound')
    const rows = updates.map(update => {
      if (!Number.isSafeInteger(update.canonicalRevision) || update.canonicalRevision < 1) throw new Error('Invalid canonical attribution revision')
      return { place_id: update.placeId, revision: update.canonicalRevision, attributions: readCatalogAttributions(update.attributions) }
    })
    const result = await this.pool.query(
      `UPDATE search.place_documents AS document SET attributions=repair.attributions
       FROM jsonb_to_recordset($1::jsonb) AS repair(place_id uuid,revision bigint,attributions jsonb)
       WHERE document.place_id=repair.place_id AND document.canonical_profile_revision=repair.revision
         AND document.attributions='[]'::jsonb AND repair.attributions<>document.attributions`, [JSON.stringify(rows)],
    )
    return result.rowCount ?? 0
  }
}
