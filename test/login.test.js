import assert from 'node:assert/strict'
import test from 'node:test'
import { unlock } from '../login.js'

const storage = (available, decryptString) => ({ isEncryptionAvailable: () => available, decryptString })
const saved = Buffer.from('secret').toString('base64')

test('a saved login survives Windows being unable to decrypt', () => {
  assert.deepEqual(unlock(storage(false, () => { throw new Error() }), saved), { token: null, locked: true })
  assert.deepEqual(unlock(storage(true, (b) => b.toString()), saved), { token: 'secret', locked: false })
  assert.deepEqual(unlock(storage(true, () => { throw new Error('damaged') }), saved), { token: null, locked: false })
  assert.deepEqual(unlock(storage(false), undefined), { token: null, locked: false })
})
