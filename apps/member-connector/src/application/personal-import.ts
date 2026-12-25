import { randomUUID } from 'node:crypto'

import {
  importPlanCommandResultV4Schema, personalImportResultV1Schema, personalImportV1Schema, type PersonalImportV1,
  type PersonalReview, type ReviewChoice,
} from '@place/contracts/transfers'

export type DisplayChange = Pick<PersonalReview['changes'][number], 'field' | 'before' | 'after'> & {
  list: string; place: string
}

type Submit = (path: '/v1/transfers/personal-imports' | '/v4/transfers/import-plan-commands', input: unknown) => Promise<unknown>

export async function submitLists(input: PersonalImportV1, send: Submit,
  confirm: (summary: { lists: number; items: number; existing: number; overwrite: number; remove: number }) => Promise<boolean>,
  queued: (planId: string) => void,
  choose?: (changes: readonly DisplayChange[]) => Promise<ReviewChoice[] | undefined>,
) {
  const capture = personalImportResultV1Schema.parse(await send('/v1/transfers/personal-imports',
    personalImportV1Schema.parse(input)))
  async function command(body: object) {
    const commandId = randomUUID()
    const result = importPlanCommandResultV4Schema.parse(await send('/v4/transfers/import-plan-commands',
      { ...body, schemaVersion: 'import-plan-command.v4', commandId }))
    if (result.commandId !== commandId || result.outcome !== 'accepted') throw new Error('Import rejected')
    return result.plan
  }
  const drafts = []
  for (const snapshot of capture.snapshots) {
    const plan = await command({
      kind: 'create', planId: randomUUID(), snapshotId: snapshot.snapshotId,
      expectedSnapshotVersion: snapshot.snapshotVersion,
      mappings: snapshot.lists.map(list => ({ sourceListId: list.sourceListId,
        target: { kind: 'new', collectionId: randomUUID(), name: list.name } })),
    })
    if (!plan.approval.eligible || plan.snapshotId !== snapshot.snapshotId ||
      plan.mappings.length !== snapshot.lists.length || plan.mappings.some(m =>
        m.preview.unresolvedCount || m.preview.skippedCount ||
        m.itemCount !== snapshot.lists.find(l => l.sourceListId === m.sourceListId)?.itemCount)) {
      throw new Error('Member import needs review')
    }
    drafts.push(plan)
  }
  const lists = drafts.flatMap(draft => draft.mappings)
  // Resolve all conflicts before submitting any of the plan approvals.
  const pending: DisplayChange[] = []
  for (const draft of drafts) {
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
  const overwrite = pending.filter((_, index) => choices[index] === 'overwrite')
  if (!(await confirm({ lists: lists.length, items: lists.reduce((s, l) => s + l.itemCount, 0),
    existing: lists.filter(l => l.target.kind === 'existing').length,
    overwrite: overwrite.length, remove: overwrite.filter(c => c.after === null).length }))) return
  let offset = 0
  for (const draft of drafts) {
    const end = offset + (draft.review?.changes.length ?? 0)
    const plan = await command({ kind: 'approve', planId: draft.planId, expectedPlanRevision: draft.planRevision,
      ...(draft.review ? { review: { version: draft.review.version, choices: choices.slice(offset, end) } } : {}),
    })
    offset = end
    queued(plan.planId)
  }
}
