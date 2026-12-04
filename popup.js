// The popup writes synced boolean preferences and a separate local list of
// paused hostnames. Keep these defaults aligned with the other extension scripts.
const DEFAULT_SETTINGS = {
  enabled: true,
  invertImages: true,
  preserveIcons: true,
  preserveLogos: true,
  colorblindMode: false,
  respectSiteTheme: true
};

const siteStatus = document.getElementById('siteStatus');
const pauseOnSite = document.getElementById('pauseOnSite');

function updateDisabledState(settings) {
  // Each dependent row lists the settings that must all be enabled. Disabling
  // a control changes only the UI; its saved preference remains available when
  // its dependencies are enabled again.
  document.querySelectorAll('[data-dependent]').forEach((row) => {
    const dependencies = row.dataset.dependent.split(' ');
    const available = dependencies.every((key) => settings[key]);
    // Disable dependent controls without clearing their saved choices.
    row.classList.toggle('disabled', !available);
    row.querySelector('input').disabled = !available;
  });
}

// Bind each checkbox to its corresponding sync-storage key. A failed write is
// reported in the status area and the checkbox is reverted to its prior state.
chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS), (stored) => {
  if (chrome.runtime.lastError) {
    siteStatus.textContent = 'Could not load extension preferences.';
    return;
  }
  // Supply defaults for settings not yet created by the service worker.
  const settings = { ...DEFAULT_SETTINGS, ...stored };

  Object.keys(DEFAULT_SETTINGS).forEach((key) => {
    const input = document.getElementById(key);
    input.checked = settings[key];
    input.addEventListener('change', () => {
      chrome.storage.sync.set({ [key]: input.checked }, () => {
        if (chrome.runtime.lastError) {
          siteStatus.textContent = 'Could not save extension preferences.';
          input.checked = !input.checked;
          return;
        }
        // Re-read storage so dependent controls reflect the persisted values.
        chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS), (updated) => {
          updateDisabledState({ ...DEFAULT_SETTINGS, ...updated });
        });
      });
    });
  });

  updateDisabledState(settings);
});

function getHttpHostname(tab) {
  // Per-site pauses are meaningful only on web pages. Browser-internal pages
  // and malformed or missing URLs must not enable the hostname control.
  if (!tab || !tab.url) return null;
  try {
    const url = new URL(tab.url);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.hostname.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

// Resolve the active tab once when the popup opens; the pause applies to the
// hostname in every tab, not just to the specific URL or tab shown here.
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  if (chrome.runtime.lastError) {
    siteStatus.textContent = 'Could not determine the current site.';
    return;
  }

  const hostname = getHttpHostname(tabs[0]);
  if (!hostname) {
    siteStatus.textContent = 'Per-site controls are unavailable on this page.';
    return;
  }

  chrome.storage.local.get({ pausedHosts: [] }, (stored) => {
    if (chrome.runtime.lastError) {
      siteStatus.textContent = 'Could not load this site’s setting.';
      return;
    }

    let pausedHosts = Array.isArray(stored.pausedHosts)
      ? stored.pausedHosts.filter((host) => typeof host === 'string')
        .map((host) => host.toLowerCase())
      : [];
    pauseOnSite.disabled = false;
    pauseOnSite.checked = pausedHosts.includes(hostname);
    siteStatus.textContent = `Applies to ${hostname} in all tabs.`;

    pauseOnSite.addEventListener('change', () => {
      // Re-read the list before editing it so another popup's recent changes
      // to other hostnames are not overwritten by this popup's stale copy.
      chrome.storage.local.get({ pausedHosts: [] }, (latest) => {
        if (chrome.runtime.lastError) {
          siteStatus.textContent = 'Could not update this site’s setting.';
          pauseOnSite.checked = !pauseOnSite.checked;
          return;
        }

        pausedHosts = Array.isArray(latest.pausedHosts)
          ? latest.pausedHosts.filter((host) => typeof host === 'string')
            .map((host) => host.toLowerCase())
          : [];
        pausedHosts = pauseOnSite.checked
          ? Array.from(new Set([...pausedHosts, hostname]))
          : pausedHosts.filter((host) => host !== hostname);

        chrome.storage.local.set({ pausedHosts }, () => {
          if (chrome.runtime.lastError) {
            siteStatus.textContent = 'Could not save this site’s setting.';
            pauseOnSite.checked = !pauseOnSite.checked;
            return;
          }
          siteStatus.textContent = pauseOnSite.checked
            ? `Theme adaptation paused for ${hostname}.`
            : `Theme adaptation enabled for ${hostname}.`;
        });
      });
    });
  });
});
