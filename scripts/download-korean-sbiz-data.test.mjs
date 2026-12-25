import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { downloadSbizData } from './download-korean-sbiz-data.mjs'

const fixtureZip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(30, 1)])
const fixtureMetadata = { status: true, atchFileId: 'FILE_000000009999999', fileDetailSn: '2',
  dataSetFileDetailInfo: { dataNm: '공식상가_20260930', stdrDe: '09/30/2026', updtDt: '2026-10-01',
    useScopeCode: 'COEX07', etcAtentMatter: 'UTF-8' }, fileDataRegistVO: { orginlFileNm: '공식상가_20260930.zip' } }

function fixtures({ captcha = false, zip = fixtureZip, getStatus = 200, declaredBytes = zip.length } = {}) {
  const requests = []
  let index = 0
  return { requests, fetchImpl: async (url, options) => {
    requests.push({ url: new URL(url), ...options })
    switch (index++) {
      case 0: return new Response('<input value="uddi:changed-fixture-key" name="publicDataDetailPk">',
        { headers: { 'set-cookie': 'JSESSIONID=fixture-session; Path=/; Secure; HttpOnly' } })
      case 1: return new Response(JSON.stringify(fixtureMetadata),
        { headers: { 'set-cookie': 'JSESSIONID=renewed-fixture-session; Path=/; Secure; HttpOnly' } })
      case 2: return new Response(JSON.stringify({ needCaptcha: captcha }))
      case 3: return new Response(null, { headers: { 'content-length': String(declaredBytes) } })
      case 4: {
        if (getStatus !== 200) return new Response('Official server failure', { status: getStatus })
        const body = new ReadableStream({ start(controller) {
          controller.enqueue(zip.subarray(0, 1)); controller.enqueue(zip.subarray(1, 3))
          controller.enqueue(zip.subarray(3)); controller.close()
        } })
        return new Response(body, { headers: { 'content-length': String(declaredBytes), 'content-type': 'application/octet-stream' } })
      }
      default: throw new Error('Unexpected request')
    }
  } }
}

async function withPrivateOutput(run) {
  const output = await mkdtemp(path.join(os.tmpdir(), 'gotgotgan-sbiz-fixture-'))
  try { await run(output) }
  finally {
    assert.equal(path.dirname(path.resolve(output)), path.resolve(os.tmpdir()))
    assert.ok(path.basename(output).startsWith('gotgotgan-sbiz-fixture-'))
    await rm(output, { recursive: true, force: true })
  }
}

async function failedReceipt(output) {
  const [directory] = await readdir(path.join(output, 'kr-sbiz'))
  const root = path.join(output, 'kr-sbiz', directory)
  return { root, value: JSON.parse(await readFile(path.join(root, 'receipt.json'), 'utf8')) }
}

test('current official metadata and cookies determine the download; only a validated streamed ZIP is complete', async () => {
  await withPrivateOutput(async (output) => {
    const fixture = fixtures()
    const result = await downloadSbizData(output, fixture)
    assert.deepEqual(await readFile(result.zipPath), fixtureZip)
    const receipt = JSON.parse(await readFile(result.receiptPath, 'utf8'))
    assert.equal(receipt.status, 'complete')
    assert.equal(receipt.sha256, createHash('sha256').update(fixtureZip).digest('hex'))
    assert.equal(receipt.declaredBytes, fixtureZip.length)
    assert.equal(receipt.downloadedBytes, fixtureZip.length)
    assert.deepEqual(fixture.requests.map((request) => request.method), ['GET', 'POST', 'POST', 'HEAD', 'GET'])
    const infoBody = new URLSearchParams(fixture.requests[1].body)
    assert.equal(infoBody.get('publicDataDetailPk'), 'uddi:changed-fixture-key')
    assert.equal(fixture.requests[1].headers.Cookie, 'JSESSIONID=fixture-session')
    assert.equal(fixture.requests[2].headers.Cookie, 'JSESSIONID=renewed-fixture-session')
    assert.equal(fixture.requests[4].url.searchParams.get('atchFileId'), fixtureMetadata.atchFileId)
    assert.equal(fixture.requests[4].url.searchParams.get('fileDetailSn'), '2')
    assert.equal(fixture.requests[4].url.searchParams.get('dataNm'), fixtureMetadata.dataSetFileDetailInfo.dataNm)
    assert.equal(fixture.requests[4].headers.Range, undefined)
    assert.doesNotMatch(await readFile(result.receiptPath, 'utf8'), /fixture-session|Cookie/)
  })
})

test('HEAD 200 with a valid size cannot mask the observed official GET 500', async () => {
  await withPrivateOutput(async (output) => {
    await assert.rejects(downloadSbizData(output, fixtures({ getStatus: 500 })), /GET failed: HTTP 500/)
    const receipt = await failedReceipt(output)
    assert.equal(receipt.value.status, 'failed')
    assert.equal(receipt.value.headStatus, 200)
    assert.equal(receipt.value.stage, 'file-get')
    assert.equal(receipt.value.downloadedBytes, 0)
    assert.deepEqual((await readdir(receipt.root)).sort(), ['receipt.json', 'source-metadata.json'])
  })
})

test('CAPTCHA is an explicit stop before HEAD or GET, with no alternate endpoint', async () => {
  await withPrivateOutput(async (output) => {
    const fixture = fixtures({ captcha: true })
    await assert.rejects(downloadSbizData(output, fixture), /requires CAPTCHA/)
    assert.equal(fixture.requests.length, 3)
    const receipt = await failedReceipt(output)
    assert.equal(receipt.value.stage, 'download-permission')
    assert.equal(receipt.value.status, 'failed')
  })
})

test('HTML bodies and truncated ZIPs cannot leave importable files or complete receipts', async () => {
  for (const options of [{ zip: Buffer.from('<html>not a ZIP archive</html>') }, { declaredBytes: fixtureZip.length + 1 }]) {
    await withPrivateOutput(async (output) => {
      await assert.rejects(downloadSbizData(output, fixtures(options)), /ZIP file|truncated/)
      const receipt = await failedReceipt(output)
      assert.equal(receipt.value.status, 'failed')
      assert.deepEqual((await readdir(receipt.root)).sort(), ['receipt.json', 'source-metadata.json'])
    })
  }
})

test('output is absolute and provider files cannot enter tracked repository directories', async () => {
  await assert.rejects(downloadSbizData('relative-output'), /absolute private/)
  await assert.rejects(downloadSbizData(path.resolve(import.meta.dirname, 'tracked-output')), /ignored .runtime/)
})
