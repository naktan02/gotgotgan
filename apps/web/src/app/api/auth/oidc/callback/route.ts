import { placeLogin } from '@/platform/auth/browser-auth-http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request): Promise<Response> {
  return placeLogin.callback(request)
}
