import { ProviderRequestFailure, type ProviderJsonRequester } from '../official-http/provider-http.js'
import type { GoogleOfficialPlacesConfig } from './official-place-search.js'

// Ask only for the ID. A redirect to another ID is a review case, never an automatic merge.
export class GooglePlaceIdVerifier {
  readonly providerKey = 'google' as const

  constructor(private readonly config: GoogleOfficialPlacesConfig, private readonly http: ProviderJsonRequester) {}

  async fetch(input: Readonly<{ providerPlaceId: string; signal: AbortSignal }>) {
    const invalid = { kind: 'failure', code: 'provider-parser-drift', retryable: false } as const
    if (!/^[A-Za-z0-9_-]{1,512}$/.test(input.providerPlaceId)) return invalid
    try {
      const result = await this.http.request({
        method: 'GET', url: new URL('places/' + input.providerPlaceId, this.config.baseUrl),
        headers: { 'x-goog-api-key': this.config.apiKey, 'x-goog-fieldmask': 'id', accept: 'application/json' },
        signal: input.signal, timeoutMilliseconds: this.config.timeoutMilliseconds, retry: false,
      })
      if (!result || typeof result !== 'object' || !('id' in result) || result.id !== input.providerPlaceId) return invalid
      return { kind: 'identity-verified' } as const
    } catch (error) {
      if (error instanceof ProviderRequestFailure) {
        if (error.code === 'PLACE_PROVIDER_RESPONSE_INVALID') return invalid
        if (error.code === 'PLACE_PROVIDER_AUTHENTICATION_FAILED') {
          return { kind: 'failure', code: 'provider-interaction-required', retryable: false } as const
        }
        if (error.code === 'PLACE_PROVIDER_RATE_LIMITED') {
          return { kind: 'failure', code: 'provider-rate-limited', retryable: true } as const
        }
      }
      return { kind: 'failure', code: 'provider-unavailable', retryable: true } as const
    }
  }
}
