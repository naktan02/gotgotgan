import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { GoogleListV1, PersonalImportV1 } from '@place/contracts/transfers'
import { takeoutList } from '../../adapters/providers/google/takeout.js'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline/promises'

import { PlaywrightAuthenticatedJsonSession } from '../../acquisition/adapters/playwright/playwright-authenticated-json-session.js'
import { memberApi } from '../../adapters/place/personal-import.js'
import { naverCapture } from '../../adapters/providers/naver/api/member-capture.js'
import { allowsNaverSavedPlaceRequest, naverMemberPageUrl, naverSavedPlaceApiBaseUrl } from '../../adapters/providers/naver/api/request-policy.js'
import { createNaverSavedPlaceCollector } from '../../adapters/providers/naver/api/saved-place-source.js'
import { submitLists } from '../../application/personal-import.js'
import { reviewChanges } from './review.js'
import { outsideRepository } from './config.js'

async function readNaver(signal: AbortSignal) {
  const login = new URL('https://nid.naver.com/nidlogin.login')
  login.searchParams.set('url', naverMemberPageUrl)
  const allowedOrigin = new URL(naverSavedPlaceApiBaseUrl).origin
  const session = new PlaywrightAuthenticatedJsonSession({
    profileRoot: '', allowedOrigin, sessionUrl: allowedOrigin + '/save-pages/pc/all-list',
    requestTimeoutMilliseconds: 30000, login: {
      url: login.href, returnOrigin: new URL(naverMemberPageUrl).origin, signal, allows: allowsNaverSavedPlaceRequest,
    },
  })
  const collector = createNaverSavedPlaceCollector()
  const collected = await session.use(client => collector.collectAll({ client, signal }))
  return naverCapture(collected, randomUUID())
}

async function readGoogle(files: string[], signal: AbortSignal): Promise<{
  input: PersonalImportV1; skippedNonMapLinks: number
}> {
  const lists: GoogleListV1[] = []
  let size = 0
  let skippedNonMapLinks = 0
  for (const file of files) {
    const info = await stat(file)
    size += info.size
    if (!info.isFile() || size > 32 * 1024 * 1024) throw new Error('Invalid file size')
    const bytes = await readFile(file, { signal })
    const result = takeoutList(basename(file), new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    lists.push(result.list)
    skippedNonMapLinks += result.skippedNonMapLinks
  }
  return {
    input: { schemaVersion: 'personal-import.v1', commandId: randomUUID(), providerKey: 'google', lists },
    skippedNonMapLinks,
  }
}

export async function importPersonal(repositoryRoot: string, signal: AbortSignal, files?: string[]) {
  const origin = process.env.PLACE_MEMBER_API_ORIGIN ?? ''
  const send = await memberApi(origin, outsideRepository(process.env.PLACE_MEMBER_ACCESS_TOKEN_FILE ?? '', repositoryRoot), signal)
  const { input, skippedNonMapLinks } = files ? await readGoogle(files, signal)
    : { input: await readNaver(signal), skippedNonMapLinks: 0 }
  if (skippedNonMapLinks) process.stdout.write(`Google 지도 링크로 확인할 수 없는 항목 ${skippedNonMapLinks}건을 제외합니다.\n`)
  if (!input.lists.length) {
    process.stdout.write('가져올 목록이 없습니다.\n')
    return
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  const ask = async (prompt: string) => (await terminal.question(prompt + ' [y/N] ', { signal })).trim() === 'y'
  try {
    if (!await ask(`목록 ${input.lists.length}개와 개인 메모·댓글을 ${origin}에 보내 미리보기를 만들까요?`)) return
    await submitLists(input, send, ({ lists, added, existing, changed, restore, duplicates, overwrite, remove }) =>
      ask(`목록 ${lists}개 · 신규 ${added}곳 · 기존 ${existing}곳 · 변경 ${changed}곳 · 복원 후보 ${restore}곳(제외 유지) · 중복 항목 ${duplicates}건. 선택한 변경 ${overwrite}건(삭제 ${remove}건 포함)을 반영해 저장할까요?`),
    id => process.stdout.write(`저장 작업 접수 ${id}\n`),
    changes => {
      if (!process.stdout.isTTY) throw new Error('Member import needs review')
      return reviewChanges(changes, prompt => terminal.question(prompt, { signal }), line => process.stdout.write(line))
    })
  } finally { terminal.close() }
}
