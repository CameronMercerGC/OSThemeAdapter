/**
 * Extension service worker: initialize missing preferences when the extension
 * is installed or updated. Existing boolean values are deliberately retained,
 * so an update does not reset a user's choices.
 */

// Keep defaults consistent with content.js and popup.js.
const DEFAULT_SETTINGS = {
  enabled: true,
  invertImages: true,
  preserveIcons: true,
  preserveLogos: true,
  colorblindMode: false,
  respectSiteTheme: true
};

// Read the existing settings before writing: storage.set merges keys, but
// blindly writing every default here would still replace saved preferences.
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS), (stored) => {
    if (chrome.runtime.lastError) {
      console.error('OS Theme Adapter could not read default settings:', chrome.runtime.lastError);
      return;
    }
    const defaultsToSet = {};
    Object.entries(DEFAULT_SETTINGS).forEach(([key, value]) => {
      // Fill missing or invalid entries without overwriting existing preferences.
      if (typeof stored[key] !== 'boolean') {
        defaultsToSet[key] = value;
      }
    });

    if (Object.keys(defaultsToSet).length > 0) {
      chrome.storage.sync.set(defaultsToSet, () => {
        if (chrome.runtime.lastError) {
          console.error('OS Theme Adapter could not initialize default settings:', chrome.runtime.lastError);
        }
      });
    }
  });
});
