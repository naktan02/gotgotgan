import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { overtureCsvHeaders, prepareKoreanOvertureData, prepareOvertureFeature } from './prepare-korean-overture-data.mjs'

const feature = (id, country = 'KR', address = '서울, 중구 1') => ({ id, type: 'Feature', geometry: { type: 'Point', coordinates: [127, 37.5] },
  properties: { names: { primary: '가게 "별"' }, addresses: [{ freeform: address, country }], taxonomy: { primary: 'coffee_shop' },
    sources: [{ dataset: 'meta', record_id: `source-${id}`, license: 'CDLA-Permissive-2.0', update_time: '2026-09-01', phones: 'private' }],
    emails: ['private'], phones: ['010-1234-5678'], socials: ['private'], operating_status: 'open' } })

async function fixture(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gotgotgan-overture-fixture-'))
  const input = path.join(directory, 'raw.geojsonseq')
  const sourceReceipt = path.join(directory, 'source.json')
  const raw = [feature('1'), feature('2', 'KR', ''), feature('3', 'JP'), feature('4', '')].map((row) => JSON.stringify(row)).join('\n') + '\n'
  await writeFile(input, raw)
  await writeFile(sourceReceipt, JSON.stringify({ status: 'complete', sourceKey: 'overture', release: '2026-09-23.1', rows: 4,
    sha256: createHash('sha256').update(raw).digest('hex') }))
  try { await run({ directory, input, sourceReceipt, output: path.join(directory, 'prepared'), raw }) }
  finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()))
    assert.ok(path.basename(directory).startsWith('gotgotgan-overture-fixture-'))
    await rm(directory, { recursive: true, force: true })
  }
}

test('streams only KR rows with UTF-8 CSV quoting, whitelisted provenance and a verified receipt', async () => {
  await fixture(async (options) => {
    const result = await prepareKoreanOvertureData(options)
    const bytes = await readFile(result.csvPath)
    const csv = bytes.toString('utf8')
    assert.equal(result.rows, 2)
    assert.deepEqual(result.countries, { KR: 2, missing: 1, other: 1 })
    assert.deepEqual(result.qualityIssueRows, { 'missing-address': 1 })
    assert.equal(csv.split('\n')[0], overtureCsvHeaders.map((header) => `"${header}"`).join(','))
    assert.ok(csv.includes('"가게 ""별""","서울, 중구 1"'))
    assert.doesNotMatch(csv, /010-1234-5678|private|2026-09-01/)
    const receipt = JSON.parse(await readFile(result.receiptPath, 'utf8'))
    assert.equal(receipt.status, 'complete')
    assert.equal(receipt.sha256, createHash('sha256').update(bytes).digest('hex'))
    assert.equal(receipt.inputSha256, createHash('sha256').update(options.raw).digest('hex'))
    assert.deepEqual(receipt.missingCountryReviewIds, ['4'])
    assert.equal(receipt.rights.profileKey, 'overture-basic.v1')
    assert.equal(await readFile(options.input, 'utf8'), options.raw)
  })
})

test('selects an explicit KR address, preserves invalid source coordinates for diagnosis and does not synthesize an address', () => {
  const raw = feature('1', 'KR', '')
  raw.properties.addresses.unshift({ country: 'JP', freeform: 'wrong-country' })
  raw.properties.operating_status = 'unverified'
  raw.geometry.coordinates = [0, 0]
  const prepared = prepareOvertureFeature(raw)
  assert.equal(prepared.classification, 'KR')
  assert.equal(prepared.row[2], '')
  assert.equal(prepared.row[3], 0)
  assert.equal(prepared.row[4], 0)
  assert.equal(prepared.row[7], 'unverified')
  assert.deepEqual(prepared.issues, ['missing-address', 'invalid-location'])
})

test('checksum mismatch leaves a failed receipt and no importable CSV', async () => {
  await fixture(async (options) => {
    await writeFile(options.input, options.raw.replace('coffee_shop', 'restaurant'))
    await assert.rejects(prepareKoreanOvertureData(options), (error) => error.phase === 'snapshot-verification' && /checksum or row count/.test(error.cause.message))
    const [name] = await readdir(path.join(options.output, 'kr-overture'))
    const directory = path.join(options.output, 'kr-overture', name)
    assert.deepEqual(await readdir(directory), ['receipt.json'])
    assert.equal(JSON.parse(await readFile(path.join(directory, 'receipt.json'), 'utf8')).status, 'failed')
  })
})

test('actual CLI errors never expose malformed raw or source-receipt payloads on stdout or stderr', async () => {
  const privateMarker = 'priv-X'
  const malformed = `${privateMarker} 010-1234-5678\n`
  assert.throws(() => JSON.parse(malformed), (error) => error.message.includes(privateMarker))
  for (const phase of ['raw-stream', 'source-receipt']) {
    await fixture(async (options) => {
      await writeFile(phase === 'raw-stream' ? options.input : options.sourceReceipt, malformed)
      const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'prepare-korean-overture-data.mjs'),
        '--input', options.input, '--source-receipt', options.sourceReceipt, '--output', options.output], { encoding: 'utf8' })
      assert.equal(result.status, 1)
      assert.equal(result.stdout, '')
      assert.ok(!result.stderr.includes(privateMarker))
      assert.ok(!result.stderr.includes('010-1234-5678'))
      assert.deepEqual(JSON.parse(result.stderr), { code: 'OVERTURE_PREPARATION_FAILED', phase,
        ...(phase === 'raw-stream' ? { rowNumber: 1 } : {}) })
      if (phase === 'raw-stream') {
        const [name] = await readdir(path.join(options.output, 'kr-overture'))
        const receipt = JSON.parse(await readFile(path.join(options.output, 'kr-overture', name, 'receipt.json'), 'utf8'))
        assert.ok(receipt.error.includes(privateMarker))
      }
    })
  }
})

test('rejects corrupt UTF-8 and malformed JSON without leaving an importable CSV', async () => {
  for (const raw of [Buffer.from([0xff, 0x0a]), Buffer.from('{"type":\n')]) {
    await fixture(async (options) => {
      await writeFile(options.input, raw)
      await assert.rejects(prepareKoreanOvertureData(options))
      const [name] = await readdir(path.join(options.output, 'kr-overture'))
      assert.deepEqual(await readdir(path.join(options.output, 'kr-overture', name)), ['receipt.json'])
    })
  }
})

test('requires private absolute paths', async () => {
  await assert.rejects(prepareKoreanOvertureData({ input: 'relative', output: 'relative', sourceReceipt: 'relative' }), /absolute/)
  await fixture(async (options) => {
    await assert.rejects(prepareKoreanOvertureData({ ...options, output: path.resolve(import.meta.dirname) }), /ignored .runtime/)
  })
})
