import { prepareAdminSessionDatabase } from '../../platform/database/prepare-database.js'

try {
  const result = await prepareAdminSessionDatabase()
  process.stdout.write(JSON.stringify(result) + '\n')
  if (!result.ok) process.exitCode = 1
} catch {
  process.stderr.write('Admin session database preparation failed; credentials omitted.\n')
  process.exitCode = 1
}
