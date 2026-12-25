import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { collectStandardData, downloadStandardData, standardSources } from './download-korean-standard-data.mjs'

function header(count) {
  const fields = standardSources.museums.fields
  return { totalCount: count, columList: fields.map((columCode) => ({ columCode })),
    tableVO: { svcTableNm: 'fixture_museum_svc', colNmList: fields } }
}

function responses(values) {
  let index = 0
  return async () => {
    assert.ok(index < values.length, 'unexpected extra request')
    const value = values[index++]
    return value instanceof Response ? value : new Response(JSON.stringify(value))
  }
}

function row(index, name = `박물관${index}`) {
  return { FCLTY_NM: name, FCLTY_TYPE: '사립', RDNMADR: '서울특별시 중구 1',
    LNMADR: '', LATITUDE: '37.56', LONGITUDE: '126.97', REFERENCE_DATE: '2026-09-01',
    INSTT_CODE: '001', INSTT_NM: '제공기관', INSTITUTION_NM: '관리기관',
    FCLTY_INTRCN: '원문 설명문 제외', OPER_PHONE_NUMBER: '개인 연락처 제외' }
}

test('all pages produce an immutable manifest and escaped basic-fact CSV without auxiliary content', async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'gotgotgan-public-catalog-'))
  try {
    const rows = Array.from({ length: 10_001 }, (_, index) => row(index, index === 0 ? '가,"나"\n박물관' : undefined))
    const requests = []
    const fetchFixture = responses([header(rows.length), rows.slice(0, 10_000), rows.slice(10_000), header(rows.length)])
    const result = await downloadStandardData('museums', output, { fetchImpl: async (url, options) => {
      requests.push(String(url)); return fetchFixture(url, options)
    } })
    assert.equal(result.rowCount, 10_001)
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'))
    assert.equal(manifest.pageCount, 2)
    assert.equal(manifest.status, 'complete')
    assert.deepEqual(manifest.basisDates, ['2026-09-01'])
    assert.match(requests[2], /page=2/)
    const csv = await readFile(result.csvPath, 'utf8')
    assert.match(csv, /"가,""나""\n박물관"/)
    assert.doesNotMatch(csv, /원문 설명문|개인 연락처/)
    for (const file of manifest.files) {
      const bytes = await readFile(path.join(path.dirname(result.manifestPath), file.path))
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256)
      assert.equal(bytes.length, file.bytes)
    }
  } finally {
    assert.equal(path.dirname(path.resolve(output)), path.resolve(os.tmpdir()))
    assert.ok(path.basename(output).startsWith('gotgotgan-public-catalog-'))
    await rm(output, { recursive: true, force: true })
  }
})

test('a changed source count cannot be declared a complete nationwide snapshot', async () => {
  await assert.rejects(collectStandardData('museums', { fetchImpl: responses([header(1), [row(1)], header(2)]) }), /changed/)
})

test('empty datasets, empty pages and HTTP errors fail closed', async () => {
  await assert.rejects(collectStandardData('museums', { fetchImpl: responses([header(0)]) }), /empty/)
  await assert.rejects(collectStandardData('museums', { fetchImpl: responses([header(1), []]) }), /empty/)
  await assert.rejects(collectStandardData('museums', { fetchImpl: responses([new Response('Forbidden', { status: 403 })]) }), /HTTP 403/)
})

test('legitimate exact duplicates retain all raw rows and record their reduction in the manifest', async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'gotgotgan-public-catalog-'))
  try {
    const result = await downloadStandardData('museums', output,
      { fetchImpl: responses([header(3), [row(1), row(1), row(2)], header(3)]) })
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'))
    assert.equal(manifest.rawRowCount, 3)
    assert.equal(manifest.uniqueRowCount, 2)
    assert.equal(manifest.exactDuplicateRows, 1)
    const directory = path.dirname(result.manifestPath)
    assert.equal(JSON.parse(await readFile(path.join(directory, 'page-1.json'), 'utf8')).length, 3)
    assert.equal((await readFile(result.csvPath, 'utf8')).trimEnd().split('\r\n').length, 3)
  } finally {
    assert.equal(path.dirname(path.resolve(output)), path.resolve(os.tmpdir()))
    assert.ok(path.basename(output).startsWith('gotgotgan-public-catalog-'))
    await rm(output, { recursive: true, force: true })
  }
})

test('an entire repeated page cannot masquerade as a complete nationwide download', async () => {
  const firstPage = Array.from({ length: 10_000 }, (_, index) => row(index))
  await assert.rejects(collectStandardData('museums',
    { fetchImpl: responses([header(20_000), firstPage, [...firstPage].reverse()]) }), /repeats an entire/)
})

test('the same name and address with different source facts remains distinct', async () => {
  const first = row(1)
  const second = { ...first, FCLTY_TYPE: '공립' }
  const result = await collectStandardData('museums',
    { fetchImpl: responses([header(2), [first, second], header(2)]) })
  assert.equal(result.rawRowCount, 2)
  assert.equal(result.rows.length, 2)
  assert.equal(result.exactDuplicateRows, 0)
})

test('library provider metadata is preserved without repeating server-added columns in the request', async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'gotgotgan-public-catalog-'))
  try {
    const fields = standardSources.libraries.fields
    const requestFields = fields.filter((field) => !['INSTT_CODE', 'INSTT_NM'].includes(field))
    const libraryHeader = { totalCount: 1, columList: fields.map((columCode) => ({ columCode })),
      tableVO: { svcTableNm: 'tn_pubr_public_lbrry_svc', colNmList: [...requestFields, 'PHONE_NUMBER', 'HOMEPAGE_URL', 'OPERATING_HOURS'] } }
    const fixture = responses([libraryHeader, [{ LBRRY_NM: '작은도서관', LBRRY_SE: '작은도서관',
      CTPRVN_NM: '서울', SIGNGU_NM: '중구', RDNMADR: '서울 중구 1', LATITUDE: '', LONGITUDE: '',
      REFERENCE_DATE: '2026-01-01', INSTT_CODE: '001', INSTT_NM: '제공기관', OPER_PHONE_NUMBER: '제외' }], libraryHeader])
    const requests = []
    const result = await downloadStandardData('libraries', output, { fetchImpl: async (url, options) => {
      requests.push(new URL(String(url))); return fixture(url, options)
    } })
    assert.deepEqual(requests[1].searchParams.getAll('colNmList'), requestFields)
    const csv = await readFile(result.csvPath, 'utf8')
    assert.match(csv, /INSTT_CODE,INSTT_NM/)
    assert.match(csv, /001,제공기관/)
    assert.doesNotMatch(csv, /OPER_PHONE_NUMBER|제외/)
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'))
    assert.equal(manifest.rights.publicationReviewRequired, true)
    assert.equal(manifest.rawRowCount, 1)
  } finally {
    assert.equal(path.dirname(path.resolve(output)), path.resolve(os.tmpdir()))
    assert.ok(path.basename(output).startsWith('gotgotgan-public-catalog-'))
    await rm(output, { recursive: true, force: true })
  }
})
