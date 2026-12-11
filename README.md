# OS Theme Adapter

OS Theme Adapter is a Manifest V3 browser extension that restyles webpages to
follow your operating system's light or dark color preference. The extension
uses plain JavaScript, HTML, CSS, and browser APIs, with no runtime dependencies
or build step. Playwright is a development dependency used for automated
browser tests.

[Install from Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/nfcoingdjemecmmiofjiiikmbgbnmkho)

## Features

- Detects the system preference with `prefers-color-scheme` and applies an
  appropriate theme as pages load.
- Restyles common page content, controls, links, code, tables, backgrounds,
  and light-colored gradient stops. Dynamically added content and style changes
  are observed and adapted in dark mode.
- Optionally inverts images and CSS background images in dark mode, with
  separate options to preserve likely icons and logos. Existing inline filters
  and their priorities are preserved and restored when adaptation is removed.
- Offers optional colorblind-friendly cues: distinguishable, underlined links,
  a different style for visited links, outlined buttons, and visible keyboard
  focus rings.
- Can leave pages with a clear, readable existing theme unchanged.
- Provides global settings and a per-host pause control in the toolbar popup.
  Global settings sync through the browser; paused hostnames are stored locally.

The extension makes broad theme overrides; complex sites may need their own
styling. Browser-internal pages and other restricted pages cannot be modified.
Background images, shadow-root content, and site-specific color semantics may
not adapt perfectly.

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

## Settings

Open the toolbar popup to change these preferences:

| Setting | Default | Effect |
| --- | --- | --- |
| Theme adaptation | On | Apply the light or dark page theme. |
| Invert images | Off | Invert eligible `<img>` and inline-style background images in dark mode. |
| Preserve icons | On | Skip detected icons and likely small, near-square images. |
| Preserve logos | Off | Skip images or background images identified as logos, brands, or wordmarks. |
| Colorblind-friendly cues | Off | Add link, visited-link, button, and keyboard-focus cues in both themes. |
| Respect site theme | On | Leave a page alone when its declared color scheme, surface, and text contrast indicate a readable existing theme. |
| Pause on this site | Off | Stop adaptation on the current hostname in all tabs. |

Global settings are stored with `chrome.storage.sync`; the browser provider may
sync them through your account. The paused-host list uses `chrome.storage.local`
and is not synced. Host matching is exact: `shop.example.com` and
`www.example.com` are separate, and an embedded frame on another hostname has
its own pause control. First-time installs use the defaults shown above.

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

### Manual check

Load the extension as above, open [`test.html`](test.html) over HTTP/HTTPS, and
switch the operating system between light and dark mode. Check page text,
links, controls, images, popup settings, **Respect site theme**, and
**Pause on this site**. Also insert and remove the dynamic fixture. Some
browsers may require refreshing a page after changing the system theme.

For a local HTTP server, run `python -m http.server 8000` from the repository
folder and visit `http://localhost:8000/test.html`.

If a theme does not apply, confirm the extension is enabled, the hostname is
not paused, and the page is not already being respected as themed. Check that
the page is not browser-restricted. Some site-specific styles, background
images, or content in shadow roots may not be overridden.
If an image is incorrectly inverted, use its `data-no-theme-invert` attribute
when you control the page, or disable image inversion in the popup.

## Privacy

The extension processes webpage content and styles locally to change their
appearance. It does not send page content, browsing history, or website
addresses to the developer or an extension-operated server. It does not use
analytics, advertising, or tracking. The extension requests access to all
HTTP/HTTPS websites, and the per-host pause is an adaptation control rather
than a permission revocation. Global preferences use browser sync storage and
may be synchronized by the browser provider under that provider's privacy
policy; paused hostnames remain in local storage.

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

## Issues and contributions

For a reproducible issue, include the browser and version, operating system,
steps to reproduce, expected and actual behavior, and (if useful) a screenshot.
Please avoid including sensitive information from webpages.
