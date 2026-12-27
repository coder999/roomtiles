// The saved login: a refresh token encrypted by Windows for this user account.

/** -> { token, locked }. locked: Windows cannot decrypt right now, so the saved login must be kept for later. */
export function unlock(safeStorage, saved) {
  if (!saved) return { token: null, locked: false }
  if (!safeStorage.isEncryptionAvailable()) return { token: null, locked: true }
  try { return { token: safeStorage.decryptString(Buffer.from(saved, 'base64')), locked: false } } catch { return { token: null, locked: false } }
}
