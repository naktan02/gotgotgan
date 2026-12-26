import { randomUUID } from 'node:crypto'

import {
  importPlanCommandResultV4Schema, personalImportResultV1Schema, personalImportV1Schema, type PersonalImportV1,
  type PersonalReview, type ReviewChoice,
} from '@place/contracts/transfers'

export type DisplayChange = Pick<PersonalReview['changes'][number], 'field' | 'before' | 'after'> & {
  list: string; place: string
}

type Submit = (path: '/v1/transfers/personal-imports' | '/v4/transfers/import-plan-commands', input: unknown) => Promise<unknown>

type ImportSummary = {
  lists: number; added: number; existing: number; changed: number; restore: number
  duplicates: number; overwrite: number; remove: number
}

export async function submitLists(input: PersonalImportV1, send: Submit,
  confirm: (summary: ImportSummary) => Promise<boolean>,
  queued: (planId: string) => void,
  choose?: (changes: readonly DisplayChange[]) => Promise<ReviewChoice[] | undefined>,
) {
  const request = personalImportV1Schema.parse(input)
  const expected = new Map(request.lists.map(list => [list.listId, list]))
  if (expected.size !== request.lists.length) throw new Error('Duplicate source list')
  const capture = personalImportResultV1Schema.parse(await send('/v1/transfers/personal-imports', request))
  for (const list of capture.snapshots.flatMap(snapshot => snapshot.lists)) {
    const original = expected.get(list.sourceListId)
    if (!original || list.name !== original.name || list.itemCount !== original.bookmarks.length) {
      throw new Error('Member capture mismatch')
    }
    expected.delete(list.sourceListId)
  }
  if (expected.size) throw new Error('Incomplete member capture')
  async function command(body: object) {
    const commandId = randomUUID()
    const result = importPlanCommandResultV4Schema.parse(await send('/v4/transfers/import-plan-commands',
      { ...body, schemaVersion: 'import-plan-command.v4', commandId }))
    if (result.commandId !== commandId || result.outcome !== 'accepted') throw new Error('Import rejected')
    return result.plan
  }
  const drafts = []
  const summary: ImportSummary = {
    lists: 0, added: 0, existing: 0, changed: 0, restore: 0, duplicates: 0, overwrite: 0, remove: 0,
  }
  for (const snapshot of capture.snapshots) {
    const plan = await command({
      kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
      expectedSnapshotVersion: snapshot.snapshotVersion,
      mappings: snapshot.lists.map(list => ({ sourceListId: list.sourceListId,
        target: { kind: 'new', collectionId: randomUUID(), name: list.name } })),
    })
    const preview = plan.personalPreview
    if (!preview || !plan.approval.eligible || plan.snapshotId !== snapshot.snapshotId ||
      new Set(plan.mappings.map(m => m.sourceListId)).size !== snapshot.lists.length ||
      plan.mappings.length !== snapshot.lists.length || plan.mappings.some(m =>
        m.preview.unresolvedCount || m.preview.skippedCount ||
        m.itemCount !== snapshot.lists.find(l => l.sourceListId === m.sourceListId)?.itemCount)) {
      throw new Error('Member import needs review')
    }
    drafts.push({ plan, preview })
    summary.lists += plan.mappings.length
    summary.added += preview.newCount
    summary.existing += preview.existingCount
    summary.changed += preview.changedCount
    summary.restore += preview.restoreCount
    summary.duplicates += preview.duplicateCount
  }
  // Resolve all conflicts before submitting any of the plan approvals.
  const pending: DisplayChange[] = []
  for (const { plan: draft } of drafts) {
    if (!draft.review) continue
    const sources = new Map(draft.mappings.map(m => [m.sourceListId, {
      name: m.observedName, items: new Map(m.preview.items.map(i => [i.sourceItemId, i.observedName])),
    }]))
    for (const { sourceListId, sourceItemId, ...change } of draft.review.changes) {
      const list = sources.get(sourceListId)
      const place = list?.items.get(sourceItemId)
      if (!list || !place) throw new Error('Review item unavailable')
      pending.push({ list: list.name, place, ...change })
    }
  }
  if (pending.length && !choose) throw new Error('Member import needs review')
  const choices = pending.length ? await choose!(pending) : []
  if (!choices) return
  if (choices.length !== pending.length) throw new Error('Incomplete decisions')
  for (const [index, change] of pending.entries()) {
    if (choices[index] !== 'overwrite') continue
    summary.overwrite++
    if (change.after === null) summary.remove++
  }
  if (!await confirm(summary)) return
  let offset = 0
  for (const { plan: draft, preview } of drafts) {
    const end = offset + (draft.review?.changes.length ?? 0)
    const plan = await command({ kind: 'approve', planId: draft.planId, expectedPlanRevision: draft.planRevision,
      expectedPersonalPreviewVersion: preview.version,
      ...(draft.review ? { review: { version: draft.review.version, choices: choices.slice(offset, end) } } : {}),
    })
    offset = end
    queued(plan.planId)
  }
}
