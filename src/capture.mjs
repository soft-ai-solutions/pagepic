// Photographs of the current tab: the visible part, or the whole page.
//
// A whole page is scrolled step by step and photographed with
// tabs.captureVisibleTab. Everything stays in this browser: nothing is uploaded,
// and only the tab the user started on can be read ("activeTab"). This file runs
// in the background worker, so nothing here may touch a document; the pictures
// are put together in paint.mjs.

import { pagePrepare, pageRestore, pageShow } from "./capture-page.mjs";

// Chromium allows two captureVisibleTab calls per second.
export const CAPTURE_INTERVAL_MS = 520;
// Longest page that is photographed, in CSS pixels. Endless feeds stop here.
export const MAX_PAGE_HEIGHT = 60_000;
// Neighbouring pictures share a few pixels, so rounding never leaves a seam.
export const TILE_OVERLAP = 2;
// Stops a page that keeps growing or barely scrolls.
const MAX_ROUNDS = 300;
const CAPTURE_ATTEMPTS = 4;
// A window that changes its size: wait for it, then measure the page again.
const RESIZE_ATTEMPTS = 8;
// How often a capture goes on after the page put itself back (a stalled computer).
const MAX_RESUMES = 5;
const FULL_PAGE_ATTEMPTS = 2;

export class CaptureError extends Error {
  // code: "cancelled", or one of errors.mjs
  constructor(code, cause) {
    super(code, cause === undefined ? undefined : { cause });
    this.name = "CaptureError";
    this.code = code;
  }
}

// ---------- pure helpers ----------

/**
 * Where each piece of each picture goes. Coordinates are CSS pixels: "from" in
 * the photographed screen, "to" in the finished picture.
 */
export function planPieces(page, tops) {
  const { area, boxed, outputWidth, screenHeight } = page;
  const areaBottom = area.top + area.height;
  // The first picture also shows what is above and beside a scrolling box.
  const pieces = [
    {
      tile: 0,
      from: { x: 0, y: 0, width: outputWidth, height: areaBottom },
      toY: 0,
    },
  ];
  for (let tile = 1; tile < tops.length; tile += 1) {
    pieces.push({
      tile,
      from: { x: area.left, y: area.top, width: area.width, height: area.height },
      toY: area.top + tops[tile],
    });
  }
  if (boxed && screenHeight > areaBottom) {
    pieces.push({
      tile: tops.length - 1,
      from: {
        x: 0,
        y: areaBottom,
        width: outputWidth,
        height: screenHeight - areaBottom,
      },
      toY: areaBottom + tops.at(-1),
    });
  }
  return pieces;
}

const pad = (number) => String(number).padStart(2, "0");

/** The site of an address: all that is kept of it. */
export function siteOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return ""; // a tab without a readable address
  }
}

/** "pagepic-example.com-2026-12-23-140509", a file name on every system. */
export function pictureName(site, date = new Date()) {
  const safeHost = site
    .replace(/^www\./, "")
    .replace(/[^a-z0-9.-]+/gi, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80);
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())];
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad);
  return ["pagepic", safeHost, ...day, time.join("")].filter(Boolean).join("-");
}

/** Turns a base64 data URL into a Blob without a network-style request. */
export function dataUrlToBlob(dataUrl) {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl || "");
  if (!match) {
    throw new CaptureError("failed");
  }
  const text = atob(match[2]);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i);
  }
  return new Blob([bytes], { type: match[1] });
}

/** Width and height from the header of a PNG data URL; null when it is none. */
export function pngSize(dataUrl) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]{32})/.exec(dataUrl || "");
  if (!match) {
    return null;
  }
  const bytes = Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * Does a picture show the whole screen the page was measured on? A bar that
 * slides in or a resized window would otherwise leave a blank strip.
 */
export function showsWholeScreen(size, { screenWidth, screenHeight }) {
  if (!size) {
    return true; // unknown: composeImage() will tell
  }
  const pixelRatio = size.width / screenWidth;
  const slack = Math.max(4, 3 * pixelRatio);
  return Math.abs(size.height - screenHeight * pixelRatio) <= slack;
}

// ---------- capture ----------

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** One rate-limited camera per browser window. */
function createCamera({ tabs, tab, sleep, now }) {
  let lastShot = -Infinity;

  // captureVisibleTab photographs whatever tab is in front: never keep a
  // picture of a tab the user did not ask for.
  async function assertStillInFront() {
    const [front] = await tabs.query({ active: true, windowId: tab.windowId });
    if (front?.id !== tab.id) {
      throw new CaptureError("changed");
    }
  }

  return async function shoot() {
    for (let attempt = 1; ; attempt += 1) {
      const pause = lastShot + CAPTURE_INTERVAL_MS - now();
      if (pause > 0) {
        await sleep(pause);
      }
      await assertStillInFront();
      lastShot = now();
      let dataUrl;
      try {
        dataUrl = await tabs.captureVisibleTab(tab.windowId, { format: "png" });
      } catch (error) {
        const isBusy = /MAX_CAPTURE_VISIBLE_TAB_CALLS|quota/i.test(
          error?.message || "",
        );
        if (isBusy && attempt < CAPTURE_ATTEMPTS) {
          await sleep(CAPTURE_INTERVAL_MS);
          continue;
        }
        throw new CaptureError(isBusy ? "failed" : "restricted", error);
      }
      await assertStillInFront();
      if (!dataUrl) {
        throw new CaptureError("failed");
      }
      return dataUrl;
    }
  };
}

export async function captureVisibleArea({
  tabs,
  tab,
  sleep = wait,
  now = Date.now,
}) {
  return createCamera({ tabs, tab, sleep, now })();
}

/**
 * Photographs the whole page. Returns { page, tops, shots, truncated }:
 * the raw pictures and where they belong; composeImage() joins them. When the
 * window keeps another size, the same page is measured and taken again.
 */
export async function captureFullPage(options) {
  let loadedAt;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await captureOnce(options, loadedAt);
    } catch (error) {
      if (!error?.retryPage || attempt === FULL_PAGE_ATTEMPTS) {
        throw error;
      }
      ({ loadedAt } = error.retryPage);
    }
  }
}

/** Same document, same size on the screen: earlier pictures still fit. */
function isSameView(a, b) {
  return (
    ["loadedAt", "boxed", "outputWidth", "screenWidth", "screenHeight"].every(
      (key) => a[key] === b[key],
    ) &&
    ["left", "top", "width", "height"].every((key) => a.area[key] === b.area[key])
  );
}

/** "changed", but the same page may be tried once more. */
const interrupted = (page) =>
  Object.assign(new CaptureError("changed"), { retryPage: page });

async function captureOnce({
  tabs,
  scripting,
  tab,
  signal,
  onProgress = () => {},
  sleep = wait,
  now = Date.now,
  idleMs = 8_000,
}, expectedLoad) {
  const run = async (func, ...args) => {
    const [injection] = await scripting.executeScript({
      target: { tabId: tab.id },
      func,
      args,
    });
    if (injection?.error) {
      throw new CaptureError("failed", injection.error); // Firefox: an error inside the page
    }
    return injection?.result ?? null;
  };
  const stopIfCancelled = () => {
    if (signal?.aborted) {
      throw new CaptureError("cancelled");
    }
  };

  stopIfCancelled();
  let page;
  try {
    page = await run(pagePrepare, idleMs);
  } catch (error) {
    throw error instanceof CaptureError ? error : new CaptureError("restricted", error);
  }
  if (page?.isZoomed) {
    await run(pageRestore).catch(() => {});
    throw new CaptureError("zoomed");
  }
  if (!page || !(page.area.height > 0) || !(page.outputWidth > 0)) {
    await run(pageRestore).catch(() => {});
    throw new CaptureError("failed");
  }

  if (expectedLoad !== undefined && page.loadedAt !== expectedLoad) {
    await run(pageRestore).catch(() => {});
    throw new CaptureError("changed"); // another page, or this one reloaded
  }

  const takePicture = createCamera({ tabs, tab, sleep, now });
  const step = Math.max(1, Math.floor(page.area.height) - TILE_OVERLAP);
  const endOf = (contentHeight) =>
    Math.max(0, Math.min(contentHeight, MAX_PAGE_HEIGHT) - page.viewHeight);
  const tops = [];
  const shots = [];
  let { contentHeight } = page;
  let next = 0;
  let resumes = 0;

  const show = async (top, isLast) => {
    try {
      return await run(pageShow, top, shots.length === 0, isLast);
    } catch (error) {
      throw new CaptureError("changed", error);
    }
  };
  // The page puts itself back when it hears nothing for a while. If it is still
  // the same page, go on there; the last picture may already show it put back.
  const resume = async () => {
    resumes += 1;
    let again = null;
    if (resumes <= MAX_RESUMES) {
      again = await run(pagePrepare, idleMs).catch(() => null);
    }
    if (!again || !isSameView(again, page)) {
      throw interrupted(page);
    }
    if (shots.length > 0) {
      shots.pop();
      next = tops.pop();
    }
  };
  // null: the page put itself back meanwhile.
  const photograph = async (top, isLast) => {
    for (let attempt = 1; ; attempt += 1) {
      const shot = await takePicture();
      if (showsWholeScreen(pngSize(shot), page)) {
        return shot;
      }
      if (attempt === RESIZE_ATTEMPTS) {
        throw interrupted(page);
      }
      stopIfCancelled();
      if (!(await show(top, isLast))) {
        return null;
      }
    }
  };

  let isDone = false;
  try {
    for (let round = 0; round < MAX_ROUNDS && !isDone; round += 1) {
      stopIfCancelled();
      const end = endOf(contentHeight);
      const isLast = next >= end;
      const view = await show(Math.min(next, end), isLast);
      if (!view) {
        await resume();
        continue;
      }
      if (view.isZoomed) {
        throw new CaptureError("zoomed");
      }
      if (view.isRescaled) {
        throw interrupted(page);
      }
      contentHeight = view.contentHeight;
      if (isLast && endOf(contentHeight) > next) {
        continue; // it grew while loading, so this is not the last part
      }
      stopIfCancelled();
      const isStuck = shots.length > 0 && view.top <= tops.at(-1);
      if (!isStuck) {
        const shot = await photograph(view.top, isLast);
        if (!shot) {
          await resume();
          continue;
        }
        shots.push(shot);
        tops.push(view.top);
        onProgress(end > 0 ? Math.min(1, view.top / end) : 1);
      }
      if (isLast || isStuck) {
        isDone = await run(pageRestore).catch(() => false);
        if (!isDone) {
          await resume();
        }
        continue;
      }
      next = view.top + step;
    }
  } finally {
    // After an error, or when a page never stops growing.
    if (!isDone) {
      isDone = await run(pageRestore).catch(() => false);
    }
  }
  if (!isDone || shots.length === 0) {
    throw interrupted(page);
  }
  const seen = tops.at(-1) + page.viewHeight;
  return { page, tops, shots, truncated: contentHeight - seen > TILE_OVERLAP };
}

/**
 * What the pictures of captureFullPage() add up to: a size in CSS pixels, the
 * pictures, and where each piece goes.
 */
export function describePicture({ page, tops, shots }) {
  // Positions are relative to the first picture.
  const offsets = tops.map((top) => top - tops[0]);
  return {
    width: page.outputWidth,
    height: (page.boxed ? page.screenHeight : page.area.height) + offsets.at(-1),
    screenWidth: page.screenWidth,
    background: page.background,
    pieces: planPieces(page, offsets),
    shots,
  };
}

/** The same for one picture of the visible area. */
export function describeScreen({ shot, width, height }) {
  return {
    width,
    height,
    screenWidth: width,
    background: "#fff",
    pieces: [{ tile: 0, from: { x: 0, y: 0, width, height }, toY: 0 }],
    shots: [shot],
  };
}
