import {
  libraryCollectionListResponseSchema, personalPlacePageSchema, personalPlaceCommandSchema,
  personalPlaceCommandResultSchema, collectionLifecycleCommandResultV2Schema,
} from '@place/contracts/library'
import { googleExportResultV1Schema } from '@place/contracts/transfers'

export class LibraryFailure extends Error {
  constructor(readonly status: number) {
    super(status === 409 ? '목록이 변경됐습니다. 다시 불러온 뒤 확인해 주세요.'
      : status === 403 ? '이 계정에는 접근 권한이 없습니다.'
      : status === 400 ? '입력한 내용을 확인해 주세요.' : '개인 장소를 불러올 수 없습니다.')
  }
}

async function request(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch('/api/library/' + path, {
    cache: 'no-store', signal, ...(body ? {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    } : {}),
  })
  if (!response.ok) throw new LibraryFailure(response.status)
  return response.json() as Promise<unknown>
}

type Page = Extract<ReturnType<typeof personalPlacePageSchema.parse>, { scope: 'list' | 'review' }>
export type Saved = Page['items'][number]
type Summary = ReturnType<typeof libraryCollectionListResponseSchema.parse>['items'][number]
export type Group = Pick<Summary, 'name' | 'visibility' | 'collectionId'> & {
  revision: string; items: Saved[]; color: string
}
const palette = ['#0dbb79','#f47894','#ff5367','#368aec','#87b840','#9064df','#e69924','#0faab3']

async function readList({ collectionId, name, visibility }: Summary, signal: AbortSignal): Promise<Group> {
  const items: Saved[] = []
  let revision: string | undefined
  let cursor: string | undefined
  do {
    const page = personalPlacePageSchema.parse(await request('personal-places/query', {
      schemaVersion: 'personal-place-query.v1', scope: 'list', collectionId, limit: 50, cursor,
    }, signal))
    if (page.scope !== 'list' || (revision && revision !== page.collectionRevision)) throw new LibraryFailure(409)
    revision = page.collectionRevision
    items.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  const color = palette[parseInt(collectionId.slice(-6), 16) % palette.length]!
  return { collectionId, name, visibility, revision, items, color }
}

export async function readLibrary(signal: AbortSignal) {
  const directory: Summary[] = []
  let cursor: string | undefined
  do {
    const params = new URLSearchParams({ limit: '50' })
    if (cursor) params.set('cursor', cursor)
    const page = libraryCollectionListResponseSchema.parse(await request('collections?' + params, undefined, signal))
    directory.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  const groups: Group[] = []
  let next = 0
  async function worker() {
    while (next < directory.length) {
      const i = next++
      groups[i] = await readList(directory[i]!, signal)
    }
  }
  await Promise.all(Array.from({ length: Math.min(directory.length, 4) }, worker))
  return groups
}

export async function createList(name: string) {
  const result = collectionLifecycleCommandResultV2Schema.parse(await request('collection-commands', {
    schemaVersion: 'collection-lifecycle-command.v2', kind: 'create', collectionId: crypto.randomUUID(),
    commandId: crypto.randomUUID(), name, description: null,
  }))
  if (result.outcome !== 'accepted') throw new LibraryFailure(409)
}

export async function change(group: Group, fields: Record<string, unknown>) {
  const command = personalPlaceCommandSchema.parse({
    ...fields, schemaVersion: 'personal-place-command.v1', commandId: crypto.randomUUID(),
    collectionId: group.collectionId, expectedCollectionRevision: group.revision,
  })
  const result = personalPlaceCommandResultSchema.parse(await request('personal-places/commands', command))
  if (result.outcome !== 'accepted') throw new LibraryFailure(409)
  return result
}

export async function googleLists(group: Group) {
  const result = googleExportResultV1Schema.parse(await request('google-exports', {
    schemaVersion: 'google-export.v1', collectionId: group.collectionId, expectedVersion: group.revision,
  }))
  if (result.collectionVersion !== group.revision || result.total !== group.items.length || result.shortlists.some(link =>
    !/^https:\/\/www\.google\.com\/maps\/@\?api=1&map_action=shortlist&place_ids=[a-zA-Z0-9_,\-]+$/.test(link.url)
  )) throw new LibraryFailure(409)
  return { batches: result.shortlists, manual: group.items.filter(item => result.needsReview.includes(item.id)) }
}
