window.testTheme = {
  dark: true,
  changeTheme: null,
  changeSettings: null,
  settings: { invertImages: true, respectSiteTheme: true },
  pausedHosts: [],
  fullDocumentScans: 0
};
const nativeQuerySelectorAll = Element.prototype.querySelectorAll;
Element.prototype.querySelectorAll = function (selector) {
  if ((this === document.documentElement || this === document.body) && selector === '*') {
    window.testTheme.fullDocumentScans += 1;
  }
  return nativeQuerySelectorAll.call(this, selector);
};
window.matchMedia = () => ({
  get matches() { return window.testTheme.dark; },
  addEventListener(type, callback) { window.testTheme.changeTheme = callback; }
});
window.chrome = {
  runtime: { lastError: null },
  storage: {
    sync: { get(keys, callback) { callback(window.testTheme.settings); } },
    local: {
      get(defaults, callback) {
        callback({ pausedHosts: window.testTheme.pausedHosts });
      }
    },
    onChanged: { addListener(callback) { window.testTheme.changeSettings = callback; } }
  }
};
