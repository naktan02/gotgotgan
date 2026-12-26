import { createInterface } from 'node:readline/promises'
import { memberApi } from '../../adapters/place/personal-import.js'
import { submitLists } from '../../application/personal-import.js'
import { reviewChanges } from './review.js'
import { outsideRepository } from './config.js'
import { personalSources } from './personal-sources.js'

export async function importPersonal(repositoryRoot: string, signal: AbortSignal, source: keyof typeof personalSources, args: string[]) {
  const origin = process.env.PLACE_MEMBER_API_ORIGIN ?? ''
  const send = await memberApi(origin, outsideRepository(process.env.PLACE_MEMBER_ACCESS_TOKEN_FILE ?? '', repositoryRoot), signal)
  const { input, skippedNonMapLinks } = await personalSources[source](args, signal, repositoryRoot)
  signal.throwIfAborted()
  if (skippedNonMapLinks) process.stdout.write(`Google 지도 링크로 확인할 수 없는 항목 ${skippedNonMapLinks}건을 제외합니다.\n`)
  if (!input.lists.length) {
    process.stdout.write('가져올 목록이 없습니다.\n')
    return
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  const ask = async (prompt: string) => (await terminal.question(prompt + ' [y/N] ', { signal })).trim() === 'y'
  try {
    const count = input.lists.reduce((total, list) => total + list.bookmarks.length, 0)
    if (!await ask(`목록 ${input.lists.length}개, 장소 소속 ${count}건과 개인 메모·댓글을 ${origin}에 보내 미리보기를 만들까요?`)) return
    await submitLists(input, send, ({ lists, added, existing, changed, restore, duplicates, overwrite, remove }) =>
      ask(`목록 ${lists}개 · 신규 ${added}곳 · 기존 ${existing}곳 · 변경 ${changed}곳 · 복원 후보 ${restore}곳(제외 유지) · 중복 항목 ${duplicates}건. 선택한 변경 ${overwrite}건(삭제 ${remove}건 포함)을 반영해 저장할까요?`),
    id => process.stdout.write(`저장 작업 접수 ${id}\n`),
    changes => {
      if (!process.stdout.isTTY) throw new Error('Member import needs review')
      return reviewChanges(changes, prompt => terminal.question(prompt, { signal }), line => process.stdout.write(line))
    })
  } finally { terminal.close() }
}
