// Single source of truth for extension settings. Loaded before content.js,
// popup.js, and (via importScripts) background.js. Edit defaults here only.
const DEFAULT_SETTINGS = {
  enabled: true,
  invertImages: false,
  preserveIcons: true,
  preserveLogos: false,
  colorblindMode: false,
  respectSiteTheme: true
};
