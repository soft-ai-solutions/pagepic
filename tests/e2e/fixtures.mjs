import { test as base, expect, chromium } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const EXTENSION_DIR = path.join(ROOT, "dist/e2e-chromium");
export const messagesOf = (locale) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `src/_locales/${locale}/messages.json`), "utf8"));
export const LOCALES = fs.readdirSync(path.join(ROOT, "src/_locales")).filter((name) => !name.startsWith("."));
const MESSAGES = messagesOf("en");
export const msg = (key, ...values) =>
  MESSAGES[key].message.replace(/\$(\d)/g, (_, n) => String(values[n - 1]));

// Chromium derives the extension ID from the manifest "key": sha256 -> first 32 hex digits -> a..p.
function extensionIdFromKey(key) {
  const hash = crypto.createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32);
  return [...hash].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join("");
}

const VIEW = { width: 800, height: 600 };

/**
 * macOS gives a program its language only as an argument that Playwright does not let through,
 * so a small script starts the browser with it. No setting of the computer changes.
 */
export function chromiumIn(locale) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pagepic-")), "chromium");
  // The browser takes the language for an address too, and opens only one: about:blank has to go.
  const script = `#!/bin/sh
for argument; do
  shift
  [ "$argument" = "about:blank" ] || set -- "$@" "$argument"
done
exec "${chromium.executablePath()}" -AppleLanguages "(${locale})" "$@"
`;
  fs.writeFileSync(file, script, { mode: 0o755 });
  return file;
}

export const test = base.extend({
  locale: ["en-US", { option: true }],
  scale: [1, { option: true }],

  context: async ({ locale, scale }, use) => {
    if (!fs.existsSync(path.join(EXTENSION_DIR, "manifest.json"))) {
      throw new Error("Run `node scripts/build.mjs --e2e` first (npm run test:e2e does it).");
    }
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      ...(process.platform === "darwin" && locale !== "en-US" ? { executablePath: chromiumIn(locale) } : {}),
      headless: true,
      locale,
      viewport: null,
      env: { ...process.env, LANGUAGE: locale },
      args: [
        `--disable-extensions-except=${EXTENSION_DIR}`,
        `--load-extension=${EXTENSION_DIR}`,
        `--lang=${locale}`,
        `--force-device-scale-factor=${scale}`,
        "--window-size=800,687",
        "--enable-unsafe-extension-debugging", // for pressIcon
        // Fake *.test sites must never reach a real DNS server or network.
        "--host-resolver-rules=MAP *.test ~NOTFOUND",
      ],
    });
    const errors = [];
    context.on("weberror", (error) => errors.push(error.error().message));
    await use(context);
    await context.close();
    expect(errors, "errors inside the pages").toEqual([]);
  },

  extensionId: async ({}, use) => {
    const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_DIR, "manifest.json"), "utf8"));
    await use(extensionIdFromKey(manifest.key));
  },

  /** A website: every row of it is known, so a picture can be checked pixel by pixel. */
  openSite: async ({ context }, use) => {
    await use(async (html, { host = "capture.test" } = {}) => {
      await context.route(`https://${host}/**`, (route) =>
        route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html }),
      );
      const page = await context.newPage();
      const session = await context.newCDPSession(page);
      const { windowId } = await session.send("Browser.getWindowForTarget");
      const fit = async () => {
        const [width, height] = await page.evaluate(() => [innerWidth, innerHeight]);
        if (width !== VIEW.width || height !== VIEW.height) {
          const { bounds } = await session.send("Browser.getWindowBounds", { windowId });
          await session.send("Browser.setWindowBounds", {
            windowId,
            bounds: { width: bounds.width + VIEW.width - width, height: bounds.height + VIEW.height - height },
          });
        }
        return [width, height].join();
      };
      await expect.poll(fit, { intervals: [100, 200, 400] }).toBe("800,600");
      await page.goto(`https://${host}/page`);
      return page;
    });
  },

  /**
   * The small window as a page of its own. It asks for "the active tab", which here is
   * the site, because the site stays in front while the page is driven from outside.
   */
  openPopup: async ({ context, extensionId }, use) => {
    await use(async (site) => {
      const popup = await context.newPage();
      await popup.addInitScript(() => {
        window.close = () => {
          window.isClosedByItself = true;
        };
      });
      await popup.goto("about:blank");
      await site.bringToFront();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await site.bringToFront();
      return popup;
    });
  },

  /** A real press on the icon: the browser gives the extension this one tab, as it does for people. */
  pressIcon: async ({ context, extensionId }, use) => {
    await use(async (site) => {
      await site.bringToFront();
      const browser = await context.browser().newBrowserCDPSession();
      const { targetInfos } = await browser.send("Target.getTargets", { filter: [{ type: "tab" }] });
      const { targetId } = targetInfos.find(({ url }) => url === site.url());
      await browser.send("Extensions.triggerAction", { id: extensionId, targetId });
      await browser.detach();
    });
  },

  /** Presses one of the three choices and returns the editor that opens. */
  take: async ({ context, openPopup }, use) => {
    await use(async (site, mode, during) => {
      const popup = await openPopup(site);
      const opening = context.waitForEvent("page", {
        predicate: (page) => page.url().includes("editor.html") || page.url() === "about:blank" || page.url() === "",
        timeout: 150_000,
      });
      await popup.evaluate((name) => document.querySelector(`[data-mode="${name}"]`).click(), mode);
      await during?.(popup);
      const editor = await opening;
      await editor.waitForURL(/editor\.html#/);
      await expect(editor.locator("body")).toHaveClass(/is-ready/);
      return { editor, popup };
    });
  },
});

export { expect };

// ---------- websites ----------

export const page = (style, body, script = "") =>
  `<!doctype html><meta charset="utf-8"><title>Capture me</title>
  <style>*{box-sizing:border-box}html,body{margin:0}${style}</style>${body}<script>${script}</script>`;

// 100px bands: band n is rgb(n, 100, 200), so every row of the picture tells where it came from.
export const BANDS = `for (let n = 0; n < Number(document.body.dataset.bands); n += 1) {
  const band = document.createElement("div");
  band.style.cssText = "height:100px;background:rgb(" + n + ",100,200)";
  (document.querySelector("#bands") || document.body).append(band);
}`;

// Bands whose colour spells their number in steps that survive JPEG: 216 different ones.
export const NUMBERED = `for (let n = 0; n < Number(document.body.dataset.bands); n += 1) {
  const band = document.createElement("div");
  const digit = (value) => (Math.floor(value) % 6) * 50;
  band.style.cssText = "height:" + document.body.dataset.size + "px;background:rgb(" + [digit(n), digit(n / 6), digit(n / 36)] + ")";
  document.body.append(band);
}`;

// ---------- files ----------

/** Saves the picture with the button a user presses. */
export async function save(editor, format) {
  const downloading = editor.waitForEvent("download", { timeout: 120_000 });
  await editor.locator(`[data-save="${format}"]`).click();
  const download = await downloading;
  return { name: download.suggestedFilename(), bytes: fs.readFileSync(await download.path()) };
}

/** Size of a saved picture and its colours at some points, read by the browser itself. */
export function readPicture(editor, bytes, points = []) {
  return editor.evaluate(
    async ([data, list]) => {
      const blob = new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]);
      const image = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      return {
        width: image.width,
        height: image.height,
        colors: list.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3).join(",")),
      };
    },
    [bytes.toString("base64"), points],
  );
}

/** The page pictures inside a PDF, found through its cross-reference table. */
export function pdfPages(bytes) {
  const text = bytes.toString("latin1");
  const table = text.slice(Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]));
  const offsets = [...table.matchAll(/^(\d{10}) 00000 n $/gm)].map(([, offset]) => Number(offset));
  const objects = offsets.map((offset) => text.slice(offset, text.indexOf("\nendobj\n", offset)));
  return objects
    .filter((object) => object.includes("/Subtype /Image"))
    .map((object) => {
      const [, width, height] = /\/Width (\d+) \/Height (\d+)/.exec(object);
      const length = Number(/\/Length (\d+)/.exec(object)[1]);
      const start = object.indexOf("stream\n") + 7;
      return { width: Number(width), height: Number(height), jpeg: Buffer.from(object.slice(start, start + length), "latin1") };
    });
}
