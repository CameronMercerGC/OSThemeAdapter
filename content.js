/**
 * Adapt a page to the operating system's preferred color scheme. The injected
 * stylesheet supplies general colors; targeted inline overrides handle light
 * backgrounds, gradients, and images that CSS rules alone cannot safely cover.
 * Original declarations are tracked so disabling the adapter or changing
 * modes can restore the page without discarding subsequent site edits.
 */

// DEFAULT_SETTINGS comes from settings.js, which is loaded first.
let settings = { ...DEFAULT_SETTINGS };
let pausedHosts = [];
let settingsReady = false;
// Save the site's inline declarations so theme changes can restore them exactly.
const adaptedBackgrounds = new Map();
const adaptedGradients = new Map();
const adaptedTextColors = new Map();
const adaptedCovers = new Map();
const adaptedImageFilters = new Map();
// Mutation batches are coalesced by subtree and processed on the next frame,
// rather than rescanning the entire document for every individual DOM change.
const pendingRoots = new Map();
const pendingImageRoots = new Map();
let refreshScheduled = false;
let themeRefreshScheduled = false;

const OBSERVER_OPTIONS = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ['class', 'style', 'src', 'srcset', 'alt', 'id']
};

function pauseObserver(callback) {
  // Adapter-written styles would otherwise look like page mutations and cause
  // repeated work. Preserve already queued records before disconnecting.
  const pending = observer.takeRecords();
  observer.disconnect();
  try {
    callback();
  } finally {
    // Ignore our own style writes, then process any page mutations already queued.
    observer.observe(document.documentElement, OBSERVER_OPTIONS);
    if (pending.length) handleMutations(pending);
  }
}

function restoreBackground(element) {
  const original = adaptedBackgrounds.get(element);
  if (!original) return;

  // Restore only if the page has not replaced the adapter's override.
  if (element.style.getPropertyValue('background-color') === original.applied &&
      element.style.getPropertyPriority('background-color') === 'important') {
    if (original.value) {
      element.style.setProperty('background-color', original.value, original.priority);
    } else {
      element.style.removeProperty('background-color');
    }
  }
  adaptedBackgrounds.delete(element);
}

function restoreGradient(element) {
  const original = adaptedGradients.get(element);
  if (!original) return;

  // Preserve page edits made after the gradient was adapted.
  if (element.style.getPropertyValue('background-image') === original.applied &&
      element.style.getPropertyPriority('background-image') === 'important') {
    if (original.value) {
      element.style.setProperty('background-image', original.value, original.priority);
    } else {
      element.style.removeProperty('background-image');
    }
  }
  adaptedGradients.delete(element);
}

function restoreTextColor(element) {
  const original = adaptedTextColors.get(element);
  if (!original) return;

  if (element.style.getPropertyValue('color') === original.applied &&
      element.style.getPropertyPriority('color') === 'important') {
    if (original.value) {
      element.style.setProperty('color', original.value, original.priority);
    } else {
      element.style.removeProperty('color');
    }
  }
  adaptedTextColors.delete(element);
}

function restoreImageFilter(element) {
  const original = adaptedImageFilters.get(element);
  if (!original) return;

  // As with background restoration, leave a later page-authored change alone.
  // Compare priority as well as value because both affect the CSS cascade.
  if (element.style.getPropertyValue('filter') === original.applied &&
      element.style.getPropertyPriority('filter') === original.appliedPriority) {
    if (original.value) {
      element.style.setProperty('filter', original.value, original.priority);
    } else {
      element.style.removeProperty('filter');
    }
  }
  adaptedImageFilters.delete(element);
}

function getLuminance(red, green, blue) {
  // Relative luminance lets the adapter leave already-dark surfaces unchanged.
  const luminance = [red, green, blue].map((channel) => {
    const value = Number(channel) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * luminance[0] + 0.7152 * luminance[1] + 0.0722 * luminance[2];
}

function getOpaqueColorLuminance(color) {
  // Site-theme detection needs a definite surface/text color. A translucent
  // color depends on its backdrop, so it cannot establish a reliable contrast.
  const match = color.match(/^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
  if (!match || (match[4] !== undefined && Number(match[4]) < 1)) return null;
  return getLuminance(match[1], match[2], match[3]);
}

function isSitePaused() {
  const hostname = window.location.hostname.toLowerCase();
  return hostname !== '' && pausedHosts.includes(hostname);
}

function sampleRenderedSurface() {
  // Sites such as Bing paint their dark theme on inner containers while body
  // and html stay transparent. Sample what is actually rendered across the
  // viewport and use the median of the first opaque ancestor backgrounds.
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (!width || !height || typeof document.elementFromPoint !== 'function') return null;

  const samples = [];
  for (const x of [0.05, 0.5, 0.95]) {
    for (const y of [0.1, 0.5, 0.9]) {
      let element = document.elementFromPoint(Math.floor(width * x), Math.floor(height * y));
      while (element) {
        const luminance = getOpaqueColorLuminance(getComputedStyle(element).backgroundColor);
        if (luminance !== null) {
          samples.push(luminance);
          break;
        }
        element = element.parentElement;
      }
    }
  }
  if (samples.length < 3) return null;
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)];
}

function hasSuitableSiteTheme(isDark) {
  if (!document.body) return false;

  // Accept only an unambiguous single declared scheme. A declaration containing
  // both light and dark describes support, not necessarily the rendered theme.
  const rootStyle = getComputedStyle(document.documentElement);
  const supportedSchemes = rootStyle.colorScheme.trim().split(/\s+/);
  const declaredScheme = supportedSchemes.length === 1 &&
    (supportedSchemes[0] === 'dark' || supportedSchemes[0] === 'light')
    ? supportedSchemes[0]
    : null;
  let surfaceLuminance = null;

  for (const element of [document.body, document.documentElement]) {
    surfaceLuminance = getOpaqueColorLuminance(getComputedStyle(element).backgroundColor);
    if (surfaceLuminance !== null) break;
  }
  // Transparent body and root backgrounds show the browser canvas, which is
  // white unless the page declares a dark color scheme. Many sites rely on this.
  if (surfaceLuminance === null) surfaceLuminance = sampleRenderedSurface();
  if (surfaceLuminance === null) surfaceLuminance = declaredScheme === 'dark' ? 0.01 : 1;

  // Intermediate surfaces are not treated as clear evidence of either theme.
  const surfaceScheme = surfaceLuminance <= 0.2 ? 'dark' :
    surfaceLuminance >= 0.5 ? 'light' : null;
  if (!surfaceScheme) return false;

  // Translucent text still indicates the page's intended text color.
  const textMatch = getComputedStyle(document.body).color
    .match(/^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/i);
  if (!textMatch) return false;
  const textLuminance = getLuminance(textMatch[1], textMatch[2], textMatch[3]);
  // A matching color scheme is not sufficient if body text is unreadable.
  // Require a contrast ratio of at least 4.5:1 before respecting the site.
  const lighter = Math.max(surfaceLuminance, textLuminance);
  const darker = Math.min(surfaceLuminance, textLuminance);
  const contrast = (lighter + 0.05) / (darker + 0.05);
  if (contrast < 4.5) return false;

  const themeMatchesDeclaration = declaredScheme === surfaceScheme;
  const osScheme = isDark ? 'dark' : 'light';
  const themeMatchesOS = surfaceScheme === osScheme;
  return themeMatchesDeclaration || themeMatchesOS;
}

function isSiteThemeRespected() {
  // Do not mistake the adapter's own stylesheet for a suitable site theme.
  // Full theme re-evaluation first removes that stylesheet in applyTheme().
  return settings.respectSiteTheme &&
    !document.getElementById('os-theme-adapter-styles') &&
    hasSuitableSiteTheme(getOSTheme() === 'dark');
}

function adaptBackground(element) {
  if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      /^(IMG|VIDEO|CANVAS|IFRAME|STYLE|SCRIPT)$/.test(element.tagName)) return;

  restoreBackground(element);
  if (adaptedImageFilters.has(element)) return;
  const color = getComputedStyle(element).backgroundColor;
  const match = color.match(/^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
  if (!match) return;

  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  // Keep transparent and dark backgrounds intact; only adapt light surfaces.
  if (alpha === 0 || getLuminance(match[1], match[2], match[3]) <= 0.12) return;

  const original = {
    value: element.style.getPropertyValue('background-color'),
    priority: element.style.getPropertyPriority('background-color')
  };
  element.style.setProperty('background-color', `rgba(26, 26, 26, ${alpha})`, 'important');
  original.applied = element.style.getPropertyValue('background-color');
  adaptedBackgrounds.set(element, original);
}

function adaptGradient(element) {
  // Start from the site's original declaration, then transform only light RGB
  // stops. The rest of the computed gradient, including transparent fades and
  // direction, is left intact.
  restoreGradient(element);
  if (adaptedImageFilters.has(element)) return;
  const backgroundImage = getComputedStyle(element).backgroundImage;
  if (!backgroundImage.includes('gradient(')) return;

  const adapted = backgroundImage.replace(/rgba?\([^)]*\)/gi, (color) => {
    const match = color.match(/^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
    if (!match) return color;

    const alpha = match[4] === undefined ? 1 : Number(match[4]);
    // Retain transparent fades and dark gradient stops.
    if (alpha === 0 || getLuminance(match[1], match[2], match[3]) <= 0.12) return color;
    return `rgba(26, 26, 26, ${alpha})`;
  });
  if (adapted === backgroundImage) return;

  const original = {
    value: element.style.getPropertyValue('background-image'),
    priority: element.style.getPropertyPriority('background-image')
  };
  element.style.setProperty('background-image', adapted, 'important');
  original.applied = element.style.getPropertyValue('background-image');
  adaptedGradients.set(element, original);
}

function adaptTextColor(element) {
  if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      /^(IMG|VIDEO|CANVAS|IFRAME|STYLE|SCRIPT|SVG)$/.test(element.tagName)) return;

  restoreTextColor(element);
  // Tag-based CSS covers common elements; custom elements, ARIA widgets, and
  // classed spans can keep dark text that becomes unreadable on dark surfaces.
  const hasOwnText = Array.from(element.childNodes).some(
    (node) => node.nodeType === 3 && node.nodeValue.trim());
  if (!hasOwnText) return;

  const color = getComputedStyle(element).color;
  const match = color.match(/^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
  if (!match) return;
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  if (alpha === 0 || getLuminance(match[1], match[2], match[3]) > 0.2) return;

  const original = {
    value: element.style.getPropertyValue('color'),
    priority: element.style.getPropertyPriority('color')
  };
  element.style.setProperty('color', `rgba(224, 224, 224, ${alpha})`, 'important');
  original.applied = element.style.getPropertyValue('color');
  adaptedTextColors.set(element, original);
}

function restoreCoverImage(element) {
  const original = adaptedCovers.get(element);
  if (!original) return;
  for (const [property, saved] of Object.entries(original)) {
    if (saved.value) {
      element.style.setProperty(property, saved.value, saved.priority);
    } else {
      element.style.removeProperty(property);
    }
  }
  adaptedCovers.delete(element);
}

function adaptCoverImage(element) {
  // Large photographic backdrops (for example sign-in pages) stay bright after
  // color adaptation. Multiplying them with a dark base darkens them without
  // touching the elements layered on top.
  restoreCoverImage(element);
  if (adaptedImageFilters.has(element) || element.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      /^(IMG|VIDEO|CANVAS|IFRAME|STYLE|SCRIPT)$/.test(element.tagName)) return;
  const style = getComputedStyle(element);
  if (!/url\(/.test(style.backgroundImage) || style.backgroundImage.includes('gradient(')) return;
  if (getOpaqueColorLuminance(style.backgroundColor) !== null) return;
  const rect = element.getBoundingClientRect();
  if (rect.width < window.innerWidth * 0.8 || rect.height < window.innerHeight * 0.6) return;

  const properties = ['background-color', 'background-blend-mode'];
  const original = {};
  for (const property of properties) {
    original[property] = {
      value: element.style.getPropertyValue(property),
      priority: element.style.getPropertyPriority(property)
    };
  }
  element.style.setProperty('background-color', 'rgb(48, 48, 48)', 'important');
  element.style.setProperty('background-blend-mode', 'multiply', 'important');
  adaptedCovers.set(element, original);
}

function adaptElement(element) {
  // Removing an earlier override would otherwise start a CSS transition from
  // the dark value, so the measured color looks dark and the element is left
  // to fade to a light background. Suspend transitions while re-measuring.
  const previouslyAdapted = adaptedBackgrounds.has(element) ||
    adaptedGradients.has(element) || adaptedTextColors.has(element);
  let transition = null;
  if (previouslyAdapted && element.style) {
    transition = {
      value: element.style.getPropertyValue('transition'),
      priority: element.style.getPropertyPriority('transition')
    };
    element.style.setProperty('transition', 'none', 'important');
  }
  try {
    adaptBackground(element);
    adaptGradient(element);
    adaptTextColor(element);
    adaptCoverImage(element);
  } finally {
    if (transition) {
      if (transition.value) {
        element.style.setProperty('transition', transition.value, transition.priority);
      } else {
        element.style.removeProperty('transition');
      }
    }
  }
}

function adaptBackgrounds(root, includeDescendants = true) {
  if (root.nodeType !== 1) return;
  adaptElement(root);
  if (includeDescendants) {
    root.querySelectorAll('*').forEach(adaptElement);
  }
}

function addPendingRoot(root, includeDescendants) {
  if (!root || root.nodeType !== 1) return;

  // An ancestor already queued with descendants covers this root. Conversely,
  // a newly queued ancestor can replace covered entries without losing the
  // requirement to inspect descendants.
  for (const [pending, pendingDescendants] of pendingRoots) {
    if (pending === root || pending === document.documentElement ||
        (pendingDescendants && pending.contains(root))) {
      pendingRoots.set(pending, pendingDescendants || includeDescendants);
      return;
    }
  }
  if (includeDescendants) {
    for (const [pending, pendingDescendants] of pendingRoots) {
      if (root.contains(pending)) {
        includeDescendants ||= pendingDescendants;
        pendingRoots.delete(pending);
      }
    }
  }
  pendingRoots.set(root, includeDescendants);
}

function addPendingImageRoot(root, resetProcessed) {
  if (!root || root.nodeType !== 1) return;

  // Image rescans also carry a reset flag: an attribute change may invalidate
  // an earlier preserve/invert decision even if an ancestor is already queued.
  for (const [pending, pendingReset] of pendingImageRoots) {
    if (pending === document.documentElement || pending.contains(root)) {
      pendingImageRoots.set(pending, pendingReset || resetProcessed);
      return;
    }
  }
  if (root === document.documentElement) {
    for (const reset of pendingImageRoots.values()) resetProcessed ||= reset;
    pendingImageRoots.clear();
  } else {
    for (const [pending, pendingReset] of pendingImageRoots) {
      if (root.contains(pending)) {
        resetProcessed ||= pendingReset;
        pendingImageRoots.delete(pending);
      }
    }
  }
  pendingImageRoots.set(root, resetProcessed);
}

function requestRefresh() {
  if (refreshScheduled) return;
  refreshScheduled = true;
  requestAnimationFrame(() => {
    refreshScheduled = false;
    const roots = Array.from(pendingRoots.entries());
    const imageRoots = Array.from(pendingImageRoots.entries());
    pendingRoots.clear();
    pendingImageRoots.clear();
    // Re-check the current state when the frame runs, because settings or the
    // OS theme may have changed since the mutation was scheduled.
    const shouldAdapt = settingsReady && settings.enabled && !isSitePaused() &&
      getOSTheme() === 'dark' && !isSiteThemeRespected();
    if (!shouldAdapt) {
      for (const element of adaptedBackgrounds.keys()) {
        if (!element.isConnected) restoreBackground(element);
      }
      for (const element of adaptedGradients.keys()) {
        if (!element.isConnected) restoreGradient(element);
      }
      for (const element of adaptedTextColors.keys()) {
        if (!element.isConnected) restoreTextColor(element);
      }
      for (const element of adaptedImageFilters.keys()) {
        if (!element.isConnected) restoreImageFilter(element);
      }
      return;
    }
    // Batch DOM rescans to one frame and release tracking for removed elements.
    pauseObserver(() => {
      imageRoots.forEach(([element, resetProcessed]) => {
        if (!element.isConnected) return;
        if (resetProcessed) resetImageProcessing(element);
        invertImages(element);
      });
      roots.forEach(([element, includeDescendants]) => {
        if (element.isConnected) adaptBackgrounds(element, includeDescendants);
      });
      for (const element of adaptedBackgrounds.keys()) {
        if (!element.isConnected) restoreBackground(element);
      }
      for (const element of adaptedGradients.keys()) {
        if (!element.isConnected) restoreGradient(element);
      }
      for (const element of adaptedTextColors.keys()) {
        if (!element.isConnected) restoreTextColor(element);
      }
      for (const element of adaptedImageFilters.keys()) {
        if (!element.isConnected) restoreImageFilter(element);
      }
    });
  });
}

function scheduleBackgroundRefresh(root, includeDescendants = true) {
  addPendingRoot(root, includeDescendants);
  requestRefresh();
}

function scheduleImageRefresh(root, resetProcessed) {
  addPendingImageRoot(root, resetProcessed);
  requestRefresh();
}

function scheduleThemeRefresh() {
  if (themeRefreshScheduled) return;
  themeRefreshScheduled = true;
  requestAnimationFrame(() => {
    themeRefreshScheduled = false;
    applyTheme();
  });
}

// Detect OS theme preference
function getOSTheme() {
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

// Listen for OS theme changes
function observeThemeChanges() {
  const darkModeQuery = window.matchMedia('(prefers-color-scheme: dark)');
  darkModeQuery.addEventListener('change', () => {
    applyTheme();
  });
}

// Analyze if an image is likely a logo/icon (small, aspect ratio close to 1:1)
function isLikelyIcon(img) {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  
  if (!width || !height) return false;
  
  // Icons are typically small
  if (width > 300 || height > 300) return false;
  
  // Icons typically have aspect ratio close to 1:1
  const aspectRatio = width / height;
  if (aspectRatio < 0.5 || aspectRatio > 2) return false;
  
  return true;
}

function hasIconOrLogoPattern(img) {
  // Use several page-supplied hints, since many sites identify their branding
  // in class names, IDs, alternative text, or the image URL rather than size.
  const name = [
    img.className && typeof img.className === 'string' ? img.className : '',
    img.id || '',
    img.getAttribute('alt') || '',
    img.getAttribute('src') || ''
  ].join(' ').toLowerCase();

  // Word boundaries avoid treating unrelated names containing "icon" as icons.
  return {
    icon: /(^|[^a-z])(icon|favicon|avatar)([^a-z]|$)/.test(name),
    logo: /(^|[^a-z])(logo|brand|wordmark)([^a-z]|$)/.test(name)
  };
}

function setImageInversion(element, marker) {
  const original = {
    value: element.style.getPropertyValue('filter'),
    priority: element.style.getPropertyPriority('filter')
  };
  const existingFilter = original.value.trim();
  // Compose inversion with the site's filter; the original declaration is kept for restoration.
  const filter = existingFilter && existingFilter !== 'none'
    ? `${existingFilter} invert(1)`
    : 'invert(1)';

  element.style.setProperty('filter', filter, original.priority);
  original.applied = element.style.getPropertyValue('filter');
  original.appliedPriority = element.style.getPropertyPriority('filter');
  adaptedImageFilters.set(element, original);
  element.dataset[marker] = 'true';
}

function resetImageProcessing(element) {
  // Clear both kinds of marker so a changed element can be classified again.
  // Restore its previous filter first to avoid stacking multiple inversions.
  restoreImageFilter(element);
  delete element.dataset.themeProcessed;
  delete element.dataset.bgThemeProcessed;
}

function getElementsWithin(root, selector) {
  // querySelectorAll excludes the root itself; include it when a mutation
  // directly targets an image or an element with an inline background image.
  const elements = [];
  if (root.matches && root.matches(selector)) elements.push(root);
  elements.push(...root.querySelectorAll(selector));
  return elements;
}

// Process only the supplied subtree so dynamic additions don't rescan the whole page.
function invertImages(root = document.documentElement) {
  if (!settings.invertImages) return;

  const images = getElementsWithin(root, 'img');
  images.forEach(img => {
    // Processed markers also prevent skipped images from being reconsidered on every mutation.
    if (img.dataset.themeProcessed) return;
    
    // Skip common logo/icon patterns
    const patterns = hasIconOrLogoPattern(img);
    if ((settings.preserveLogos && patterns.logo) ||
        (settings.preserveIcons && patterns.icon)) {
      img.dataset.themeProcessed = 'true';
      return;
    }
    
    // Skip images that are likely icons
    if (settings.preserveIcons && isLikelyIcon(img)) {
      img.dataset.themeProcessed = 'true';
      return;
    }
    
    // Skip images with specific data attributes
    if (img.dataset.noThemeInvert === 'true') {
      img.dataset.themeProcessed = 'true';
      return;
    }
    
    setImageInversion(img, 'themeProcessed');
  });
  
  // Only inline background-image declarations are discoverable through this selector.
  getElementsWithin(root, '[style*="background-image"]').forEach(el => {
    if (el.dataset.bgThemeProcessed || el.dataset.themeProcessed) return;
    const name = [
      el.className && typeof el.className === 'string' ? el.className : '',
      el.id || ''
    ].join(' ').toLowerCase();
    const isIcon = /(^|[^a-z])(icon|favicon|avatar)([^a-z]|$)/.test(name);
    const isLogo = /(^|[^a-z])(logo|brand|wordmark)([^a-z]|$)/.test(name);
    if ((settings.preserveIcons && isIcon) || (settings.preserveLogos && isLogo)) {
      el.dataset.bgThemeProcessed = 'true';
      return;
    }
    if (el.childElementCount > 0 || el.textContent.trim()) {
      el.dataset.bgThemeProcessed = 'true';
      return;
    }
    setImageInversion(el, 'bgThemeProcessed');
  });
}

// Remove image inversions
function removeImageInversions() {
  // Markers cover both inverted and intentionally skipped elements. Clear
  // them all so a later theme or settings change starts with fresh decisions.
  document.querySelectorAll('[data-theme-processed="true"]').forEach(img => {
    restoreImageFilter(img);
    delete img.dataset.themeProcessed;
  });
  
  document.querySelectorAll('[data-bg-theme-processed="true"]').forEach(el => {
    restoreImageFilter(el);
    delete el.dataset.bgThemeProcessed;
  });
  for (const element of adaptedImageFilters.keys()) {
    if (!element.isConnected) restoreImageFilter(element);
  }
}

// Apply comprehensive theme via CSS injection
function applyThemeCSS(isDark) {
  let styleId = 'os-theme-adapter-styles';
  let existingStyle = document.getElementById(styleId);
  
  // Rebuild the single adapter stylesheet so settings and theme changes replace old rules.
  if (existingStyle) {
    existingStyle.remove();
  }
  
  const style = document.createElement('style');
  style.id = styleId;
  
  if (isDark) {
    style.textContent = `
      * {
        color-scheme: dark;
      }
      
      /* Override light backgrounds */
      html, body {
        background-color: #1a1a1a !important;
        color: #e0e0e0 !important;
      }
      
      /* Text and content */
      p, span, div, a, li, td, th, label, button, input, textarea, select,
      h1, h2, h3, h4, h5, h6, strong, b, em, i, small, summary, dialog,
      main, article, section, header, nav, aside, footer, figcaption, caption, dt, dd {
        color: #e0e0e0 !important;
      }
      
      /* Links */
      a {
        color: #64b5f6 !important;
      }
      a:visited {
        color: #ce93d8 !important;
      }
      a:hover {
        color: #81d4fa !important;
      }
      
      /* Backgrounds */
      .container, .content, main, article, section {
        background-color: #121212 !important;
      }
      
      /* Cards and elevated surfaces */
      .card, .panel, .box, [role="article"], [role="region"] {
        background-color: #1e1e1e !important;
        color: #e0e0e0 !important;
      }
      
      /* Headers and nav */
      header, nav, .header, .navbar, .navigation {
        background-color: #0d0d0d !important;
        color: #e0e0e0 !important;
        border-bottom-color: #333333 !important;
      }
      
      /* Inputs and form elements */
      input, textarea, select {
        background-color: #2a2a2a !important;
        color: #e0e0e0 !important;
        border-color: #444444 !important;
      }
      
      input::placeholder {
        color: #999999 !important;
      }
      
      /* Code blocks */
      code, pre {
        background-color: #1e1e1e !important;
        color: #ce93d8 !important;
      }
      
      /* Tables */
      table {
        border-color: #333333 !important;
      }
      
      tr {
        background-color: #1a1a1a !important;
      }
      
      thead {
        background-color: #0d0d0d !important;
      }
      
      /* Blockquotes */
      blockquote {
        background-color: #1e1e1e !important;
        border-left-color: #444444 !important;
        color: #c0c0c0 !important;
      }
      
      /* Buttons */
      button, .btn, .button, input[type="button"], input[type="submit"] {
        background-color: #2a5f8f !important;
        color: #e0e0e0 !important;
        border-color: #3a7faf !important;
      }
      
      button:hover, .btn:hover, .button:hover {
        background-color: #3a7faf !important;
      }
      
      /* Borders and dividers */
      hr, .divider {
        border-color: #333333 !important;
      }
      
      /* Highlighting */
      mark, .highlight {
        background-color: #4a4a2a !important;
        color: #e0e0e0 !important;
      }
    `;
  } else {
    // Light mode - ensure light theme
    style.textContent = `
      * {
        color-scheme: light;
      }
      
      html, body {
        background-color: #ffffff !important;
        color: #000000 !important;
      }
      
      p, span, div, li, td, th, label {
        color: #000000 !important;
      }
      
      a {
        color: #0066cc !important;
      }
      
      a:visited {
        color: #663399 !important;
      }
      
      input, textarea, select {
        background-color: #ffffff !important;
        color: #000000 !important;
        border-color: #cccccc !important;
      }
      
      code, pre {
        background-color: #f5f5f5 !important;
        color: #c41a16 !important;
      }
    `;
  }

  // Supplement color changes with underlines, focus outlines, and borders so
  // interactive elements do not rely on color alone to communicate their state.
  if (settings.colorblindMode) {
    style.textContent += isDark ? `
      a, a:hover {
        color: #56b4e9 !important;
        text-decoration: underline !important;
        text-decoration-thickness: 0.12em !important;
        text-underline-offset: 0.15em !important;
      }

      a:visited {
        color: #f0e442 !important;
        text-decoration-style: double !important;
      }

      :focus-visible {
        outline: 3px solid #f0e442 !important;
        outline-offset: 2px !important;
      }

      button, [role="button"], input[type="button"], input[type="submit"] {
        border: 2px solid currentColor !important;
      }
    ` : `
      a, a:hover {
        color: #005a8d !important;
        text-decoration: underline !important;
        text-decoration-thickness: 0.12em !important;
        text-underline-offset: 0.15em !important;
      }

      a:visited {
        color: #8a4f00 !important;
        text-decoration-style: double !important;
      }

      :focus-visible {
        outline: 3px solid #005a8d !important;
        outline-offset: 2px !important;
      }

      button, [role="button"], input[type="button"], input[type="submit"] {
        border: 2px solid currentColor !important;
      }
    `;
  }
  
  document.documentElement.appendChild(style);
}

// Main theme application function
function applyTheme() {
  pauseObserver(() => {
    // Restore prior overrides before applying the new mode to avoid compounding changes.
    for (const element of adaptedBackgrounds.keys()) restoreBackground(element);
    for (const element of adaptedGradients.keys()) restoreGradient(element);
    for (const element of adaptedTextColors.keys()) restoreTextColor(element);
    for (const element of adaptedCovers.keys()) restoreCoverImage(element);
    removeImageInversions();
    const existingStyle = document.getElementById('os-theme-adapter-styles');
    if (existingStyle) existingStyle.remove();
    if (!settingsReady || !settings.enabled || isSitePaused()) return;

    const isDark = getOSTheme() === 'dark';
    if (settings.respectSiteTheme && hasSuitableSiteTheme(isDark)) return;
    applyThemeCSS(isDark);

    if (isDark && settings.invertImages) {
      invertImages();
    }
    if (isDark) adaptBackgrounds(document.documentElement);
  });
}

function refreshThemeSettings() {
  // Synced booleans and local per-host pauses live in different storage areas.
  // Wait for both reads before applying any theme to the document.
  chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS), (stored) => {
    if (chrome.runtime.lastError) {
      console.error('OS Theme Adapter could not read synced settings:', chrome.runtime.lastError);
      return;
    }
    // Ignore malformed stored values and fall back to the defaults for each setting.
    settings = { ...DEFAULT_SETTINGS, ...Object.fromEntries(
      Object.entries(stored).filter(([, value]) => typeof value === 'boolean')
    ) };
    chrome.storage.local.get({ pausedHosts: [] }, (localSettings) => {
      if (chrome.runtime.lastError) {
        console.error('OS Theme Adapter could not read paused hosts:', chrome.runtime.lastError);
        return;
      }
      pausedHosts = Array.isArray(localSettings.pausedHosts)
        ? localSettings.pausedHosts
          .filter((host) => typeof host === 'string')
          .map((host) => host.toLowerCase())
        : [];
      settingsReady = true;
      applyTheme();
    });
  });
}

function handleMutations(mutations) {
  if (!settingsReady || !settings.enabled || isSitePaused()) return;

  // Collect affected subtrees first. Changes to stylesheets or the root theme
  // may require a full re-evaluation; ordinary changes can remain incremental.
  let stylesChanged = false;
  let rootThemeChanged = false;
  const backgroundRoots = new Map();
  const imageRoots = new Map();
  const addBackgroundRoot = (root, includeDescendants) => {
    backgroundRoots.set(root, backgroundRoots.get(root) === true || includeDescendants);
  };

  mutations.forEach((mutation) => {
    // New stylesheets can change computed colors throughout the document.
    if (mutation.target.nodeName === 'STYLE' || mutation.target.nodeName === 'LINK') {
      stylesChanged = true;
    }
    if (mutation.type === 'attributes') {
      if (mutation.target === document.documentElement || mutation.target === document.body) {
        rootThemeChanged = true;
        if (!settings.respectSiteTheme) addBackgroundRoot(mutation.target, true);
      } else {
        addBackgroundRoot(mutation.target, true);
      }
      if (mutation.target.matches('img') ||
          mutation.target.dataset.bgThemeProcessed ||
          mutation.target.matches('[style*="background-image"]')) {
        imageRoots.set(mutation.target, true);
      }
    }
    mutation.addedNodes.forEach((node) => {
      if (node.nodeType !== 1) return;
      if (node.matches('style, link[rel="stylesheet"]') ||
          node.querySelector('style, link[rel="stylesheet"]')) stylesChanged = true;
      addBackgroundRoot(node, true);
      if (node.matches('img, [style*="background-image"]') ||
          node.querySelector('img, [style*="background-image"]')) {
        imageRoots.set(node, false);
      }
    });
    mutation.removedNodes.forEach((node) => {
      if (node.nodeType !== 1) return;
      if (node.matches('style, link[rel="stylesheet"]') ||
          node.querySelector('style, link[rel="stylesheet"]')) stylesChanged = true;
      addBackgroundRoot(mutation.target, false);
    });
  });

  if (stylesChanged && settings.respectSiteTheme) {
    scheduleThemeRefresh();
    return;
  }
  if (stylesChanged) addBackgroundRoot(document.documentElement, true);
  if (rootThemeChanged && settings.respectSiteTheme) {
    scheduleThemeRefresh();
    return;
  }

  backgroundRoots.forEach((includeDescendants, root) =>
    scheduleBackgroundRefresh(root, includeDescendants));
  imageRoots.forEach((resetProcessed, root) => scheduleImageRefresh(root, resetProcessed));
}

const observer = new MutationObserver(handleMutations);

chrome.storage.onChanged.addListener((changes, areaName) => {
  // Local host pauses and synced preferences can change while a tab is open.
  // Reapply immediately so every affected tab reflects the latest setting.
  if (areaName === 'local') {
    if (changes.pausedHosts) {
      pausedHosts = Array.isArray(changes.pausedHosts.newValue)
        ? changes.pausedHosts.newValue
          .filter((host) => typeof host === 'string')
          .map((host) => host.toLowerCase())
        : [];
      applyTheme();
    }
    return;
  }
  if (areaName !== 'sync') return;

  let changed = false;
  Object.keys(DEFAULT_SETTINGS).forEach((key) => {
    if (changes[key]) {
      settings[key] = changes[key].newValue;
      changed = true;
    }
  });

  if (changed) {
    applyTheme();
  }
});

if (document.readyState === 'loading') {
  // Wait until the document tree is ready before reading settings and injecting styles.
  document.addEventListener('DOMContentLoaded', refreshThemeSettings);
} else {
  refreshThemeSettings();
}

observer.observe(document.documentElement, OBSERVER_OPTIONS);

document.addEventListener('load', (event) => {
  // Stylesheet load events do not bubble, so listen during capture.
  if (event.target.matches && event.target.matches('link[rel="stylesheet"]')) {
    if (settings.respectSiteTheme) {
      scheduleThemeRefresh();
    } else {
      scheduleBackgroundRefresh(document.documentElement);
    }
  }
}, true);

// Late stylesheets and scripts can establish the site's theme after the first
// evaluation, so re-check once the page has finished loading.
window.addEventListener('load', () => {
  if (settings.respectSiteTheme) scheduleThemeRefresh();
});

// Hover, focus, and transitions can change colors without any DOM mutation,
// so rescan the affected subtree once the new style has settled.
['mouseover', 'mouseout', 'focusin', 'focusout', 'transitionend'].forEach((type) => {
  document.addEventListener(type, (event) => {
    const target = event.target;
    if (!settingsReady || !settings.enabled || !target || target.nodeType !== 1) return;
    scheduleBackgroundRefresh(target, true);
  }, true);
});

observeThemeChanges();
