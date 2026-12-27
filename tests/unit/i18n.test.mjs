import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localizeDocument, t, uiLocale } from "../../src/i18n.mjs";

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

  it("translates, fills in values and falls back to the key", () => {
    assert.equal(uiLocale(), "en");
    assert.equal(t("pictureSize", 800, 2530), "800 × 2530 pixels");
    assert.equal(t("missingKey"), "missingKey");
  });

  it("survives a missing or throwing i18n API", () => {
    const broken = () => {
      throw new Error("x");
    };
    globalThis.chrome = { i18n: { getUILanguage: broken, getMessage: broken } };
    assert.equal(uiLocale(), undefined);
    assert.equal(t("copy"), "copy");
    globalThis.chrome = undefined;
    assert.equal(t("copy"), "copy");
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
