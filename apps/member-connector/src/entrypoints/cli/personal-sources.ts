import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { GoogleListV1, PersonalImportV1 } from '@place/contracts/transfers'
import { takeoutList } from '../../adapters/providers/google/takeout.js'
import { randomUUID } from 'node:crypto'

import { PlaywrightAuthenticatedJsonSession } from '../../acquisition/adapters/playwright/playwright-authenticated-json-session.js'
import { naverCapture } from '../../adapters/providers/naver/api/member-capture.js'
import { allowsNaverSavedPlaceRequest, naverMemberPageUrl, naverSavedPlaceApiBaseUrl } from '../../adapters/providers/naver/api/request-policy.js'
import { createNaverSavedPlaceCollector } from '../../adapters/providers/naver/api/saved-place-source.js'
import { outsideRepository } from './config.js'

import { useTestChrome } from '../../adapters/browser/test-chrome.js'
import { collectMaps } from '../../adapters/providers/google/maps-capture.js'
import { isMapsPage, savedMapsPage } from '../../adapters/providers/google/maps-page.js'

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

type SourceResult = { input: PersonalImportV1; skippedNonMapLinks: number }
type Reader = (args: string[], signal: AbortSignal, repositoryRoot: string) => Promise<SourceResult>

export const personalSources = {
  'import-naver': async (args, signal) => {
    if (args.length) throw new Error('Unsupported command')
    return { input: await readNaver(signal), skippedNonMapLinks: 0 }
  },
  'import-google': (args, signal) => {
    if (!args.length || args.length > 400) throw new Error('Unsupported command')
    return readGoogle(args, signal)
  },
  'import-google-maps': async (args, signal, repositoryRoot) => {
    const [count] = args
    if (args.length !== 1 || !count || !/^[1-9][0-9]{0,2}$/.test(count) || Number(count) > 400) {
      throw new Error('Expected Google Maps list count required')
    }
    const file = outsideRepository(process.env.PLACE_GOOGLE_TEST_ACTIVE_PORT_FILE ?? '', repositoryRoot)
    process.stdout.write('별도 시험용 Chrome에서만 연결을 허용하세요. 다른 탭이 열려 있으면 취소하세요.\n')
    const input = await useTestChrome(file, signal, isMapsPage,
      page => collectMaps(savedMapsPage(page, Number(count)), Number(count), signal))
    return { input, skippedNonMapLinks: 0 }
  },
} satisfies Record<string, Reader>
