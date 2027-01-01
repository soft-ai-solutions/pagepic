import { after, afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LOCALES as SHIPPED, loadWords, localizeDocument, t, uiLocale } from "../../src/i18n.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOCALES_DIR = path.join(ROOT, "src/_locales");
const LOCALES = fs.readdirSync(LOCALES_DIR).sort();
const catalogs = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, locale, "messages.json"), "utf8")),
  ]),
);
const en = catalogs.en;
const placeholders = (message) => [...message.matchAll(/\$\d/g)].map(([found]) => found).sort();

describe("locale catalogs", () => {
  it("ship the expected languages with English as default", () => {
    assert.deepEqual(LOCALES, ["ar", "de", "en", "es", "fr", "it", "ja", "ko", "pt_BR", "ru", "tr", "zh_CN"]);
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "src/manifest.json"), "utf8"));
    assert.equal(manifest.default_locale, "en");
  });

  for (const locale of LOCALES) {
    it(`${locale}: every text is there, with the same values in it`, () => {
      const catalog = catalogs[locale];
      assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort());
      for (const [key, { message }] of Object.entries(catalog)) {
        assert.ok(message.trim().length > 0, `${locale}.${key} is empty`);
        assert.deepEqual(placeholders(message), placeholders(en[key].message), `${locale}.${key}`);
        assert.doesNotMatch(message, /\u2014/, `${locale}.${key} has an em dash`);
      }
      assert.ok(catalog.extName.message.length <= 45, "store limit for the name");
      assert.ok(catalog.extDescription.message.length <= 132, "store limit for the description");
    });

    if (locale !== "en") {
      it(`${locale}: whole sentences are translated`, () => {
        const same = Object.keys(en).filter(
          (key) => key !== "pictureSize" && en[key].message.split(" ").length > 3 && en[key].message === catalogs[locale][key].message,
        );
        assert.deepEqual(same, []);
      });
    }
  }
});

describe("i18n.mjs", () => {
  let previous;
  let locale;

  beforeEach(() => {
    previous = globalThis.chrome;
    locale = "en";
    const getMessage = (key, values = []) =>
      key === "@@bidi_dir"
        ? (locale === "ar" ? "rtl" : "ltr")
        : (catalogs[locale][key]?.message.replace(/\$(\d)/g, (_, n) => values[n - 1] ?? "") ?? "");
    globalThis.chrome = { i18n: { getUILanguage: () => locale, getMessage } };
  });

  afterEach(() => {
    globalThis.chrome = previous;
  });

  it("translates, fills in values and never shows the name of a key", () => {
    assert.equal(uiLocale(), "en");
    assert.equal(t("pictureSize", 800, 2530), "800 × 2530 pixels");
    assert.equal(t("missingKey"), "");
  });

  it("survives a missing or throwing i18n API", () => {
    const broken = () => {
      throw new Error("x");
    };
    globalThis.chrome = { i18n: { getUILanguage: broken, getMessage: broken } };
    assert.equal(uiLocale(), undefined);
    assert.equal(t("copy"), "");
    globalThis.chrome = undefined;
    assert.equal(t("copy"), "");
  });

  it("localizes text, attributes, language and direction of a document", () => {
    const make = (dataset) => ({
      dataset,
      textContent: "",
      attributes: {},
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
    });
    const button = make({ i18n: "copy" });
    const tool = make({ i18nTitle: "undo", i18nAriaLabel: "undo" });
    const root = { documentElement: { lang: "", dir: "" }, querySelectorAll: () => [button, tool] };
    localizeDocument(root);
    assert.equal(button.textContent, en.copy.message);
    assert.deepEqual(tool.attributes, { "aria-label": en.undo.message, title: en.undo.message });
    assert.deepEqual(root.documentElement, { lang: "en", dir: "ltr" });
    locale = "ar";
    localizeDocument(root);
    assert.deepEqual(root.documentElement, { lang: "ar", dir: "rtl" });
  });
});

// Chromium can keep an empty table of words for a whole process (see src/i18n.mjs): every question is answered with "".
describe("a browser that has lost the words", () => {
  const before = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  let asked;

  // A module remembers what it has read, so every case gets its own copy (outside src, or the coverage counts it as a second file).
  const copies = fs.mkdtempSync(path.join(os.tmpdir(), "words-"));
  let count = 0;
  async function freshWords(language, { table = {}, file = (address) => fs.readFileSync(address.slice("ext://".length), "utf8") } = {}) {
    asked = [];
    globalThis.chrome = {
      i18n: { getUILanguage: () => language, getMessage: (key) => table[key] ?? "" },
      runtime: { getURL: (address) => `ext://${path.join(ROOT, "src", address)}` },
    };
    globalThis.fetch = async (address) => {
      asked.push(path.basename(path.dirname(address)));
      return new Response(file(address));
    };
    count += 1;
    const copy = path.join(copies, `i18n-${count}.mjs`);
    fs.copyFileSync(path.join(ROOT, "src/i18n.mjs"), copy);
    return import(pathToFileURL(copy));
  }

  afterEach(() => {
    Object.assign(globalThis, before);
  });

  after(() => fs.rmSync(copies, { recursive: true, force: true }));

  it("knows every language folder of the package", () => {
    assert.deepEqual(SHIPPED, LOCALES);
  });

  for (const locale of LOCALES) {
    it(`${locale}: every text is read from the package`, async () => {
      const words = await freshWords(locale.replace("_", "-"));
      await words.loadWords();
      for (const [key, { message }] of Object.entries(catalogs[locale])) {
        assert.equal(words.t(key, 1, 2, 3), message.replace(/\$(\d)/g, (_, place) => place), `${locale}.${key}`);
      }
      assert.equal(words.t("@@bidi_dir"), locale === "ar" ? "rtl" : "ltr");
    });
  }

  it("takes the language without its region, and English for a language that is not there", async () => {
    for (const [language, expected] of [["tr-TR", "tr"], ["de-AT", "de"], ["pt-BR", "pt_BR"], ["nl", "en"], ["zh-TW", "en"]]) {
      const words = await freshWords(language);
      await words.loadWords();
      assert.equal(words.t("modeFull"), catalogs[expected].modeFull.message, language);
    }
  });

  it("reads nothing when the browser knows the words, and reads once when it does not", async () => {
    const healthy = await freshWords("tr", { table: { "@@extension_id": "abc", modeFull: "Bütün sayfa" } });
    await healthy.loadWords();
    assert.equal(healthy.t("modeFull"), "Bütün sayfa");
    assert.deepEqual(asked, []);

    const lost = await freshWords("tr");
    await Promise.all([lost.loadWords(), lost.loadWords()]);
    await lost.loadWords();
    assert.deepEqual(asked.sort(), ["en", "tr"]);
  });

  it("stays without text, never with a key, when even the package cannot be read", async () => {
    const words = await freshWords("tr", { file: () => "not json" });
    await words.loadWords();
    assert.equal(words.t("modeFull"), "");
  });

  it("the shipped module does the same", async () => {
    await freshWords("tr-TR");
    await loadWords();
    assert.equal(t("modeFull"), catalogs.tr.modeFull.message);
    assert.equal(t("missingKey"), "");
  });
});
