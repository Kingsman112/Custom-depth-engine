function database() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('focalis-studio', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('projects', { keyPath: 'name' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function transaction(method, arg) {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        'projects',
        ['get', 'getAllKeys'].includes(method) ? 'readonly' : 'readwrite',
      )
      const req = tx.objectStore('projects')[method](arg)
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error || Error('Could not save locally. Check device storage.'))
    })
  } finally {
    db.close()
  }
}
export const projects = {
  list: () => transaction('getAllKeys'),
  // Keep all three together. IndexedDB's structured clone preserves shared layer buffers.
  save: (name, file, estimate, { value, past, future }) =>
    transaction('put', { name, file, estimate, state: value, history: { past, future }, version: 1 }),
  open: (name) => transaction('get', name),
  remove: (name) => transaction('delete', name),
}
