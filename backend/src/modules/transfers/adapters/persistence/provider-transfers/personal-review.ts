import type { PoolClient } from 'pg'

import { transferFingerprint } from '../../../application/identity.js'
import { savesPersonalPlaces } from '../../../application/import-materialization/destination.js'
import type { ImportPlanV4, ImportPlanCommandRequestV4 } from '../../../domain/model.js'
import type { PersonalImportState, ProviderTransferContext } from './provider-transfer-context.js'

type Item = {
  source_list_id: string; source_item_id: string; provider_place_id: string | null
  observed_name: string; preview_status: string; private_notes: Record<string, string> | null
}
const key = (list: string, bookmark: string) => JSON.stringify([list, bookmark])
type Approve = Extract<ImportPlanCommandRequestV4, { kind: 'approve' }>

type Preview = NonNullable<ImportPlanV4['personalPreview']>
type PreviewItem = Preview['items'][number]
type Changes = NonNullable<ImportPlanV4['review']>['changes']
type DraftPreview = Pick<ImportPlanV4, 'personalPreview' | 'review'>

export async function projectPersonalPreview(
  client: Pick<PoolClient, 'query'>, context: ProviderTransferContext,
  memberId: string, plan: ImportPlanV4, rows: Item[],
): Promise<DraftPreview> {
  if (plan.state !== 'draft' || !savesPersonalPlaces(plan.providerKey)) return {}
  const targets = new Map(plan.mappings.map(m => [m.sourceListId, m.target]))
  const items = rows.flatMap(row => {
    if (!row.provider_place_id || row.preview_status === 'skipped' || row.preview_status === 'unresolved') return []
    const target = targets.get(row.source_list_id)!
    return [{ list: row.source_list_id, bookmark: row.source_item_id, collection: target.collectionId,
      external: row.provider_place_id, existingTarget: target.kind === 'existing', row }]
  })
  const existing = items.filter(item => item.existingTarget)
    .map(({ list, bookmark, collection, external }) => ({ list, bookmark, collection, external }))
  const previous = new Map<string, PersonalImportState>()
  if (existing.length) {
    const read = context.collections.readPersonalImportState
    if (!read) throw new Error('Member review unavailable')
    const saved = await read(client, {
      memberId, providerKey: plan.providerKey, importSourceId: plan.source.importSourceId,
      method: plan.source.kind === 'one-shot' ? plan.source.acquisitionMethod : null, items: existing,
    })
    for (const item of saved) previous.set(key(item.list, item.bookmark), item)
  }
  const representatives = new Map<string, PreviewItem>()
  const changes: Changes = []
  const previewItems: PreviewItem[] = []
  for (const { list: sourceListId, bookmark: sourceItemId, collection, external, existingTarget, row } of items) {
    const saved = previous.get(key(sourceListId, sourceItemId))
    const previewItem: PreviewItem = { sourceListId, sourceItemId, status: saved?.membership ?? 'new' }
    previewItems.push(previewItem)
    if (saved?.binding === 'conflict' || (existingTarget && !saved)) {
      previewItem.status = 'conflict'
      continue
    }
    const priorCount = changes.length
    if (saved?.binding === 'matched') {
      for (const field of ['name', 'note', 'comment'] as const) {
        const before = saved[field]
        const after = field === 'name' ? Array.from(row.observed_name.trim()).slice(0, 200).join('')
          : row.private_notes?.[field] ?? null
        if (before !== after) changes.push({ sourceListId, sourceItemId, field, before, after })
      }
    }
    const destination = key(collection, external)
    const representative = representatives.get(destination) ?? previewItem
    representatives.set(destination, representative)
    if (representative.status === 'existing' && changes.length > priorCount) {
      representative.status = 'changed'
    }
    if (representative !== previewItem) previewItem.status = 'duplicate'
  }
  const counts = { new: 0, existing: 0, changed: 0, restore: 0, duplicate: 0, conflict: 0 }
  for (const item of previewItems) counts[item.status]++
  const revision = [memberId, plan.planId, plan.planRevision, plan.snapshotVersion]
  return {
    personalPreview: {
      version: transferFingerprint([...revision, previewItems, changes]),
      newCount: counts.new, existingCount: counts.existing, changedCount: counts.changed,
      restoreCount: counts.restore, duplicateCount: counts.duplicate, conflictCount: counts.conflict,
      items: previewItems,
    },
    ...(changes.length ? { review: { version: transferFingerprint([...revision, changes]), changes } } : {}),
  }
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
