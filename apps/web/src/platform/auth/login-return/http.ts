import { loginDestination } from './destination'

const viewCookie = '__Host-place_login_view'
const cookieFlags = '; Path=/; HttpOnly; Secure; SameSite=Lax'

type LoginTransport = {
  start(): Promise<Response>
  callback(request: Request): Promise<Response>
}

function readViewCookie(request: Request): string | undefined {
  return request.headers.get('cookie')?.split(';').map((item) => item.trim())
    .find((item) => item.startsWith(viewCookie + '='))?.slice(viewCookie.length + 1)
}

function decodeView(value: string): string | undefined {
  try { return loginDestination(decodeURIComponent(value)) } catch { return undefined }
}

export function createPlaceLogin(transport: LoginTransport) {
  return {
    async start(request: Request): Promise<Response> {
      const response = await transport.start()
      if (response.status !== 302) return response
      const values = new URL(request.url).searchParams.getAll('returnTo')
      const destination = values.length === 1 ? loginDestination(values[0]!) : undefined
      const headers = new Headers(response.headers)
      headers.append('set-cookie', viewCookie + '=' + encodeURIComponent(destination ?? '') +
        '; Max-Age=' + (destination ? 600 : 0) + cookieFlags)
      return new Response(response.body, {status: response.status, headers})
    },
    async callback(request: Request): Promise<Response> {
      const response = await transport.callback(request)
      const stored = readViewCookie(request)
      if (stored === undefined) return response
      const headers = new Headers(response.headers)
      headers.append('set-cookie', viewCookie + '=; Max-Age=0' + cookieFlags)
      if (response.status === 303) {
        const destination = decodeView(stored)
        if (destination) headers.set('location', destination)
      }
      return new Response(response.body, {status: response.status, headers})
    },
  }
}
