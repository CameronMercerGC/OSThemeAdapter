// Mutable test state drives the real content script without requiring an
// installed extension or changes to the machine's actual OS theme.
window.testTheme = {
  dark: true,
  changeTheme: null,
  changeSettings: null,
  settings: { invertImages: true, respectSiteTheme: true },
  pausedHosts: [],
  fullDocumentScans: 0
};
const nativeQuerySelectorAll = Element.prototype.querySelectorAll;
// Count full-tree scans so regression tests can distinguish localized mutation
// handling from expensive rescans of the entire document.
Element.prototype.querySelectorAll = function (selector) {
  if ((this === document.documentElement || this === document.body) && selector === '*') {
    window.testTheme.fullDocumentScans += 1;
  }
  return nativeQuerySelectorAll.call(this, selector);
};
// Capture listeners so tests can explicitly simulate OS and storage changes.
// Storage callbacks return the current test state synchronously.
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
