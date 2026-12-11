function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function frame() {
  // Allow mutation observers and the adapter's next-frame refresh to run
  // before checking styles produced by a DOM or settings change.
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function color(id, property) {
  return getComputedStyle(document.getElementById(id))[property];
}

function luminance(colorValue) {
  const channels = colorValue.match(/[\d.]+/g).slice(0, 3).map((channel) => {
    const value = Number(channel) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function assertReadable(backgroundId, textId) {
  // The test fixtures use dark backgrounds and light text; measure their
  // computed contrast instead of merely checking a particular CSS value.
  const background = luminance(color(backgroundId, 'backgroundColor'));
  const text = luminance(color(textId, 'color'));
  assert((text + 0.05) / (background + 0.05) >= 4.5,
    `${textId} does not have 4.5:1 contrast on ${backgroundId}`);
}

async function runTests() {
  // First check initial dark-mode rendering, including surfaces that should be
  // adapted and transparent or already-dark surfaces that must remain intact.
  await frame();
  assertReadable('surface', 'text');
  assertReadable('custom-dark-text', 'custom-dark-text');
  assertReadable('inline', 'inline');
  assertReadable('mid', 'mid-text');
  assert(color('transparent', 'backgroundColor') === 'rgba(0, 0, 0, 0)', 'Transparent background changed');
  assert(color('existing-dark', 'backgroundColor') === 'rgb(30, 30, 30)', 'Dark background changed');
  assert(color('gradient', 'backgroundImage').includes('rgb(26, 26, 26)'),
    'Light gradient stop was not darkened');
  assert(color('gradient', 'backgroundImage').includes('rgba(0, 0, 0, 0)'),
    'Transparent gradient stop changed');
  assert(color('existing-dark-gradient', 'backgroundImage').includes('rgb(26, 26, 26)'),
    'Dark gradient stop changed');

  // Existing filters and their !important priority must survive inversion and
  // later restoration, rather than being replaced permanently.
  const filteredImage = document.getElementById('filtered-image');
  const filteredBackground = document.getElementById('filtered-background');
  assert(filteredImage.style.getPropertyValue('filter') === 'grayscale(0.5) invert(1)',
    'Image inversion did not preserve the original filter');
  assert(filteredImage.style.getPropertyPriority('filter') === 'important',
    'Image inversion did not preserve filter priority');
  assert(filteredBackground.style.getPropertyValue('filter') === 'sepia(0.4)',
    'A background-image container with text had its filter inverted');
  assert(filteredBackground.style.getPropertyPriority('filter') === 'important',
    'The background-image container lost its original filter priority');
  assert(color('filtered-background', 'backgroundImage').includes('rgb(26, 26, 26)'),
    'A text-bearing gradient background was not darkened');

  // A large unrelated subtree makes accidental full-document rescans visible.
  // Adding a single image should still adapt it without such a scan.
  const largeApp = document.createElement('div');
  const largeAppContent = document.createDocumentFragment();
  for (let index = 0; index < 1000; index += 1) {
    largeAppContent.appendChild(document.createElement('span'));
  }
  largeApp.appendChild(largeAppContent);
  document.body.appendChild(largeApp);
  await frame();
  const fullScansBeforeImage = window.testTheme.fullDocumentScans;

  const dynamicImage = document.createElement('img');
  dynamicImage.id = 'dynamic-image';
  dynamicImage.width = 400;
  dynamicImage.height = 300;
  dynamicImage.style.setProperty('filter', 'brightness(0.8)', 'important');
  document.body.appendChild(dynamicImage);
  largeApp.remove();
  await frame();
  assert(dynamicImage.style.getPropertyValue('filter') === 'brightness(0.8) invert(1)',
    'A dynamically added image was not adapted incrementally');
  assert(window.testTheme.fullDocumentScans === fullScansBeforeImage,
    'Localized changes triggered a full-document scan');

  // Removing a large subtree should likewise remain a localized operation.
  const largeAppForRemoval = document.createElement('div');
  const removalContent = document.createDocumentFragment();
  for (let index = 0; index < 1000; index += 1) {
    removalContent.appendChild(document.createElement('span'));
  }
  largeAppForRemoval.appendChild(removalContent);
  document.body.appendChild(largeAppForRemoval);
  await frame();
  const fullScansBeforeRemoval = window.testTheme.fullDocumentScans;
  largeAppForRemoval.remove();
  await frame();
  assert(window.testTheme.fullDocumentScans === fullScansBeforeRemoval,
    'Removing a subtree triggered a full-document scan');

  // Check non-color cues as well as the alternate palette.
  window.testTheme.settings.colorblindMode = true;
  window.testTheme.changeSettings({ colorblindMode: { newValue: true } }, 'sync');
  assert(color('colorblind-link', 'color') === 'rgb(86, 180, 233)',
    'Colorblind mode did not apply its dark-mode link color');
  assert(color('colorblind-link', 'textDecorationLine').includes('underline'),
    'Colorblind mode did not underline links');
  assert(document.getElementById('os-theme-adapter-styles').textContent.includes(':focus-visible'),
    'Colorblind mode did not add keyboard focus cues');

  // Dynamically added surfaces, class changes, and late stylesheets all need
  // to be re-evaluated after their computed backgrounds change.
  const popup = document.createElement('div');
  popup.id = 'popup';
  popup.className = 'light-surface';
  popup.style.cssText = 'position: fixed; z-index: 9999';
  popup.innerHTML = '<p id="popup-text">Popup text</p>';
  document.body.appendChild(popup);
  await frame();
  assertReadable('popup', 'popup-text');

  const changed = document.createElement('div');
  changed.id = 'changed';
  changed.innerHTML = '<p id="changed-text">Changed text</p>';
  document.body.appendChild(changed);
  await frame();
  changed.className = 'light-surface';
  await frame();
  assertReadable('changed', 'changed-text');
  changed.className = 'dark-surface';
  await frame();
  assert(color('changed', 'backgroundColor') === 'rgb(30, 30, 30)', 'Class change did not restore background');

  const lateStyle = document.createElement('style');
  lateStyle.textContent = '#changed { background-color: white !important; }';
  document.head.appendChild(lateStyle);
  await frame();
  assertReadable('changed', 'changed-text');
  lateStyle.remove();
  await frame();
  assert(color('changed', 'backgroundColor') === 'rgb(30, 30, 30)', 'Removed stylesheet did not restore background');

  // Detached elements must release adapter overrides and be adapted again if
  // the page subsequently inserts them back into the document.
  popup.remove();
  await frame();
  assert(popup.style.getPropertyValue('background-color') === '', 'Detached popup retained themed background');
  document.body.appendChild(popup);
  await frame();
  assertReadable('popup', 'popup-text');

  // Disabling the extension restores original values and priorities, including
  // declarations added by the page while adaptation was active.
  changed.style.setProperty('background-color', 'white', 'important');
  await frame();
  assertReadable('changed', 'changed-text');
  window.testTheme.changeSettings({ enabled: { newValue: false } }, 'sync');
  assert(color('surface', 'backgroundColor') === 'rgb(255, 255, 255)', 'Disabled theme did not restore stylesheet background');
  assert(color('gradient', 'backgroundImage').includes('rgb(255, 255, 255)'),
    'Disabled theme did not restore gradient');
  assert(changed.style.getPropertyValue('background-color') === 'white', 'Disabled theme did not restore inline background');
  assert(changed.style.getPropertyPriority('background-color') === 'important', 'Inline priority not restored');
  assert(document.getElementById('inline').style.getPropertyValue('background-color') === 'white',
    'Original inline background not restored');
  assert(filteredImage.style.getPropertyValue('filter') === 'grayscale(0.5)',
    'Disabling the theme did not restore the image filter');
  assert(filteredImage.style.getPropertyPriority('filter') === 'important',
    'Disabling the theme did not restore the image filter priority');
  assert(filteredBackground.style.getPropertyValue('filter') === 'sepia(0.4)',
    'Disabling the theme did not restore the background-image filter');
  assert(dynamicImage.style.getPropertyValue('filter') === 'brightness(0.8)',
    'Disabling the theme did not restore a dynamic image filter');

  // Switching to light mode must undo dark-mode overrides while preserving
  // the colorblind-friendly link cues appropriate to the new palette.
  window.testTheme.changeSettings({ enabled: { newValue: true } }, 'sync');
  assertReadable('surface', 'text');
  // The fixture's transparent white page is a readable light theme, which
  // would otherwise be respected; force adaptation to test light-mode overrides.
  window.testTheme.changeSettings({ respectSiteTheme: { newValue: false } }, 'sync');
  window.testTheme.dark = false;
  window.testTheme.changeTheme();
  assert(color('surface', 'backgroundColor') === 'rgb(255, 255, 255)', 'Light mode did not restore background');
  assert(color('colorblind-link', 'color') === 'rgb(0, 90, 141)',
    'Colorblind mode did not apply its light-mode link color');
  assert(color('colorblind-link', 'textDecorationLine').includes('underline'),
    'Colorblind mode lost link cues in light mode');
  assert(color('gradient', 'backgroundImage').includes('rgb(255, 255, 255)'),
    'Light mode did not restore gradient');
  assert(changed.style.getPropertyValue('background-color') === 'white', 'Light mode did not restore inline background');

  // A transparent body on the default canvas is a light theme and must be
  // respected in light mode, as on sites that only style inner containers.
  window.testTheme.changeSettings({ respectSiteTheme: { newValue: true } }, 'sync');
  assert(!document.getElementById('os-theme-adapter-styles'),
    'A transparent-background light page was overridden in light mode');

  // A readable site theme matching the OS should be left untouched unless the
  // user explicitly turns off the respect-site-theme preference.
  window.testTheme.changeSettings({ enabled: { newValue: false } }, 'sync');
  document.body.style.backgroundColor = '#ffffff';
  document.body.style.color = '#000000';
  window.testTheme.changeSettings({ enabled: { newValue: true } }, 'sync');
  assert(!document.getElementById('os-theme-adapter-styles'),
    'A readable light page matching the OS theme was overridden');
  window.testTheme.changeSettings({ respectSiteTheme: { newValue: false } }, 'sync');
  assert(document.getElementById('os-theme-adapter-styles'),
    'Disabling site-theme respect did not force adaptation');
  window.testTheme.changeSettings({ respectSiteTheme: { newValue: true } }, 'sync');
  assert(!document.getElementById('os-theme-adapter-styles'),
    'Enabling site-theme respect did not restore a readable light page');

   // Sites like Bing paint dark themes on inner containers while body and html
   // stay transparent; the rendered surface must still be detected.
   document.body.style.backgroundColor = '';
   document.body.style.color = '#f0f0f0';
   const darkShell = document.createElement('div');
   darkShell.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#121212';
   document.body.appendChild(darkShell);
   window.testTheme.dark = true;
   window.testTheme.changeTheme();
   assert(!document.getElementById('os-theme-adapter-styles'),
    'A dark theme painted on an inner container was not respected');
   darkShell.remove();
   document.body.style.color = '';

   // A bright full-page photo backdrop must be darkened, then restored.
   window.testTheme.changeSettings({ respectSiteTheme: { newValue: false }, invertImages: { newValue: false } }, 'sync');
   const cover = document.createElement('div');
   cover.id = 'cover-backdrop';
   cover.style.cssText = 'position:fixed;inset:0;z-index:-1;background-image:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%272%27 height=%272%27%3E%3Crect width=%272%27 height=%272%27 fill=%27white%27/%3E%3C/svg%3E")';
   document.body.appendChild(cover);
   window.testTheme.changeTheme();
   await frame();
   await frame();
   assert(cover.style.getPropertyValue('background-blend-mode') === 'multiply',
     'A full-page photo backdrop was not darkened');
   window.testTheme.changeSettings({ enabled: { newValue: false } }, 'sync');
   assert(cover.style.getPropertyValue('background-blend-mode') === '' &&
     cover.style.getPropertyValue('background-color') === '',
     'Disabling the theme did not restore the photo backdrop');
   window.testTheme.changeSettings({ enabled: { newValue: true } }, 'sync');
   cover.remove();
   window.testTheme.changeSettings({ respectSiteTheme: { newValue: true }, invertImages: { newValue: true } }, 'sync');

  // A local pause restores the page and unpausing resumes adaptation for the
  // same hostname. The fixture normally runs over HTTP with a hostname.
  window.testTheme.dark = true;
  window.testTheme.changeTheme();
  await frame();
  if (location.hostname) {
    window.testTheme.pausedHosts = [location.hostname];
    window.testTheme.changeSettings({ pausedHosts: { newValue: window.testTheme.pausedHosts } }, 'local');
    assert(!document.getElementById('os-theme-adapter-styles'),
      'Pausing this hostname did not remove the theme stylesheet');
    assert(filteredImage.style.getPropertyValue('filter') === 'grayscale(0.5)',
      'Pausing this hostname did not restore image filters');

    window.testTheme.pausedHosts = [];
    window.testTheme.changeSettings({ pausedHosts: { newValue: [] } }, 'local');
    assert(document.getElementById('os-theme-adapter-styles'),
      'Unpausing this hostname did not resume theme adaptation');
  }

  // Repeat the site-theme decision with an explicitly declared dark theme.
  window.testTheme.changeSettings({ enabled: { newValue: false } }, 'sync');
  document.documentElement.style.colorScheme = 'dark';
  document.documentElement.style.backgroundColor = '#121212';
  document.documentElement.style.color = '#ffffff';
  document.body.style.backgroundColor = '#121212';
  document.body.style.color = '#ffffff';
  window.testTheme.changeSettings({ enabled: { newValue: true } }, 'sync');
  assert(!document.getElementById('os-theme-adapter-styles'),
    'A clearly dark site theme was overridden');
  window.testTheme.changeSettings({ respectSiteTheme: { newValue: false } }, 'sync');
  assert(document.getElementById('os-theme-adapter-styles'),
    'Disabling site-theme respect did not force OS theme adaptation');
}

// Publish both human-readable details and a machine-readable completion flag
// for the outer browser runner, including on rejected assertions.
runTests().then(() => {
  document.getElementById('result').textContent = 'PASS';
  document.body.dataset.testResult = 'pass';
}, (error) => {
  document.getElementById('result').textContent = error.stack;
  document.body.dataset.testResult = 'fail';
  console.error(error);
});
