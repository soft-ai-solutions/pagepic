# Store listing texts

Ready-to-paste values for the Chrome Web Store, Microsoft Edge Add-ons, Opera add-ons and addons.mozilla.org (AMO). Name and short description come from `src/_locales/*/messages.json` automatically; the fields below are typed into the store dashboards.

## Packages

| Store | Upload |
| --- | --- |
| Chrome Web Store, Microsoft Edge Add-ons, Opera add-ons | `dist/pagepic-store-<version>.zip` |
| addons.mozilla.org | `dist/pagepic-firefox-<version>.zip` (source code upload: not required, the package is not minified or bundled) |

## Category

- Chrome Web Store: **Productivity → Tools**
- Edge and Opera: **Productivity**
- AMO: **Photos, Music & Videos** (fallback: **Other**)

## Detailed description

One file for each language in [`store/`](store/): `ar`, `de`, `en`, `es`, `fr`, `it`, `ja`, `ko`, `pt_BR`, `ru`, `tr`, `zh_CN`.

## Single purpose (Chrome Web Store)

```
Take a picture of the web page the user is on, mark it up, and copy or save it.
```

## Permission justifications (Chrome Web Store)

| Field | Text |
| --- | --- |
| activeTab | `Photographs the tab the user is on, only after the user presses the Pagepic icon or one of its keyboard shortcuts.` |
| scripting | `Scrolls the current tab step by step for a whole-page picture, shows the box for selecting an area, and restores the page afterwards. Only packaged code is used.` |
| Remote code | `No, I am not using remote code.` |

## Data usage (Chrome Web Store privacy tab)

- Data types: tick **Website content** only (the picture of the page, handled on the device). The official [user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) (item 3) asks for this even when data never leaves the device.
- Certify all three statements (not sold, not used for unrelated purposes, not used for creditworthiness).
- Privacy policy URL: `https://github.com/soft-ai-solutions/pagepic/blob/main/PRIVACY.md`

## Firefox (AMO)

- Data collection: the manifest declares `data_collection_permissions: { "required": ["none"] }`.
- Add-on ID: `{f3dffd6e-a820-42bb-92da-61dc26248585}` (keep it for every future version).
- Minimum Firefox: 140. Platforms: tick **Firefox (desktop)** only; the extension is not tested on Android.
