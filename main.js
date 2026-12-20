'use strict';
/* BuffloBrowser v16 — Chromium engine edition.
 *
 * v15 switched from Tauri/WebKitGTK to Chromium (Electron) and added
 * a download handler, but downloads could still look broken: when
 * the XDG download folder is not configured, Electron's
 * app.getPath('downloads') returns the home folder itself, so files
 * landed in ~/ instead of the Downloads folder and looked lost.
 * v16 resolves the real download folder (saved setting, then
 * ~/.config/user-dirs.dirs, then an existing ~/다운로드 or
 * ~/Downloads), shows a downloads list with progress in the
 * toolbar, adds right-click "Save link as…", shows the Chromium /
 * Electron version in the tab strip and Settings, and adds
 * download settings (folder picker, ask-where-to-save).
 */
const {
  app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, dialog,
} = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const VERSION = '0.16.0';
const SHELL_H = 138;
const PRIVATE_H = 38;
const CHROME_MAJOR = String(process.versions.chrome || '134').split('.')[0];
const DEFAULT_UA = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0 Safari/537.36`;

if (!app || typeof app.whenReady !== 'function') {
  // Plain-Node unit-test import: export pure helpers only.
  module.exports = { sanitizeFilename, uniquePath, normalize };
} else if (process.env.BUFFLO_DISABLE_GPU === '1') app.disableHardwareAcceleration();
if (app && app.setName) app.setName('BuffloBrowser');

/* ---------------- state ---------------- */
let browserWin = null;
let shellView = null;
let settingsWin = null;
let shellH = SHELL_H;
let counter = 1;
const tabs = new Map(); // label -> tab record (insertion ordered)
let activeLabel = null;
const privates = new Map(); // label -> {win, shell, view, shield, ua, blocked}
const config = {
  engine: 'duckduckgo', shield: true, ua: '',
  maxLive: 15, idleMinutes: 30,
  blockExtra: [], allow: [], cosmetic: true,
  downloadDir: '', askDownload: false,
};
/* Download settings persist in the main process (not only in the
   settings page localStorage) so a download works correctly even
   before the settings page has loaded and pushed its config. */
function configFile() {
  try { return path.join(app.getPath('userData'), 'bufflobrowser-config.json'); }
  catch (e) { return ''; }
}
function loadPersistedConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    if (raw && typeof raw === 'object') {
      if (typeof raw.downloadDir === 'string') config.downloadDir = raw.downloadDir;
      config.askDownload = raw.askDownload === true;
    }
  } catch (e) { /* first run */ }
}
function savePersistedConfig() {
  try {
    const file = configFile();
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      downloadDir: config.downloadDir, askDownload: config.askDownload,
    }, null, 2));
  } catch (e) { /* ignore */ }
}
const blockedByContents = new Map(); // webContents.id -> count

/* ---------------- shield (network level) ---------------- */
const BLOCK = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'google-analytics.com', 'googletagmanager.com', 'connect.facebook.net',
  'analytics.twitter.com', 'ads.linkedin.com', 'bat.bing.com', 'hotjar.com',
  'fullstory.com', 'mixpanel.com', 'segment.com', 'amplitude.com', 'criteo.com',
  'taboola.com', 'outbrain.com', 'adnxs.com', 'amazon-adsystem.com',
  'scorecardresearch.com', 'quantserve.com', 'moatads.com', 'adsrvr.org',
  'pubmatic.com', 'rubiconproject.com', 'openx.net', 'smartadserver.com',
  'yieldmo.com', 'sharethrough.com', '33across.com', 'teads.tv',
  'adservice.google.com', 'pagead2.googlesyndication.com', 'tpc.googlesyndication.com',
  'ads.google.com', 'ad.doubleclick.net', 'stats.g.doubleclick.net',
  'connect.facebook.com', 'analytics.facebook.com',
  'static.ads-twitter.com', 'ads-api.twitter.com', 'ads.pinterest.com', 'ct.pinterest.com',
  'snap.licdn.com', 'px.ads.linkedin.com', 'analytics.tiktok.com', 'ads.tiktok.com',
  'tr.snapchat.com', 'sc-static.net', 'ads.reddit.com', 'pixel.reddit.com',
  'clarity.ms', 'c.clarity.ms', 'mouseflow.com', 'luckyorange.com',
  'inspectlet.com', 'crazyegg.com', 'optimizely.com', 'vwo.com', 'abtasty.com',
  'kameleoon.com', 'contentsquare.net', 'heap.io', 'heapanalytics.com', 'logrocket.com',
  'sentry.io', 'bugsnag.com', 'newrelic.com', 'nr-data.net',
  'adform.net', 'adition.com', 'adkernel.com', 'admanmedia.com', 'admixer.net',
  'adsafeprotected.com', 'advertising.com', 'adzerk.net', 'bidswitch.net',
  'casalemedia.com', 'contextweb.com', 'criteo.net', 'demdex.net', 'districtm.io',
  'everesttech.net', 'exelator.com', 'eyeota.net', 'gumgum.com', 'indexww.com',
  'innovid.com', 'krxd.net', 'liveintent.com', 'lotame.com', 'media.net', 'mediamath.com',
  'mfadsrvr.com', 'nielsen.com', 'omnitagjs.com', 'onetag.com', 'openxcdn.net',
  'outbrainimg.com', 'powerlinks.com', 'prebid.org', 'quantcast.com',
  'revcontent.com', 'rlcdn.com', 'smaato.net', 'smartadserver.com',
  'spotxchange.com', 'springserve.com', 'stickyadstv.com', 'tribalfusion.com',
  'turn.com', 'undertone.com', 'unrulymedia.com', 'videoamp.com', 'yieldlab.net',
  'yieldmo.com', 'zemanta.com', 'zqtk.net', 'branch.io', 'app.link', 'adjust.com',
  'appsflyer.com', 'kochava.com', 'singular.net', 'onesignal.com', 'pushwoosh.com',
  'braze.com', 'iterable.com', 'customer.io', 'intercom.io', 'drift.com',
  'crisp.chat', 'tawk.to', 'livechatinc.com', 'zendesk.com', 'zopim.com',
  'olark.com', 'smartsupp.com', 'tidio.com', 'hubspot.com', 'hs-scripts.com',
  'hs-analytics.net', 'marketo.net', 'mktoresp.com', 'pardot.com', 'eloqua.com',
  'comscore.com', 'chartbeat.com', 'parsely.com', 'parse.ly', 'alexametrics.com',
  'similarweb.com', 'semrush.com', 'ahrefs.com', 'moz.com', 'mc.yandex.ru',
  'popads.net', 'popcash.net', 'propellerads.com', 'exoclick.com', 'juicyads.com',
  'trafficjunky.net', 'hilltopads.net', 'adsterra.com', 'clickadu.com',
  'evadav.com', 'push.house', 'richpush.com',
];
function hostIn(host, list) {
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    if (list.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}
function shieldSets() {
  return {
    block: new Set([...BLOCK, ...config.blockExtra]),
    allow: new Set(config.allow),
  };
}
function installShield(sess, shieldOn) {
  const { block, allow } = shieldSets();
  sess.webRequest.onBeforeRequest((details, callback) => {
    if (!shieldOn()) return callback({});
    let host = '';
    try { host = new URL(details.url).hostname; } catch (e) { return callback({}); }
    if (!host || hostIn(host, allow)) return callback({});
    // Never block first-party / same-site requests.
    let pageHost = '';
    try {
      const wc = details.webContentsId != null
        ? require('electron').webContents.fromId(details.webContentsId) : null;
      if (wc) pageHost = new URL(wc.getURL()).hostname;
    } catch (e) { /* ignore */ }
    const tail = h => h.split('.').slice(-2).join('.');
    if (pageHost && tail(host) === tail(pageHost)) return callback({});
    if (hostIn(host, block)) {
      if (details.webContentsId != null) {
        blockedByContents.set(details.webContentsId,
          (blockedByContents.get(details.webContentsId) || 0) + 1);
      }
      return callback({ cancel: true });
    }
    return callback({});
  });
}

/* ---------------- downloads ---------------- */
/* v16 fix: app.getPath('downloads') returns the HOME folder when the
   XDG user-dirs download entry is missing, so v15 files silently
   landed in ~/ and looked like the download never happened.
   Resolve explicitly, in this order:
   1. the folder chosen in Settings (persisted above),
   2. XDG_DOWNLOAD_DIR from ~/.config/user-dirs.dirs,
   3. an existing ~/다운로드 or ~/Downloads,
   4. Electron's answer, unless it is the home folder itself,
   5. ~/Downloads (created on demand). */
function xdgDownloadDir() {
  try {
    const text = fs.readFileSync(
      path.join(os.homedir(), '.config', 'user-dirs.dirs'), 'utf8');
    const m = text.match(/^XDG_DOWNLOAD_DIR="?([^"\n]+)"?/m);
    if (m) {
      const dir = m[1].replace(/^\$HOME/, os.homedir());
      if (dir && dir !== os.homedir()) return dir;
    }
  } catch (e) { /* no user-dirs file */ }
  return '';
}
function downloadDir() {
  if (config.downloadDir) return config.downloadDir;
  const xdg = xdgDownloadDir();
  if (xdg) return xdg;
  for (const name of ['다운로드', 'Downloads']) {
    const dir = path.join(os.homedir(), name);
    try { if (fs.statSync(dir).isDirectory()) return dir; } catch (e) { /* next */ }
  }
  try {
    const dir = app.getPath('downloads');
    if (dir && dir !== os.homedir()) return dir;
  } catch (e) { /* fall through */ }
  return path.join(os.homedir(), 'Downloads');
}
const downloads = []; // newest first: {id,name,path,url,status,received,total,ts}
let downloadCounter = 1;
function emitDownloads() {
  emitToShell('downloads-changed', downloads.slice(0, 50));
}
function sanitizeFilename(name) {
  let clean = String(name || 'download').split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f:*?"<>|]/g, '_').trim().replace(/^\.+/, '').trim();
  if (!clean) clean = 'download';
  if (clean.length > 180) {
    const dot = clean.lastIndexOf('.');
    const ext = dot > 0 && clean.length - dot <= 13 ? clean.slice(dot) : '';
    clean = clean.slice(0, 180 - ext.length) + ext;
  }
  return clean;
}
function uniquePath(dir, filename) {
  let candidate = path.join(dir, filename);
  if (!fs.existsSync(candidate)) return candidate;
  const dot = filename.lastIndexOf('.');
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : '';
  for (let n = 1; n < 10000; n++) {
    candidate = path.join(dir, `${stem} (${n})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`);
}
function emitToShell(name, payload) {
  if (shellView && !shellView.webContents.isDestroyed()) {
    shellView.webContents.send(name, payload);
  }
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send(name, payload);
  }
}
function installDownloads(sess) {
  if (sess.__bbDownloadsInstalled) return;
  sess.__bbDownloadsInstalled = true;
  sess.on('will-download', (_event, item) => {
    const dir = downloadDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* ignore */ }
    const name = sanitizeFilename(item.getFilename());
    const dest = uniquePath(dir, name);
    const rec = {
      id: downloadCounter++, name, path: dest, url: item.getURL(),
      status: 'started', received: 0,
      total: item.getTotalBytes ? item.getTotalBytes() : 0, ts: Date.now(),
    };
    downloads.unshift(rec);
    if (downloads.length > 100) downloads.length = 100;
    if (config.askDownload) {
      // Electron shows its own save dialog; the final path is read
      // back from the item when it finishes.
      item.setSaveDialogOptions({ defaultPath: dest });
    } else {
      item.setSavePath(dest);
    }
    emitDownloads();
    emitToShell('download-event', {
      status: 'started', url: rec.url, path: dest, success: false, id: rec.id,
    });
    // A target=_blank download link opens a tab that only navigates
    // to the file and stays blank (Chromium emits no did-fail-load
    // for it). Close a tab that never loaded a page and whose URL is
    // in this download's URL chain.
    try {
      const chain = (item.getURLChain && item.getURLChain()) || [rec.url];
      for (const t of [...tabs.values()]) {
        if (!t.loadedOnce && t.url && chain.includes(t.url)) {
          setTimeout(() => { if (tabs.has(t.label)) closeTab(t.label); }, 300);
        }
      }
    } catch (e) { /* ignore */ }
    let lastEmit = 0;
    item.on('updated', (_e, state) => {
      rec.received = item.getReceivedBytes ? item.getReceivedBytes() : rec.received;
      rec.total = item.getTotalBytes ? item.getTotalBytes() : rec.total;
      rec.status = state === 'interrupted' ? 'interrupted' : 'progressing';
      const now = Date.now();
      if (now - lastEmit > 500) { lastEmit = now; emitDownloads(); }
    });
    item.once('done', (_e, state) => {
      const finalPath = (item.getSavePath && item.getSavePath()) || dest;
      rec.path = finalPath;
      rec.name = path.basename(finalPath) || rec.name;
      rec.received = item.getReceivedBytes ? item.getReceivedBytes() : rec.received;
      const ok = state === 'completed' && fs.existsSync(finalPath);
      rec.status = ok ? 'finished' : 'failed';
      rec.state = state;
      emitDownloads();
      emitToShell('download-event', {
        status: rec.status, url: rec.url, path: finalPath, success: ok, id: rec.id,
      });
      console.log(`BuffloBrowser download ${rec.status}: ${finalPath}`);
    });
  });
}

/* ---------------- url helpers ---------------- */
function normalize(input, engine) {
  const v = String(input || '').trim();
  if (!v) throw new Error('empty');
  if (/^https?:\/\//i.test(v)) return v;
  if (!v.includes(' ') && v.includes('.')) return 'https://' + v;
  const q = encodeURIComponent(v);
  switch (engine || config.engine) {
    case 'google': return `https://www.google.com/search?q=${q}`;
    case 'bing': return `https://www.bing.com/search?q=${q}`;
    case 'naver': return `https://search.naver.com/search.naver?query=${q}`;
    case 'brave': return `https://search.brave.com/search?q=${q}`;
    case 'startpage': return `https://www.startpage.com/sp/search?query=${q}`;
    case 'ecosia': return `https://www.ecosia.org/search?q=${q}`;
    case 'mojeek': return `https://www.mojeek.com/search?q=${q}`;
    default: return `https://duckduckgo.com/?q=${q}`;
  }
}
function effectiveUA(ua) {
  const v = String(ua || '').trim();
  if (!v) return DEFAULT_UA;
  if (v === 'webkit') return null; // Chromium default UA
  return v;
}

/* ---------------- page helpers (find/dark/reader/pick) ---------------- */
const PAGE_HELPERS = `
(function(){
  if (window.__bbHelpers) return; window.__bbHelpers = true;
  window.__bbFind = function(){
    var old = document.getElementById('bb-find');
    if (old) { old.remove(); return; }
    var box = document.createElement('div'); box.id = 'bb-find';
    box.style.cssText = 'position:fixed;top:10px;right:10px;z-index:2147483647;display:flex;gap:5px;background:#14251a;padding:6px;border-radius:8px;border:1px solid rgba(255,255,255,.25)';
    var inp = document.createElement('input'); inp.placeholder = 'Find…';
    inp.style.cssText = 'background:rgba(0,0,0,.35);color:#e8f5e9;border:1px solid rgba(255,255,255,.25);border-radius:6px;padding:5px 8px';
    function go(back){ if (inp.value) window.find(inp.value, false, !!back, true); }
    inp.onkeydown = function(e){ if (e.key === 'Enter') go(e.shiftKey); if (e.key === 'Escape') box.remove(); };
    var nb = document.createElement('button'); nb.textContent = 'Next'; nb.onclick = function(){ go(false); };
    var pb = document.createElement('button'); pb.textContent = 'Prev'; pb.onclick = function(){ go(true); };
    [nb, pb].forEach(function(b){ b.style.cssText = 'background:rgba(255,255,255,.08);color:#e8f5e9;border:1px solid rgba(255,255,255,.25);border-radius:6px;padding:4px 9px;cursor:pointer'; });
    box.appendChild(inp); box.appendChild(pb); box.appendChild(nb);
    document.documentElement.appendChild(box); inp.focus();
  };
  var dark = false;
  window.__bbDark = function(){
    dark = !dark;
    document.documentElement.style.filter = dark ? 'invert(1) hue-rotate(180deg)' : '';
    document.querySelectorAll('img,video').forEach(function(el){
      el.style.filter = dark ? 'invert(1) hue-rotate(180deg)' : '';
    });
    return dark;
  };
  window.__bbReader = function(){
    var old = document.getElementById('bb-reader');
    if (old) { old.remove(); return; }
    var best = null, bestLen = 0;
    document.querySelectorAll('article,main,section,div').forEach(function(el){
      var t = (el.innerText || '').trim();
      if (t.length > bestLen && t.length < 200000) { best = el; bestLen = t.length; }
    });
    var text = best ? best.innerText : (document.body ? document.body.innerText : '');
    var ov = document.createElement('div'); ov.id = 'bb-reader';
    ov.style.cssText = 'position:fixed;inset:0;z-index:2147483646;overflow:auto;background:#f7f1e5;color:#2b2118;padding:32px 16px;font:17px/1.7 Georgia,serif';
    var inner = document.createElement('div');
    inner.style.cssText = 'max-width:720px;margin:0 auto;white-space:pre-wrap;word-break:break-word';
    var h = document.createElement('h2'); h.textContent = document.title;
    var close = document.createElement('button'); close.textContent = '✕ Close reader';
    close.style.cssText = 'margin-bottom:16px;padding:6px 14px;border-radius:8px;cursor:pointer';
    close.onclick = function(){ ov.remove(); };
    inner.appendChild(close); inner.appendChild(h);
    inner.appendChild(document.createTextNode(text));
    ov.appendChild(inner); document.documentElement.appendChild(ov);
  };
  function bbSelector(el){
    if (el.id) return '#' + CSS.escape(el.id);
    var parts = [], node = el;
    while (node && node.nodeType === 1 && parts.length < 4) {
      var part = node.tagName.toLowerCase();
      part += Array.from(node.classList || []).slice(0,2).map(function(c){ return '.' + CSS.escape(c); }).join('');
      var parent = node.parentElement;
      if (parent) {
        var sibs = Array.from(parent.children).filter(function(x){ return x.tagName === node.tagName; });
        if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      if (node.id) { parts[0] = '#' + CSS.escape(node.id); break; }
      node = parent;
    }
    return parts.join(' > ');
  }
  var picking = false;
  window.__bbPick = function(){
    if (picking) return; picking = true;
    var hint = document.createElement('div');
    hint.textContent = '🎯 Click an element to hide it on this site · Esc to cancel';
    hint.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#14251a;color:#e8f5e9;padding:8px 14px;border-radius:8px;font:13px system-ui';
    document.documentElement.appendChild(hint);
    var last = null;
    function over(e){ if (last) last.style.outline = ''; last = e.target; if (last && last !== hint) last.style.outline = '2px solid #e33'; }
    function done(){ picking = false; if (last) last.style.outline = ''; hint.remove();
      document.removeEventListener('mouseover', over, true);
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key, true); }
    function click(e){
      e.preventDefault(); e.stopPropagation();
      var sel = bbSelector(e.target);
      try {
        var k = 'bb-hide-' + location.hostname;
        var sels = JSON.parse(localStorage.getItem(k) || '[]');
        if (sels.indexOf(sel) < 0) { sels.push(sel); localStorage.setItem(k, JSON.stringify(sels)); }
      } catch(err) {}
      e.target.style.display = 'none'; done();
    }
    function key(e){ if (e.key === 'Escape') done(); }
    document.addEventListener('mouseover', over, true);
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
  };
  try {
    var sels = JSON.parse(localStorage.getItem('bb-hide-' + location.hostname) || '[]');
    if (sels.length) {
      var st = document.createElement('style');
      st.textContent = sels.map(function(x){ return x + '{display:none!important}'; }).join('\\n');
      (document.head || document.documentElement).appendChild(st);
    }
  } catch(e) {}
})();
`;
const COSMETIC_CSS = '.adsbygoogle,ins.adsbygoogle,[id^="google_ads"],[id*="taboola"],[class*="taboola"],[id*="outbrain"],[class*="outbrain"],.ad-container,.ads-container,.advertisement,.banner-ad,#ad-banner,.ad-banner,[data-ad],[data-ads],div[class*="sponsored-content"],[aria-label="Advertisement"],[aria-label="광고"]{display:none!important}';

function prepareContents(wc, opts) {
  const ua = effectiveUA(opts.ua);
  if (ua) wc.setUserAgent(ua);
  wc.setWindowOpenHandler(({ url }) => {
    if (opts.private) openPrivateWindow(url, opts.shield, opts.ua);
    else createTab(url, opts.shield, opts.ua);
    return { action: 'deny' };
  });
  wc.on('dom-ready', () => {
    if (!/^https?:/i.test(wc.getURL())) return;
    wc.executeJavaScript(PAGE_HELPERS).catch(() => {});
    if (opts.shield && config.cosmetic) wc.insertCSS(COSMETIC_CSS).catch(() => {});
  });
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const mod = input.control || input.meta;
    const k = (input.key || '').toLowerCase();
    const label = opts.label;
    const stop = fn => { event.preventDefault(); fn(); };
    if (opts.private) {
      if (mod && k === 't') stop(() => openPrivateWindow('https://duckduckgo.com/', opts.shield, opts.ua));
      else if (mod && k === 'w') stop(() => { const p = privates.get(label); if (p) p.win.close(); });
      else if (mod && k === 'l') stop(() => {
        const p = privates.get(label);
        if (p) { p.shell.webContents.focus(); p.shell.webContents.send('focus-address', null); }
      });
      else if (mod && k === 'f') stop(() => pageAction(wc, 'find'));
      else if (mod && k === 'r') stop(() => wc.reload());
      return;
    }
    if (mod && k === 't') stop(() => createTab(null, config.shield, config.ua));
    else if (mod && k === 'w') stop(() => closeTab(label));
    else if (input.control && input.key === 'Tab') stop(() => cycleTab(input.shift));
    else if (mod && k >= '1' && k <= '9') stop(() => gotoTab(Number(k)));
    else if (mod && k === ',') stop(() => showSettings('settings'));
    else if (mod && input.shift && k === 'b') stop(() => emitToShell('bookmark-list', null));
    else if (mod && input.shift && k === 'd') stop(() => emitToShell('bookmark-all', null));
    else if (mod && k === 'd') stop(() => emitToShell('bookmark-current', null));
    else if (mod && k === 'l') stop(() => {
      if (shellView) { shellView.webContents.focus(); shellView.webContents.send('focus-address', null); }
    });
    else if (mod && k === 'f') stop(() => pageAction(wc, 'find'));
    else if (mod && k === 'r') stop(() => wc.reload());
  });
  wc.on('context-menu', (_event, params) => {
    const items = [];
    if (params.linkURL) {
      items.push(
        { label: 'Open link in new tab', click: () => opts.private
          ? openPrivateWindow(params.linkURL, opts.shield, opts.ua)
          : createTab(params.linkURL, opts.shield, opts.ua) },
        { label: 'Copy link address', click: () => require('electron').clipboard.writeText(params.linkURL) },
        { label: 'Save link as…', click: () => wc.downloadURL(params.linkURL) },
        { type: 'separator' },
      );
    }
    if (params.srcURL && params.mediaType === 'image') {
      items.push(
        { label: 'Open image in new tab', click: () => createTab(params.srcURL, opts.shield, opts.ua) },
        { label: 'Save image as…', click: () => wc.downloadURL(params.srcURL) },
        { type: 'separator' },
      );
    }
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' },
      { label: 'Save page as…', click: () => wc.downloadURL(wc.getURL()) },
      { label: 'Open downloads folder', click: () => shell.openPath(downloadDir()) },
    );
    Menu.buildFromTemplate(items).popup();
  });
}
function pageAction(wc, action) {
  if (!wc || wc.isDestroyed()) return;
  switch (action) {
    case 'back': if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); break;
    case 'forward': if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); break;
    case 'reload': wc.reload(); break;
    case 'zoom-in': wc.setZoomFactor(Math.min(3, wc.getZoomFactor() + 0.1)); break;
    case 'zoom-out': wc.setZoomFactor(Math.max(0.5, wc.getZoomFactor() - 0.1)); break;
    case 'find': wc.executeJavaScript('window.__bbFind && window.__bbFind()').catch(() => {}); break;
    case 'dark': wc.executeJavaScript('window.__bbDark && window.__bbDark()').catch(() => {}); break;
    case 'reader': wc.executeJavaScript('window.__bbReader && window.__bbReader()').catch(() => {}); break;
    case 'pick': wc.executeJavaScript('window.__bbPick && window.__bbPick()').catch(() => {}); break;
    default: throw new Error('unknown action: ' + action);
  }
}

/* ---------------- browser window / tabs ---------------- */
function snapshot() {
  return [...tabs.values()].map(t => ({
    label: t.label, title: t.title, url: t.url, private: false,
    active: t.label === activeLabel, pinned: t.pinned, suspended: t.suspended,
  }));
}
function emitTabs() {
  emitToShell('tabs-changed', snapshot());
  emitToShell('windows-changed', null);
}
function layout() {
  if (!browserWin || browserWin.isDestroyed()) return;
  const [w, h] = browserWin.getContentSize();
  if (shellView) shellView.setBounds({ x: 0, y: 0, width: w, height: shellH });
  const t = tabs.get(activeLabel);
  if (t && t.view) {
    t.view.setBounds({ x: 0, y: shellH, width: w, height: Math.max(50, h - shellH) });
  }
}
function ensureBrowser() {
  if (browserWin && !browserWin.isDestroyed()) return browserWin;
  browserWin = new BrowserWindow({
    width: 1200, height: 800, minWidth: 760, minHeight: 480,
    title: 'BuffloBrowser',
    icon: path.join(__dirname, 'icons', '512x512.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  shellView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      additionalArguments: ['--bb-label=shell'],
    },
  });
  browserWin.contentView.addChildView(shellView);
  shellView.webContents.loadFile(path.join(__dirname, 'src', 'tabs.html'));
  browserWin.on('resize', layout);
  browserWin.on('closed', () => {
    for (const t of tabs.values()) {
      if (t.view && !t.view.webContents.isDestroyed()) t.view.webContents.close();
    }
    tabs.clear(); activeLabel = null; shellH = SHELL_H;
    browserWin = null; shellView = null;
    emitToShell('windows-changed', null);
    maybeQuit();
  });
  layout();
  return browserWin;
}
function spawnTabView(tab) {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      additionalArguments: [`--bb-label=${tab.label}`],
      backgroundThrottling: true,
    },
  });
  tab.view = view;
  const wc = view.webContents;
  prepareContents(wc, { label: tab.label, shield: tab.shield, ua: tab.ua, private: false });
  const updateUrl = () => {
    const url = wc.getURL();
    if (/^https?:/i.test(url) && tab.url !== url) {
      tab.url = url;
      emitToShell('tab-navigated', url);
      emitTabs();
    }
  };
  wc.on('page-title-updated', (_e, title) => {
    if (title && tab.title !== title) {
      tab.title = title;
      if (/^https?:/i.test(tab.url)) {
        emitToShell('tab-title', { url: tab.url, title });
      }
      if (tab.label === activeLabel && browserWin) {
        browserWin.setTitle(`${title} - BuffloBrowser`);
      }
      emitTabs();
    }
  });
  wc.on('did-navigate', updateUrl);
  wc.on('did-navigate-in-page', updateUrl);
  wc.on('did-finish-load', () => { tab.loadedOnce = true; updateUrl(); });
  ensureBrowser().contentView.addChildView(view);
  if (tab.url) wc.loadURL(tab.url);
  else wc.loadFile(path.join(__dirname, 'src', 'newtab.html'));
  return view;
}
function createTab(url, shield, ua) {
  ensureBrowser();
  const label = `tab-${counter++}`;
  const tab = {
    label, title: url || 'New Tab', url: url || '',
    shield: shield !== false, ua: ua || '',
    pinned: false, suspended: false, lastActive: Date.now(), view: null,
  };
  tabs.set(label, tab);
  spawnTabView(tab);
  activateTab(label);
  return label;
}
function activateTab(label) {
  const tab = tabs.get(label);
  if (!tab) throw new Error('tab not found');
  if (tab.suspended || !tab.view) {
    tab.suspended = false;
    spawnTabView(tab);
  }
  activeLabel = label;
  tab.lastActive = Date.now();
  for (const t of tabs.values()) {
    if (t.view) t.view.setVisible(t.label === label);
  }
  layout();
  if (browserWin) browserWin.setTitle(`${tab.title || 'BuffloBrowser'} - BuffloBrowser`);
  if (tab.view) tab.view.webContents.focus();
  emitTabs();
  enforceLimits();
}
function suspendTab(label) {
  const tab = tabs.get(label);
  if (!tab || tab.suspended || tab.pinned || label === activeLabel) return false;
  tab.suspended = true;
  if (tab.view) {
    if (browserWin && !browserWin.isDestroyed()) {
      browserWin.contentView.removeChildView(tab.view);
    }
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    tab.view = null;
  }
  emitTabs();
  return true;
}
function enforceLimits() {
  if (!config.maxLive) return;
  for (;;) {
    const live = [...tabs.values()].filter(t => !t.suspended);
    if (live.length <= config.maxLive) return;
    const victim = live
      .filter(t => !t.pinned && t.label !== activeLabel)
      .sort((a, b) => a.lastActive - b.lastActive)[0];
    if (!victim || !suspendTab(victim.label)) return;
  }
}
function closeTab(label) {
  const labels = [...tabs.keys()];
  const idx = labels.indexOf(label);
  if (idx < 0) throw new Error('tab not found');
  const tab = tabs.get(label);
  const wasActive = label === activeLabel;
  tabs.delete(label);
  if (tab.view) {
    if (browserWin && !browserWin.isDestroyed()) {
      browserWin.contentView.removeChildView(tab.view);
    }
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  }
  if (!tabs.size) {
    activeLabel = null;
    emitTabs();
    if (browserWin && !browserWin.isDestroyed()) browserWin.close();
    return;
  }
  if (wasActive) {
    const rest = [...tabs.keys()];
    activateTab(rest[Math.min(idx, rest.length - 1)]);
  } else {
    emitTabs();
  }
}
function cycleTab(back) {
  const labels = [...tabs.keys()];
  if (!labels.length) return;
  const cur = Math.max(0, labels.indexOf(activeLabel));
  activateTab(labels[(cur + (back ? -1 : 1) + labels.length) % labels.length]);
}
function gotoTab(n) {
  const labels = [...tabs.keys()];
  if (!labels.length) return;
  activateTab(n === 9 ? labels[labels.length - 1] : labels[Math.min(n - 1, labels.length - 1)]);
}
function activeTab(label) {
  const tab = tabs.get(label || activeLabel);
  if (!tab) throw new Error('tab not found');
  return tab;
}

/* ---------------- private windows ---------------- */
function openPrivateWindow(url, shield, ua) {
  const label = `priv-${counter++}`;
  const partition = `bufflo-private-${label}`; // in-memory, not persisted
  const sess = session.fromPartition(partition);
  installShield(sess, () => shield !== false);
  installDownloads(sess);
  const win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 760, minHeight: 480,
    title: `BuffloBrowser (Private) - ${url}`,
    icon: path.join(__dirname, 'icons', '512x512.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  const shellV = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      additionalArguments: [`--bb-label=${label}`],
    },
  });
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      additionalArguments: [`--bb-label=${label}`],
      partition, backgroundThrottling: true,
    },
  });
  win.contentView.addChildView(shellV);
  win.contentView.addChildView(view);
  const rec = { label, win, shell: shellV, view, shield: shield !== false, ua: ua || '' };
  privates.set(label, rec);
  const doLayout = () => {
    const [w, h] = win.getContentSize();
    shellV.setBounds({ x: 0, y: 0, width: w, height: PRIVATE_H });
    view.setBounds({ x: 0, y: PRIVATE_H, width: w, height: Math.max(50, h - PRIVATE_H) });
  };
  win.on('resize', doLayout);
  doLayout();
  shellV.webContents.loadFile(path.join(__dirname, 'src', 'private.html'));
  prepareContents(view.webContents, { label, shield: rec.shield, ua: rec.ua, private: true });
  const changed = () => {
    if (!shellV.webContents.isDestroyed()) {
      shellV.webContents.send('private-changed', { label });
    }
    emitToShell('windows-changed', null);
  };
  view.webContents.on('did-navigate', changed);
  view.webContents.on('did-navigate-in-page', changed);
  view.webContents.on('page-title-updated', (_e, title) => {
    win.setTitle(`${title} - BuffloBrowser (Private)`);
    changed();
  });
  view.webContents.loadURL(url);
  win.on('closed', () => {
    privates.delete(label);
    emitToShell('windows-changed', null);
    maybeQuit();
  });
  emitToShell('windows-changed', null);
  return label;
}

/* ---------------- settings window ---------------- */
function ensureSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) return settingsWin;
  settingsWin = new BrowserWindow({
    width: 1100, height: 720, minWidth: 760, minHeight: 480,
    title: 'BuffloBrowser — Settings', show: false,
    icon: path.join(__dirname, 'icons', '512x512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      additionalArguments: ['--bb-label=main'],
    },
  });
  settingsWin.loadFile(path.join(__dirname, 'src', 'index.html'));
  settingsWin.on('close', event => {
    if ((browserWin && !browserWin.isDestroyed()) || privates.size) {
      event.preventDefault();
      settingsWin.hide();
      if (browserWin && !browserWin.isDestroyed()) browserWin.focus();
    }
  });
  settingsWin.on('closed', () => { settingsWin = null; });
  return settingsWin;
}
function showSettings(section) {
  const win = ensureSettings();
  win.show();
  win.focus();
  win.webContents.send('show-main', section || 'start');
}
function maybeQuit() {
  const settingsVisible = settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible();
  if (!browserWin && !privates.size && !settingsVisible) app.quit();
}

/* ---------------- commands (same names the pages already use) ---------------- */
const commands = {
  open_url(args) {
    const url = normalize(args.input, args.engine);
    config.engine = args.engine || config.engine;
    config.shield = args.shield !== false;
    config.ua = args.userAgent || '';
    if (args.private) openPrivateWindow(url, config.shield, config.ua);
    else {
      createTab(url, config.shield, config.ua);
      if (browserWin) browserWin.focus();
    }
    return url;
  },
  list_tabs() { return snapshot(); },
  list_windows() {
    const out = snapshot();
    for (const p of privates.values()) {
      out.push({
        label: p.label, private: true, active: false, pinned: false, suspended: false,
        title: p.view.webContents.getTitle() || '',
        url: p.view.webContents.getURL() || '',
      });
    }
    return out;
  },
  focus_window(args) {
    if (String(args.label).startsWith('tab-')) {
      activateTab(args.label);
      if (browserWin) browserWin.focus();
    } else if (args.label === 'main') showSettings('start');
    else {
      const p = privates.get(args.label);
      if (!p) throw new Error('window not found');
      p.win.show(); p.win.focus();
    }
  },
  close_window(args) {
    if (String(args.label).startsWith('tab-')) closeTab(args.label);
    else {
      const p = privates.get(args.label);
      if (!p) throw new Error('window not found');
      p.win.close();
    }
  },
  tab_new() { return createTab(null, config.shield, config.ua); },
  tab_close(args) { closeTab(args.label || activeLabel); },
  tab_focus(args) { activateTab(args.label); },
  tab_navigate(args) {
    const tab = activeTab(args.label);
    const url = normalize(args.input, config.engine);
    if (tab.suspended || !tab.view) activateTab(tab.label);
    tab.url = url; tab.title = url;
    tab.view.webContents.loadURL(url);
    emitToShell('tab-navigated', url);
    emitTabs();
    return url;
  },
  tab_action(args) {
    const tab = activeTab(args.label);
    if (!tab.view) throw new Error('tab suspended');
    pageAction(tab.view.webContents, args.action);
  },
  async tab_eval(args) {
    const tab = activeTab(args.label);
    if (!tab.view) return '0';
    if (String(args.js).includes('__bbBlocked')) {
      return String(blockedByContents.get(tab.view.webContents.id) || 0);
    }
    const result = await tab.view.webContents.executeJavaScript(String(args.js));
    return JSON.stringify(result == null ? null : result);
  },
  tab_set_pinned(args) {
    const tab = activeTab(args.label);
    tab.pinned = !!args.pinned;
    const ordered = [...tabs.values()].sort((a, b) => Number(b.pinned) - Number(a.pinned));
    tabs.clear();
    ordered.forEach(t => tabs.set(t.label, t));
    emitTabs(); enforceLimits();
  },
  tab_suspend(args) { return suspendTab(args.label); },
  tabs_suspend_others() {
    let n = 0;
    for (const label of [...tabs.keys()]) if (suspendTab(label)) n++;
    return n;
  },
  tabs_close_others(args) {
    let n = 0;
    for (const t of [...tabs.values()]) {
      if (t.label !== args.label && !t.pinned) { closeTab(t.label); n++; }
    }
    return n;
  },
  tabs_close_right(args) {
    const labels = [...tabs.keys()];
    const idx = labels.indexOf(args.label);
    if (idx < 0) throw new Error('tab not found');
    let n = 0;
    for (const label of labels.slice(idx + 1)) {
      const t = tabs.get(label);
      if (t && !t.pinned) { closeTab(label); n++; }
    }
    return n;
  },
  tab_duplicate(args) {
    const tab = activeTab(args.label);
    return createTab(tab.url || null, tab.shield, tab.ua);
  },
  tab_open_url(args) {
    return createTab(normalize(args.input, config.engine), config.shield, config.ua);
  },
  set_tab_limits(args) {
    config.maxLive = Number(args.maxLive) || 0;
    config.idleMinutes = Number(args.idleMinutes) || 0;
    enforceLimits();
  },
  set_shield_config(args) {
    const clean = list => [...new Set((list || [])
      .map(d => String(d).trim().replace(/^\*\./, '').toLowerCase())
      .filter(d => d.includes('.') && /^[a-z0-9.-]+$/.test(d)))].slice(0, 5000);
    config.blockExtra = clean(args.blockExtra);
    config.allow = clean(args.allow);
    config.cosmetic = args.cosmetic !== false;
    installShield(session.defaultSession, () => config.shield);
  },
  set_browser_config(args) {
    config.engine = args.engine || config.engine;
    config.shield = args.shield !== false;
    config.ua = args.userAgent || '';
  },
  show_settings(args) { showSettings(args.section); },
  hide_settings() {
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.hide();
    if (browserWin && !browserWin.isDestroyed()) browserWin.focus();
  },
  shell_set_height(args) {
    shellH = Math.min(560, Math.max(SHELL_H, Number(args.height) || SHELL_H));
    layout();
  },
  save_download_file(args) {
    const dir = downloadDir();
    fs.mkdirSync(dir, { recursive: true });
    const dest = uniquePath(dir, sanitizeFilename(args.filename));
    fs.writeFileSync(dest, String(args.contents || ''));
    return dest;
  },
  open_downloads_folder() {
    const dir = downloadDir();
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
    return dir;
  },
  get_versions() {
    return {
      app: VERSION,
      chrome: process.versions.chrome || '',
      electron: process.versions.electron || '',
      node: process.versions.node || '',
      v8: process.versions.v8 || '',
      downloadDir: downloadDir(),
      askDownload: config.askDownload,
    };
  },
  get_download_settings() {
    return {
      downloadDir: config.downloadDir,
      effectiveDir: downloadDir(),
      askDownload: config.askDownload,
    };
  },
  set_download_settings(args) {
    if (typeof args.downloadDir === 'string') {
      config.downloadDir = args.downloadDir.trim();
    }
    if (typeof args.askDownload === 'boolean') config.askDownload = args.askDownload;
    savePersistedConfig();
    return commands.get_download_settings();
  },
  async choose_download_dir() {
    const parent = (settingsWin && !settingsWin.isDestroyed()) ? settingsWin
      : (browserWin && !browserWin.isDestroyed()) ? browserWin : null;
    const result = await dialog.showOpenDialog(parent, {
      title: 'Download folder / 다운로드 폴더',
      defaultPath: downloadDir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) {
      return commands.get_download_settings();
    }
    config.downloadDir = result.filePaths[0];
    savePersistedConfig();
    return commands.get_download_settings();
  },
  list_downloads() { return downloads.slice(0, 50); },
  clear_downloads() {
    downloads.length = 0;
    emitDownloads();
    return [];
  },
  open_download_file(args) {
    const file = String(args.path || '');
    if (!file || !fs.existsSync(file)) throw new Error('file not found: ' + file);
    shell.openPath(file);
    return file;
  },
  show_download_file(args) {
    const file = String(args.path || '');
    if (!file || !fs.existsSync(file)) throw new Error('file not found: ' + file);
    shell.showItemInFolder(file);
    return file;
  },
  private_info(args) {
    const p = privates.get(args.label);
    if (!p) throw new Error('private window not found');
    return {
      title: p.view.webContents.getTitle() || '',
      url: p.view.webContents.getURL() || '',
      blocked: blockedByContents.get(p.view.webContents.id) || 0,
    };
  },
  private_navigate(args) {
    const p = privates.get(args.label);
    if (!p) throw new Error('private window not found');
    const url = normalize(args.input, config.engine);
    p.view.webContents.loadURL(url);
    return url;
  },
  private_action(args) {
    const p = privates.get(args.label);
    if (!p) throw new Error('private window not found');
    pageAction(p.view.webContents, args.action);
  },
};
if (ipcMain) ipcMain.handle('bb-command', async (_event, cmd, args) => {
  const fn = commands[cmd];
  if (!fn) throw new Error('unknown command: ' + cmd);
  return fn(args || {});
});

/* ---------------- boot ---------------- */
/* One instance only: launching again (app menu, a link from another
   app) focuses the running window instead of opening a second copy
   that looks like a different/older browser. */
const gotSingleLock = !app || !app.requestSingleInstanceLock
  || app.requestSingleInstanceLock();
if (app && !gotSingleLock) {
  app.quit();
} else if (app && app.on) {
  app.on('second-instance', (_event, argv) => {
    const url = (argv || []).find(a => /^https?:\/\//i.test(a));
    if (browserWin && !browserWin.isDestroyed()) {
      if (browserWin.isMinimized()) browserWin.restore();
      browserWin.focus();
      if (url) createTab(url, config.shield, config.ua);
    } else if (url) {
      createTab(url, config.shield, config.ua);
    }
  });
}
if (app && app.whenReady && gotSingleLock) app.whenReady().then(() => {
  loadPersistedConfig();
  installShield(session.defaultSession, () => config.shield);
  installDownloads(session.defaultSession);
  ensureSettings(); // hidden; pushes engine/shield/UA + homepage
  const startUrl = process.argv.find(a => /^https?:\/\//i.test(a));
  createTab(startUrl || null, config.shield, config.ua);
  if (browserWin) browserWin.focus();
  setInterval(() => {
    if (!config.idleMinutes) return;
    const cutoff = Date.now() - config.idleMinutes * 60000;
    for (const t of [...tabs.values()]) {
      if (!t.suspended && !t.pinned && t.label !== activeLabel && t.lastActive < cutoff) {
        suspendTab(t.label);
      }
    }
  }, 60000);
  app.on('activate', () => {
    if (!browserWin) createTab(null, config.shield, config.ua);
  });
});
if (app && app.on) app.on('window-all-closed', () => {
  // Settings window is hidden-but-alive; maybeQuit decides.
  maybeQuit();
});
if (app && app.whenReady) console.log(`BuffloBrowser v${VERSION} (Chromium ${process.versions.chrome}, Electron ${process.versions.electron})`);
