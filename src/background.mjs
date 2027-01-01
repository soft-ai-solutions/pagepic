// Takes the pictures. It runs in the background, so the small window can close
// and the page keeps its full size and focus while it is photographed.
import {
  CaptureError,
  captureFullPage,
  captureVisibleArea,
  dataUrlToBlob,
  describePicture,
  describeScreen,
  pngSize,
  siteOf,
} from "./capture.mjs";
import { pageClosePicker, pagePickArea } from "./capture-page.mjs";
import { ERRORS } from "./errors.mjs";
import { loadWords, t } from "./i18n.mjs";
import {
  cleanShelf,
  createPictureId,
  deletePicture,
  forgetAllTabs,
  forgetTab,
  getPicture,
  putPicture,
  rememberTab,
} from "./shelf.mjs";

const api = globalThis.browser ?? globalThis.chrome;
const { action, commands, runtime, scripting, tabs, windows } = api;

const COMMANDS = {
  "capture-full": "full",
  "capture-visible": "visible",
  "capture-area": "area",
};

const EDITOR = runtime.getURL("editor.html");
// Closing the whole browser closes its windows too. If this still runs so long
// after a window was closed, the browser goes on without it.
const WINDOW_CLOSE_MS = 5_000;
const CLEAN_EVERY_MS = 60 * 60 * 1000;

// One picture at a time: { tabId, progress, abort } while a page is photographed.
let running = null;
// Tabs where a picture is being started. Of two quick presses the second is dropped.
const starting = new Set();

// Chromium runs a second copy of the extension for private windows, with a
// database in memory. Firefox runs one for both kinds: there a private picture
// never goes into the database, it waits here until its editor asks for it.
const isApart = (tab) => tab.incognito && runtime.getManifest().incognito !== "split";
const held = new Map(); // id: { tabId, record }

const errorCode = (error) => (Object.hasOwn(ERRORS, error?.code) || error?.code === "cancelled" ? error.code : "failed");

async function badge(tabId, text) {
  try {
    await action.setBadgeBackgroundColor({ color: "#b93c0b" });
    await action.setBadgeTextColor?.({ color: "#ffffff" });
    await action.setBadgeText({ tabId, text });
  } catch {
    // The tab is gone: there is nothing left to label.
  }
}

// The reason for a failure is the tooltip of the icon in that tab: people can read
// it, the browser keeps it while this worker sleeps, and it goes with the page.
async function setTooltip(tabId, key) {
  try {
    await loadWords();
    await action.setTitle({ tabId, title: t(key) });
  } catch {
    // The tab is gone.
  }
}

function showError(tab, code) {
  return Promise.all([setTooltip(tab.id, ERRORS[code]), badge(tab.id, "!")]);
}

function clearError(tabId) {
  return Promise.all([setTooltip(tabId, "extName"), badge(tabId, "")]);
}

/** Tells the failure of this tab once. */
async function takeError(tabId) {
  const tooltip = await Promise.resolve(action.getTitle({ tabId })).catch(() => "");
  await loadWords();
  const code = Object.keys(ERRORS).find((name) => t(ERRORS[name]) === tooltip);
  if (code) {
    await clearError(tabId);
  }
  return code ?? "";
}

/** Puts the picture on the shelf and opens it next to the page it shows. */
async function openEditor(tab, { picture, crop = null, truncated = false, isProtected = false, wantsCrop = false }) {
  const id = createPictureId();
  const record = {
    id,
    createdAt: Date.now(),
    title: tab.title || "",
    site: siteOf(tab.url),
    picture: { ...picture, shots: picture.shots.map((shot) => (typeof shot === "string" ? dataUrlToBlob(shot) : shot)) },
    crop,
    truncated,
    isProtected,
    wantsCrop,
  };
  if (isApart(tab)) {
    held.set(id, { tabId: null, record });
  } else {
    await putPicture(record);
  }
  let opened;
  try {
    opened = await tabs.create({
      url: `${EDITOR}#${id}`,
      windowId: tab.windowId,
      index: tab.index + 1,
      openerTabId: tab.id,
    });
  } catch (error) {
    // The page was closed meanwhile: no tab will ever show this picture.
    held.delete(id);
    await deletePicture(id);
    throw error;
  }
  if (held.has(id)) {
    held.get(id).tabId = opened.id;
  } else {
    await rememberTab(opened.id, id);
  }
}

async function photographScreen(tab, screen) {
  const shot = await captureVisibleArea({ tabs, tab });
  const size = pngSize(shot);
  const width = screen?.width ?? tab.width;
  return describeScreen({
    shot,
    width,
    height: size ? (size.height * width) / size.width : (screen?.height ?? tab.height),
  });
}

/** Resolves with the first photograph, so the caller knows that it works. */
function photographPage(tab) {
  const abort = new AbortController();
  running = { tabId: tab.id, progress: 0, abort };
  let hasStarted = false;
  return new Promise((started, failed) => {
    captureFullPage({
      tabs,
      scripting,
      tab,
      signal: abort.signal,
      onProgress: (progress) => {
        running.progress = progress;
        hasStarted = true;
        void badge(tab.id, `${Math.round(progress * 100)}%`);
        started();
      },
    })
      .then((capture) => openEditor(tab, { picture: describePicture(capture), truncated: capture.truncated }))
      .then(() => badge(tab.id, ""))
      .catch((error) => {
        failed(error); // no effect once it has started: then the icon tells it
        const code = errorCode(error);
        return hasStarted && code !== "cancelled" ? showError(tab, code) : clearError(tab.id);
      })
      .finally(() => {
        running = null;
      });
  });
}

/**
 * Some pages are closed to extensions (settings, extension stores). They cannot be
 * scrolled or drawn on, but the browser still gives what is on the screen: the
 * editor then says so, or opens with the box for cutting out the area.
 */
async function photographProtected(tab, error, how) {
  if (errorCode(error) !== "restricted") {
    throw error;
  }
  await openEditor(tab, { picture: await photographScreen(tab), ...how });
}

async function start(mode, tab) {
  if (running || starting.has(tab.id)) {
    return;
  }
  starting.add(tab.id);
  try {
    await begin(mode, tab);
  } finally {
    starting.delete(tab.id);
  }
}

async function begin(mode, tab) {
  void clearError(tab.id); // not awaited: a second press must find `running` set
  if (mode === "full") {
    await photographPage(tab).catch((error) => photographProtected(tab, error, { isProtected: true }));
  } else if (mode === "visible") {
    // An area selector left open must not be in the picture. A page that cannot
    // be reached has none.
    await scripting.executeScript({ target: { tabId: tab.id }, func: pageClosePicker }).catch(() => {});
    await openEditor(tab, { picture: await photographScreen(tab) });
  } else {
    await loadWords();
    await scripting
      .executeScript({
        target: { tabId: tab.id },
        func: pagePickArea,
        args: [{ hint: t("areaHint"), dir: t("@@bidi_dir") }],
      })
      .catch((error) => photographProtected(tab, new CaptureError("restricted", error), { wantsCrop: true }));
  }
}

async function openArea(tab, { area, screen }) {
  try {
    const picture = await photographScreen(tab, screen);
    const isWhole = area.width >= screen.width && area.height >= screen.height;
    await openEditor(tab, { picture, crop: isWhole ? null : area });
  } catch (error) {
    await showError(tab, errorCode(error));
  }
}

const answers = {
  async start({ mode, tabId }) {
    try {
      await start(mode, await tabs.get(tabId));
      return { ok: true };
    } catch (error) {
      await clearError(tabId); // the small window tells it
      return { ok: false, error: errorCode(error) };
    }
  },
  async state({ tabId }) {
    const error = await takeError(tabId);
    // A worker that was stopped in the middle left its last progress on the icon.
    if (!running && (await action.getBadgeText({ tabId })).endsWith("%")) {
      await badge(tabId, "");
    }
    return { running: running && { tabId: running.tabId, progress: running.progress }, error };
  },
  cancel() {
    running?.abort.abort();
    return { ok: true };
  },
  async area(message, sender) {
    if (sender.tab) {
      await openArea(sender.tab, message);
    }
    return { ok: true };
  },
  // The editor is open (again): this tab shows this picture now.
  async opened({ id }, sender) {
    if (sender.tab && !isApart(sender.tab)) {
      await rememberTab(sender.tab.id, id);
    }
    return { ok: true };
  },
  // Pages in private and container tabs of Firefox do not see this database.
  async picture({ id }) {
    return held.get(id)?.record ?? (await getPicture(id)) ?? null;
  },
};

runtime.onMessage.addListener((message, sender, respond) => {
  const answer = Object.hasOwn(answers, message?.type) ? answers[message.type] : null;
  if (!answer || sender.id !== runtime.id) {
    return false;
  }
  Promise.resolve(answer(message, sender)).then(respond, () => respond(null));
  return true; // the answer comes later
});

commands.onCommand.addListener(async (command, tab) => {
  const mode = COMMANDS[command];
  if (!mode || !tab) {
    return;
  }
  try {
    await start(mode, tab);
  } catch (error) {
    if (errorCode(error) !== "cancelled") {
      await showError(tab, errorCode(error));
      await action.openPopup?.({ windowId: tab.windowId }).catch(() => {});
    }
  }
});

// An editor tab is closed, alone or with its window: its picture goes too. Only
// closing the whole browser keeps it for a day, because the browser can bring its
// tabs back; this worker then stops before the wait is over.
tabs.onRemoved.addListener((tabId, { isWindowClosing }) => {
  for (const [id, { tabId: shownIn }] of held) {
    if (shownIn === tabId) {
      held.delete(id);
    }
  }
  const forget = () => void forgetTab(tabId).catch(() => {});
  if (isWindowClosing) {
    setTimeout(forget, WINDOW_CLOSE_MS);
  } else {
    forget();
  }
});

let cleanedAt = -Infinity;

/** Deletes pictures whose tab went away while nobody was looking. */
async function clean() {
  cleanedAt = Date.now();
  const open = await tabs.query({});
  await cleanShelf(
    open
      .filter((tab) => !isApart(tab))
      .map(({ id, url }) => ({ tabId: id, id: url?.startsWith(`${EDITOR}#`) ? url.slice(EDITOR.length + 1) : "" })),
  );
}

// These wake the worker while the browser is in use, so that the small window
// opens at once instead of waiting for a new process. It then sleeps again.
const stayReady = () => {
  if (Date.now() - cleanedAt >= CLEAN_EVERY_MS) {
    void clean().catch(() => {});
  }
};
tabs.onActivated.addListener(stayReady);
windows.onFocusChanged.addListener(stayReady);
runtime.onStartup.addListener(() => {
  void forgetAllTabs()
    .then(clean)
    .catch(() => {});
});
