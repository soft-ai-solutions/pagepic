# Security Policy

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Please report privately through GitHub: **Security → Report a vulnerability** on this repository. Do not open a public issue for security problems.

Include the browser and version, the extension version, steps to reproduce and the impact. You will get a first answer within 7 days.

## Design notes

- Manifest V3 with the browser's default content security policy: no remote code, no `eval`, no inline scripts.
- Two permissions, `activeTab` and `scripting`. No host permissions and no network requests. Code runs in a page only after the user presses the icon or a shortcut, and only in that tab.
- Page titles are shown with `textContent`, never as HTML. ESLint and a unit test forbid `innerHTML`, `eval` and network APIs in `src/`.
- A picture waits in the extension's own IndexedDB under an unguessable name and is deleted with its tab or window. Pages cannot reach it. Of the page's address only the host name is kept.
- Pictures of private windows never enter the database of ordinary windows. Chromium gives private windows a copy of the extension of their own (`"incognito": "split"`); in Firefox the picture goes from memory straight to its editor.
- "Hide" paints over the pixels before the file or the copy is made, so the covered part cannot be recovered from them. A PDF carries no title or address of the page.
