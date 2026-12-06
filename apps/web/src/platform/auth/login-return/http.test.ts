import { describe, expect, it } from 'vitest'
import { loginHref } from './destination'
import { createPlaceLogin } from './http'

const origin = 'https://place.example'
const cookie = '__Host-place_login_view'
const startUrl = origin + '/api/auth/oidc/start'
const callbackUrl = origin + '/api/auth/oidc/callback'
const withCookie = (destination: string) => new Request(callbackUrl, {
  headers: {cookie: cookie + '=' + encodeURIComponent(destination)},
})

function fixture(status = 303) {
  return createPlaceLogin({
    async start() {
      return new Response(null, {status: 302, headers: {
        location: 'https://identity.example/authorize',
        'set-cookie': '__Host-place_oidc_tx=fixture; Secure; Path=/',
        'cache-control': 'no-store',
      }})
    },
    async callback() {
      return new Response(null, {status, headers: {
        ...(status === 303 ? {location: '/', 'set-cookie': '__Host-place_session=fixture; Secure; Path=/'} : {}),
        'cache-control': 'no-store',
      }})
    },
  })
}

describe('Place web login return', () => {
  it('preserves the requested settings tab after a successful OAuth callback', async () => {
    const destination = '/settings?tab=history'
    const auth = fixture()
    const start = await auth.start(new Request(origin + loginHref(destination)))
    const saved = start.headers.getSetCookie()[1]!
    expect(start.headers.get('location')).toBe('https://identity.example/authorize')
    expect(saved).toBe(cookie + '=' + encodeURIComponent(destination) + '; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax')

    const callback = await auth.callback(new Request(callbackUrl, {
      headers: {cookie: saved.split(';')[0]!},
    }))
    expect(callback.headers.get('location')).toBe(destination)
    expect(callback.headers.get('cache-control')).toBe('no-store')
    expect(callback.headers.getSetCookie()).toContain('__Host-place_session=fixture; Secure; Path=/')
    expect(callback.headers.getSetCookie()[1]).toContain(cookie + '=; Max-Age=0')
  })

  it('retains public and member page paths while dropping private query text', () => {
    expect(loginHref('/library?q=private-filter')).toBe('/api/auth/oidc/start?returnTo=%2Flibrary')
    expect(loginHref('/share/collections/fixture-123')).toBe('/api/auth/oidc/start?returnTo=%2Fshare%2Fcollections%2Ffixture-123')
  })

  it.each(['https://outside.example/browse', '//outside.example', '/%2foutside.example',
    '/api/auth/oidc/start', '/missing', '/library/../settings', '/library#fragment'])(
    'rejects a destination outside the allowed web routes: %s', async (destination) => {
      const auth = fixture()
      const start = await auth.start(new Request(startUrl + '?' + new URLSearchParams({returnTo: destination})))
      expect(start.headers.getSetCookie()[1]).toContain(cookie + '=; Max-Age=0')
      expect((await auth.callback(withCookie(destination))).headers.get('location')).toBe('/')
    },
  )

  it('keeps callback failures and the configured fallback intact', async () => {
    const rejected = await fixture(400).callback(withCookie('/library'))
    expect(rejected.status).toBe(400)
    expect(rejected.headers.has('location')).toBe(false)
    expect(rejected.headers.getSetCookie()[0]).toContain(cookie + '=; Max-Age=0')
    expect((await fixture().callback(new Request(callbackUrl))).headers.get('location')).toBe('/')
  })
})
