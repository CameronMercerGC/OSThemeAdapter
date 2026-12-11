# OS Theme Adapter

OS Theme Adapter makes websites follow your computer's light or dark theme.
Switch your system to dark mode and pages turn dark; switch back and they turn
light again, with no setup.

[Install from Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/nfcoingdjemecmmiofjiiikmbgbnmkho)

- [For users](#for-users): features, settings, troubleshooting, and support
- [For developers](#for-developers): building, testing, and contributing

# For users

## Features

- Follows your system's light or dark theme and applies it as pages load.
- Darkens backgrounds and adjusts text, links, forms, tables, and code, including
  content that a page adds after it loads.
- Can invert images in dark mode, with options to keep icons and logos as they
  are.
- Offers optional colorblind-friendly cues: underlined links, a different style
  for visited links, outlined buttons, and visible keyboard focus rings.
- Can leave pages that already have a readable theme unchanged.
- Lets you turn adaptation off, or pause it for a single website, from the
  toolbar.

The extension makes broad theme changes, so complex sites may not look perfect.
Browser-internal pages (such as the new tab page or settings pages) and other
restricted pages cannot be changed.

## Settings

Click the extension's toolbar icon to change these preferences:

| Setting | Default | What it does |
| --- | --- | --- |
| Theme adaptation | On | Applies the light or dark theme to pages. |
| Invert images | Off | Inverts photos and other images in dark mode. |
| Preserve icons | On | Leaves small icons alone when images are inverted. |
| Preserve logos | Off | Leaves logos and brand images alone when images are inverted. |
| Colorblind-friendly cues | Off | Adds clearer links, buttons, and keyboard focus outlines in both themes. |
| Respect site theme | On | Leaves a page alone when it already has a clear, readable light or dark theme. |
| Pause on this site | Off | Stops the extension on the current website in all tabs. |

Preferences sync through your browser account if you use browser sync. Paused
sites are stored only on your device. "This site" means the exact address: for
example, `shop.example.com` and `www.example.com` are paused separately.

Preserve icons and Preserve logos only matter when **Invert images** is on.

## Troubleshooting

**A page doesn't change when I switch themes.**
1. Check that **Theme adaptation** is on and **Pause on this site** is off.
2. Refresh the page. Some browsers need a refresh after the system theme
   changes.
3. Confirm the page isn't a browser-internal page, which can't be changed.
4. Turn **Respect site theme** off. The extension leaves pages alone when they
   already look like a readable light or dark theme; turning this off forces it
   to adapt them anyway.

**A page looks wrong or hard to read.**
- Pause the extension on that site with **Pause on this site**.
- Try turning **Respect site theme** on or off.
- Some background images and a few custom page elements may not adapt
  perfectly.

**Images look strange or too dark or too light.**
- Turn **Invert images** off.
- If you want inversion, keep **Preserve icons** and **Preserve logos** on so
  small icons and logos are left alone.

**Links are hard to tell apart.**
- Turn on **Colorblind-friendly cues**.

### Is it the extension or the website?

Switch the extension off for a moment to compare:
1. Turn **Theme adaptation** off, or pause the site, and refresh. If the problem
   remains, it comes from the website itself.
2. Turn it back on and change one setting at a time (**Invert images**,
   **Respect site theme**) to find which one causes the problem.

## Report a problem or give feedback

If troubleshooting doesn't help, please tell us:

- Open an issue on [GitHub](https://github.com/CameronMercerGC/OSThemeAdapter/issues).
- Or use the support contact on the
  [Microsoft Edge Add-ons page](https://microsoftedge.microsoft.com/addons/detail/nfcoingdjemecmmiofjiiikmbgbnmkho).

Please include your browser and version, your operating system, the website
address (if it isn't private), what you expected, and what happened. A
screenshot helps. Do not include passwords or other sensitive information.

## Privacy

The extension changes how pages look on your device. It does not send page
content, browsing history, or website addresses to the developer or any server,
and it has no analytics, advertising, or tracking.

It asks for access to all HTTP and HTTPS websites so it can restyle them. The
**Pause on this site** control stops adaptation for a site but does not remove
that browser permission. Your preferences use your browser's sync storage and
may be synced by your browser provider under its privacy policy; paused sites
stay on your device.

# For developers

OS Theme Adapter is a Manifest V3 browser extension written in plain JavaScript,
HTML, and CSS, with no runtime dependencies or build step. Playwright is a
development dependency used for automated browser tests.

## Install for development

The package targets Chromium-based browsers that support Manifest V3, such as
Chrome, Edge, and Brave. CI runs the regression suite in Playwright Chromium;
Firefox and Safari are not supported or tested by this package.

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome or the equivalent extensions page in
   your Chromium browser.
3. Enable **Developer mode**, choose **Load unpacked**, and select the
   repository folder.
4. Open a webpage and use the extension's toolbar popup to configure it.

The extension requests host access to all HTTP and HTTPS websites so its
content script can adapt them and the popup can identify the current hostname.
It does not request access to `file:`, FTP, or browser-internal pages. This is
still broad website access. **Pause on this site** stops adaptation for that
exact hostname in all its tabs, but does not revoke the browser permission.
After changing source files, reload the extension from the extensions page and
refresh open tabs.

### Package a release ZIP

On Windows, run from the repository folder in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\package.ps1
```

The script validates the required package files and creates a versioned ZIP in
`dist\`. It includes the manifest, extension scripts and UI, icons, `LICENSE`,
and `NOTICE`. Review the generated archive and the relevant store requirements
before publishing.

## Settings storage and behavior

Global settings are stored with `chrome.storage.sync`; the browser provider may
sync them through your account. The paused-host list uses `chrome.storage.local`
and is not synced. Host matching is exact, and an embedded frame on another
hostname has its own pause control. First-time installs use the defaults in
[`settings.js`](settings.js), the single place to change default settings.

The site-theme check is heuristic, not a full understanding of site design. It
looks for an explicit `color-scheme: light` or `dark`, or a page surface that
already matches the OS scheme, plus an opaque light/dark surface and at least
4.5:1 contrast between that surface and the body text. Turn **Respect site
theme** off to force adaptation on pages the heuristic leaves unchanged.

### Exclude a particular image

For an `<img>` on a page you control, set:

```html
<img src="photo.jpg" data-no-theme-invert="true" alt="Description">
```

Detected icon and logo patterns are based on image classes, IDs, alt text, and
source URLs. Preservation settings affect image inversion, not the general
page-color rules. CSS background-image inversion currently applies to elements
with an inline `style` attribute containing `background-image`.

## How it works

1. The content script runs at `document_start` on HTTP/HTTPS pages and loads
   global preferences and the local paused-host list.
2. It skips paused hosts and, when enabled, pages that pass the existing-theme
   readability heuristic. The **Respect site theme** setting can disable that
   heuristic.
3. Otherwise it observes `prefers-color-scheme`, injects theme CSS, and applies
   image filters when enabled. Original inline filters and priorities are
   restored when adaptation is removed.
4. DOM refreshes are batched per animation frame and overlapping subtree scans
   are collapsed. Newly added images are processed within their added subtree;
   stylesheet changes can still require a document-wide background rescan.
5. Theme and storage changes reapply or remove adaptation. The service worker
   initializes missing global preference defaults on installation.

The page-color rules use a palette centered on dark surfaces (`#121212`,
`#1a1a1a`, `#1e1e1e`), light text (`#e0e0e0`), and blue links (`#64b5f6`) in
dark mode. Light mode uses a white page background, dark text, and blue links.
Image inversion is a visual filter; it does not change image files. Existing
page filters are composed with inversion and restored when the adapter stops
owning the filter declaration.

## Test

### Automated browser tests

The automated tests need Node.js and npm; CI uses Node.js 26.
[`package.json`](package.json) lists Playwright as a development dependency, and
[`package-lock.json`](package-lock.json) locks the dependency versions. The
extension itself does not need Node.js, npm, or Playwright to run.

From the repository folder, install the locked dependencies and Playwright's
Chromium browser, then run the tests:

```sh
npm ci
npx playwright install chromium
npm test
```

The first two commands are setup steps; use `npm test` for subsequent runs.
`npm test` runs `node tests/run-browser-tests.mjs`. Success prints
`Browser regression tests passed.`; a failed check reports an error and exits
with a nonzero status. GitHub Actions runs the same suite on pushes and pull
requests, installing Chromium and its Linux dependencies in CI.

#### How the runner works

[`tests/run-browser-tests.mjs`](tests/run-browser-tests.mjs) is a Node.js script
that uses the Playwright library to control a headless Chromium browser:

1. It starts a local HTTP server on `127.0.0.1` with an automatically chosen
   port. A map limits the files the server can provide.
2. It opens [`tests/theme-rendering.html`](tests/theme-rendering.html). The
   fixture loads [`tests/theme-mocks.js`](tests/theme-mocks.js), the real
   content script, and [`tests/theme-rendering.js`](tests/theme-rendering.js).
   The checks cover rendering, filter and priority restoration, dynamic
   updates, site-theme settings, and per-host pause behavior. The runner waits
   up to 15 seconds for the result and reports page errors.
3. It opens the popup with mocked `chrome.tabs` and `chrome.storage` APIs and
   checks that pausing and unpausing updates the host list.
4. It clicks the demo page's dynamic-content controls and checks the results,
   then closes the browser and server, including when a test fails.

The fixture mocks the browser APIs and loads the content script directly; it
does not install the packaged extension or verify real extension permissions.
Use the manual checks below to supplement the automated tests.

#### Working with Playwright

Playwright automates browser actions from Node.js. In the runner, `page.goto()`
opens a fixture, `page.locator()` finds elements for actions such as `click()`
and `check()`, and `page.evaluate()` runs code inside the browser page.
`page.addInitScript()` installs the popup's mocks before its scripts execute.
The rendering fixture also mocks `matchMedia` so its tests can simulate theme
changes.

Add rendering assertions to
[`tests/theme-rendering.js`](tests/theme-rendering.js), or add browser
interactions to the runner, then run `npm test`. To watch the browser while
debugging, temporarily change `headless: true` to `headless: false` in the
runner. This project uses Playwright as a library with a custom Node.js runner,
not the separate Playwright Test runner; `npx playwright test` is not the
configured command for this suite.

For a quick manual regression check, open
[`tests/theme-rendering.html`](tests/theme-rendering.html) with the extension
disabled. It uses local browser API mocks and shows **PASS** when its rendering
checks succeed. Open [`test.html`](test.html) with the extension enabled and
use **Add dynamic content** / **Remove dynamic content** to inspect live
updates and filter restoration.

### Manual check with the test page

[`test.html`](test.html) is a fixture page with typography, links, code, forms,
tables, blockquotes, images, icons, a logo, and buttons that add and remove
dynamic content. The extension only adapts `http://` and `https://` pages, so
the page must be served over HTTP; opening it as a `file://` or
`chrome-extension://` URL will not be themed.

1. Load the extension unpacked as described in
   [Install for development](#install-for-development).
2. From the repository folder, start a local server (Python 3 required):

   ```powershell
   python -m http.server 8000
   ```

3. Visit `http://localhost:8000/test.html` and keep the server running.
4. Switch the operating system between light and dark mode and confirm the
   page text, links, controls, tables, images, and icons update. Refresh the
   page if your browser does not pick up the change.
5. Use the toolbar popup to try each setting: **Theme adaptation**,
   **Invert images**, **Preserve icons**, **Preserve logos**,
   **Colorblind-friendly cues**, **Respect site theme**, and
   **Pause on this site**. Changes apply to the open page.
6. Select **Add dynamic content** and **Remove dynamic content** on the page
   to check that new elements are themed and that original styles are
   restored when content is removed or adaptation is turned off.
7. Stop the server with `Ctrl+C` when finished.

If port 8000 is in use, choose another port and adjust the URL. Any static
file server works, such as `npx serve`.

## Project layout

```text
manifest.json          Extension metadata, permissions, scripts, and icons
content.js             Theme, image, and dynamic-content handling
background.js          Initializes missing preference defaults
popup.html             Toolbar settings UI
popup.css              Popup styles
popup.js               Popup preference handling
package.ps1            Windows release ZIP packaging
package.json           Playwright browser-test command and dev dependency
package-lock.json      Locked test-tool dependencies
icons/                 PNG extension icons and editable SVG artwork
test.html              Manual test/demo page
tests/
  theme-mocks.js       Browser API mocks for the regression page
  theme-rendering.html Regression test page
  theme-rendering.js   Rendering and dynamic-content assertions
  run-browser-tests.mjs Playwright runner used by npm test and CI
.github/workflows/
  test.yml             Chromium regression workflow
LICENSE                Full GPL-3.0-only license text
NOTICE                 License and icon source notices
```

## License

Licensed under the [GNU General Public License, version 3 only](LICENSE)
(`GPL-3.0-only`). See [NOTICE](NOTICE) for additional licensing and icon
source information. The extension is provided without warranty as described
in the license.

## Contributing and issues

For a reproducible issue, include the browser and version, operating system,
steps to reproduce, expected and actual behavior, and (if useful) a screenshot.
Please avoid including sensitive information from webpages.  
See [Report a problem or give feedback](#report-a-problem-or-give-feedback) for guidance on problem reporting.
