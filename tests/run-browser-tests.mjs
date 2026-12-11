import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// Serve only known fixtures and extension files from the repository.
// This keeps browser tests independent of the current working directory and avoids
// exposing arbitrary paths through the local HTTP server.
const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const files = new Map([
  ['/tests/theme-rendering.html', ['tests/theme-rendering.html', 'text/html']],
  ['/tests/theme-mocks.js', ['tests/theme-mocks.js', 'text/javascript']],
  ['/tests/theme-rendering.js', ['tests/theme-rendering.js', 'text/javascript']],
  ['/settings.js', ['settings.js', 'text/javascript']],
  ['/content.js', ['content.js', 'text/javascript']],
  ['/popup.html', ['popup.html', 'text/html']],
  ['/popup.css', ['popup.css', 'text/css']],
  ['/popup.js', ['popup.js', 'text/javascript']],
  ['/test.html', ['test.html', 'text/html']]
]);

const server = createServer(async (request, response) => {
  // Ignore query strings when looking up a fixture, and return a real failure
  // for missing files so a broken test setup cannot look like a passing test.
  const file = files.get(new URL(request.url, 'http://127.0.0.1').pathname);
  if (!file) {
    response.writeHead(404).end();
    return;
  }

  try {
    const body = await readFile(resolve(root, file[0]));
    response.writeHead(200, { 'content-type': `${file[1]}; charset=utf-8` });
    response.end(body);
  } catch (error) {
    response.writeHead(500).end(error.message);
  }
});

let browser;
try {
  // Port zero lets the OS choose an available port, avoiding collisions with
  // other local services or concurrent runs. Bind only to the loopback host.
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });

  browser = await chromium.launch({ headless: true });
  // The rendering fixture supplies Chrome API and theme mocks before loading
  // the actual content script. Its result marker signals asynchronous tests
  // have completed, including mutation-observer and animation-frame work.
  const page = await browser.newPage({ colorScheme: 'dark' });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const address = server.address();
  await page.goto(`http://127.0.0.1:${address.port}/tests/theme-rendering.html`);
  await page.waitForFunction(
    () => document.body.dataset.testResult,
    null,
    { timeout: 15000 }
  );

  const result = await page.locator('#result').innerText();
  if (result !== 'PASS') throw new Error(`Browser regression failed:\n${result}`);
  if (pageErrors.length) throw new Error(`Browser page errors:\n${pageErrors.join('\n')}`);

  // Exercise the real popup with a small in-memory Chrome API substitute.
  // The active tab is an HTTP URL so per-host pause controls are available.
  const popup = await browser.newPage();
  await popup.addInitScript(() => {
    const stored = {
      enabled: true,
      invertImages: true,
      preserveIcons: true,
      preserveLogos: true,
      colorblindMode: false,
      respectSiteTheme: true,
      pausedHosts: []
    };
    window.__storedSettings = stored;
    window.chrome = {
      runtime: { lastError: null },
      tabs: {
        query(_query, callback) {
          callback([{ url: 'https://demo.example/path' }]);
        }
      },
      storage: {
        sync: {
          get(keys, callback) {
            callback(Object.fromEntries(keys.map((key) => [key, stored[key]])));
          },
          set(values, callback) {
            Object.assign(stored, values);
            callback();
          }
        },
        local: {
          get(defaults, callback) {
            callback({ ...defaults, pausedHosts: [...stored.pausedHosts] });
          },
          set(values, callback) {
            Object.assign(stored, values);
            callback();
          }
        }
      }
    };
  });
  await popup.goto(`http://127.0.0.1:${address.port}/popup.html`);
  await popup.waitForSelector('#pauseOnSite:not([disabled])');
  if (!(await popup.locator('#respectSiteTheme').isChecked())) {
    throw new Error('The popup did not load the site-theme preference.');
  }
  // Verify both directions of the local hostname update, not just the visible
  // checkbox state: checked adds the host and unchecked removes it.
  await popup.locator('#pauseOnSite').check();
  const pausedHosts = await popup.evaluate(() => window.__storedSettings.pausedHosts);
  if (!pausedHosts.includes('demo.example')) {
    throw new Error('The popup did not save the per-host pause.');
  }
  await popup.locator('#pauseOnSite').uncheck();
  const resumedHosts = await popup.evaluate(() => window.__storedSettings.pausedHosts);
  if (resumedHosts.includes('demo.example')) {
    throw new Error('The popup did not remove the per-host pause.');
  }

  // The interactive demo has its own add/remove fixture controls; verify that
  // they create and remove the element used for manual dynamic-content checks.
  const demo = await browser.newPage();
  await demo.goto(`http://127.0.0.1:${address.port}/test.html`);
  await demo.locator('#add-dynamic-content').click();
  await demo.waitForSelector('#dynamic-content .dynamic-fixture');
  await demo.locator('#remove-dynamic-content').click();
  if (await demo.locator('#dynamic-content .dynamic-fixture').count()) {
    throw new Error('The demo page did not remove its dynamic fixture.');
  }

  console.log('Browser regression tests passed.');
} finally {
  // Release the browser and listening socket, including when a page
  // assertion or navigation fails, so a failed run does not leave a server.
  if (browser) await browser.close();
  await new Promise((resolveClose, reject) => {
    server.close((error) => error ? reject(error) : resolveClose());
  });
}
