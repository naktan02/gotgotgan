import type { PoolClient } from 'pg'

import type { PersonalImport } from '../../../application/personal-places/import.js'

type ReadInput = {
  memberId: string; providerKey: string; importSourceId: string; method: string | null
  items: { list: string; bookmark: string; external: string; collection: string }[]
}

export async function readPersonalImportState(client: Pick<PoolClient, 'query'>, input: ReadInput) {
  const { rows } = await client.query<{
    list: string; bookmark: string; name: string | null; note: string | null; comment: string | null
    membership: 'new' | 'existing' | 'restore'; binding: 'new' | 'matched' | 'conflict'
  }>(
    `SELECT x.list, x.bookmark, p.display_name AS name, notes.note, notes.comment,
            CASE WHEN membership.excluded_at IS NOT NULL THEN 'restore'
                 WHEN membership.personal_place_id IS NOT NULL THEN 'existing'
                 ELSE 'new' END AS membership,
            CASE WHEN bookmark.personal_place_id IS NULL THEN 'new'
                 WHEN bookmark.personal_place_id = p.id THEN 'matched'
                 ELSE 'conflict' END AS binding
     FROM jsonb_to_recordset($5::jsonb) AS x(list text, bookmark text, external text, collection uuid)
     JOIN library.collections c ON c.id = x.collection AND c.owner_membership_id = $1
     LEFT JOIN library.import_source_list_bindings b ON b.owner_membership_id = $1 AND b.provider_key = $2
       AND b.source_list_id = x.list AND b.collection_id = x.collection
       AND CASE WHEN $4::text IS NULL THEN b.import_source_id = $3 ELSE b.one_shot_method = $4 END
     LEFT JOIN library.personal_place_sources s ON s.membership_id = $1 AND s.provider_key = $2
       AND s.provider_place_id = x.external
     LEFT JOIN library.personal_places p ON p.membership_id = $1 AND p.id = s.personal_place_id
     LEFT JOIN library.collection_items membership ON membership.collection_id = c.id
       AND membership.personal_place_id = p.id
     LEFT JOIN LATERAL (SELECT i.personal_place_id FROM library.personal_import_items i
       WHERE i.binding_source_id = b.import_source_id AND i.source_list_id = x.list
         AND i.source_item_id = x.bookmark AND i.collection_id = c.id
       LIMIT 1) bookmark ON true
     LEFT JOIN LATERAL (
       SELECT max(n.body) FILTER (WHERE n.kind = 'note') AS note,
              max(n.body) FILTER (WHERE n.kind = 'comment') AS comment
       FROM library.personal_import_note_refs r
       JOIN library.personal_import_notes n USING (membership_id, personal_place_id, provider_key, kind, body_hash)
       WHERE r.membership_id = $1 AND r.personal_place_id = p.id AND r.provider_key = $2
         AND r.origin = library.import_note_key(b.import_source_id, x.list, x.bookmark)
     ) notes ON bookmark.personal_place_id = p.id`,
    [input.memberId, input.providerKey, input.importSourceId, input.method, JSON.stringify(input.items)],
  )
  return rows
}

export async function checkPersonalChoices(client: PoolClient, input: PersonalImport) {
  const { source, context, items } = input
  const reviewed = items.filter(item => item.choices)
  if (!reviewed.length) return true
  const current = await readPersonalImportState(client, {
    memberId: context.memberId, providerKey: source.providerKey, importSourceId: source.importSourceId,
    method: source.oneShotMethod ?? null, items: reviewed.map(i => ({ list: source.sourceListId,
      bookmark: i.sourceItemId, external: i.providerPlaceId, collection: input.target.collectionId })),
  })
  const byId = new Map(current.map(row => [row.bookmark, row]))
  return reviewed.every(item => {
    const prior = byId.get(item.sourceItemId)
    if (prior?.binding !== 'matched') return false
    return (['name', 'note', 'comment'] as const).every(field => {
      const action = item.choices?.[field]
      return !action || action.choice === 'ignore' || action.before === prior[field] ||
        (field === 'name' && prior.name === item.name)
    })
  })
}
