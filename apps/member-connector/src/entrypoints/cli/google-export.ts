import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { googleExportResultV1Schema } from '@place/contracts/transfers'
import { memberApi } from '../../adapters/place/personal-import.js'
import { outsideRepository } from './config.js'

export async function exportGoogle(repository: string, args: string[], signal: AbortSignal) {
  const [collectionId, output, ...flags] = args
  if (!collectionId || !output || new Set(flags).size !== flags.length ||
      flags.some(flag => flag !== '--include-names' && flag !== '--include-locations')) throw new Error('Invalid input')
  const directory = outsideRepository(output, repository)
  const send = await memberApi(process.env.PLACE_MEMBER_API_ORIGIN ?? '',
    outsideRepository(process.env.PLACE_MEMBER_ACCESS_TOKEN_FILE ?? '', repository), signal)
  const { files, ...links } = googleExportResultV1Schema.parse(await send('/v1/transfers/google-exports', {
    schemaVersion: 'google-export.v1', collectionId,
    includeNames: flags.includes('--include-names'),
    includeLocations: flags.includes('--include-locations'),
  }))
  await mkdir(directory, { mode: 0o700 })
  const write = (name: string, data: string) =>
    writeFile(join(directory, name), data, { mode: 0o600, flag: 'wx', signal })
  for (const [index, file] of files.entries()) await write(`places-${index + 1}.csv`, file.csv)
  await write('maps-links.json', JSON.stringify(links, null, 2))
  process.stdout.write(`내보내기 ${links.total}건, 개별 확인 ${links.needsReview.length}건. Google 지도에서 저장을 확인하세요.\n`)
}
