import { placeWebBrowserAuth } from './place-browser-auth-application.ts'
import { createPlaceLogin } from './login-return/http.ts'

export {
  createBrowserAuthHttp,
  type BrowserAuthHttpDependencies,
  type BrowserAuthRuntime,
} from '@place/browser-auth'

export const browserAuthHttp = placeWebBrowserAuth.http
export const placeLogin = createPlaceLogin(browserAuthHttp)
