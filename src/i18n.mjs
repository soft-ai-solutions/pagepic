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

function toSubstitutions(values) {
  return values.map((value) => String(value));
}

export function t(key, ...values) {
  return lookup(key, toSubstitutions(values)) || key;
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
