// The README's settings example must stay something the app accepts.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { describe } from '../ui/model.js'

test('the README settings example works', () => {
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const { rooms } = JSON.parse(readme.match(/```json\n([\s\S]*?)```/)[1])
  const fridge = rooms[0].items.find((i) => i.as)
  assert.equal(describe(fridge.id, { state: 'on', attributes: { device_class: fridge.as } }).text, 'No power')
  for (const [, file] of readme.matchAll(/(?:\]\(|src=")((?!http|#)[^)"]+)/g)) assert.ok(fs.existsSync(new URL('../' + file, import.meta.url)), file)
})
