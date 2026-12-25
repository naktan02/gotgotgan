import { createAdminCatalogHttp } from '@/platform/catalog/catalog-http'
import { adminSessionHttp } from '@/platform/membership/admin-session-http'

const adminCatalogHttp = createAdminCatalogHttp({
  publicCallbackUrl: () => process.env.PLACE_ADMIN_OIDC_CALLBACK_URL,
  authorize: (request) => adminSessionHttp.current(request), backendOrigin: () => process.env.PLACE_BACKEND_ORIGIN,
})
export async function GET(request: Request, context: { params: Promise<{ placeId: string }> }) {
  return adminCatalogHttp.detail(request, (await context.params).placeId)
}
