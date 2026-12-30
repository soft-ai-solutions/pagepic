// Where a fresh picture waits for its editor tab: the browser's own database for
// this extension, on this computer. It is deleted when the tab is closed.

const NAME = "pagepic";
const PICTURES = "pictures";
// Which tab shows which picture: { tabId, id }.
const TABS = "tabs";
// Pictures that no open tab shows, and since when: { id, since }.
const WAITING = "waiting";
export const KEEP_MS = 24 * 60 * 60 * 1000;

function open(indexedDb) {
  return new Promise((resolve, reject) => {
    const request = indexedDb.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(PICTURES, { keyPath: "id" });
      request.result.createObjectStore(TABS, { keyPath: "tabId" });
      request.result.createObjectStore(WAITING, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function use(name, mode, work) {
  const database = await open(globalThis.indexedDB);
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(name, mode);
      const request = work(transaction.objectStore(name));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export const putPicture = (picture) => use(PICTURES, "readwrite", (store) => store.put(picture));
export const getPicture = (id) => use(PICTURES, "readonly", (store) => store.get(id));
const stopWaiting = (id) => use(WAITING, "readwrite", (store) => store.delete(id));

export async function deletePicture(id) {
  await use(PICTURES, "readwrite", (store) => store.delete(id));
  await stopWaiting(id);
}

export async function rememberTab(tabId, id) {
  await use(TABS, "readwrite", (store) => store.put({ tabId, id }));
  await stopWaiting(id);
}

/** The tab was closed: its picture goes, unless another tab shows it too. */
export async function forgetTab(tabId) {
  const entries = await use(TABS, "readonly", (store) => store.getAll());
  const closed = entries.find((entry) => entry.tabId === tabId);
  if (!closed) {
    return false;
  }
  await use(TABS, "readwrite", (store) => store.delete(tabId));
  if (entries.some((entry) => entry.tabId !== tabId && entry.id === closed.id)) {
    return false;
  }
  await deletePicture(closed.id);
  return true;
}

/** The browser starts: its tabs have new numbers now. */
export const forgetAllTabs = () => use(TABS, "readwrite", (store) => store.clear());

/**
 * Deletes what nobody looks at. A picture whose tab went away unnoticed (the
 * browser was closed or stopped) waits a day from the moment this is first seen,
 * because the browser can bring its tabs back. "openTabs" lists every open tab
 * as { tabId, id }; the id is empty for a tab that shows no picture.
 */
export async function cleanShelf(openTabs, now = Date.now()) {
  const known = new Map((await use(TABS, "readonly", (store) => store.getAll())).map(({ tabId, id }) => [tabId, id]));
  const shown = new Set();
  for (const { tabId, id } of openTabs) {
    if (id && known.get(tabId) !== id) {
      await rememberTab(tabId, id);
    }
    shown.add(id || known.get(tabId));
    known.delete(tabId);
  }
  for (const tabId of known.keys()) {
    await use(TABS, "readwrite", (store) => store.delete(tabId));
  }
  const waiting = new Map(
    (await use(WAITING, "readonly", (store) => store.getAll())).map(({ id, since }) => [id, since]),
  );
  // Only the names: the photographs themselves are never read here.
  const ids = await use(PICTURES, "readonly", (store) => store.getAllKeys());
  let deleted = 0;
  for (const id of ids) {
    const since = waiting.get(id);
    if (shown.has(id)) {
      await stopWaiting(id);
    } else if (since === undefined) {
      await use(WAITING, "readwrite", (store) => store.put({ id, since: now }));
    } else if (Math.abs(now - since) >= KEEP_MS) {
      await deletePicture(id);
      deleted += 1;
    }
  }
  return deleted;
}

/** Unique and unguessable. */
export function createPictureId(now = Date.now(), random = crypto.randomUUID()) {
  return `${now.toString(36)}-${random}`;
}
