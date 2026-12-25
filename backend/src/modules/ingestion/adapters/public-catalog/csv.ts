import iconv from 'iconv-lite'
import { PublicCatalogDataError } from '../../domain/public-catalog.js'
import type { PublicCatalogRow } from '../../domain/public-catalog.js'

export type PublicCatalogCsvEncoding = 'utf-8' | 'cp949'

export async function* parsePublicCatalogCsv(
  chunks: AsyncIterable<Uint8Array>,
  options: Readonly<{ encoding: PublicCatalogCsvEncoding; maxFieldCharacters?: number }>,
): AsyncGenerator<Readonly<{ rowNumber: number; row: PublicCatalogRow }>> {
  const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
  const cp949Decoder = options.encoding === 'cp949' ? iconv.getDecoder('cp949', { stripBOM: false }) : undefined
  function decode(chunk?: Uint8Array): string {
    if (cp949Decoder === undefined) return chunk === undefined ? utf8Decoder.decode() : utf8Decoder.decode(chunk, { stream: true })
    const text = chunk === undefined ? cp949Decoder.end() ?? '' : cp949Decoder.write(Buffer.from(chunk))
    if (text.includes('\uFFFD')) throw new PublicCatalogDataError('CSV bytes do not match the selected encoding')
    return text
  }
  const maxFieldCharacters = options.maxFieldCharacters ?? 1_000_000
  let headers: string[] | undefined
  let cells: string[] = []
  let field = ''
  let quoted = false
  let afterQuote = false
  let skipLf = false
  let firstCharacter = true
  let physicalRow = 0

  function append(character: string) {
    field += character
    if (field.length > maxFieldCharacters) throw new PublicCatalogDataError('CSV field exceeds configured limit')
  }
  function emitRow() {
    cells.push(field)
    field = ''
    afterQuote = false
    const values = cells
    cells = []
    physicalRow += 1
    if (values.length === 1 && values[0] === '') return undefined
    if (headers === undefined) {
      headers = values.map((value) => value.trim())
      if (headers.some((value) => value === '') || new Set(headers).size !== headers.length) {
        throw new PublicCatalogDataError('CSV headers must be nonempty and unique')
      }
      return undefined
    }
    if (values.length !== headers.length) throw new PublicCatalogDataError(`CSV column count differs at row ${physicalRow}`)
    return { rowNumber: physicalRow, row: Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])) }
  }
  function* consume(text: string) {
    for (const character of text) {
      if (firstCharacter) {
        firstCharacter = false
        if (character === '\uFEFF') continue
      }
      if (skipLf) {
        skipLf = false
        if (character === '\n') continue
      }
      if (quoted) {
        if (character === '"') {
          quoted = false
          afterQuote = true
        } else append(character)
        continue
      }
      if (afterQuote && character === '"') {
        append('"')
        quoted = true
        afterQuote = false
        continue
      }
      if (character === ',') {
        cells.push(field)
        field = ''
        afterQuote = false
      } else if (character === '\n' || character === '\r') {
        const row = emitRow()
        if (row !== undefined) yield row
        if (character === '\r') skipLf = true
      } else if (character === '"') {
        if (field !== '' || afterQuote) throw new PublicCatalogDataError('Unexpected quote in CSV field')
        quoted = true
      } else {
        if (afterQuote) throw new PublicCatalogDataError('Unexpected content after quoted CSV field')
        append(character)
      }
    }
  }

  try {
    for await (const chunk of chunks) yield* consume(decode(chunk))
    yield* consume(decode())
  } catch (error) {
    if (error instanceof PublicCatalogDataError) throw error
    if (error instanceof TypeError) throw new PublicCatalogDataError('CSV bytes do not match the selected encoding')
    throw error
  }
  if (quoted) throw new PublicCatalogDataError('CSV ends inside a quoted field')
  if (field !== '' || cells.length > 0 || afterQuote) {
    const row = emitRow()
    if (row !== undefined) yield row
  }
  if (headers === undefined) throw new PublicCatalogDataError('CSV has no header row')
}
