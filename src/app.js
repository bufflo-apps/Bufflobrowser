'use strict';
/* BuffloBrowser v8 settings/start page (hidden at launch; browser window opens first).
   Pure helpers are exposed as BuffloBrowserCore so they can be unit-tested
   outside the app. DOM wiring only runs when the start page is present. */

const ENGINES = {
  duckduckgo: q => 'https://duckduckgo.com/?q=' + encodeURIComponent(q),
  brave: q => 'https://search.brave.com/search?q=' + encodeURIComponent(q),
  google: q => 'https://www.google.com/search?q=' + encodeURIComponent(q),
  naver: q => 'https://search.naver.com/search.naver?query=' + encodeURIComponent(q),
  bing: q => 'https://www.bing.com/search?q=' + encodeURIComponent(q),
  startpage: q => 'https://www.startpage.com/sp/search?query=' + encodeURIComponent(q),
  ecosia: q => 'https://www.ecosia.org/search?q=' + encodeURIComponent(q),
  mojeek: q => 'https://www.mojeek.com/search?q=' + encodeURIComponent(q),
};

/* Mirror of the Rust normalize(): address vs search decision. */
function normalizeInput(input, engine, customTemplate) {
  const v = String(input || '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  if (!v.includes(' ') && v.includes('.')) return 'https://' + v;
  if (engine === 'custom' && customTemplate && customTemplate.includes('%s')) {
    return customTemplate.replace('%s', encodeURIComponent(v));
  }
  const fn = ENGINES[engine] || ENGINES.duckduckgo;
  return fn(v);
}

/* v1 history was an array of URL strings; v2 uses {url, ts, count}. */
function migrateHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (typeof item === 'string' && item) out.push({ url: item, ts: 0, count: 1 });
    else if (item && typeof item.url === 'string' && item.url) {
      out.push({ url: item.url, ts: item.ts || 0, count: item.count || 1 });
    }
  }
  return out.slice(0, 300);
}

function recordHistory(history, url, now) {
  const rest = history.filter(h => h.url !== url);
  const prev = history.find(h => h.url === url);
  return [{ url, ts: now, count: (prev ? prev.count : 0) + 1 }, ...rest].slice(0, 300);
}

function parseBookmarkImport(text) {
  const out = [];
  const trimmed = String(text || '').trim();
  if (!trimmed) return out;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed);
      const arr = Array.isArray(data) ? data : (data.bookmarks || []);
      for (const b of arr) {
        if (b && b.url) out.push({ name: b.name || b.title || b.url, url: b.url, folder: b.folder || '' });
      }
      return out;
    } catch (e) { /* fall through to HTML parsing */ }
  }
  // Netscape bookmark HTML (Chrome/Firefox/Brave export), folder-aware:
  // <H3>Folder</H3> applies to the links that follow it.
  const re = /<h3[^>]*>([^<]*)<\/h3>|<\/dl>|<a\s+[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/gi;
  let m;
  const stack = [];
  while ((m = re.exec(trimmed)) !== null) {
    if (m[1] != null) stack.push(m[1].trim());
    else if (m[2] != null) {
      if (/^https?:\/\//i.test(m[2])) {
        out.push({ name: m[3].trim() || m[2], url: m[2], folder: stack[stack.length - 1] || '' });
      }
    } else if (stack.length) stack.pop();
  }
  return out;
}

function bookmarksToHtml(bookmarks) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const byFolder = new Map();
  bookmarks.forEach(b => {
    const f = b.folder || '';
    if (!byFolder.has(f)) byFolder.set(f, []);
    byFolder.get(f).push(b);
  });
  const parts = [];
  [...byFolder.keys()].sort().forEach(f => {
    const lines = byFolder.get(f).map(b =>
      '    <DT><A HREF="' + esc(b.url) + '">' + esc(b.name) + '</A>');
    if (f) parts.push('    <DT><H3>' + esc(f) + '</H3>\n    <DL><p>\n' + lines.join('\n') + '\n    </DL><p>');
    else parts.push(lines.join('\n'));
  });
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n' +
    '<TITLE>Bookmarks</TITLE>\n<H1>BuffloBrowser Bookmarks</H1>\n<DL><p>\n' +
    parts.join('\n') + '\n</DL><p>\n';
}

/* Filter-list text -> domains. Accepts one domain per line, hosts-file
   lines (0.0.0.0 domain), and EasyList domain rules (||domain^). */
function parseFilterList(text) {
  const out = new Set();
  String(text || '').split(/[\n,;]+/).forEach(line => {
    let v = line.trim().toLowerCase();
    if (!v || v.startsWith('#') || v.startsWith('!') || v.startsWith('[')) return;
    const m = v.match(/^\|\|([a-z0-9.-]+)\^/);
    if (m) v = m[1];
    else {
      const parts = v.split(/\s+/);
      v = (/^(0\.0\.0\.0|127\.0\.0\.1)$/.test(parts[0]) && parts[1]) ? parts[1] : parts[0];
      v = v.replace(/^https?:\/\//, '').split('/')[0].replace(/^\*\./, '');
    }
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) out.add(v);
  });
  return [...out].slice(0, 5000);
}

function dedupeBookmarks(bookmarks) {
  const seen = new Set();
  const kept = [];
  let removed = 0;
  bookmarks.forEach(b => {
    const key = b.url + '\n' + (b.folder || '');
    if (seen.has(key)) removed++;
    else { seen.add(key); kept.push(b); }
  });
  return { kept, removed };
}

function sortBookmarks(bookmarks, mode) {
  const idx = bookmarks.map((b, i) => ({ b, i }));
  if (mode === 'name') idx.sort((x, y) => x.b.name.localeCompare(y.b.name));
  else if (mode === 'folder') idx.sort((x, y) =>
    (x.b.folder || '').localeCompare(y.b.folder || '') || x.b.name.localeCompare(y.b.name));
  else if (mode === 'recent') idx.sort((x, y) => (y.b.ts || 0) - (x.b.ts || 0));
  return idx;
}

/* Tabs -> a OneTab group / named session entry. */
function makeTabGroup(name, tabs, ts) {
  return {
    id: 'g-' + ts, ts, name: name || '',
    tabs: (tabs || []).filter(t => t && t.url).map(t => ({
      title: t.title || t.url, url: t.url, pinned: !!t.pinned,
    })),
  };
}

function hostOf(url) {
  try { return new URL(url).hostname; } catch (e) { return ''; }
}

const BuffloBrowserCore = { ENGINES, normalizeInput, migrateHistory, recordHistory, parseBookmarkImport, bookmarksToHtml, hostOf, parseFilterList, dedupeBookmarks, sortBookmarks, makeTabGroup };
if (typeof window !== 'undefined') window.BuffloBrowserCore = BuffloBrowserCore;
if (typeof module !== 'undefined' && module.exports) module.exports = BuffloBrowserCore;

/* ---------------- start page wiring ---------------- */
if (typeof document !== 'undefined' && document.getElementById('q')) {
  const invoke = window.__TAURI__.core.invoke;
  const $ = id => document.getElementById(id);
  let lang = localStorage.getItem('bb-lang') || 'en';
  const T = {
    en: {
      sub: 'Very light, fast browser', ph: 'Search or type an address, then Enter',
      go: 'Go', priv: '🕵 Private', shield: '🛡 Shield (block ads/trackers)',
      shieldNote: 'Expanded built-in ad/tracker list + your own lists below; page-JS level, not a network filter.',
      win: 'Open tabs & private windows', winEmpty: 'No tabs open yet. Pages open as tabs in one browser window; private pages open in their own window.',
      focus: 'Focus', switchTab: 'Switch', close: 'Close', bookmark: '☆ Bookmark',
      bm: 'Bookmarks', bmSearch: 'Search bookmarks', allFolders: 'All folders', noFolder: '(no folder)',
      bmHint: 'Click to open · ☆ in a page window copies title+URL · edit/delete with the small buttons.',
      hist: 'History', histSearch: 'Search history', clear: 'Clear history',
      settings: 'Settings', customEngine: 'Custom search URL (use %s for the query)',
      homepage: 'Homepage', startup: 'Open homepage on startup', ua: 'User agent',
      help: 'Shortcuts & honest limits',
      note: 'Pages open as tabs in one browser window, with a tab strip and toolbar on top: back / forward / reload / address / shield count / ☆ copy / find / zoom / dark / reader. Links that open a new window (target=_blank, Ctrl+click) open as a new tab. The browser window opens first at launch; this settings/start window stays hidden until ⚙ / ☰ menu / Ctrl+, in the browser. Closing the last tab or the browser window quits the app (unless this window or a private window is open). Closing this window just hides it.\nPrivate pages still open in their own separate window, keep no history here, and use an incognito webview.\nNo extensions, no sync, no password manager, no telemetry — that is why it is light. Engine is Chromium (Electron), so Chrome-only sites and downloads behave like Chrome; DRM video (Netflix etc.) still may not play because this build has no Widevine license. Downloads save into your Downloads folder with a started/finished notice in the toolbar; the ☰ menu opens the downloads folder. Tabs cannot be dragged to reorder yet.\nToolbar: ⭐ bookmark (Ctrl+D), 🔖▾ bookmarks dropdown (Ctrl+Shift+B; search, folders, click to open), 📌 pin, 📥 OneTab, 💤 suspend other tabs, ☰ menu (bookmark all Ctrl+Shift+D, sessions, element picker). Right-click a tab for its menu. Shield and memory limits are in Settings below.',
      shortcuts: 'In the browser window: Ctrl+T new tab · Ctrl+W close tab · Ctrl+Tab / Ctrl+Shift+Tab next/previous tab · Ctrl+1-9 jump to tab (9 = last) · Ctrl+L address · Ctrl+Shift+B bookmarks list · Ctrl+, settings · Ctrl+F find · Ctrl+R reload · Alt+←/→ back/forward · middle-click a tab to close it. In a private window: Ctrl+T new private window · Ctrl+W close. On this page: Ctrl+K or / focuses the address box.',
      session: (n, when) => 'Restore ' + n + ' tab(s) from last time (' + when + ')?',
      restore: 'Restore', dismiss: 'Dismiss', langBtn: '한국어',
      name: 'Name', folder: 'Folder (optional)', add: '+ Add', exportBtn: 'Export', importBtn: 'Import',
      visits: n => n + ' visit(s)', imported: n => 'Imported ' + n + ' bookmark(s).',
      noneFound: 'Nothing found.',
      onetab: 'OneTab', onetabHint: 'Tabs sent here from the browser window (📥) are kept as groups. Restore opens them as tabs again.',
      onetabEmpty: 'No OneTab groups yet. In the browser window, 📥 sends all tabs here and closes them (pinned tabs stay).',
      sessions: 'Tab sessions', sessionHint: 'Save the current tabs under a name and restore them any time. The last-session banner above still works as before.',
      sessionEmpty: 'No saved sessions yet.', sessionName: 'Session name', sessionSave: 'Save current tabs',
      restoreAll: 'Restore all', restoreKeep: 'Restore & keep', deleteGroup: 'Delete group',
      rename: 'Rename', tabsN: n => n + ' tab(s)',
      openFolder: 'Open folder', bmAllOpen: 'Bookmark all open tabs', dedupe: 'Remove duplicates',
      deduped: n => 'Removed ' + n + ' duplicate bookmark(s).',
      sortAdded: 'Added order', sortName: 'Name', sortFolder: 'Folder', sortRecent: 'Recent first',
      cosmetic: 'Cosmetic ad hiding + element picker rules',
      dlDir: 'Download folder', dlChoose: 'Choose…', dlReset: 'Default', dlOpen: 'Open',
      dlAsk: 'Ask where to save each file',
      shieldBlock: 'Extra blocked domains (one per line; EasyList ||domain^ and hosts format also accepted)',
      shieldAllow: 'Allowed domains (never blocked, one per line)',
      shieldApply: 'Shield list changes apply to newly opened tabs (reload a tab to apply there). Built-in list blocks major ad/tracker domains; this is page-JS level, not a network filter like uBlock Origin.',
      maxLive: 'Memory limit: max live tabs (0 = unlimited; extra tabs are suspended 💤)',
      idle: 'Suspend tabs idle for minutes (0 = never; pinned/active exempt)',
      suspendOthers: 'Suspend other tabs now',
      tabStats: (live, susp) => live + ' live tab(s), ' + susp + ' suspended 💤 (click a 💤 tab to wake it; page state is reloaded)',
      pin: '📌 Pin', unpin: '📌 Unpin', suspend: '💤 Suspend',
      groupName: 'Group name', back: '↩ Browser',
      backShort: 'Browser', privShort: 'Private', bmAllShort: 'Bookmark all',
      bmOpenFolderShort: 'Open folder', dedupeShort: 'Dedupe',
      themeName: th => '🎨 ' + ({ beige: 'Cafe Caramel', dark: 'Dark Green', light: 'Light' }[th] || th),
      navWin: 'Open tabs', navBm: 'Bookmarks', navOnetab: 'OneTab',
      navSessions: 'Sessions', navHist: 'History', navSettings: 'Settings', navHelp: 'Help',
      statusBar: 'Settings / start page — the browser window itself is the tab strip + address row + icon row on top.',
    },
    ko: {
      sub: '아주 가볍고 빠른 브라우저', ph: '검색어 또는 주소 입력 후 Enter',
      go: '열기', priv: '🕵 개인 창', shield: '🛡 실드 (광고/추적 차단)',
      shieldNote: '확장된 기본 광고/추적 목록 + 아래 사용자 목록. 페이지 JS 수준이라 네트워크 필터는 아닙니다.',
      win: '열린 탭과 개인 창', winEmpty: '아직 열린 탭이 없습니다. 페이지는 브라우저 창 하나에 탭으로 열리고, 개인 페이지는 별도 창으로 열립니다.',
      focus: '앞으로', switchTab: '전환', close: '닫기', bookmark: '☆ 북마크',
      bm: '북마크', bmSearch: '북마크 검색', allFolders: '모든 폴더', noFolder: '(폴더 없음)',
      bmHint: '눌러서 열기 · 페이지 창의 ☆는 제목+주소를 복사합니다 · 작은 버튼으로 수정/삭제.',
      hist: '기록', histSearch: '기록 검색', clear: '기록 지우기',
      settings: '설정', customEngine: '사용자 검색 주소 (%s 자리에 검색어)',
      homepage: '홈페이지', startup: '시작할 때 홈페이지 열기', ua: '사용자 에이전트(UA)',
      help: '단축키와 솔직한 한계',
      note: '페이지는 브라우저 창 하나에 탭으로 열리고, 위에 탭 줄과 도구줄(뒤로/앞으로/새로고침/주소/실드 개수/☆ 복사/찾기/확대/다크/읽기)이 붙습니다. 새 창으로 열리는 링크(target=_blank, Ctrl+클릭)는 새 탭으로 열립니다. 실행하면 브라우저 창이 먼저 뜨고, 이 설정/시작 창은 브라우저의 ⚙·☰ 메뉴·Ctrl+, 를 누를 때만 나옵니다. 마지막 탭이나 브라우저 창을 닫으면 앱이 종료됩니다(이 창이나 개인 창이 열려 있으면 제외). 이 창을 닫으면 숨겨지기만 합니다.\n개인 페이지는 지금처럼 별도 창으로 열리고, 여기에 기록을 남기지 않으며 시크릿 웹뷰를 씁니다.\n확장·동기화·비밀번호 관리·추적이 없어서 가볍습니다. 엔진이 Chromium(Electron)이라 크롬 전용 사이트와 다운로드는 크롬처럼 동작합니다. DRM 영상(넷플릭스 등)은 Widevine 라이선스가 없어 여전히 안 될 수 있습니다. 다운로드는 다운로드 폴더에 저장되고 도구줄에 시작/완료 알림이 뜹니다. ☰ 메뉴에서 다운로드 폴더를 열 수 있습니다. 탭을 끌어서 순서를 바꾸는 것은 아직 안 됩니다.\n도구줄: ⭐ 북마크(Ctrl+D), 🔖▾ 북마크 드롭다운(Ctrl+Shift+B; 검색·폴더·클릭 열기), 📌 고정, 📥 OneTab, 💤 다른 탭 휴면, ☰ 메뉴(탭 전체 북마크 Ctrl+Shift+D, 세션, 요소 선택). 탭 우클릭 메뉴도 있습니다. 실드와 메모리 제한은 아래 설정에 있습니다.',
      shortcuts: '브라우저 창에서: Ctrl+T 새 탭 · Ctrl+W 탭 닫기 · Ctrl+Tab / Ctrl+Shift+Tab 다음/이전 탭 · Ctrl+1~9 탭 이동(9는 마지막) · Ctrl+L 주소 · Ctrl+Shift+B 북마크 목록 · Ctrl+, 설정 · Ctrl+F 찾기 · Ctrl+R 새로고침 · Alt+←/→ 뒤로/앞으로 · 탭 가운데 클릭으로 닫기. 개인 창에서: Ctrl+T 새 개인 창 · Ctrl+W 닫기. 이 화면에서: Ctrl+K 또는 / 로 주소창 포커스.',
      session: (n, when) => '지난번 탭 ' + n + '개를 복원할까요? (' + when + ')',
      restore: '복원', dismiss: '닫기', langBtn: 'English',
      name: '이름', folder: '폴더 (선택)', add: '+ 추가', exportBtn: '내보내기', importBtn: '가져오기',
      visits: n => n + '번 방문', imported: n => '북마크 ' + n + '개를 가져왔습니다.',
      noneFound: '찾은 것이 없습니다.',
      onetab: 'OneTab', onetabHint: '브라우저 창에서 📥로 보낸 탭이 그룹으로 보관됩니다. 복원하면 다시 탭으로 열립니다.',
      onetabEmpty: '아직 OneTab 그룹이 없습니다. 브라우저 창에서 📥를 누르면 전체 탭이 여기로 오고 닫힙니다(고정 탭은 남음).',
      sessions: '탭 세션', sessionHint: '지금 탭들을 이름 붙여 저장하고 언제든 복원합니다. 위의 지난번 세션 복원 배너도 그대로 됩니다.',
      sessionEmpty: '저장된 세션이 없습니다.', sessionName: '세션 이름', sessionSave: '지금 탭 저장',
      restoreAll: '전부 복원', restoreKeep: '복원하고 유지', deleteGroup: '그룹 삭제',
      rename: '이름 변경', tabsN: n => '탭 ' + n + '개',
      openFolder: '폴더 열기', bmAllOpen: '열린 탭 전체 북마크', dedupe: '중복 제거',
      deduped: n => '중복 북마크 ' + n + '개를 지웠습니다.',
      sortAdded: '추가한 순서', sortName: '이름순', sortFolder: '폴더순', sortRecent: '최근순',
      cosmetic: '광고 요소 숨기기 + 요소 선택 규칙',
      dlDir: '다운로드 폴더', dlChoose: '폴더 선택…', dlReset: '기본값', dlOpen: '열기',
      dlAsk: '파일마다 저장 위치 묻기',
      shieldBlock: '추가 차단 도메인 (한 줄에 하나; EasyList ||도메인^ 와 hosts 형식도 됨)',
      shieldAllow: '허용 도메인 (절대 차단 안 함, 한 줄에 하나)',
      shieldApply: '실드 목록 변경은 새로 여는 탭부터 적용됩니다(기존 탭은 새로고침). 기본 목록이 주요 광고/추적 도메인을 막습니다. 페이지 JS 수준이라 uBlock Origin 같은 네트워크 필터는 아닙니다.',
      maxLive: '메모리 제한: 최대 실행 탭 수 (0 = 무제한; 넘는 탭은 💤 휴면)',
      idle: '몇 분 안 쓴 탭 휴면 (0 = 안 함; 고정/현재 탭 제외)',
      suspendOthers: '지금 다른 탭 휴면',
      tabStats: (live, susp) => '실행 중 탭 ' + live + '개, 휴면 💤 ' + susp + '개 (💤 탭을 누르면 다시 열리며 페이지 상태는 새로고침됩니다)',
      pin: '📌 고정', unpin: '📌 고정 해제', suspend: '💤 휴면',
      groupName: '그룹 이름', back: '↩ 브라우저로',
      backShort: '브라우저', privShort: '개인 창', bmAllShort: '탭 전체 북마크',
      bmOpenFolderShort: '폴더 열기', dedupeShort: '중복 제거',
      themeName: th => '🎨 ' + ({ beige: '카페 카라멜', dark: '다크그린', light: '밝은' }[th] || th),
      navWin: '열린 탭', navBm: '북마크', navOnetab: 'OneTab',
      navSessions: '세션', navHist: '기록', navSettings: '설정', navHelp: '도움말',
      statusBar: '설정/시작 화면 — 브라우저 창은 탭 줄 + 주소 줄 + 아이콘 줄이 위에 붙은 창입니다.',
    },
  };

  function load(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* quota */ } }

  let bookmarks = load('bb-bookmarks', [
    { name: 'BuffSW TreeMap', url: 'https://buffsw.mooo.com' },
    { name: 'treemap', url: 'https://treemap.mooo.com' },
    { name: 'GitHub', url: 'https://github.com' },
  ]).map(b => ({ name: b.name || b.url, url: b.url, folder: b.folder || '' }));
  let history = migrateHistory(load('bb-history', []));
  let settings = Object.assign(
    { shield: true, customEngine: '', homepage: '', startup: false, ua: '', theme: 'beige',
      cosmetic: true, shieldBlock: '', shieldAllow: '', maxLive: 15, idleMin: 30 },
    load('bb-settings', {}));
  let onetabGroups = load('bb-onetab', []);
  let sessions = load('bb-sessions', []);
  let openWindows = [];

  function applyTheme() {
    // Cafe caramel ('beige') is the default; stored dark/light kept.
    if (!['beige', 'dark', 'light'].includes(settings.theme)) settings.theme = 'beige';
    document.body.className = settings.theme === 'beige' ? '' : settings.theme;
    $('themeBtn').textContent = T[lang].themeName(settings.theme);
  }
  function applyLang() {
    const t = T[lang];
    document.documentElement.lang = lang;
    $('q').placeholder = t.ph;
    $('goBtn').textContent = t.go; $('lblPrivate').textContent = t.privShort;
    $('shieldLabel').textContent = t.shield; $('shieldNote').textContent = t.shieldNote;
    $('winTitle').textContent = t.win; $('winEmpty').textContent = t.winEmpty;
    $('bmTitle').textContent = t.bm; $('bmSearch').placeholder = t.bmSearch;
    $('bmHint').textContent = t.bmHint;
    $('histTitle').textContent = t.hist; $('histSearch').placeholder = t.histSearch;
    $('histClear').textContent = t.clear;
    $('setTitle').textContent = t.settings;
    $('customEngineLabel').textContent = t.customEngine;
    $('homepageLabel').textContent = t.homepage;
    $('startupLabel').textContent = t.startup;
    $('uaLabel').textContent = t.ua;
    $('helpTitle').textContent = t.help;
    $('note').textContent = t.note; $('shortcuts').textContent = t.shortcuts;
    $('sessionRestore').textContent = t.restore; $('sessionDismiss').textContent = t.dismiss;
    $('bmName').placeholder = t.name; $('bmFolder').placeholder = t.folder;
    $('bmAdd').textContent = t.add; $('lblBmExport').textContent = t.exportBtn;
    $('lblBmImport').textContent = t.importBtn;
    $('langBtn').textContent = t.langBtn;
    $('lblBack').textContent = t.backShort;
    $('lblBmAll').textContent = t.bmAllShort;
    $('lblBmOpenFolder').textContent = t.bmOpenFolderShort;
    $('lblBmDedupe').textContent = t.dedupeShort;
    const tip=(id,label)=>{const el=$(id);el.dataset.tip=label;el.setAttribute('aria-label',label);};
    tip('backBtn',lang==='ko'?'설정 닫고 브라우저 창으로':'Hide settings, back to the browser window');
    tip('goPrivate',lang==='ko'?'개인 창으로 열기 (기록 안 남음)':'Open in a private window (no history kept)');
    tip('bmAllOpen',t.bmAllOpen); tip('bmOpenFolder',t.openFolder);
    tip('bmExport',t.exportBtn); tip('bmImportLabel',t.importBtn); tip('bmDedupe',t.dedupe);
    $('navWin').textContent = t.navWin; $('navBm').textContent = t.navBm;
    $('navOnetab').textContent = t.navOnetab; $('navSessions').textContent = t.navSessions;
    $('navHist').textContent = t.navHist; $('navSettings').textContent = t.navSettings;
    $('navHelp').textContent = t.navHelp;
    $('statusBar').textContent = t.statusBar;
    $('themeBtn').textContent = t.themeName(settings.theme);
    $('onetabTitle').textContent = t.onetab; $('onetabHint').textContent = t.onetabHint;
    $('sessionTitle').textContent = t.sessions; $('sessionHint').textContent = t.sessionHint;
    $('sessionName').placeholder = t.sessionName; $('sessionSave').textContent = t.sessionSave;
    const sortSel = $('bmSort');
    sortSel.options[0].textContent = t.sortAdded; sortSel.options[1].textContent = t.sortName;
    sortSel.options[2].textContent = t.sortFolder; sortSel.options[3].textContent = t.sortRecent;
    $('cosmeticLabel').textContent = t.cosmetic;
    $('shieldBlockLabel').textContent = t.shieldBlock;
    $('shieldAllowLabel').textContent = t.shieldAllow;
    $('shieldApplyNote').textContent = t.shieldApply;
    $('maxLiveLabel').textContent = t.maxLive; $('idleLabel').textContent = t.idle;
    if ($('dlDirLabel')) {
      $('dlDirLabel').textContent = t.dlDir;
      $('dlDirChoose').textContent = t.dlChoose;
      $('dlDirReset').textContent = t.dlReset;
      $('dlDirOpen').textContent = t.dlOpen;
      $('dlAskLabel').textContent = t.dlAsk;
    }
    renderVersionInfo();
    $('suspendOthers').textContent = t.suspendOthers;
    renderWindows(); renderBm(); renderHist(); renderSession(); renderGroups(); renderTabStats();
  }

  async function open(input, isPrivate) {
    const raw = String(input || '').trim();
    if (!raw) return;
    const engine = $('engine').value;
    // Custom engine is resolved here; Rust normalize handles the rest.
    const toOpen = (engine === 'custom')
      ? normalizeInput(raw, 'custom', settings.customEngine)
      : raw;
    try {
      // Reuse the sole empty new-tab (e.g. the first tab at launch when
      // a startup homepage is set) instead of leaving it behind.
      const empty = !isPrivate && openWindows.length === 1 &&
        !openWindows[0].private && !openWindows[0].url ? openWindows[0] : null;
      if (empty) {
        const url = await invoke('tab_navigate', { label: empty.label, input: toOpen });
        history = recordHistory(history, url, Date.now());
        save('bb-history', history); renderHist(); renderSuggest();
        refreshWindows();
        return;
      }
      const url = await invoke('open_url', {
        input: toOpen, engine, private: !!isPrivate,
        shield: settings.shield, userAgent: settings.ua || '',
      });
      if (!isPrivate) {
        history = recordHistory(history, url, Date.now());
        save('bb-history', history); renderHist(); renderSuggest();
      }
      refreshWindows();
    } catch (e) { alert(String(e)); }
  }

  function renderSuggest() {
    const dl = $('suggest'); dl.innerHTML = '';
    const seen = new Set();
    [...bookmarks.map(b => b.url), ...history.map(h => h.url)].forEach(u => {
      if (seen.has(u)) return; seen.add(u);
      const o = document.createElement('option'); o.value = u; dl.appendChild(o);
    });
  }

  function renderWindows() {
    const t = T[lang];
    $('winCount').textContent = openWindows.length ? '(' + openWindows.length + ')' : '';
    $('winEmpty').hidden = openWindows.length > 0;
    const box = $('windows'); box.innerHTML = '';
    openWindows.forEach(w => {
      const row = document.createElement('div');
      row.className = 'win' + (w.active ? ' active' : '');
      const title = document.createElement('span'); title.className = 't';
      title.textContent = (w.active ? '● ' : '') + (w.private ? '🕵 ' : '') +
        (w.pinned ? '📌 ' : '') + (w.suspended ? '💤 ' : '') + (w.title || w.url);
      title.title = w.url;
      title.onclick = () => invoke('focus_window', { label: w.label }).catch(() => {});
      const bm = document.createElement('button'); bm.textContent = t.bookmark;
      bm.onclick = () => {
        const name = (w.title || '').replace(/^BuffloBrowser( \(Private\))? - /, '') || hostOf(w.url);
        if (!bookmarks.some(b => b.url === w.url)) {
          bookmarks.push({ name: name.slice(0, 80), url: w.url, folder: '', ts: Date.now() });
          save('bb-bookmarks', bookmarks); renderBm(); renderSuggest();
        }
      };
      const pinBtn = document.createElement('button');
      pinBtn.textContent = w.pinned ? t.unpin : t.pin;
      pinBtn.hidden = !!w.private;
      pinBtn.onclick = () => invoke('tab_set_pinned', { label: w.label, pinned: !w.pinned }).then(refreshWindows).catch(() => {});
      const suspBtn = document.createElement('button');
      suspBtn.textContent = t.suspend;
      suspBtn.hidden = !!w.private || !!w.active || !!w.suspended || !!w.pinned;
      suspBtn.onclick = () => invoke('tab_suspend', { label: w.label }).then(refreshWindows).catch(() => {});
      const focus = document.createElement('button'); focus.textContent = w.private ? t.focus : t.switchTab;
      focus.onclick = () => invoke('focus_window', { label: w.label }).catch(() => {});
      const close = document.createElement('button'); close.textContent = '✕ ' + t.close;
      close.onclick = () => invoke('close_window', { label: w.label }).then(refreshWindows).catch(() => {});
      row.append(title, bm, pinBtn, suspBtn, focus, close);
      box.appendChild(row);
    });
  }

  async function refreshWindows() {
    try {
      openWindows = await invoke('list_windows');
    } catch (e) { openWindows = []; }
    renderWindows(); renderTabStats();
    const tabsNow = openWindows.filter(w => !w.private && w.url);
    if (tabsNow.length) {
      save('bb-session', {
        urls: tabsNow.map(w => w.url),
        tabs: tabsNow.map(w => ({ title: w.title || w.url, url: w.url, pinned: !!w.pinned })),
        ts: Date.now(),
      });
    }
  }

  function renderSession() {
    const s = load('bb-session', null);
    const show = s && Array.isArray(s.urls) && s.urls.length && openWindows.length === 0;
    $('sessionBar').hidden = !show;
    if (show) {
      $('sessionText').textContent = T[lang].session(
        s.urls.length, new Date(s.ts).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US'));
    }
  }
  $('sessionRestore').onclick = async () => {
    const s = load('bb-session', null);
    $('sessionBar').hidden = true;
    if (s) for (const u of s.urls) await open(u, false);
  };
  $('sessionDismiss').onclick = () => { localStorage.removeItem('bb-session'); $('sessionBar').hidden = true; };

  function renderBm() {
    const t = T[lang];
    const folders = [...new Set(bookmarks.map(b => b.folder || ''))].sort();
    const sel = $('bmFolderFilter');
    const cur = sel.value;
    sel.innerHTML = '';
    const all = document.createElement('option'); all.value = '__all'; all.textContent = t.allFolders;
    sel.appendChild(all);
    folders.forEach(f => {
      const o = document.createElement('option');
      o.value = f; o.textContent = f || t.noFolder; sel.appendChild(o);
    });
    sel.value = [...sel.options].some(o => o.value === cur) ? cur : '__all';

    const q = $('bmSearch').value.trim().toLowerCase();
    const box = $('bookmarks'); box.innerHTML = '';
    sortBookmarks(bookmarks, $('bmSort').value).forEach(({ b, i }) => {
      if (sel.value !== '__all' && (b.folder || '') !== sel.value) return;
      if (q && !(b.name + ' ' + b.url + ' ' + (b.folder || '')).toLowerCase().includes(q)) return;
      const wrap = document.createElement('div'); wrap.className = 'bm';
      const img = document.createElement('img'); img.alt = '';
      const host = hostOf(b.url);
      if (host) { img.src = 'https://' + host + '/favicon.ico'; img.onerror = () => img.remove(); }
      const btn = document.createElement('button'); btn.className = 'bmMain';
      const nameEl = document.createElement('span'); nameEl.className = 'bmName';
      nameEl.textContent = (b.folder ? '📁 ' + b.folder + ' · ' : '') + b.name;
      const urlEl = document.createElement('span'); urlEl.className = 'bmUrl';
      urlEl.textContent = b.url;
      btn.append(nameEl, urlEl);
      btn.title = b.url;
      btn.onclick = () => open(b.url, false);
      const ops = document.createElement('span'); ops.className = 'ops';
      const edit = document.createElement('button'); edit.textContent = '✎';
      edit.onclick = () => {
        const name = prompt(T[lang].name, b.name); if (name == null) return;
        const url = prompt('URL', b.url); if (url == null) return;
        const folder = prompt(T[lang].folder, b.folder || ''); if (folder == null) return;
        bookmarks[i] = { name: name.trim() || url, url: url.trim(), folder: folder.trim() };
        save('bb-bookmarks', bookmarks); renderBm(); renderSuggest();
      };
      const del = document.createElement('button'); del.textContent = '✕';
      del.onclick = () => { bookmarks.splice(i, 1); save('bb-bookmarks', bookmarks); renderBm(); renderSuggest(); };
      ops.append(edit, del);
      wrap.append(img, btn, ops);
      box.appendChild(wrap);
    });
    if (!box.children.length) box.innerHTML = '<div class="emptyState"><span class="emptyIcon">🔖</span>' + t.noneFound + '</div>';
  }

  function renderHist() {
    const t = T[lang];
    const q = $('histSearch').value.trim().toLowerCase();
    const box = $('history'); box.innerHTML = '';
    history.forEach((h, i) => {
      if (q && !h.url.toLowerCase().includes(q)) return;
      const row = document.createElement('div'); row.className = 'hist';
      const u = document.createElement('span'); u.className = 'u'; u.textContent = h.url;
      u.title = h.url; u.onclick = () => open(h.url, false);
      const meta = document.createElement('span'); meta.className = 'dim small';
      meta.textContent = (h.ts ? new Date(h.ts).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US') + ' · ' : '') + t.visits(h.count);
      const del = document.createElement('button'); del.textContent = '✕';
      del.onclick = () => { history.splice(i, 1); save('bb-history', history); renderHist(); renderSuggest(); };
      row.append(u, meta, del);
      box.appendChild(row);
    });
    if (!box.children.length) box.innerHTML = '<div class="emptyState"><span class="emptyIcon">🕘</span>' + t.noneFound + '</div>';
  }


  function renderTabStats() {
    const el = $('tabStats');
    if (!el) return;
    const tabsNow = openWindows.filter(w => !w.private);
    el.textContent = T[lang].tabStats(
      tabsNow.filter(w => !w.suspended).length,
      tabsNow.filter(w => w.suspended).length);
  }

  async function restoreGroup(group) {
    for (const t of group.tabs) {
      try {
        const label = await invoke('tab_open_url', { input: t.url });
        if (t.pinned) await invoke('tab_set_pinned', { label, pinned: true }).catch(() => {});
        history = recordHistory(history, t.url, Date.now());
      } catch (e) { /* skip one bad url */ }
    }
    save('bb-history', history); renderHist(); renderSuggest();
    refreshWindows();
  }

  function renderGroupList(box, groups, emptyText, onDelete, onRename) {
    const t = T[lang];
    box.innerHTML = '';
    if (!groups.length) { box.innerHTML = '<div class="emptyState"><span class="emptyIcon">📥</span></div>'; box.firstChild.append(emptyText); box.className = ''; return; }
    box.className = '';
    groups.forEach((g, gi) => {
      const wrap = document.createElement('div'); wrap.className = 'group';
      const h = document.createElement('h4');
      h.textContent = (g.name || new Date(g.ts).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US')) +
        ' · ' + t.tabsN(g.tabs.length) + ' · ' +
        new Date(g.ts).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US');
      wrap.appendChild(h);
      const ul = document.createElement('ul');
      g.tabs.slice(0, 30).forEach(tab => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.textContent = (tab.pinned ? '📌 ' : '') + (tab.title || tab.url);
        a.title = tab.url;
        a.onclick = () => open(tab.url, false);
        li.appendChild(a);
        ul.appendChild(li);
      });
      if (g.tabs.length > 30) {
        const li = document.createElement('li');
        li.textContent = '… +' + (g.tabs.length - 30);
        ul.appendChild(li);
      }
      wrap.appendChild(ul);
      const ops = document.createElement('div'); ops.className = 'ops';
      const mk = (label, fn) => {
        const b = document.createElement('button'); b.textContent = label; b.onclick = fn; return b;
      };
      ops.append(
        mk(t.restoreAll, async () => { await restoreGroup(g); onDelete(gi, true); }),
        mk(t.restoreKeep, () => restoreGroup(g)),
        mk(t.rename, () => {
          const name = prompt(t.groupName, g.name || '');
          if (name != null) onRename(gi, name.trim());
        }),
        mk(t.deleteGroup, () => onDelete(gi, false)),
      );
      wrap.appendChild(ops);
      box.appendChild(wrap);
    });
  }

  function renderGroups() {
    onetabGroups = load('bb-onetab', []);
    sessions = load('bb-sessions', []);
    $('onetabCount').textContent = onetabGroups.length ? '(' + onetabGroups.length + ')' : '';
    $('sessionCount').textContent = sessions.length ? '(' + sessions.length + ')' : '';
    renderGroupList($('onetab'), onetabGroups, T[lang].onetabEmpty,
      gi => { onetabGroups.splice(gi, 1); save('bb-onetab', onetabGroups); renderGroups(); },
      (gi, name) => { onetabGroups[gi].name = name; save('bb-onetab', onetabGroups); renderGroups(); });
    renderGroupList($('sessions'), sessions, T[lang].sessionEmpty,
      gi => { sessions.splice(gi, 1); save('bb-sessions', sessions); renderGroups(); },
      (gi, name) => { sessions[gi].name = name; save('bb-sessions', sessions); renderGroups(); });
  }

  function pushShieldAndLimits() {
    invoke('set_browser_config', {
      engine: $('engine').value || 'duckduckgo',
      shield: settings.shield !== false,
      userAgent: settings.ua || '',
    }).catch(() => {});
    invoke('set_shield_config', {
      blockExtra: parseFilterList(settings.shieldBlock || ''),
      allow: parseFilterList(settings.shieldAllow || ''),
      cosmetic: settings.cosmetic !== false,
    }).catch(() => {});
    invoke('set_tab_limits', {
      maxLive: Number(settings.maxLive) || 0,
      idleMinutes: Number(settings.idleMin) || 0,
    }).catch(() => {});
  }

  /* v16: Chromium/Electron version + download settings */
  let versionInfo = null;
  function renderVersionInfo() {
    const el = $('versionInfo');
    if (!el || !versionInfo) return;
    el.textContent = 'BuffloBrowser v' + versionInfo.app
      + ' · Chromium ' + (versionInfo.chrome || '?')
      + ' · Electron ' + (versionInfo.electron || '?')
      + ' · Node ' + (versionInfo.node || '?');
    const ver = document.querySelector('footer .ver');
    if (ver) ver.textContent = 'bufflobrowser-v16 · v' + versionInfo.app
      + ' · Chromium ' + String(versionInfo.chrome || '').split('.')[0];
  }
  function renderDownloadSettings(r) {
    if (!r) return;
    $('dlDir').value = r.effectiveDir || '';
    $('dlDir').title = r.downloadDir
      ? (lang === 'ko' ? '설정한 폴더' : 'Chosen folder')
      : (lang === 'ko' ? '기본 다운로드 폴더 (자동)' : 'Default download folder (automatic)');
    $('dlAskChk').checked = r.askDownload === true;
  }
  invoke('get_versions').then(v => { versionInfo = v; renderVersionInfo(); }).catch(() => {});
  invoke('get_download_settings').then(renderDownloadSettings).catch(() => {});

  /* wiring */
  $('backBtn').onclick = () => invoke('hide_settings').catch(() => {});
  $('langBtn').onclick = () => {
    lang = lang === 'en' ? 'ko' : 'en';
    localStorage.setItem('bb-lang', lang); applyLang();
  };
  $('themeBtn').onclick = () => {
    settings.theme = settings.theme === 'beige' ? 'dark' : settings.theme === 'dark' ? 'light' : 'beige';
    save('bb-settings', settings); applyTheme();
  };
  document.querySelectorAll('#sideNav .side-item').forEach(el => {
    el.onclick = () => {
      document.querySelectorAll('#sideNav .side-item').forEach(x => x.classList.toggle('active', x === el));
      const target = $(el.dataset.target);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
  $('engine').value = localStorage.getItem('bb-engine') || 'duckduckgo';
  $('engine').onchange = e => { localStorage.setItem('bb-engine', e.target.value); pushShieldAndLimits(); };
  $('shieldChk').checked = settings.shield;
  $('shieldChk').onchange = e => { settings.shield = e.target.checked; save('bb-settings', settings); pushShieldAndLimits(); };
  $('customEngine').value = settings.customEngine;
  $('customEngine').onchange = e => { settings.customEngine = e.target.value.trim(); save('bb-settings', settings); };
  $('homepage').value = settings.homepage;
  $('homepage').onchange = e => { settings.homepage = e.target.value.trim(); save('bb-settings', settings); };
  $('startupChk').checked = settings.startup;
  $('startupChk').onchange = e => { settings.startup = e.target.checked; save('bb-settings', settings); };
  $('uaSel').value = settings.ua;
  $('uaSel').onchange = e => { settings.ua = e.target.value; save('bb-settings', settings); pushShieldAndLimits(); };

  $('goBtn').onclick = () => open($('q').value, false);
  $('goPrivate').onclick = () => open($('q').value, true);
  $('q').onkeydown = e => { if (e.key === 'Enter') open($('q').value, e.shiftKey); };
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('q').focus(); $('q').select(); }
    else if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      e.preventDefault(); $('q').focus();
    }
  });

  $('bmSort').value = localStorage.getItem('bb-bm-sort') || 'added';
  $('bmSort').onchange = e => { localStorage.setItem('bb-bm-sort', e.target.value); renderBm(); };
  $('bmDedupe').onclick = () => {
    const r = dedupeBookmarks(bookmarks);
    bookmarks = r.kept;
    save('bb-bookmarks', bookmarks); renderBm(); renderSuggest();
    alert(T[lang].deduped(r.removed));
  };
  $('bmOpenFolder').onclick = async () => {
    const f = $('bmFolderFilter').value;
    const list = bookmarks.filter(b => f === '__all' || (b.folder || '') === f);
    if (!list.length) return;
    if (list.length > 10 && !confirm(list.length + ' tabs?')) return;
    for (const b of list) await open(b.url, false);
  };
  $('bmAllOpen').onclick = () => {
    const tabsNow = openWindows.filter(w => !w.private && w.url);
    if (!tabsNow.length) return;
    const def = new Date().toLocaleDateString(lang === 'ko' ? 'ko-KR' : 'en-US');
    const folder = prompt(T[lang].folder, def);
    if (folder == null) return;
    let added = 0;
    tabsNow.forEach(w => {
      if (!bookmarks.some(b => b.url === w.url && (b.folder || '') === folder.trim())) {
        bookmarks.push({ name: (w.title || w.url).slice(0, 80), url: w.url, folder: folder.trim(), ts: Date.now() });
        added++;
      }
    });
    save('bb-bookmarks', bookmarks); renderBm(); renderSuggest();
    alert(T[lang].imported(added));
  };
  $('sessionSave').onclick = () => {
    const tabsNow = openWindows.filter(w => !w.private && w.url);
    if (!tabsNow.length) return;
    const name = $('sessionName').value.trim() ||
      new Date().toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US');
    sessions = load('bb-sessions', []);
    sessions.unshift(makeTabGroup(name, tabsNow, Date.now()));
    save('bb-sessions', sessions.slice(0, 100));
    $('sessionName').value = '';
    renderGroups();
  };
  $('cosmeticChk').checked = settings.cosmetic !== false;
  $('cosmeticChk').onchange = e => {
    settings.cosmetic = e.target.checked; save('bb-settings', settings); pushShieldAndLimits();
  };
  $('shieldBlock').value = settings.shieldBlock || '';
  $('shieldBlock').onchange = e => {
    settings.shieldBlock = e.target.value; save('bb-settings', settings); pushShieldAndLimits();
  };
  $('shieldAllow').value = settings.shieldAllow || '';
  $('shieldAllow').onchange = e => {
    settings.shieldAllow = e.target.value; save('bb-settings', settings); pushShieldAndLimits();
  };
  $('maxLive').value = settings.maxLive == null ? 15 : settings.maxLive;
  $('maxLive').onchange = e => {
    settings.maxLive = Math.max(0, Number(e.target.value) || 0);
    save('bb-settings', settings); pushShieldAndLimits(); refreshWindows();
  };
  $('idleMin').value = settings.idleMin == null ? 30 : settings.idleMin;
  $('idleMin').onchange = e => {
    settings.idleMin = Math.max(0, Number(e.target.value) || 0);
    save('bb-settings', settings); pushShieldAndLimits();
  };
  $('suspendOthers').onclick = () =>
    invoke('tabs_suspend_others').then(refreshWindows).catch(() => {});
  $('dlDirChoose').onclick = () =>
    invoke('choose_download_dir').then(renderDownloadSettings).catch(() => {});
  $('dlDirReset').onclick = () =>
    invoke('set_download_settings', { downloadDir: '' })
      .then(renderDownloadSettings).catch(() => {});
  $('dlDirOpen').onclick = () => invoke('open_downloads_folder').catch(() => {});
  $('dlAskChk').onchange = e =>
    invoke('set_download_settings', { askDownload: e.target.checked })
      .then(renderDownloadSettings).catch(() => {});
  window.addEventListener('storage', e => {
    if (e.key === 'bb-onetab' || e.key === 'bb-sessions') renderGroups();
    if (e.key === 'bb-bookmarks') { bookmarks = load('bb-bookmarks', []); renderBm(); renderSuggest(); }
  });

  $('bmAdd').onclick = () => {
    const name = $('bmName').value.trim(), url = $('bmUrl').value.trim(), folder = $('bmFolder').value.trim();
    if (name && url) {
      bookmarks.push({ name, url: normalizeInput(url, 'duckduckgo'), folder, ts: Date.now() });
      save('bb-bookmarks', bookmarks); renderBm(); renderSuggest();
      $('bmName').value = $('bmUrl').value = $('bmFolder').value = '';
    }
  };
  $('bmSearch').oninput = renderBm;
  $('bmFolderFilter').onchange = renderBm;
  $('bmExport').onclick = async () => {
    try {
      const path = await invoke('save_download_file', {
        filename: 'bufflobrowser-bookmarks.html',
        contents: bookmarksToHtml(bookmarks),
      });
      alert((lang === 'ko' ? '저장됨: ' : 'Saved: ') + path);
    } catch (e) {
      const blob = new Blob([bookmarksToHtml(bookmarks)], { type: 'text/html' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'bufflobrowser-bookmarks.html'; a.click();
      URL.revokeObjectURL(a.href);
    }
  };
  $('bmImport').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const found = parseBookmarkImport(await f.text());
    const known = new Set(bookmarks.map(b => b.url));
    let added = 0;
    found.forEach(b => { if (!known.has(b.url)) { bookmarks.push(b); added++; } });
    save('bb-bookmarks', bookmarks); renderBm(); renderSuggest();
    alert(T[lang].imported(added));
    e.target.value = '';
  };
  $('histSearch').oninput = renderHist;
  $('histClear').onclick = () => { history = []; save('bb-history', history); renderHist(); renderSuggest(); };

  if (window.__TAURI__.event && window.__TAURI__.event.listen) {
    window.__TAURI__.event.listen('windows-changed', () => refreshWindows().then(renderSession));
    window.__TAURI__.event.listen('show-main', e => {
      // Settings/start window was hidden; refresh state, then scroll
      // to the requested part (settings block / OneTab / top).
      refreshWindows().then(renderSession);
      renderGroups(); renderBm(); renderHist();
      const target = e.payload === 'settings' ? $('settingsSection')
        : e.payload === 'onetab' ? $('onetabSection')
        : e.payload === 'bookmarks' ? $('bmSection') : null;
      setTimeout(() => {
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else window.scrollTo({ top: 0, behavior: 'smooth' });
      }, 60);
    });
    window.__TAURI__.event.listen('tab-navigated', e => {
      if (typeof e.payload === 'string' && e.payload) {
        history = recordHistory(history, e.payload, Date.now());
        save('bb-history', history); renderHist(); renderSuggest();
      }
    });
  }
  // v15: window list is event-driven; no 3s polling.

  applyTheme();
  pushShieldAndLimits();
  applyLang();
  renderSuggest();
  refreshWindows().then(() => {
    renderSession();
    if (settings.startup && settings.homepage) open(settings.homepage, false);
  });
}
