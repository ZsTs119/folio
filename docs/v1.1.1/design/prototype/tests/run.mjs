import assert from 'node:assert/strict'
import checkContract from './contract.js'
import {
  cases,
  exceptions,
  initial,
  asset,
  catalog,
  entries,
  waiting,
  change,
  route,
  stamp,
  span,
} from '../src/story.js'
let passed = 0
function test(name, check) {
  check()
  passed++
  console.log('ok', name)
}
test('prototype markup, paired boards and visual parameters agree', () => checkContract(cases, exceptions))
test('scene and input boundaries', () => {
  assert.equal(Object.keys(cases).length, 5)
  assert.equal(route('#untrusted'), 'names')
  assert.equal(route('#scrub'), 'scrub')
  assert.equal(new Set(catalog.map((x) => x.id)).size, 16)
  assert.equal(asset(1).video, true)
  assert.equal(stamp(3.5), '00:03')
  assert.equal(span(-1), 0)
  assert.equal(span(100), 5.999)
})
test('scope change keeps the visible result coherent', () => {
  let s = initial('incoming')
  s = change(s, 'scope', 'lighthouse')
  assert.deepEqual(entries(s), [2])
  s = change(s, 'receive', 1)
  assert.deepEqual(waiting(s), [6])
  s = change(s, 'accept', [6])
  assert.deepEqual(entries(s), [6, 2])
  assert.equal(entries(change(s, 'scope', 'all')).length, 9)
})
test('duplicate delivery and withdrawal', () => {
  let s = initial('incoming')
  s = change(s, 'receive', 1)
  assert.equal(waiting(s).length, 5)
  s = change(s, 'receive', 2)
  assert.equal(waiting(s).length, 12)
  const retry = change(s, 'receive', 2)
  assert.deepEqual(waiting(retry), waiting(s))
  s = change(retry, 'withdraw')
  assert.equal(waiting(s).length, 11)
  assert.equal(waiting(change(s, 'receive', 2)).length, 11)
})
test('acknowledging an earlier batch does not hide later IDs', () => {
  let s = change(initial('incoming'), 'receive', 1)
  const first = waiting(s)
  s = change(s, 'receive', 2)
  s = change(s, 'accept', first)
  assert.equal(entries(s).length, 9)
  assert.equal(waiting(s).length, 7)
  assert.deepEqual(s.selected, [2, 3])
})
test('snapshot, exclusions, failure and recovery', () => {
  let s = change(initial('incoming'), 'all')
  s = change(s, 'pick', { id: 1, add: true })
  s = change(change(s, 'receive', 1), 'receive', 2)
  s = change(s, 'fail')
  assert.equal(s.retry, true)
  assert.equal(entries(s).length, 4)
  const list = waiting(s)
  s = change(s, 'accept', list)
  assert.equal(s.retry, false)
  assert.equal(entries(s).length, 16)
  assert.equal(waiting(s).length, 0)
  assert.deepEqual(s.selected, [2, 3, 4])
  assert.deepEqual(change(s, 'accept', list), s)
})
test('multi-selection and scrub handoff survive preview navigation', () => {
  let s = change(initial('names'), 'all')
  s = change(s, 'view', { id: 1, time: 3 })
  assert.deepEqual(s.viewer, { id: 1, time: 3 })
  assert.equal(change(s, 'next', -1), s)
  s = change(s, 'next', 1)
  assert.deepEqual(s.viewer, { id: 2, time: 0 })
  assert.deepEqual(change(s, 'next', -1).viewer, { id: 1, time: 0 })
  s = change(s, 'close')
  assert.equal(s.viewer, null)
  assert.deepEqual(s.selected, [1, 2, 3, 4])
})
test('three display states keep the same item IDs', () => {
  let s = initial('images')
  for (const step of [0, 1, 2, 0]) {
    assert.equal(s.step, step)
    assert.deepEqual(entries(s), [1, 2, 3, 4])
    if (step === 0) assert.equal(change(s, 'view', { id: 1 }).viewer, null)
    s = change(s, 'step')
  }
})
test('all six exception states have exits; reset is deterministic', () => {
  for (const id of Object.keys(exceptions)) {
    let s = change(initial('recovery'), 'issue', id)
    assert.equal(change(s, 'view', { id: 1 }).viewer, null)
    s = change(s, 'recover')
    assert.deepEqual(entries(s), [1, 2, 3, 4])
    assert.equal(s.issue, '')
  }
  assert.equal(initial('recovery').issue, 'offline')
  assert.equal(waiting(initial('incoming')).length, 0)
})
test('withdrawing the last match removes a failed notice without touching selection', () => {
  let s = change(initial('incoming'), 'receive', 1)
  s = change(s, 'fail')
  while (waiting(s).length) s = change(s, 'withdraw')
  assert.equal(s.retry, false)
  assert.deepEqual(s.selected, [2, 3])
  assert.deepEqual(entries(change(s, 'receive', 1)), [1, 2, 3, 4])
  assert.deepEqual(waiting(change(s, 'receive', 1)), [])
})
test('returning to the skeleton clears the demo selection', () => {
  let s = initial('images')
  s = change(change(s, 'step'), 'all')
  assert.equal(s.selected.length, 4)
  s = change(change(s, 'step'), 'step')
  assert.equal(s.step, 0)
  assert.deepEqual(s.selected, [])
})
console.log(passed + ' scenario checks passed')
