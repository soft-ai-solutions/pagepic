// Thin wrapper over the WebExtension i18n API.

function getI18nApi() {
  const api = globalThis.browser ?? globalThis.chrome;
  return api?.i18n;
}

export function uiLocale() {
  try {
    const locale = getI18nApi()?.getUILanguage?.();
    return typeof locale === "string" && locale ? locale : undefined;
  } catch {
    return undefined;
  }
}

function lookup(key, substitutions) {
  try {
    const message = getI18nApi()?.getMessage?.(key, substitutions);
    return typeof message === "string" ? message : "";
  } catch {
    return "";
  }
}

// The browser answers every question about words from one table. Chromium (seen in 159 and 160, so Chrome, Edge and
// Brave too) keeps an empty table for as long as the process lives when it was asked while the extension was being
// installed or updated (extensions/renderer/shared_l10n_map.cc). Then the same files are read from the package.
export const LOCALES = ["ar", "de", "en", "es", "fr", "it", "ja", "ko", "pt_BR", "ru", "tr", "zh_CN"];
let own = null;
let reading = null;

// A working table always holds this entry, in every language.
const hasBrowserWords = () => lookup("@@extension_id") !== "";

async function readCatalog(locale) {
  try {
    const { runtime } = globalThis.browser ?? globalThis.chrome;
    return await (await fetch(runtime.getURL(`_locales/${locale}/messages.json`))).json();
  } catch {
    return {};
  }
}

/** To be awaited before the first word. It does nothing when the browser knows the words. */
export async function loadWords() {
  if (own || hasBrowserWords()) {
    return;
  }
  reading ??= (async () => {
    // The same order as the browser: English, over it the language, over it the language of the region.
    const [language, region = ""] = (uiLocale() ?? "en").split(/[-_]/);
    const wanted = new Set(["en", language, `${language}_${region.toUpperCase()}`]);
    own = Object.assign({}, ...(await Promise.all([...wanted].filter((name) => LOCALES.includes(name)).map(readCatalog))));
  })();
  await reading;
}

function lookupOwn(key, values) {
  if (!own) {
    return "";
  }
  if (key === "@@bidi_dir") {
    return uiLocale()?.startsWith("ar") ? "rtl" : "ltr";
  }
  return (own[key]?.message ?? "").replace(/\$(\d)/g, (_, place) => values[place - 1] ?? "");
}

/** The text in the language of the browser. Never the name of the key: nobody could read that. */
export function t(key, ...values) {
  const texts = values.map((value) => String(value));
  return lookup(key, texts) || lookupOwn(key, texts);
}

// Fills static text: data-i18n (textContent), data-i18n-placeholder,
// data-i18n-aria-label, data-i18n-title and data-i18n-alt.
export function localizeDocument(root = document) {
  const attributes = [
    ["i18nPlaceholder", "placeholder"],
    ["i18nAriaLabel", "aria-label"],
    ["i18nTitle", "title"],
    ["i18nAlt", "alt"],
  ];
  for (const element of root.querySelectorAll(
    "[data-i18n],[data-i18n-placeholder],[data-i18n-aria-label],[data-i18n-title],[data-i18n-alt]",
  )) {
    if (element.dataset.i18n) {
      element.textContent = t(element.dataset.i18n);
    }
    for (const [dataKey, attribute] of attributes) {
      if (element.dataset[dataKey]) {
        element.setAttribute(attribute, t(element.dataset[dataKey]));
      }
    }
  }

  const locale = uiLocale();
  if (locale && root.documentElement) {
    root.documentElement.lang = locale;
    root.documentElement.dir = t("@@bidi_dir") === "rtl" ? "rtl" : "ltr";
  }
}
