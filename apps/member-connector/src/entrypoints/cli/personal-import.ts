import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline/promises'

import { PlaywrightAuthenticatedJsonSession } from '../../acquisition/adapters/playwright/playwright-authenticated-json-session.js'
import { memberApi } from '../../adapters/place/personal-import.js'
import { naverCapture } from '../../adapters/providers/naver/api/member-capture.js'
import { allowsNaverSavedPlaceRequest, naverMemberPageUrl, naverSavedPlaceApiBaseUrl } from '../../adapters/providers/naver/api/request-policy.js'
import { createNaverSavedPlaceCollector } from '../../adapters/providers/naver/api/saved-place-source.js'
import { submitLists } from '../../application/personal-import.js'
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

export async function importPersonal(repositoryRoot: string, signal: AbortSignal) {
  const origin = process.env.PLACE_MEMBER_API_ORIGIN ?? ''
  const send = await memberApi(origin, outsideRepository(process.env.PLACE_MEMBER_ACCESS_TOKEN_FILE ?? '', repositoryRoot), signal)
  const input = await readNaver(signal)
  if (!input.lists.length) {
    process.stdout.write('가져올 목록이 없습니다.\n')
    return
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  const ask = async (prompt: string) => (await terminal.question(prompt + ' [y/N] ', { signal })).trim() === 'y'
  try {
    if (!await ask(`목록 ${input.lists.length}개를 ${origin}에 보내 미리보기를 만들까요?`)) return
    await submitLists(input, send, ({ lists, items, existing }) =>
      ask(`목록 ${lists}개 중 기존 ${existing}개, 장소 항목 ${items}개를 개인 저장할까요?`),
    id => process.stdout.write(`저장 작업 접수 ${id}\n`))
  } finally { terminal.close() }
}
