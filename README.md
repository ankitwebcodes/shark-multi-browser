# Shark Browser

An anti-detect browser for managing many social-media accounts. Create unlimited
profiles — each one is a fully separate browser with its own logins, cookies,
storage, proxy, device identity and encrypted notes. Built on
[Electron](https://www.electronjs.org/), so the same code runs on **macOS** and
**Windows** (and Linux).

> Scope: the per-profile device choice (phone / Mac / Windows) works like the
> "device mode" in browser developer tools — it changes what websites *see and
> display*. It does not forge your computer's hardware fingerprint, and no
> browser can guarantee an account won't be restricted. Use it within each
> platform's rules.

## Features

- **Unlimited profiles**, no limit and no subscription. "Create many" makes them in bulk.
- **Full isolation per profile** — separate cookies, logins, local storage and cache.
- **A proxy per profile** (HTTP / HTTPS / SOCKS5 / SOCKS4, with username/password).
  If the proxy fails, pages are blocked instead of leaking your real IP.
- **Device per profile** — phone, Mac or Windows. Phone profiles open in a phone
  frame with touch and the mobile version of sites; Windows profiles get a
  Windows-style window.
- **Chrome extensions** per profile — install from a Web Store link/ID, paste, or
  load an unpacked folder.
- **Cookie import / export** — log an account in from a cookie file
  (Cookie-Editor / EditThisCookie JSON, a plain array, or Netscape `cookies.txt`).
- **Encrypted notes** per profile for logins and emails, protected by the OS keychain.
- **Settings per profile** — search engine, startup page, theme, zoom, language,
  downloads folder and site permissions.

## Requirements

- [Node.js](https://nodejs.org/) 20 or newer (includes `npm`).
- macOS 13+ or Windows 10/11.

## Run from source (Mac or Windows)

```bash
git clone https://github.com/influencersachin/shark-browser.git
cd shark-browser
npm install
npm start
```

`npm install` downloads the right Electron build for your OS automatically, so the
same commands work on both Mac and Windows.

## Build a double-clickable app

The build runs on the platform you want the app for.

**Windows** (produces `dist/Shark Browser-win32-x64/Shark Browser.exe`):

```bash
npm run dist:win
```

Zip that folder and share it, or run the `.exe` directly.

**macOS** (produces `dist/Shark Browser-darwin-<arch>/Shark Browser.app`):

```bash
npm run dist:mac            # arm64 by default; `node build/package.mjs mac x64` for Intel
```

On a real Mac, sign it so it opens without the Gatekeeper warning:

```bash
codesign --force --deep -s - "dist/Shark Browser-darwin-arm64/Shark Browser.app"
```

(When building on a non-Mac machine, set `RCODESIGN=/path/to/rcodesign` to apply
an ad-hoc signature instead. Either way, an unsigned/ad-hoc app shows a one-time
warning on first open — on macOS, allow it in **System Settings → Privacy &
Security → Open Anyway**.)

**Linux**: `npm run dist:linux`.

## Tests

```bash
npm test          # unit tests (proxy parsing, relay, cookies, store encryption)
npm run test:app  # drives the real app end-to-end (Linux; needs xvfb)
```

## How it works

- `src/main/manager.js` owns the saved profiles and the home window. It starts one
  **separate OS process per open profile** (`src/main/browser.js`), each with its
  own data folder under `Browsers/<id>/`, so profiles never share state.
- `src/main/proxy.js` runs a small local proxy per profile that forwards to your
  real proxy (adding SOCKS auth Chromium lacks) and blocks traffic if it drops.
- `src/main/devices.js` applies the chosen device via the Chrome DevTools Protocol.
- `src/main/store.js` encrypts notes and proxy passwords with a key kept in the OS
  keychain (`safeStorage`).
- `src/main/cookies.js`, `crx.js`, `extensions.js`, `shelf.js` handle cookie
  import/export, Chrome extension (CRX) parsing/verification, and per-profile
  settings/bookmarks/history.

User data location:
- macOS: `~/Library/Application Support/Shark Browser`
- Windows: `%APPDATA%\Shark Browser`

## License

MIT — see [LICENSE](LICENSE).
