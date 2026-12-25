import type { PoolClient } from 'pg'

import type { PersonalImport } from '../../../application/personal-places/import.js'

// Keep the member's own note separate. Multiple source bookmarks can share a single body.
export async function applyImportedContent(client: PoolClient, input: PersonalImport, bindingId: string) {
  const { items, source, context } = input
  const names = items.filter(item => item.choices?.name?.choice === 'overwrite')
  if (names.length) {
    await client.query(
      `UPDATE library.personal_places p SET display_name = x.name
       FROM unnest($3::text[], $4::text[]) AS x(external_id, name)
       JOIN library.personal_place_sources s ON s.membership_id = $1 AND s.provider_key = $2
         AND s.provider_place_id = x.external_id
       WHERE p.membership_id = $1 AND p.id = s.personal_place_id AND p.display_name IS DISTINCT FROM x.name`,
      [context.memberId, source.providerKey, names.map(i => i.providerPlaceId),
        names.map(i => Array.from(i.name.trim()).slice(0, 200).join(''))],
    )
  }
  const entries = items.flatMap(item => (['note', 'comment'] as const).flatMap(kind => {
    const action = item.choices?.[kind]
    if (action?.choice === 'ignore') return []
    const body = item.privateNotes?.[kind] ?? null
    if (body === null && !action) return []
    return [{ external_id: item.providerPlaceId, bookmark: item.sourceItemId, kind, body, prior: action?.before ?? null }]
  }))
  const changed = names.length > 0 || entries.some(e => e.prior !== null)
  if (!entries.length) return changed
  const values = [context.memberId, source.providerKey, JSON.stringify(entries), bindingId, source.sourceListId]
  // Insert missing bodies and point each bookmark at its selected value in the same statement.
  await client.query(
    `WITH incoming AS MATERIALIZED (
       SELECT s.personal_place_id AS id, x.kind, x.body, sha256(convert_to(x.body, 'UTF8')) AS hash,
              library.import_note_key($4, $5, x.bookmark) AS origin
       FROM jsonb_to_recordset($3::jsonb) AS x(external_id text, bookmark text, kind text, body text)
       JOIN library.personal_place_sources s ON s.membership_id = $1 AND s.provider_key = $2
         AND s.provider_place_id = x.external_id
     ), bodies AS (
       INSERT INTO library.personal_import_notes
         (membership_id, personal_place_id, provider_key, kind, body, body_hash, recorded_at)
       SELECT $1, id, $2, kind, body, hash, $6 FROM incoming WHERE body IS NOT NULL
       ON CONFLICT DO NOTHING
     ), cleared AS (
       DELETE FROM library.personal_import_note_refs r USING incoming x
       WHERE x.body IS NULL AND r.membership_id = $1 AND r.personal_place_id = x.id AND r.provider_key = $2
         AND r.origin = x.origin AND r.kind = x.kind
     )
     INSERT INTO library.personal_import_note_refs AS r
       (membership_id, personal_place_id, provider_key, origin, kind, body_hash)
     SELECT $1, id, $2, origin, kind, hash FROM incoming WHERE body IS NOT NULL
     ON CONFLICT (membership_id, personal_place_id, provider_key, origin, kind)
       DO UPDATE SET body_hash = excluded.body_hash WHERE r.body_hash <> excluded.body_hash`,
    [...values, context.occurredAt],
  )
  if (entries.some(e => e.prior !== null)) {
    await client.query(
      `DELETE FROM library.personal_import_notes n
       USING jsonb_to_recordset($3::jsonb) AS x(external_id text, kind text, prior text)
       JOIN library.personal_place_sources s ON s.membership_id = $1 AND s.provider_key = $2
         AND s.provider_place_id = x.external_id
       WHERE n.membership_id = $1 AND n.provider_key = $2 AND n.personal_place_id = s.personal_place_id
         AND n.kind = x.kind AND n.body_hash = sha256(convert_to(x.prior, 'UTF8'))
         AND NOT EXISTS (SELECT 1 FROM library.personal_import_note_refs r
           WHERE r.membership_id = $1 AND r.provider_key = $2 AND r.personal_place_id = n.personal_place_id
             AND r.kind = n.kind AND r.body_hash = n.body_hash)`,
      values.slice(0, 3),
    )
  }
  return changed || items.some(i => i.choices?.note?.choice === 'overwrite' || i.choices?.comment?.choice === 'overwrite')
}
