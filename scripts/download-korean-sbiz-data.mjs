import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const portal = 'https://www.data.go.kr'
const datasetId = '15083033'
const sourceUrl = `${portal}/data/${datasetId}/fileData.do`

function privateOutputPath(output) {
  if (!output || !path.isAbsolute(output)) throw new Error('--output must be an absolute private directory')
  const resolved = path.resolve(output)
  const relative = path.relative(path.resolve(import.meta.dirname, '..'), resolved)
  if (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
    && relative.split(path.sep)[0] !== '.runtime') {
    throw new Error('Inside this repository, downloads must stay under ignored .runtime/')
  }
  return resolved
}

function detailKey(html) {
  const input = [...html.matchAll(/<input\b[^>]*>/gi)].map(([tag]) => tag)
    .find((tag) => /\b(?:id|name)=["']publicDataDetailPk["']/i.test(tag))
  const value = input?.match(/\bvalue=["']([^"']+)["']/i)?.[1]
  if (!value || !/^uddi:[a-z0-9-]+$/i.test(value)) throw new Error('Official current dataset detail key is missing')
  return value
}

function publicSession(fetchImpl) {
  const cookies = new Map()
  return async (url, { method = 'GET', body, download = false } = {}) => {
    const headers = { Referer: sourceUrl, 'Accept-Encoding': 'identity' }
    if (cookies.size) headers.Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    if (body) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
      headers['X-Requested-With'] = 'XMLHttpRequest'
    }
    const response = await fetchImpl(url, { method, headers, body: body?.toString(), redirect: 'error',
      signal: AbortSignal.timeout(download ? 1_200_000 : 60_000) })
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';', 1)[0]
      const separator = pair.indexOf('=')
      if (separator > 0) {
        const name = pair.slice(0, separator)
        if (/\bmax-age=0\b/i.test(cookie)) cookies.delete(name)
        else cookies.set(name, pair.slice(separator + 1))
      }
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`Official ${method} failed: HTTP ${response.status}`)
    }
    return response
  }
}

async function jsonResponse(response) {
  try { return await response.json() }
  catch { throw new Error('Official portal returned invalid JSON') }
}

export async function downloadSbizData(output, { fetchImpl = fetch } = {}) {
  const outputRoot = privateOutputPath(output)
  const request = publicSession(fetchImpl)
  const acquiredAt = new Date().toISOString()
  const landing = await request(sourceUrl)
  const publicDataDetailPk = detailKey(await landing.text())
  const info = await jsonResponse(await request(`${portal}/tcs/dss/selectFileDataDownload.do`, {
    method: 'POST', body: new URLSearchParams({ publicDataPk: datasetId, publicDataDetailPk,
      atchFileId: '', fileDetailSn: '1', publicDataTyCode: 'PR0051', url: '/tcs/dss/selectFileDataDownload.do' }),
  }))
  const metadata = info.dataSetFileDetailInfo
  const originalFilename = info.fileDataRegistVO?.orginlFileNm
  if (info.status !== true || !/^FILE_[0-9]+$/.test(info.atchFileId ?? '')
    || !/^[1-9][0-9]*$/.test(String(info.fileDetailSn ?? ''))
    || typeof metadata?.dataNm !== 'string' || !metadata.dataNm
    || typeof originalFilename !== 'string' || !originalFilename.toLowerCase().endsWith('.zip')) {
    throw new Error('Official current ZIP metadata is invalid or changed')
  }

  const downloadUrl = new URL(`${portal}/cmm/cmm/fileDownload.do`)
  downloadUrl.searchParams.set('atchFileId', info.atchFileId)
  downloadUrl.searchParams.set('fileDetailSn', String(info.fileDetailSn))
  downloadUrl.searchParams.set('dataNm', metadata.dataNm)
  const directory = path.join(outputRoot, 'kr-sbiz', `${acquiredAt.replaceAll(':', '-')}-${randomUUID()}`)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const metadataPath = path.join(directory, 'source-metadata.json')
  const receiptPath = path.join(directory, 'receipt.json')
  const partialPath = path.join(directory, 'kr-sbiz.zip.part')
  const zipPath = path.join(directory, 'kr-sbiz.zip')
  const sourceMetadata = { datasetId, publicDataDetailPk, dataName: metadata.dataNm, originalFilename,
    attachmentId: info.atchFileId, attachmentSequence: String(info.fileDetailSn),
    basisDate: metadata.stdrDe, portalUpdatedAt: metadata.updtDt, nextRegistrationDate: metadata.nextRegistPrarnde,
    encodingNote: metadata.etcAtentMatter, licenseCode: metadata.useScopeCode }
  const metadataText = JSON.stringify(sourceMetadata, null, 2) + '\n'
  await writeFile(metadataPath, metadataText, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  const receipt = { status: 'incomplete', sourceKey: 'kr-sbiz', sourceUrl, acquiredAt,
    parserVersion: 'korean-sbiz-download.v1', downloadUrl: downloadUrl.toString(),
    metadataPath: 'source-metadata.json', metadataSha256: createHash('sha256').update(metadataText).digest('hex'),
    rights: { licenseUrl: sourceUrl, licenseCode: metadata.useScopeCode, attribution: '소상공인시장진흥공단' },
    stage: 'download-permission', downloadedBytes: 0 }

  try {
    const limit = await jsonResponse(await request(`${portal}/cmm/cmm/check-limit.json`, {
      method: 'POST', body: new URLSearchParams({ atchFileId: info.atchFileId, fileDetailSn: String(info.fileDetailSn) }),
    }))
    if (limit.needCaptcha !== false) throw new Error('Official download requires CAPTCHA or permission could not be verified; stop and use the portal manually')
    receipt.stage = 'file-head'
    const head = await request(downloadUrl, { method: 'HEAD' })
    const declaredBytes = Number(head.headers.get('content-length'))
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes < 22) throw new Error('Official HEAD has no valid ZIP size; file may be unavailable')
    receipt.declaredBytes = declaredBytes
    receipt.headStatus = head.status

    receipt.stage = 'file-get'
    const response = await request(downloadUrl, { download: true })
    const getBytes = Number(response.headers.get('content-length'))
    const contentEncoding = response.headers.get('content-encoding')
    if (!response.body || getBytes !== declaredBytes || (contentEncoding && contentEncoding !== 'identity')) {
      await response.body?.cancel()
      throw new Error('Official GET size or encoding differs from HEAD; snapshot could not be verified')
    }
    const hash = createHash('sha256')
    let pending = Buffer.alloc(0)
    let signatureChecked = false
    async function* verifiedZip() {
      for await (const chunk of Readable.fromWeb(response.body)) {
        const bytes = Buffer.from(chunk)
        receipt.downloadedBytes += bytes.length
        if (receipt.downloadedBytes > declaredBytes) throw new Error('Official ZIP exceeds its declared size')
        hash.update(bytes)
        if (!signatureChecked) {
          pending = Buffer.concat([pending, bytes])
          if (pending.length < 4) continue
          if (!pending.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
            throw new Error('Official GET did not return a ZIP file; HTML errors must not be imported')
          }
          signatureChecked = true
          yield pending
          pending = Buffer.alloc(0)
        } else yield bytes
      }
      if (!signatureChecked || receipt.downloadedBytes !== declaredBytes) throw new Error('Official ZIP is truncated or its size changed')
    }
    receipt.stage = 'zip-body'
    await pipeline(verifiedZip(), createWriteStream(partialPath, { flags: 'wx', mode: 0o600 }))
    await rename(partialPath, zipPath)
    Object.assign(receipt, { status: 'complete', stage: 'complete', zipPath: 'kr-sbiz.zip',
      sha256: hash.digest('hex'), verification: { httpGetSucceeded: true, zipSignature: '504b0304',
        declaredSizeMatches: true, limitation: 'ZIP archive contents must be validated when extracting for import.' } })
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    return { sourceKey: receipt.sourceKey, zipPath, receiptPath, metadataPath, bytes: receipt.downloadedBytes, sha256: receipt.sha256 }
  } catch (error) {
    await unlink(partialPath).catch((cleanupError) => { if (cleanupError.code !== 'ENOENT') throw cleanupError })
    Object.assign(receipt, { status: 'failed', error: error.message })
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    throw new Error(`${error.message}; failed receipt: ${receiptPath}`, { cause: error })
  }
}

async function main() {
  const { values } = parseArgs({ options: { output: { type: 'string' }, help: { type: 'boolean', default: false } } })
  if (values.help) {
    console.log('Usage: node scripts/download-korean-sbiz-data.mjs --output <absolute private directory>\nDownloads the current official anonymous nationwide SBIZ ZIP with metadata and SHA-256 receipt. CAPTCHA requirements stop the download. No credentials or database writes.')
    return
  }
  console.log(JSON.stringify(await downloadSbizData(values.output)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
