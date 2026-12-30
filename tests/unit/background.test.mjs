// The background worker against a small stand-in for the browser.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pageClosePicker, pagePickArea, pagePrepare, pageRestore, pageShow } from "../../src/capture-page.mjs";
import { createIndexedDb } from "./fake-indexeddb.mjs";

const PNG = `data:image/png;base64,${(() => {
  const bytes = Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(bytes);
  bytes.writeUInt32BE(2000, 16);
  bytes.writeUInt32BE(1600, 20);
  return bytes.toString("base64");
})()}`;
const TAB = { id: 7, windowId: 1, index: 3, title: "A page", url: "https://a.test/x", width: 1000, height: 800 };

const listeners = {};
const event = (name) => ({ addListener: (listener) => { listeners[name] = listener; } });
let calls;
let refuses;
let isProtected; // closed to scripts, but the screen can be photographed
let contentHeight;
let hasPopup;
let isZoomed;
let badgeText; // what an earlier worker left on the icon
let incognito; // the manifest says "split" in Chromium, nothing in Firefox
let openTabs;
const tooltips = new Map();

const inPage = new Map([
  [pagePrepare, () => ({
    top: 0, contentHeight, viewHeight: 800, boxed: false, loadedAt: 1, screenWidth: 1000, screenHeight: 800,
    outputWidth: 1000, background: "#fff", area: { left: 0, top: 0, width: 1000, height: 800 }, isZoomed,
  })],
  [pageShow, (top) => ({ top: Math.min(top, contentHeight - 800), contentHeight, viewHeight: 800 })],
  [pageRestore, () => true],
  [pagePickArea, () => { calls.push(["pick"]); }],
  [pageClosePicker, () => { calls.push(["close picker"]); }],
]);

globalThis.chrome = {
  action: {
    setBadgeBackgroundColor: async () => {},
    setBadgeText: async ({ tabId, text }) => { calls.push(["badge", text, tabId]); },
    getBadgeText: async () => badgeText,
    setTitle: async ({ tabId, title }) => { tooltips.set(tabId, title); },
    getTitle: async ({ tabId }) => tooltips.get(tabId) ?? "extName",
    openPopup: async () => {
      hasPopup = true;
    },
  },
  commands: { onCommand: event("command") },
  i18n: { getMessage: (key) => key },
  runtime: {
    id: "me",
    getURL: (path) => `ext://${path}`,
    getManifest: () => ({ incognito }),
    onMessage: event("message"),
    onStartup: event("startup"),
  },
  scripting: {
    executeScript: async ({ func, args = [] }) => {
      if (refuses || isProtected) {
        throw new Error("Cannot access a chrome:// URL");
      }
      return [{ result: inPage.get(func)(...args) }];
    },
  },
  tabs: {
    get: async () => TAB,
    query: async (filter) => (filter.active ? [TAB] : openTabs),
    captureVisibleTab: async () => {
      if (refuses) {
        throw new Error("'activeTab' permission is required");
      }
      calls.push(["photograph"]);
      return PNG;
    },
    create: async (options) => {
      calls.push(["open", options]);
      return { id: 50 };
    },
    onRemoved: event("removed"),
    onActivated: event("activated"),
  },
  windows: { onFocusChanged: event("focus") },
};
const { getPicture } = await import("../../src/shelf.mjs");
await import("../../src/background.mjs");

const send = (message, sender = {}) =>
  new Promise((respond) => {
    const isAsync = listeners.message(message, { id: "me", ...sender }, respond);
    if (!isAsync) {
      respond("ignored");
    }
  });
const until = async (check) => {
  for (let i = 0; i < 200; i += 1) {
    const value = await check();
    if (value) {
      return value;
    }
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error("waited too long");
};
const opened = () => calls.find(([name]) => name === "open")?.[1];
const stored = async () => getPicture(opened().url.split("#")[1]);

describe("the background worker", () => {
  beforeEach(() => {
    globalThis.indexedDB = createIndexedDb();
    calls = [];
    refuses = false;
    isProtected = false;
    hasPopup = false;
    isZoomed = false;
    badgeText = "";
    incognito = "split";
    openTabs = [];
    tooltips.clear();
    contentHeight = 1500;
  });

  it("photographs the whole page and opens the picture next to it", async () => {
    assert.deepEqual(await send({ type: "start", mode: "full", tabId: 7 }), { ok: true });
    const { running } = await send({ type: "state", tabId: 7 });
    assert.equal(running.tabId, 7);
    const { url, ...place } = await until(opened);
    assert.match(url, /^ext:\/\/editor\.html#/);
    assert.deepEqual(place, { windowId: 1, index: 4, openerTabId: 7 });
    const record = await stored();
    assert.deepEqual([record.title, record.site, record.crop, record.truncated], ["A page", "a.test", null, false]);
    assert.ok(!JSON.stringify(record).includes("a.test/x"), "of the address only the site is kept");
    assert.deepEqual([record.picture.width, record.picture.height], [1000, 1500]);
    assert.ok(record.picture.shots.length === 2 && record.picture.shots.every((shot) => shot instanceof Blob));
    await until(async () => (await send({ type: "state", tabId: 7 })).running === null);
    assert.equal(calls.filter(([name]) => name === "badge").at(-1)[1], "");
  });

  it("takes one picture at a time, however fast the presses come", async () => {
    const answers = await Promise.all([1, 2, 3].map(() => send({ type: "start", mode: "full", tabId: 7 })));
    assert.ok(answers.every(({ ok }) => ok));
    await until(async () => (await send({ type: "state", tabId: 7 })).running === null);
    assert.equal(calls.filter(([name]) => name === "open").length, 1);
  });

  it("takes one picture of the visible part and of a protected page too, however fast the presses come", async () => {
    for (const [mode, closed] of [["visible", false], ["full", true]]) {
      calls = [];
      isProtected = closed;
      await Promise.all([1, 2].map(() => send({ type: "start", mode, tabId: 7 })));
      assert.equal(calls.filter(([name]) => name === "open").length, 1, mode);
      await send({ type: "start", mode, tabId: 7 });
      assert.equal(calls.filter(([name]) => name === "open").length, 2, "a later press counts again");
    }
  });

  it("keeps no picture when its tab cannot be opened", async () => {
    const { tabs } = globalThis.chrome;
    const { create, get } = tabs;
    tabs.create = async (options) => {
      calls.push(["open", options]);
      throw new Error("No tab with id: 7.");
    };
    try {
      assert.deepEqual(await send({ type: "start", mode: "visible", tabId: 7 }), { ok: false, error: "failed" });
      assert.equal(await stored(), undefined);
      incognito = undefined;
      calls = [];
      tabs.get = async () => ({ ...TAB, incognito: true });
      await send({ type: "start", mode: "visible", tabId: 7 });
      assert.equal(await send({ type: "picture", id: opened().url.split("#")[1] }), null, "a private one neither");
    } finally {
      Object.assign(tabs, { create, get });
    }
  });

  it("takes the progress of a stopped worker off the icon", async () => {
    badgeText = "40%";
    await send({ type: "state", tabId: 7 }); // nothing runs: a new worker knows of no picture
    assert.deepEqual(calls, [["badge", "", 7]]);
  });

  it("cancels quietly", async () => {
    contentHeight = 50_000;
    await send({ type: "start", mode: "full", tabId: 7 });
    await send({ type: "cancel" });
    const state = await until(async () => {
      const now = await send({ type: "state", tabId: 7 });
      return now.running ? null : now;
    });
    assert.equal(state.error, "");
    assert.equal(opened(), undefined);
  });

  it("photographs what is visible, at its real shape", async () => {
    await send({ type: "start", mode: "visible", tabId: 7 });
    const { picture } = await stored();
    assert.deepEqual([picture.width, picture.height, picture.shots.length], [1000, 800, 1]);
    const order = calls.map(([name]) => name).filter((name) => /pick|photo/.test(name));
    assert.deepEqual(order, ["close picker", "photograph"], "an open area selector is not in the picture");
  });

  it("asks for an area in the page and cuts the photograph there", async () => {
    await send({ type: "start", mode: "area", tabId: 7 });
    assert.deepEqual(calls.filter(([name]) => name === "pick").length, 1);
    const area = { x: 10, y: 20, width: 300, height: 200 };
    await send({ type: "area", area, screen: { width: 1000, height: 800 } }, { tab: TAB });
    assert.deepEqual((await stored()).crop, area);
    calls = [];
    await send({ type: "area", area: { x: 0, y: 0, width: 1000, height: 800 }, screen: { width: 1000, height: 800 } }, { tab: TAB });
    assert.equal((await stored()).crop, null, "the whole screen is not a cut");
  });

  it("says why a page cannot be photographed", async () => {
    refuses = true;
    for (const mode of ["full", "visible", "area"]) {
      assert.deepEqual(await send({ type: "start", mode, tabId: 7 }), { ok: false, error: "restricted" }, mode);
    }
    assert.equal((await send({ type: "state", tabId: 7 })).error, "", "told once, not again");
  });

  it("takes the visible part of a page that is closed to extensions, and says so", async () => {
    isProtected = true;
    assert.deepEqual(await send({ type: "start", mode: "full", tabId: 7 }), { ok: true });
    const record = await stored();
    assert.deepEqual([record.isProtected, record.wantsCrop, record.truncated, record.crop], [true, false, false, null]);
    assert.deepEqual([record.picture.width, record.picture.height, record.picture.shots.length], [1000, 800, 1]);
    assert.equal((await send({ type: "state", tabId: 7 })).running, null);
    assert.equal(calls.filter(([name]) => name === "badge").at(-1)[1], "", "no failure on the icon");
  });

  it("lets the editor cut out the area of a page that cannot be drawn on", async () => {
    isProtected = true;
    assert.deepEqual(await send({ type: "start", mode: "area", tabId: 7 }), { ok: true });
    const record = await stored();
    assert.deepEqual([record.isProtected, record.wantsCrop, record.crop], [false, true, null]);
    assert.equal(calls.filter(([name]) => name === "pick").length, 0);
  });

  it("an ordinary picture carries neither note nor open box", async () => {
    await send({ type: "start", mode: "visible", tabId: 7 });
    const record = await stored();
    assert.deepEqual([record.isProtected, record.wantsCrop], [false, false]);
  });

  it("a shortcut works without the small window, and opens it to explain a failure", async () => {
    await listeners.command("capture-visible", TAB);
    assert.ok(opened());
    refuses = true;
    await listeners.command("capture-visible", TAB);
    assert.equal(hasPopup, true);
    assert.equal(calls.filter(([name]) => name === "badge").at(-1)[1], "!");
    assert.equal(tooltips.get(7), "errorRestricted", "the icon itself says why");
    assert.equal((await send({ type: "state", tabId: 8 })).error, "", "not in another tab");
    assert.deepEqual(calls.filter(([name]) => name === "badge").at(-1), ["badge", "!", 7]);
    assert.equal((await send({ type: "state", tabId: 7 })).error, "restricted");
    assert.deepEqual(calls.filter(([name]) => name === "badge").at(-1), ["badge", "", 7]);
    assert.equal((await send({ type: "state", tabId: 7 })).error, "", "told once");
    await listeners.command("unknown", TAB);
    await listeners.command("capture-full", undefined);
  });

  it("asks to undo the enlargement of a page before the whole of it is photographed", async () => {
    isZoomed = true;
    assert.deepEqual(await send({ type: "start", mode: "full", tabId: 7 }), { ok: false, error: "zoomed" });
    assert.equal(calls.filter(([name]) => name === "photograph").length, 0);
  });

  it("deletes the picture with its tab", async () => {
    await send({ type: "start", mode: "visible", tabId: 7 });
    const id = opened().url.split("#")[1];
    listeners.removed(50, { isWindowClosing: false });
    await until(async () => !(await getPicture(id)));
  });

  it("deletes the picture with its window, unless the whole browser closes", async () => {
    await send({ type: "start", mode: "visible", tabId: 7 });
    const id = opened().url.split("#")[1];
    const waits = [];
    const { setTimeout: realTimeout } = globalThis;
    globalThis.setTimeout = (work, ms, ...rest) => (ms >= 1_000 ? waits.push(work) : realTimeout(work, ms, ...rest));
    listeners.removed(50, { isWindowClosing: true });
    globalThis.setTimeout = realTimeout;
    await new Promise((done) => setTimeout(done, 30));
    assert.ok(await getPicture(id), "a closing browser stops here and can bring the tab back");
    assert.equal(waits.length, 1);
    waits[0](); // the browser goes on without this window
    await until(async () => !(await getPicture(id)));
  });

  it("never writes a private picture to the shared database of Firefox", async () => {
    incognito = undefined;
    const tab = { ...TAB, incognito: true };
    const { tabs } = globalThis.chrome;
    const { get } = tabs;
    tabs.get = async () => tab;
    await send({ type: "start", mode: "visible", tabId: 7 });
    tabs.get = get;
    const id = opened().url.split("#")[1];
    await send({ type: "opened", id }, { tab: { id: 50, incognito: true } });
    const rows = [...globalThis.indexedDB.stores.values()].flatMap((store) => [...store.rows.values()]);
    assert.deepEqual(rows, []);
    assert.equal((await send({ type: "picture", id })).title, "A page", "its editor asks for it");
    listeners.removed(50, { isWindowClosing: true });
    assert.equal(await send({ type: "picture", id }), null);
  });

  it("finds pictures without a tab, and leaves those of open tabs alone", async () => {
    await send({ type: "start", mode: "visible", tabId: 7 });
    const id = opened().url.split("#")[1];
    const { now } = Date;
    const day = 24 * 60 * 60 * 1000;
    const settle = () => new Promise((done) => setTimeout(done, 80));
    openTabs = [{ id: 90, url: `ext://editor.html#${id}` }, { id: 91 }];
    listeners.startup();
    await settle();
    for (const days of [2, 4]) {
      Date.now = () => now() + days * day;
      listeners.activated();
      await settle();
    }
    assert.ok(await getPicture(id), "its tab came back with another number");
    openTabs = [{ id: 91 }];
    for (const days of [6, 8]) {
      Date.now = () => now() + days * day;
      listeners.activated();
      await settle();
    }
    Date.now = now;
    assert.equal(await getPicture(id), undefined);
  });

  it("remembers an editor tab that was opened again", async () => {
    await send({ type: "start", mode: "visible", tabId: 7 });
    const id = opened().url.split("#")[1];
    await send({ type: "opened", id }, { tab: { id: 60 } });
    listeners.removed(50, { isWindowClosing: false });
    await new Promise((done) => setTimeout(done, 30));
    assert.equal((await send({ type: "picture", id })).id, id, "still shown in tab 60");
    assert.equal(await send({ type: "picture", id: "none" }), null);
  });

  it("listens to nobody else", async () => {
    assert.equal(await send({ type: "state" }, { id: "stranger" }), "ignored");
    assert.equal(await send({ type: "toString" }), "ignored");
    assert.equal(await send(null), "ignored");
    listeners.startup();
    listeners.activated();
    listeners.focus();
  });
});
