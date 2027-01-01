// A browser that has lost the words of the extension (see src/i18n.mjs): it answers every question with "".
// On 2027-01-01 a person saw "modeFull" and "promise" instead of sentences in Brave, right after installing.
import { expect, messagesOf, page, test } from "./fixtures.mjs";

const forget = () => {
  for (const api of [globalThis.chrome, globalThis.browser]) {
    if (api?.i18n) {
      api.i18n.getMessage = () => "";
    }
  }
};

// What a person can read or hear of the elements that carry a key, next to that key.
const readWords = () =>
  [...document.querySelectorAll("*")].flatMap((element) =>
    Object.entries({ i18n: element.textContent, i18nAriaLabel: element.ariaLabel, i18nTitle: element.title, i18nAlt: element.alt })
      .filter(([name]) => element.dataset?.[name])
      .map(([name, text]) => [element.dataset[name], text]),
  );

for (const [locale, folder, direction] of [["tr", "tr", "ltr"], ["ar", "ar", "rtl"], ["zh-CN", "zh_CN", "ltr"], ["nl", "en", "ltr"]]) {
  test.describe(`lost words, ${locale}`, () => {
    test.use({ locale });

    test(`${locale}: the window, the page and the editor still speak ${folder}`, async ({ context, openSite, openPopup, take }) => {
      const words = messagesOf(folder);
      await context.addInitScript(forget);
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
      await worker.evaluate(forget);
      const site = await openSite(page("", '<div style="height:900px;background:#fff"></div>'));

      const popup = await openPopup(site);
      expect(await popup.evaluate(() => chrome.i18n.getMessage("modeFull")), "the fault is really there").toBe("");
      await expect(popup.locator('[data-i18n="modeFull"]')).toHaveText(words.modeFull.message);
      await expect(popup.locator("html")).toHaveAttribute("dir", direction);
      const shown = await popup.evaluate(readWords);
      expect(shown.length).toBeGreaterThan(5);
      for (const [key, text] of shown) {
        expect(text, key).toBe(words[key].message);
      }
      await popup.close();

      const { editor } = await take(site, "visible");
      const inEditor = (await editor.evaluate(readWords)).filter(([key]) => !/^(save|zoomFit|empty)/.test(key));
      expect(inEditor.length).toBeGreaterThan(15);
      for (const [key, text] of inEditor) {
        expect(text, key).toBe(words[key].message);
      }
      await editor.close();

      // The hint on the page comes from the worker (the page keeps it in a closed root, so look at what is sent).
      await worker.evaluate(() => {
        const run = chrome.scripting.executeScript;
        chrome.scripting.executeScript = (order) => {
          globalThis.sent = order.args?.[0] ?? globalThis.sent;
          return run.call(chrome.scripting, order);
        };
      });
      const again = await openPopup(site);
      await again.evaluate(() => document.querySelector('[data-mode="area"]').click());
      await expect.poll(() => worker.evaluate(() => globalThis.sent)).toEqual({ hint: words.areaHint.message, dir: direction });
    });
  });
}
