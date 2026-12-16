// Offline review entries share one maintainable source. No bundler or network required.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { Script } from 'node:vm'
import assert from 'node:assert/strict'

const dir = dirname(fileURLToPath(new URL('../index.html', import.meta.url)))
const read = (path) => readFileSync(resolve(dir, path), 'utf8').replace(/\r\n/g, '\n')
const asset = (name, mime) =>
  'data:' +
  mime +
  ';base64,' +
  readFileSync(resolve(dir, '../../../../web/src/explore', name)).toString('base64')
const html = read('index.html')
const style = read('src/style.css').replace('../../../../../web/src/explore/coast.webp', () =>
  asset('coast.webp', 'image/webp'),
)
const story = read('src/story.js').replace(/^export /gm, '')
const ui = read('src/ui.js')
  .replace(/^import [\s\S]*?from ['"]\.\/story\.js['"];?\s*/, '')
  .replace('../../../../web/src/explore/waves.mp4', () => asset('waves.mp4', 'video/mp4'))
const code = "(() => {\n'use strict'\n" + story + '\n' + ui + '\n})();'
new Script(code)
const result = html
  .replace(/<link rel="stylesheet" href="src\/style\.css"\s*\/?>/, () => '<style>\n' + style + '\n</style>')
  .replace('<script type="module" src="src/ui.js"></script>', () => '<script>\n' + code + '\n</script>')
assert.ok(result.includes('data:image/webp;base64,') && result.includes('data:video/mp4;base64,'))
assert.equal((result.match(/<script>/g) || []).length, 1)
assert.equal((result.match(/<\/script>/g) || []).length, 1)
assert.ok(
  !/file:\/\/|[A-Z]:\\|<script[^>]*src=|(?:src|url)=[^>]*https?:|\.\.\/web\/|<link rel="stylesheet"/.test(
    result,
  ),
)
const files = ['standalone.html', '../index.html'].map((f) => resolve(dir, f))
const bytes = Buffer.from(result, 'utf8')
for (const file of files) {
  if (!process.argv.includes('--check')) writeFileSync(file, bytes)
  assert.ok(bytes.equals(readFileSync(file)), 'Standalone content differs. Rebuild both HTML entries.')
}
console.log(
  JSON.stringify({
    entries: files.length,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }),
)
