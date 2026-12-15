// One snapshot per origin. A late response from another tab must not overwrite a newer one.
export function snapshotTime(data) {
  return Date.parse(data?.lastAttemptAt || data?.generatedAt) || 0;
}

export async function browserSnapshot(validate, incoming) {
  const db = await new Promise((resolve,reject)=>{
    const request = indexedDB.open('dividend-observatory',1);
    request.onupgradeneeded = () => request.result.createObjectStore('snapshots');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx = db.transaction('snapshots',incoming?'readwrite':'readonly');
      const store = tx.objectStore('snapshots');
      const read = store.get('valuations-v1');
      let result;
      read.onsuccess = () => {
        try { result = validate(read.result); } catch { /* Discard incompatible local data. */ }
        if (incoming && snapshotTime(incoming) >= snapshotTime(result)) {
          result = incoming;
          store.put(incoming,'valuations-v1');
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
