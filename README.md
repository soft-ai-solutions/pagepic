# Pagepic

Take a picture of a whole web page, the part you see or an area you draw. Mark it up, copy it, or save it as PNG, JPG or PDF. Everything happens on your computer: no account, no server, no tracking.

Works in **Chrome, Edge, Brave and other Chromium browsers (121+)** and **Firefox (140+)** on Windows, macOS and Linux. The interface follows the browser language: English, Arabic, Chinese (Simplified), French, German, Italian, Japanese, Korean, Portuguese (Brazil), Russian, Spanish and Turkish.

[Türkçe README](README.tr.md)

![Pagepic: the whole page in one picture, with the small window and its three choices](docs/media/pagepic-en.webp)

## What it does

| | |
| --- | --- |
| **Whole page** | Scrolls from top to bottom by itself and joins the pictures. Bars that stay on the screen appear once. Pages that scroll inside a box are photographed completely. The page is put back as it was. |
| **Visible part** | Exactly what you see now. |
| **Select an area** | Drag a box over the page. `Enter` takes everything you see, `Esc` cancels. |
| **Mark it up** | Crop, arrow, box, pen, highlight and text. Every mark can be moved, changed or deleted, with undo and redo. |
| **Hide** | Covers what nobody should see. The covered part is really removed from the copy and the file, it is not just blurred. |
| **Copy or save** | One click copies the picture. Or save it as PNG, JPG or PDF: A4 pages, cut between two lines of text where possible. |

Keyboard: `Alt+Shift+P` opens Pagepic, `Alt+Shift+1` takes the whole page, `Alt+Shift+2` the visible part, `Alt+Shift+3` an area (macOS: `Option` instead of `Alt`). Change them at `chrome://extensions/shortcuts` or, in Firefox, `about:addons` → gear → *Manage Extension Shortcuts*.

## Limits worth knowing

- Browsers close some pages to every extension: their own settings and the extension stores. There Pagepic takes the part you see, and the editor tells you why it is not the whole page.
- A page longer than 60,000 pixels is photographed up to that point, and the editor tells you.
- Very long pages are made smaller in PNG and JPG because browsers limit the size of one picture. PDF keeps them sharp.
- Stay on the tab until the picture is ready: the browser can only photograph the tab in front.

## Install

- **Chrome, Brave and other Chromium browsers:** [Chrome Web Store](https://chromewebstore.google.com/detail/dmoooikanaaakelmcfbkgmnghjoliipp)
- **Edge:** [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/dcpampabimaaflpkfjegkgmnlknfijha)
- **Firefox:** [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/pagepic-full-page-screenshot/)

### From a release

1. Download the ZIP for your browser from the [Releases](../../releases) page.
2. **Chrome / Edge / Brave:** unzip `pagepic-chromium-<version>.zip`, open `chrome://extensions` (`edge://extensions`, `brave://extensions`), turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder.
3. **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `manifest.json` inside the unzipped `pagepic-firefox-<version>.zip`. Firefox removes temporary add-ons when it restarts.

### From source

```bash
git clone https://github.com/soft-ai-solutions/pagepic.git
cd pagepic
npm ci
npm run build          # dist/chromium, dist/firefox and the ZIPs
```

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Photographs the tab you are on, only after you press the icon or a shortcut. |
| `scripting` | Scrolls that tab, shows the area selector and puts the page back afterwards. Only code from the package runs. |

There is no access to other tabs, no access to all websites and no network request. See [PRIVACY.md](PRIVACY.md).

## Development

```bash
npm test               # unit tests
npm run test:coverage  # unit tests with coverage limits
npm run lint           # ESLint and Mozilla's web-ext lint
npm run test:e2e       # real Chromium with the built extension
npm run check          # all of the above
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
