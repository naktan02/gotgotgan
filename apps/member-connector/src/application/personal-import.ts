import { randomUUID } from 'node:crypto'

import {
  importPlanCommandResultV4Schema, personalImportResultV1Schema, personalImportV1Schema, type PersonalImportV1,
} from '@place/contracts/transfers'

type Submit = (path: '/v1/transfers/personal-imports' | '/v4/transfers/import-plan-commands', input: unknown) => Promise<unknown>

export async function submitLists(input: PersonalImportV1, send: Submit,
  confirm: (summary: { lists: number; items: number; existing: number }) => Promise<boolean>,
  queued: (planId: string) => void,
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
  if (!(await confirm({ lists: lists.length, items: lists.reduce((s, l) => s + l.itemCount, 0),
    existing: lists.filter(l => l.target.kind === 'existing').length }))) return
  for (const draft of drafts) {
    const plan = await command({ kind: 'approve', planId: draft.planId, expectedPlanRevision: draft.planRevision })
    queued(plan.planId)
  }
}
