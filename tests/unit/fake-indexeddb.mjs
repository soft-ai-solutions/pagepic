// Just enough of IndexedDB for shelf.mjs: stores with a key path, copies in and out.
export function createIndexedDb() {
  const stores = new Map();
  const later = (work) => setTimeout(work, 0);
  const objectStore = (name) => {
    const { keyPath, rows } = stores.get(name);
    const answer = (result) => ({ result });
    return {
      put: (row) => answer(rows.set(row[keyPath], structuredClone(row)) && undefined),
      get: (key) => answer(structuredClone(rows.get(key))),
      getAll: () => answer([...rows.values()].map((row) => structuredClone(row))),
      getAllKeys: () => answer([...rows.keys()]),
      delete: (key) => answer(void rows.delete(key)),
      clear: () => answer(void rows.clear()),
    };
  };
  const database = {
    createObjectStore: (name, { keyPath }) => stores.set(name, { keyPath, rows: new Map() }),
    transaction(name) {
      const transaction = { objectStore: () => objectStore(name) };
      later(() => transaction.oncomplete());
      return transaction;
    },
    close() {},
  };
  return {
    stores,
    open() {
      const request = { result: database };
      later(() => {
        if (stores.size === 0) {
          request.onupgradeneeded();
        }
        request.onsuccess();
      });
      return request;
    },
  };
}
