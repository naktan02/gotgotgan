import type { PoolClient } from 'pg'

import { transferFingerprint } from '../../../application/identity.js'
import type { ImportPlanV4, ImportPlanCommandRequestV4 } from '../../../domain/model.js'
import type { ProviderTransferContext } from './provider-transfer-context.js'

type Item = {
  source_list_id: string; source_item_id: string; provider_place_id: string | null
  observed_name: string; preview_status: string; private_notes: Record<string, string> | null
}
const key = (list: string, bookmark: string) => JSON.stringify([list, bookmark])
type Approve = Extract<ImportPlanCommandRequestV4, { kind: 'approve' }>

export async function personalReview(
  client: Pick<PoolClient, 'query'>, context: ProviderTransferContext,
  memberId: string, plan: ImportPlanV4, rows: Item[],
): Promise<ImportPlanV4['review']> {
  if (plan.state !== 'draft' || !['naver', 'google'].includes(plan.providerKey)) return
  const targets = new Map(plan.mappings.flatMap(m => m.target.kind === 'existing'
    ? [[m.sourceListId, m.target.collectionId] as const] : []))
  const items = rows.flatMap(row => {
    const collection = targets.get(row.source_list_id)
    if (!collection || !row.provider_place_id || row.preview_status === 'skipped') return []
    return [{ list: row.source_list_id, bookmark: row.source_item_id, collection, external: row.provider_place_id }]
  })
  if (!items.length) return
  const read = context.collections.readImportedContent
  if (!read) throw new Error('Member review unavailable')
  const previous = await read(client, {
    memberId, providerKey: plan.providerKey, importSourceId: plan.source.importSourceId,
    method: plan.source.kind === 'one-shot' ? plan.source.acquisitionMethod : null, items,
  })
  const prior = new Map(previous.map(row => [key(row.list, row.bookmark), row]))
  const changes: NonNullable<ImportPlanV4['review']>['changes'] = []
  for (const row of rows) {
    const { source_list_id: sourceListId, source_item_id: sourceItemId } = row
    const saved = prior.get(key(sourceListId, sourceItemId))
    if (!saved) continue
    for (const field of ['name', 'note', 'comment'] as const) {
      const before = saved[field]
      const after = field === 'name' ? Array.from(row.observed_name.trim()).slice(0, 200).join('')
        : row.private_notes?.[field] ?? null
      if (before !== after) changes.push({ sourceListId, sourceItemId, field, before, after })
    }
  }
  if (!changes.length) return
  const version = transferFingerprint([memberId, plan.planId, plan.planRevision, plan.snapshotVersion, changes])
  return { version, changes }
}

// Decisions refer only to a server-computed ordered diff. Never accept replacement text from the client.
export async function acceptReview(client: PoolClient, plan: ImportPlanV4, decision: Approve['review']) {
  const review = plan.review
  if (!review) return decision ? 'revision-conflict' : undefined
  if (!decision) return 'not-approvable'
  if (decision.version !== review.version) return 'revision-conflict'
  if (decision.choices.length !== review.changes.length) return 'invalid-selection'
  const updates = new Map<string, { list: string; bookmark: string; fields: Record<string, unknown> }>()
  const places = new Map(plan.mappings.flatMap(mapping => mapping.preview.items.map(row =>
    [key(mapping.sourceListId, row.sourceItemId), row.providerPlaceId] as const)))
  const names = new Map<string, string | null>()
  for (const [index, change] of review.changes.entries()) {
    const { sourceListId: list, sourceItemId: bookmark, field, before, after } = change
    const id = key(list, bookmark)
    const choice = decision.choices[index]!
    if (field === 'name') {
      const ref = places.get(id)!
      const chosen = choice === 'overwrite' ? after : before
      if (names.has(ref) && names.get(ref) !== chosen) return 'invalid-selection'
      names.set(ref, chosen)
    }
    const entry = updates.get(id) ?? { list, bookmark, fields: {} as Record<string, unknown> }
    entry.fields[field] = { before, choice }
    updates.set(id, entry)
  }
  const result = await client.query(
    `UPDATE transfers.import_plan_items i SET personal_choices = x.fields
     FROM jsonb_to_recordset($2::jsonb) AS x(list text, bookmark text, fields jsonb)
     WHERE i.plan_id = $1 AND i.source_list_id = x.list AND i.source_item_id = x.bookmark`,
    [plan.planId, JSON.stringify([...updates.values()])],
  )
  if (result.rowCount !== updates.size) throw new Error('Incomplete personal decisions')
  return undefined
}
