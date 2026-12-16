// Static handoff invariants. Interaction, layout and performance still need live checks.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export default function checkContract(cases, exceptions) {
  const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const tokens = JSON.parse(read('../folio-design-tokens.json'))
  const components = JSON.parse(read('../folio-component-spec.json'))
  const manifest = JSON.parse(read('../manifest.json'))
  const html = read('index.html')
  const css = read('src/style.css')
  const ui = read('src/ui.js')
  const ids = Array.from(html.matchAll(/\bid="([a-zA-Z]+)"/g), (m) => m[1])
  assert.equal(new Set(ids).size, ids.length)
  for (const match of ui.matchAll(/\bel\('([A-Za-z]+)'\)/g)) {
    assert.ok(ids.includes(match[1]), 'Missing interactive anchor ' + match[1])
  }
  assert.match(html, /name="prototype-default-screen" content="P-001"/)
  assert.equal(html.match(/role="tooltip"/g)?.length, 1)
  assert.ok(!html.includes(' title="') && !ui.includes('.title ='))
  assert.ok(html.includes('aria-live="polite"') && html.includes('aria-labelledby="viewName"'))
  assert.equal(Object.keys(exceptions).length, 6)
  assert.equal(components.length, 6)
  for (const component of components) {
    assert.ok(Object.hasOwn(tokens.components, component.token))
    assert.deepEqual(
      component.acceptance,
      component.requirements.map((id) => 'V-' + id),
    )
  }
  for (const [name, scene] of Object.entries(cases)) {
    const plates = manifest.images.filter((entry) => entry.slug === name)
    assert.deepEqual(plates.map((p) => p.mode).sort(), ['dark', 'light'])
    for (const p of plates) assert.deepEqual(p.requires, scene[2].split(' '))
  }
  const [light, dark] = css.split("html[data-theme='dark']")
  for (const mode of ['light', 'dark']) {
    const source = mode === 'light' ? light : dark.split('}')[0]
    for (const key of ['canvas', 'ink', 'secondary', 'tint', 'rule', 'action', 'ring', 'glass']) {
      assert.ok(source.includes(tokens.css[key] + ': ' + tokens.primitive[mode][key]), mode + ' ' + key)
    }
  }
  assert.ok(css.includes(tokens.components.scrub.bg))
  assert.ok(css.includes('prefers-reduced-motion: reduce') && css.includes('pointer: coarse'))
  assert.ok(ui.includes('}, ' + tokens.motion.hoverDelay + ')'))
  assert.ok(ui.includes('}, ' + tokens.motion.scrubDelay + ')'))
}
