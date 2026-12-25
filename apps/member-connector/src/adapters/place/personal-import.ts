import { readFile } from 'node:fs/promises'

export async function memberApi(origin: string, tokenFile: string, signal: AbortSignal) {
  const target = new URL(origin)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
  if (target.origin !== origin || !(target.protocol === 'https:' || (local && target.protocol === 'http:'))) {
    throw new Error('Invalid Place API origin')
  }
  const token = (await readFile(tokenFile, 'utf8')).trim()
  if (!token || /\s/.test(token)) throw new Error('Member authentication is required')
  return async (path: '/v1/transfers/personal-imports' | '/v4/transfers/import-plan-commands' |
    '/v1/transfers/google-exports', input: unknown) => {
    const body = JSON.stringify(input)
    if (Buffer.byteLength(body) > 32 * 1024 * 1024) throw new Error('Member capture too large')
    const response = await fetch(new URL(path, origin), {
      method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body, signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    })
    if (!response.ok) throw new Error('Place member request rejected')
    return response.json() as Promise<unknown>
  }
}
