// Runs before the page is drawn. A file of its own because index.html allows no inline scripts.

// Home-screen app on iPhone: if iOS reports a viewport shorter than the screen, fill the screen
// instead of leaving a gap under the tab bar (see styles.css).
(function () {
  if (navigator.standalone !== true) return;
  var root = document.documentElement;
  function fit() {
    var portrait = innerHeight >= innerWidth;
    var a = screen.width, b = screen.height;
    var sw = portrait ? Math.min(a, b) : Math.max(a, b);
    var sh = portrait ? Math.max(a, b) : Math.min(a, b);
    // Only when the app is full screen (not an iPad window) and the gap is a sliver.
    var gap = sh - innerHeight;
    root.classList.toggle('fit-screen', Math.abs(innerWidth - sw) < 2 && gap > 0 && gap < 120);
    root.style.setProperty('--app-h', sh + 'px');
  }
  fit();
  addEventListener('resize', fit);
})();

// Installable app: the service worker only adds an offline fallback.
if ('serviceWorker' in navigator) addEventListener('load', function () { navigator.serviceWorker.register('sw.js'); });
