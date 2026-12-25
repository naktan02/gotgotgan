import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import test from 'node:test'

test('desktop build copies every control asset to its matching output directory', async () => {
  await promisify(execFile)(process.execPath, ['apps/member-connector/scripts/copy-desktop-assets.mjs'])
  for (const file of ['index.html', 'style.css', 'main.js', 'preload.cjs']) {
    const source = await readFile(new URL(`../../apps/member-connector/src/adapters/browser/electron/control/${file}`, import.meta.url))
    const output = await readFile(new URL(`../../apps/member-connector/dist/adapters/browser/electron/control/${file}`, import.meta.url))
    assert.deepEqual(output, source, file)
  }
})
