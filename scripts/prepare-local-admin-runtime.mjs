import {randomBytes} from 'node:crypto'
import {readFile, writeFile} from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const runtime = path.join(root, '.runtime/local')
const clientId = process.env.PLACE_LOCAL_ADMIN_OIDC_CLIENT_ID
if (!clientId || !/^[A-Za-z0-9._~-]{8,512}$/.test(clientId)) throw new Error('Admin client ID is required')
const values = Object.fromEntries((await readFile(path.join(runtime, 'compose.env'), 'utf8'))
  .split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => {
    const separator = line.indexOf('=')
    return [line.slice(0, separator), line.slice(separator + 1)]
  }))
const secrets = path.join(runtime, 'secrets')
const adminSecret = await readFile(path.join(secrets, 'place_admin_oidc_client_secret'), 'utf8')
if (!adminSecret.trim()) throw new Error('Admin client secret has not been provisioned')
const hostPath = file => file.replaceAll('\\', '/')
async function once(file, generate) {
  try {return (await readFile(file, 'utf8')).trim()}
  catch (error) {if (error.code !== 'ENOENT') throw error}
  const value = generate()
  await writeFile(file, value + '\n', {encoding:'utf8', mode:0o600, flag:'wx'})
  return value
}
const databaseFile = path.join(secrets, 'place_admin_database_url')
const memberUrl = new URL((await readFile(values.PLACE_DATABASE_URL_FILE, 'utf8')).trim())
await once(databaseFile, () => {
  memberUrl.username = 'place_admin_sessions'
  memberUrl.password = randomBytes(32).toString('base64url')
  return memberUrl.href
})
const keyringFile = path.join(secrets, 'place_admin_oidc_encryption_keyring')
await once(keyringFile, () => JSON.stringify({
  activeKeyId:'admin-local-1', keys:[{id:'admin-local-1',value:randomBytes(32).toString('base64url')}],
}))
const environment = Object.fromEntries(Object.entries(values)
  .filter(([key]) => key.startsWith('PLACE_OIDC_'))
  .map(([key,value]) => [key.replace('PLACE_', 'PLACE_ADMIN_'),value]))
const origin = new URL(values.PLACE_OIDC_CALLBACK_URL).origin
const adminOrigin = new URL(origin); adminOrigin.port = values.PLACE_ADMIN_WEB_PUBLISHED_PORT
Object.assign(environment, {
  PLACE_ADMIN_OIDC_CLIENT_ID:clientId,
  PLACE_ADMIN_OIDC_CALLBACK_URL:adminOrigin.origin + '/api/auth/oidc/callback',
  PLACE_ADMIN_OIDC_CLIENT_SECRET_FILE:hostPath(path.join(secrets,'place_admin_oidc_client_secret')),
  PLACE_ADMIN_OIDC_ENCRYPTION_KEYRING_FILE:hostPath(keyringFile),
  PLACE_ADMIN_DATABASE_URL_FILE:hostPath(databaseFile),
  PLACE_ADMIN_BACKEND_TIMEOUT_MILLISECONDS:'5000',
})
delete environment.PLACE_ADMIN_OIDC_AUDIENCE
delete environment.PLACE_ADMIN_OIDC_JWKS_URI
await writeFile(path.join(runtime,'admin.env'),
  Object.entries(environment).map(([key,value]) => `${key}=${value}`).join('\n') + '\n',
  {encoding:'utf8',mode:0o600})
console.log('Admin runtime prepared; existing secrets retained')
