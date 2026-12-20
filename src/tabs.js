'use strict';
/* BuffloBrowser v16 (Chromium) tab strip + toolbar shell.
   Lives in the local "shell" webview at the top of the browser window;
   each tab is a child webview below it, managed from Rust. */
(function () {
  const invoke = window.__TAURI__.core.invoke;
  const $ = id => document.getElementById(id);
  let tabs = [];
  let lastRenderSig = '';
  const faviconFailed = new Set();
  let lang = localStorage.getItem('bb-lang') || 'en';

  function applyThemeLang() {
    lang = localStorage.getItem('bb-lang') || 'en';
    let settings = {};
    try { settings = JSON.parse(localStorage.getItem('bb-settings')) || {}; } catch (e) { /* ignore */ }
    // Cafe caramel ('beige') is the default; a stored 'dark'/'light'
    // choice from earlier versions is kept as-is.
    document.body.className = settings.theme === 'dark' ? 'dark'
      : settings.theme === 'light' ? 'light' : '';
    document.documentElement.lang = lang;
    $('addr').placeholder = lang === 'ko'
      ? '검색어 또는 주소 입력 후 Enter'
      : 'Search or type an address, then Enter';
    $('newTab').title = lang === 'ko' ? '새 탭 (Ctrl+T)' : 'New tab (Ctrl+T)';
    $('settingsBtn').title = lang === 'ko'
      ? '설정 / 시작 화면 (Ctrl+,)' : 'Settings / start page (Ctrl+,)';
    $('bookmark').title = lang === 'ko'
      ? '지금 탭 북마크 (Ctrl+D)' : 'Bookmark this tab (Ctrl+D)';
    $('bookmarkList').title = lang === 'ko'
      ? '북마크 목록 (Ctrl+Shift+B)' : 'Bookmarks list (Ctrl+Shift+B)';
    // v11: every big-icon button gets a name in both languages; the
    // name shows on mouseover (see the #tip handler below).
    const titles = {
      back: ['Back (Alt+Left)', '뒤로 (Alt+←)'],
      forward: ['Forward (Alt+Right)', '앞으로 (Alt+→)'],
      reload: ['Reload (Ctrl+R)', '새로고침 (Ctrl+R)'],
      copy: ['Copy title + URL', '제목+주소 복사'],
      find: ['Find in page (Ctrl+F)', '페이지에서 찾기 (Ctrl+F)'],
      zoomOut: ['Zoom out', '축소'],
      zoomIn: ['Zoom in', '확대'],
      dark: ['Dark mode for this page', '이 페이지 다크 모드'],
      reader: ['Reader view', '읽기 모드'],
      pin: ['Pin / unpin tab', '탭 고정 / 고정 해제'],
      onetab: ['Send all tabs to OneTab', '모든 탭 OneTab으로 보내기'],
      suspend: ['Suspend other tabs (free memory)', '다른 탭 휴면 (메모리 비우기)'],
      menu: ['Tab tools menu', '탭 도구 메뉴'],
      downloadsBtn: ['Downloads list', '다운로드 목록'],
      shield: ['Shield: ads/trackers blocked on this page (JS-level)',
        '실드: 이 페이지에서 막은 광고/추적 수 (JS 수준)'],
    };
    Object.keys(titles).forEach(id => {
      const el = $(id);
      if (el) el.title = lang === 'ko' ? titles[id][1] : titles[id][0];
    });
    // v14: short name label under each icon (BuffloZip v25 size).
    const labels = {
      copy: ['Copy', '복사'], find: ['Find', '찾기'],
      zoomOut: ['Zoom −', '축소'], zoomIn: ['Zoom +', '확대'],
      dark: ['Dark', '다크'], reader: ['Reader', '읽기'],
      bookmark: ['Bookmark', '북마크'], bookmarkList: ['Bookmarks', '북마크목록'],
      pin: ['Pin', '고정'], onetab: ['OneTab', 'OneTab'],
      suspend: ['Suspend', '휴면'], settingsBtn: ['Settings', '설정'],
      menu: ['Menu', '메뉴'], downloadsBtn: ['Downloads', '다운로드'],
    };
    Object.keys(labels).forEach(id => {
      const el = $(id) && $(id).querySelector('.btnLabel');
      if (el) el.textContent = lang === 'ko' ? labels[id][1] : labels[id][0];
    });
  }

  function activeTab() { return tabs.find(t => t.active) || null; }
  function hostOf(url) { try { return new URL(url).hostname; } catch (e) { return ''; } }
  const L = (en, ko) => (lang === 'ko' ? ko : en);
  function load(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* quota */ } }
  // Same defaults as the settings/start page: they are only written to
  // storage on first change, so a missing key means "defaults", while
  // a saved [] means the user deleted everything.
  const BM_DEFAULTS = [
    { name: 'BuffSW TreeMap', url: 'https://buffsw.mooo.com', folder: '' },
    { name: 'treemap', url: 'https://treemap.mooo.com', folder: '' },
    { name: 'GitHub', url: 'https://github.com', folder: '' },
  ];
  function loadBookmarks() {
    let raw = null;
    try { raw = localStorage.getItem('bb-bookmarks'); } catch (e) { /* ignore */ }
    if (raw == null) return BM_DEFAULTS.map(b => ({ ...b }));
    let arr = [];
    try { arr = JSON.parse(raw); } catch (e) { /* ignore */ }
    if (!Array.isArray(arr)) return [];
    return arr.filter(b => b && b.url)
      .map(b => ({ name: b.name || b.url, url: b.url, folder: b.folder || '', ts: b.ts }));
  }
  function parseDomains(text) {
    const out = new Set();
    String(text || '').split(/[\n,;]+/).forEach(line => {
      let v = line.trim().toLowerCase();
      if (!v || v.startsWith('#') || v.startsWith('!')) return;
      const m = v.match(/^\|\|([a-z0-9.-]+)\^/); // EasyList ||domain^
      if (m) v = m[1];
      v = v.replace(/^https?:\/\//, '').split('/')[0].split(' ')[0].replace(/^\*\./, '');
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) out.add(v);
    });
    return [...out].slice(0, 5000);
  }
  function pushSettings() {
    const st = load('bb-settings', {});
    invoke('set_browser_config', {
      engine: localStorage.getItem('bb-engine') || 'duckduckgo',
      shield: st.shield !== false,
      userAgent: st.ua || '',
    }).catch(() => {});
    invoke('set_shield_config', {
      blockExtra: parseDomains(st.shieldBlock || ''),
      allow: parseDomains(st.shieldAllow || ''),
      cosmetic: st.cosmetic !== false,
    }).catch(() => {});
    invoke('set_tab_limits', {
      maxLive: st.maxLive == null ? 15 : Number(st.maxLive) || 0,
      idleMinutes: st.idleMin == null ? 30 : Number(st.idleMin) || 0,
    }).catch(() => {});
  }

  function render() {
    // v15: skip identical re-renders (they rebuilt every favicon
    // <img> and made the shell/page feel slow).
    const sig = JSON.stringify(tabs) + '|' + lang + '|' +
      (localStorage.getItem('bb-bookmarks') || '');
    if (sig === lastRenderSig) return;
    lastRenderSig = sig;
    const box = $('tabs');
    box.innerHTML = '';
    tabs.forEach(t => {
      const el = document.createElement('div');
      el.className = 'tab' + (t.active ? ' active' : '') + (t.pinned ? ' pinned' : '') + (t.suspended ? ' suspended' : '');
      el.title = (t.title || '') + (t.url ? '\n' + t.url : '');
      const host = hostOf(t.url);
      if (host && !faviconFailed.has(host)) {
        const img = document.createElement('img');
        img.alt = '';
        img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
        img.src = 'https://' + host + '/favicon.ico';
        img.onerror = () => { faviconFailed.add(host); img.remove(); };
        el.appendChild(img);
      }
      const title = document.createElement('span');
      title.className = 't';
      title.textContent = (t.suspended ? '💤 ' : '') + (t.title || t.url || (lang === 'ko' ? '새 탭' : 'New Tab'));
      el.appendChild(title);
      const x = document.createElement('button');
      x.className = 'x';
      x.textContent = '✕';
      x.title = lang === 'ko' ? '탭 닫기 (Ctrl+W)' : 'Close tab (Ctrl+W)';
      x.onclick = e => {
        e.stopPropagation();
        invoke('tab_close', { label: t.label }).catch(() => {});
      };
      el.appendChild(x);
      el.onclick = () => { if (!t.active) invoke('tab_focus', { label: t.label }).catch(() => {}); };
      el.onauxclick = e => {
        if (e.button === 1 && !t.pinned) invoke('tab_close', { label: t.label }).catch(() => {});
      };
      el.oncontextmenu = e => { e.preventDefault(); openTabMenu(t); };
      box.appendChild(el);
      if (t.active) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    const a = activeTab();
    if (a && document.activeElement !== $('addr')) $('addr').value = a.url || '';
    document.title = a ? (a.title || 'BuffloBrowser') : 'BuffloBrowser';
    $('pin').style.opacity = a && a.pinned ? '1' : '.55';
    const bm = loadBookmarks();
    $('bookmark').querySelector('.btnIcon').textContent = a && a.url && bm.some(b => b.url === a.url) ? '🌟' : '⭐';
  }

  // The settings/start page is hidden now, so the visible shell keeps
  // the last-session snapshot (and address-bar history) up to date.
  function saveSessionSnapshot() {
    const withUrl = tabs.filter(t => t.url);
    if (!withUrl.length) return;
    save('bb-session', {
      urls: withUrl.map(t => t.url),
      tabs: withUrl.map(t => ({ title: t.title || t.url, url: t.url, pinned: !!t.pinned })),
      ts: Date.now(),
    });
  }
  async function refresh() {
    try { tabs = await invoke('list_tabs'); } catch (e) { tabs = []; }
    render();
    saveSessionSnapshot();
  }

  function action(name) {
    const a = activeTab();
    invoke('tab_action', { label: a ? a.label : '', action: name }).catch(() => {});
  }

  $('newTab').onclick = () => invoke('tab_new').catch(() => {});
  $('back').onclick = () => action('back');
  $('forward').onclick = () => action('forward');
  $('reload').onclick = () => action('reload');
  $('find').onclick = () => action('find');
  $('zoomIn').onclick = () => action('zoom-in');
  $('zoomOut').onclick = () => action('zoom-out');
  $('dark').onclick = () => action('dark');
  $('reader').onclick = () => action('reader');
  $('copy').onclick = async () => {
    const a = activeTab();
    if (!a) return;
    const text = (a.title || '') + '\n' + (a.url || '');
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e2) { /* ignore */ }
      ta.remove();
    }
    $('copy').querySelector('.btnIcon').textContent = '✓';
    setTimeout(() => { $('copy').querySelector('.btnIcon').textContent = '☆'; }, 1200);
  };
  /* ---- v16 address autocomplete + history ----
     Typing (or focusing an empty address bar) shows matching
     history + bookmarks below the address bar. ↑/↓ choose,
     Enter opens the chosen row (or the typed text), Esc closes,
     Tab completes to the chosen host. The shell strip grows while
     the list is open so it is not clipped. */
  let sgItems = [];
  let sgSel = -1;
  let sgOpen = false;
  function sgCandidates(query) {
    const q = query.trim().toLowerCase();
    const hist = load('bb-history', []);
    const bm = loadBookmarks();
    const byUrl = new Map();
    (Array.isArray(hist) ? hist : []).forEach(h => {
      if (!h || !h.url) return;
      byUrl.set(h.url, {
        url: h.url, title: h.title || '', kind: 'history',
        count: h.count || 1, ts: h.ts || 0,
      });
    });
    bm.forEach(b => {
      if (!b || !b.url) return;
      const prev = byUrl.get(b.url);
      byUrl.set(b.url, {
        url: b.url, title: b.name || (prev && prev.title) || '',
        kind: 'bookmark', count: (prev && prev.count) || 0,
        ts: (prev && prev.ts) || 0,
      });
    });
    const scored = [];
    byUrl.forEach(item => {
      const host = hostOf(item.url).toLowerCase();
      const hay = (item.title + ' ' + item.url).toLowerCase();
      let score = -1;
      if (!q) score = item.count * 10 + (item.kind === 'bookmark' ? 5 : 0);
      else if (host.startsWith(q) || host.replace(/^www\./, '').startsWith(q)) score = 1000;
      else if (item.title.toLowerCase().startsWith(q)) score = 800;
      else if (hay.includes(q)) score = 500;
      if (score < 0) return;
      score += Math.min(100, item.count * 5);
      score += Math.max(0, 50 - (Date.now() - item.ts) / 86400000);
      scored.push({ ...item, score });
    });
    return scored.sort((a, b) => b.score - a.score).slice(0, 8);
  }
  function closeSuggest() {
    if (!sgOpen) return;
    sgOpen = false; sgItems = []; sgSel = -1;
    $('suggest').hidden = true;
    $('suggest').innerHTML = '';
    if (!panelOpen) invoke('shell_set_height', { height: 138 }).catch(() => {});
  }
  function renderSuggest() {
    const box = $('suggest');
    box.innerHTML = '';
    if (!sgItems.length) { closeSuggest(); return; }
    const head = document.createElement('div');
    head.className = 'sgHead';
    head.textContent = $('addr').value.trim()
      ? L('History / bookmarks', '히스토리 / 북마크')
      : L('Recent history', '최근 히스토리');
    box.appendChild(head);
    sgItems.forEach((item, i) => {
      const row = document.createElement('div');
      row.className = 'sgRow' + (i === sgSel ? ' sel' : '');
      row.setAttribute('role', 'option');
      const host = hostOf(item.url);
      if (host) {
        const img = document.createElement('img');
        img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.src = 'https://' + host + '/favicon.ico';
        img.onerror = () => img.remove();
        row.appendChild(img);
      }
      const main = document.createElement('span');
      main.className = 'sgMain';
      const title = document.createElement('div');
      title.className = 'sgTitle';
      title.textContent = item.title || host || item.url;
      const url = document.createElement('div');
      url.className = 'sgUrl';
      url.textContent = item.url;
      main.append(title, url);
      const kind = document.createElement('span');
      kind.className = 'sgKind';
      kind.textContent = item.kind === 'bookmark'
        ? L('🔖 Bookmark', '🔖 북마크')
        : L('🕘 History', '🕘 히스토리') + (item.count > 1 ? ' ×' + item.count : '');
      row.append(main, kind);
      row.onmousedown = e => { e.preventDefault(); openSuggestItem(item); };
      row.onmouseenter = () => { sgSel = i; renderSuggest(); };
      box.appendChild(row);
    });
    const r = $('addr').getBoundingClientRect();
    box.style.left = r.left + 'px';
    box.style.width = r.width + 'px';
    box.style.top = (r.bottom + 4) + 'px';
    box.hidden = false;
  }
  function openSuggest() {
    sgItems = sgCandidates($('addr').value);
    if (!sgItems.length) { closeSuggest(); return; }
    if (panelOpen) closePanel();
    sgOpen = true;
    if (sgSel >= sgItems.length) sgSel = sgItems.length - 1;
    invoke('shell_set_height', { height: 138 + 340 }).catch(() => {});
    renderSuggest();
  }
  function openSuggestItem(item) {
    const a = activeTab();
    closeSuggest();
    invoke('tab_navigate', { label: a ? a.label : '', input: item.url })
      .then(() => $('addr').blur())
      .catch(err => alert(String(err)));
  }
  $('addr').addEventListener('input', () => { sgSel = -1; openSuggest(); });
  $('addr').addEventListener('focus', () => {
    if (!$('addr').value.trim()) openSuggest();
  });
  $('addr').addEventListener('blur', () => setTimeout(closeSuggest, 150));
  $('addr').onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!sgOpen) { openSuggest(); return; }
      const n = sgItems.length;
      sgSel = e.key === 'ArrowDown'
        ? (sgSel + 1) % n
        : (sgSel - 1 + n) % n;
      renderSuggest();
    } else if (e.key === 'Tab' && sgOpen && sgItems.length) {
      e.preventDefault();
      const item = sgItems[sgSel >= 0 ? sgSel : 0];
      $('addr').value = hostOf(item.url) || item.url;
      sgSel = -1;
      openSuggest();
    } else if (e.key === 'Enter') {
      if (sgOpen && sgSel >= 0 && sgItems[sgSel]) {
        openSuggestItem(sgItems[sgSel]);
        return;
      }
      const a = activeTab();
      closeSuggest();
      invoke('tab_navigate', { label: a ? a.label : '', input: $('addr').value })
        .then(() => $('addr').blur())
        .catch(err => alert(String(err)));
    } else if (e.key === 'Escape') {
      if (sgOpen) { closeSuggest(); return; }
      const a = activeTab();
      $('addr').value = a ? (a.url || '') : '';
      $('addr').blur();
    }
  };

  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    const k = (e.key || '').toLowerCase();
    if (mod && k === 't') { e.preventDefault(); invoke('tab_new').catch(() => {}); }
    else if (mod && k === 'w') {
      e.preventDefault();
      const a = activeTab();
      if (a) invoke('tab_close', { label: a.label }).catch(() => {});
    } else if (e.ctrlKey && e.key === 'Tab') {
      e.preventDefault();
      if (!tabs.length) return;
      const cur = tabs.findIndex(t => t.active);
      const idx = e.shiftKey
        ? (cur - 1 + tabs.length) % tabs.length
        : (cur + 1) % tabs.length;
      invoke('tab_focus', { label: tabs[idx].label }).catch(() => {});
    } else if (mod && k >= '1' && k <= '9') {
      e.preventDefault();
      const t = k === '9' ? tabs[tabs.length - 1] : tabs[Number(k) - 1];
      if (t) invoke('tab_focus', { label: t.label }).catch(() => {});
    } else if (mod && e.shiftKey && k === 'b') { e.preventDefault(); openBookmarkDropdown(); }
    else if (mod && e.shiftKey && k === 'd') { e.preventDefault(); bookmarkAll(); }
    else if (mod && k === 'd') { e.preventDefault(); toggleBookmark(); }
    else if (mod && k === 'l') {
      e.preventDefault();
      $('addr').focus();
      $('addr').select();
    } else if (mod && k === 'f') { e.preventDefault(); action('find'); }
    else if (mod && k === 'r') { e.preventDefault(); action('reload'); }
    else if (e.key === 'Escape' && panelOpen && e.target !== $('addr')) closePanel();
  });


  /* ---- tab tools panel (expands the shell; tab webviews move down) ---- */
  let panelOpen = false;
  let panelKind = ''; // '' | 'menu' | 'bookmarks'
  function setPanel(items, status) {
    panelKind = 'menu';
    const panel = $('panel');
    panel.innerHTML = '';
    (items || []).forEach(([label, fn]) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = () => { Promise.resolve(fn()).catch(() => {}); };
      panel.appendChild(b);
    });
    const st = document.createElement('div');
    st.id = 'panelStatus';
    st.textContent = status || '';
    panel.appendChild(st);
    panelOpen = true;
    panel.className = 'open';
    invoke('shell_set_height', { height: 138 + 190 }).catch(() => {});
  }
  function closePanel() {
    panelOpen = false;
    panelKind = '';
    $('panel').className = '';
    $('panel').innerHTML = '';
    invoke('shell_set_height', { height: 138 }).catch(() => {});
  }
  function panelStatus(msg) {
    const st = $('panelStatus');
    if (st) st.textContent = msg;
  }

  function bookmarkTab(t, folder) {
    if (!t || !t.url) return false;
    const bm = loadBookmarks();
    if (bm.some(b => b.url === t.url && (b.folder || '') === (folder || ''))) return false;
    bm.push({ name: (t.title || hostOf(t.url) || t.url).slice(0, 80), url: t.url, folder: folder || '', ts: Date.now() });
    save('bb-bookmarks', bm);
    return true;
  }
  function toggleBookmark() {
    const a = activeTab();
    if (!a || !a.url) return;
    const bm = loadBookmarks();
    const idx = bm.findIndex(b => b.url === a.url);
    if (idx >= 0) { bm.splice(idx, 1); save('bb-bookmarks', bm); }
    else bookmarkTab(a, '');
    render();
  }
  function bookmarkAll() {
    const withUrl = tabs.filter(t => t.url);
    if (!withUrl.length) return;
    const def = new Date().toLocaleDateString(lang === 'ko' ? 'ko-KR' : 'en-US');
    const folder = prompt(L('Folder name for all tabs', '탭 전체를 넣을 폴더 이름'), def);
    if (folder == null) return;
    let added = 0;
    withUrl.forEach(t => { if (bookmarkTab(t, folder.trim())) added++; });
    setPanel(menuItems(), L('Bookmarked ' + added + ' tab(s) into "' + folder.trim() + '"',
      added + '개 탭을 "' + folder.trim() + '" 폴더에 북마크했습니다'));
    render();
  }
  /* ---- bookmark dropdown (🔖▾ / Ctrl+Shift+B) ----
     The shell strip grows and the list drops down under the toolbar
     (tab webviews move down, like the ☰ panel; a true overlay over
     the page is not possible from the shell webview).
     Click opens in the current tab; Ctrl/middle click or ↗ opens a
     new tab and keeps the list open. */
  function openBookmarkDropdown() {
    if (panelOpen && panelKind === 'bookmarks') { closePanel(); return; }
    const panel = $('panel');
    panel.innerHTML = '';
    panelOpen = true;
    panelKind = 'bookmarks';
    panel.className = 'open bm';
    invoke('shell_set_height', { height: 138 + 352 }).catch(() => {});

    const drop = document.createElement('div');
    drop.className = 'bmDrop';

    const head = document.createElement('div');
    head.className = 'bmHead';
    const search = document.createElement('input');
    search.placeholder = L('Search bookmarks (name, address, folder)…',
      '북마크 검색 (이름, 주소, 폴더)…');
    const folderSel = document.createElement('select');
    folderSel.title = L('Folder', '폴더');
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    closeBtn.title = L('Close (Esc)', '닫기 (Esc)');
    closeBtn.onclick = closePanel;
    head.append(search, folderSel, closeBtn);

    const list = document.createElement('div');
    list.className = 'bmList';

    const foot = document.createElement('div');
    foot.className = 'bmFoot';
    const addBtn = document.createElement('button');
    const manageBtn = document.createElement('button');
    manageBtn.textContent = L('⚙ Manage (import/export…)', '⚙ 관리 (가져오기/내보내기…)');
    manageBtn.onclick = () => {
      closePanel();
      invoke('show_settings', { section: 'bookmarks' }).catch(() => {});
    };
    const count = document.createElement('span');
    count.className = 'bmCount';
    foot.append(addBtn, manageBtn, count);

    drop.append(head, list, foot);
    panel.appendChild(drop);

    function refreshAddBtn() {
      const a = activeTab();
      const bm = loadBookmarks();
      const has = !!(a && a.url && bm.some(b => b.url === a.url));
      addBtn.textContent = has
        ? L('🌟 Bookmarked — click to remove', '🌟 북마크됨 — 눌러서 해제')
        : L('⭐ Bookmark current tab', '⭐ 지금 탭 북마크');
      addBtn.disabled = !(a && a.url);
      addBtn.style.opacity = addBtn.disabled ? '.5' : '1';
    }
    addBtn.onclick = () => { toggleBookmark(); refreshAddBtn(); renderList(); };

    function openBookmark(b, newTab) {
      if (newTab) {
        invoke('tab_open_url', { input: b.url }).catch(err => alert(String(err)));
        return; // keep the dropdown open for opening several
      }
      const a = activeTab();
      closePanel();
      invoke('tab_navigate', { label: a ? a.label : '', input: b.url })
        .catch(err => alert(String(err)));
    }

    function renderList() {
      const bm = loadBookmarks();
      // Folder choices with counts; keep the current selection.
      const folders = [...new Set(bm.map(b => b.folder || ''))]
        .sort((x, y) => (x === '' ? -1 : y === '' ? 1 : x.localeCompare(y)));
      const cur = folderSel.value || '__all';
      folderSel.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = '__all';
      allOpt.textContent = L('All folders', '모든 폴더') + ' (' + bm.length + ')';
      folderSel.appendChild(allOpt);
      folders.forEach(f => {
        const o = document.createElement('option');
        o.value = f;
        o.textContent = (f ? '📁 ' + f : L('(no folder)', '(폴더 없음)'))
          + ' (' + bm.filter(b => (b.folder || '') === f).length + ')';
        folderSel.appendChild(o);
      });
      folderSel.value = [...folderSel.options].some(o => o.value === cur) ? cur : '__all';

      const q = search.value.trim().toLowerCase();
      const visible = bm.map((b, i) => ({ b, i })).filter(({ b }) =>
        (folderSel.value === '__all' || (b.folder || '') === folderSel.value)
        && (!q || (b.name + ' ' + b.url + ' ' + (b.folder || '')).toLowerCase().includes(q)));
      count.textContent = L(bm.length + ' bookmark(s) · showing ' + visible.length,
        '북마크 ' + bm.length + '개 · 보이는 것 ' + visible.length + '개');

      list.innerHTML = '';
      if (!visible.length) {
        const empty = document.createElement('div');
        empty.className = 'bmEmpty';
        empty.textContent = !bm.length
          ? L('No bookmarks yet. Press ⭐ or Ctrl+D on a page to add one.',
            '아직 북마크가 없습니다. 페이지에서 ⭐나 Ctrl+D를 눌러 추가하세요.')
          : L('Nothing matches. Clear the search or pick another folder.',
            '찾은 것이 없습니다. 검색을 지우거나 다른 폴더를 고르세요.');
        list.appendChild(empty);
        return;
      }
      let lastFolder = null;
      visible
        .slice()
        .sort((x, y) => {
          const fx = x.b.folder || ''; const fy = y.b.folder || '';
          if (fx !== fy) return fx === '' ? -1 : fy === '' ? 1 : fx.localeCompare(fy);
          return x.i - y.i; // keep added order inside a folder
        })
        .forEach(({ b, i }) => {
          const f = b.folder || '';
          if (folderSel.value === '__all' && f !== lastFolder) {
            lastFolder = f;
            const h = document.createElement('div');
            h.className = 'bmFolderHead';
            h.textContent = f ? '📁 ' + f : L('(no folder)', '(폴더 없음)');
            list.appendChild(h);
          }
          const row = document.createElement('div');
          row.className = 'bmRow';
          row.tabIndex = 0;
          row.title = b.url + '\n' + L('Click: open here · Ctrl/middle click: new tab',
            '클릭: 지금 탭에서 열기 · Ctrl/가운데 클릭: 새 탭');
          const host = hostOf(b.url);
          if (host) {
            const img = document.createElement('img');
            img.alt = '';
            img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
            img.src = 'https://' + host + '/favicon.ico';
            img.onerror = () => img.remove();
            row.appendChild(img);
          }
          const name = document.createElement('span');
          name.className = 'bmName';
          name.textContent = b.name;
          const hostEl = document.createElement('span');
          hostEl.className = 'bmHost';
          hostEl.textContent = host || b.url;
          const ops = document.createElement('span');
          ops.className = 'bmOps';
          const newTabBtn = document.createElement('button');
          newTabBtn.textContent = '↗';
          newTabBtn.title = L('Open in a new tab', '새 탭에서 열기');
          newTabBtn.onclick = e => { e.stopPropagation(); openBookmark(b, true); };
          const delBtn = document.createElement('button');
          delBtn.textContent = '✕';
          delBtn.title = L('Delete this bookmark', '이 북마크 삭제');
          delBtn.onclick = e => {
            e.stopPropagation();
            const all = loadBookmarks();
            all.splice(i, 1);
            save('bb-bookmarks', all);
            render();
            refreshAddBtn();
            renderList();
          };
          ops.append(newTabBtn, delBtn);
          row.append(name, hostEl, ops);
          row.onclick = e => openBookmark(b, !!(e.ctrlKey || e.metaKey));
          row.onauxclick = e => { if (e.button === 1) openBookmark(b, true); };
          row.onkeydown = e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openBookmark(b, !!(e.ctrlKey || e.metaKey));
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const rows = [...list.querySelectorAll('.bmRow')];
              const idx = rows.indexOf(row);
              const next = rows[idx + (e.key === 'ArrowDown' ? 1 : -1)];
              if (next) next.focus();
              else if (e.key === 'ArrowUp') search.focus();
            }
          };
          list.appendChild(row);
        });
    }

    search.oninput = renderList;
    folderSel.onchange = renderList;
    search.onkeydown = e => {
      if (e.key === 'Enter') {
        const first = list.querySelector('.bmRow');
        if (first) first.click();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const first = list.querySelector('.bmRow');
        if (first) first.focus();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        closePanel();
      }
    };
    refreshAddBtn();
    renderList();
    search.focus();
  }

  async function sendToOneTab(list, name) {
    const send = list.filter(t => t.url && !t.pinned);
    if (!send.length) { panelStatus(L('No tabs to send (pinned tabs stay).', '보낼 탭이 없습니다(고정 탭은 남습니다).')); return; }
    const groups = load('bb-onetab', []);
    groups.unshift({
      id: 'ot-' + Date.now(), ts: Date.now(), name: name || '',
      tabs: send.map(t => ({ title: t.title || t.url, url: t.url })),
    });
    save('bb-onetab', groups.slice(0, 100));
    // If no tab remains, show settings/OneTab first: closing the last
    // tab closes the browser window, and the app would otherwise quit
    // before the group could be seen/restored.
    if (!tabs.some(t => t.pinned)) {
      try { await invoke('show_settings', { section: 'onetab' }); } catch (e) { /* ignore */ }
    }
    // Close non-active first; closing the last tab closes the window.
    const ordered = [...send.filter(t => !t.active), ...send.filter(t => t.active)];
    for (const t of ordered) {
      try { await invoke('tab_close', { label: t.label }); } catch (e) { /* gone */ }
    }
  }
  function saveSession() {
    const withUrl = tabs.filter(t => t.url);
    if (!withUrl.length) return;
    const name = prompt(L('Session name', '세션 이름'),
      new Date().toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US'));
    if (name == null) return;
    const sessions = load('bb-sessions', []);
    sessions.unshift({
      id: 'ss-' + Date.now(), ts: Date.now(), name: name.trim(),
      tabs: withUrl.map(t => ({ title: t.title || t.url, url: t.url, pinned: !!t.pinned })),
    });
    save('bb-sessions', sessions.slice(0, 100));
    panelStatus(L('Session saved: ' + withUrl.length + ' tab(s). Restore it from ⚙ Settings / start page.',
      '세션 저장됨: 탭 ' + withUrl.length + '개. ⚙ 설정/시작 화면에서 복원하세요.'));
  }
  function menuItems() {
    const a = activeTab();
    return [
      [L('🔖 Bookmarks list (Ctrl+Shift+B)', '🔖 북마크 목록 (Ctrl+Shift+B)'), openBookmarkDropdown],
      [L('⭐ Bookmark all tabs (Ctrl+Shift+D)', '⭐ 탭 전체 북마크 (Ctrl+Shift+D)'), bookmarkAll],
      [L('📥 OneTab: all tabs', '📥 OneTab: 전체 탭 보내기'), () => sendToOneTab(tabs)],
      [L('📥 OneTab: other tabs', '📥 OneTab: 다른 탭만 보내기'),
        () => sendToOneTab(tabs.filter(t => !a || t.label !== a.label))],
      [L('💾 Save session', '💾 세션 저장'), saveSession],
      [L('💤 Suspend other tabs', '💤 다른 탭 휴면(메모리 해제)'),
        async () => { const n = await invoke('tabs_suspend_others'); panelStatus(L('Suspended ' + n + ' tab(s). Click a 💤 tab to wake it.', n + '개 탭을 휴면했습니다. 💤 탭을 누르면 다시 열립니다.')); refresh(); }],
      [L('✕ Close other tabs', '✕ 다른 탭 닫기'),
        async () => { if (a) await invoke('tabs_close_others', { label: a.label }); refresh(); }],
      [L('✕ Close tabs to the right', '✕ 오른쪽 탭 닫기'),
        async () => { if (a) await invoke('tabs_close_right', { label: a.label }); refresh(); }],
      [L('🎯 Hide element (picker)', '🎯 요소 숨기기(선택)'), () => { closePanel(); action('pick'); }],
      [L('⬇ Downloads list', '⬇ 다운로드 목록'), openDownloads],
      [L('📁 Downloads folder', '📁 다운로드 폴더'),
        () => invoke('open_downloads_folder').catch(() => {})],
      [L('⚙ Settings (Ctrl+,)', '⚙ 설정 (Ctrl+,)'),
        () => invoke('show_settings', { section: 'settings' }).catch(() => {})],
      [L('🏠 Start page (OneTab/Sessions/Bookmarks)', '🏠 시작 화면 (OneTab/세션/북마크)'),
        () => invoke('show_settings', { section: 'start' }).catch(() => {})],
      [L('✕ Close menu', '✕ 메뉴 닫기'), closePanel],
    ];
  }
  /* ---- v16 downloads list ---- */
  let downloadItems = [];
  function fmtBytes(n) {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0; let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i ? v.toFixed(1) : v) + ' ' + u[i];
  }
  function downloadStatusText(d) {
    if (d.status === 'finished') return L('✅ Done', '✅ 완료') + ' · ' + fmtBytes(d.received);
    if (d.status === 'failed') return L('❌ Failed', '❌ 실패');
    if (d.status === 'interrupted') return L('⚠ Interrupted', '⚠ 중단됨');
    const pct = d.total ? Math.min(100, Math.round(d.received / d.total * 100)) : null;
    return L('⬇ Downloading', '⬇ 받는 중')
      + (pct != null ? ' ' + pct + '%' : '')
      + ' · ' + fmtBytes(d.received) + (d.total ? ' / ' + fmtBytes(d.total) : '');
  }
  function updateDownloadBadge() {
    const label = $('downloadsBtn') && $('downloadsBtn').querySelector('.btnLabel');
    if (!label) return;
    const active = downloadItems.filter(d =>
      d.status === 'started' || d.status === 'progressing').length;
    const base = L('Downloads', '다운로드');
    label.textContent = active ? base + ' ' + active : base;
  }
  async function openDownloads() {
    if (panelOpen && panelKind === 'downloads') { closePanel(); return; }
    try { downloadItems = await invoke('list_downloads') || []; } catch (e) { /* keep */ }
    renderDownloadsPanel();
  }
  function renderDownloadsPanel() {
    const panel = $('panel');
    panel.innerHTML = '';
    panelOpen = true;
    panelKind = 'downloads';
    panel.className = 'open dl';
    invoke('shell_set_height', { height: 138 + 352 }).catch(() => {});
    const drop = document.createElement('div');
    drop.className = 'dlDrop';
    const head = document.createElement('div');
    head.className = 'dlHead';
    const title = document.createElement('span');
    title.textContent = L('⬇ Downloads', '⬇ 다운로드');
    const dir = document.createElement('span');
    dir.className = 'dlDir';
    invoke('get_download_settings').then(r => {
      if (r && r.effectiveDir) dir.textContent = r.effectiveDir;
      dir.title = dir.textContent;
    }).catch(() => {});
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    closeBtn.title = L('Close (Esc)', '닫기 (Esc)');
    closeBtn.onclick = closePanel;
    head.append(title, dir, closeBtn);
    const list = document.createElement('div');
    list.className = 'dlList';
    if (!downloadItems.length) {
      const empty = document.createElement('div');
      empty.className = 'dlEmpty';
      empty.textContent = L('No downloads yet in this session.',
        '이번 실행에서 받은 파일이 아직 없습니다.');
      list.appendChild(empty);
    }
    downloadItems.forEach(d => {
      const row = document.createElement('div');
      row.className = 'dlRow';
      row.title = d.path || d.url || '';
      const name = document.createElement('span');
      name.className = 'dlName';
      name.textContent = d.name || d.path || d.url;
      const meta = document.createElement('span');
      meta.className = 'dlMeta';
      meta.textContent = downloadStatusText(d);
      row.append(name, meta);
      if (d.status === 'finished') {
        const openBtn = document.createElement('button');
        openBtn.textContent = L('Open', '열기');
        openBtn.onclick = () => invoke('open_download_file', { path: d.path })
          .catch(err => alert(String(err)));
        const showBtn = document.createElement('button');
        showBtn.textContent = L('Folder', '폴더에서 보기');
        showBtn.onclick = () => invoke('show_download_file', { path: d.path })
          .catch(err => alert(String(err)));
        row.append(openBtn, showBtn);
      }
      list.appendChild(row);
    });
    const foot = document.createElement('div');
    foot.className = 'dlFoot';
    const folderBtn = document.createElement('button');
    folderBtn.textContent = L('📁 Open downloads folder', '📁 다운로드 폴더 열기');
    folderBtn.onclick = () => invoke('open_downloads_folder').catch(() => {});
    const clearBtn = document.createElement('button');
    clearBtn.textContent = L('Clear list', '목록 지우기');
    clearBtn.onclick = async () => {
      downloadItems = await invoke('clear_downloads').catch(() => []);
      updateDownloadBadge();
      renderDownloadsPanel();
    };
    const settingsBtn = document.createElement('button');
    settingsBtn.textContent = L('⚙ Download settings', '⚙ 다운로드 설정');
    settingsBtn.onclick = () => {
      closePanel();
      invoke('show_settings', { section: 'settings' }).catch(() => {});
    };
    foot.append(folderBtn, clearBtn, settingsBtn);
    drop.append(head, list, foot);
    panel.appendChild(drop);
  }

  function openMenu() {
    if (panelOpen && panelKind === 'menu') { closePanel(); return; }
    const live = tabs.filter(t => !t.suspended).length;
    setPanel(menuItems(), L(
      tabs.length + ' tab(s): ' + live + ' live, ' + (tabs.length - live) + ' suspended 💤 · right-click a tab for its menu',
      '탭 ' + tabs.length + '개: 실행 중 ' + live + '개, 휴면 💤 ' + (tabs.length - live) + '개 · 탭 우클릭 메뉴도 있습니다'));
  }
  function openTabMenu(t) {
    setPanel([
      [t.pinned ? L('📌 Unpin', '📌 고정 해제') : L('📌 Pin tab', '📌 탭 고정'),
        async () => { await invoke('tab_set_pinned', { label: t.label, pinned: !t.pinned }); closePanel(); refresh(); }],
      [L('⧉ Duplicate', '⧉ 복제'), async () => { await invoke('tab_duplicate', { label: t.label }); closePanel(); }],
      [L('⭐ Bookmark', '⭐ 북마크'), () => { bookmarkTab(t, ''); panelStatus(L('Bookmarked.', '북마크했습니다.')); render(); }],
      [L('📥 Send to OneTab', '📥 OneTab으로 보내기'), () => sendToOneTab([t])],
      [t.suspended ? L('▶ Wake tab', '▶ 탭 깨우기') : L('💤 Suspend tab', '💤 탭 휴면'),
        async () => {
          if (t.suspended) await invoke('tab_focus', { label: t.label });
          else await invoke('tab_suspend', { label: t.label });
          closePanel(); refresh();
        }],
      [L('✕ Close other tabs', '✕ 다른 탭 닫기'),
        async () => { await invoke('tabs_close_others', { label: t.label }); closePanel(); refresh(); }],
      [L('✕ Close tabs to the right', '✕ 오른쪽 탭 닫기'),
        async () => { await invoke('tabs_close_right', { label: t.label }); closePanel(); refresh(); }],
      [L('✕ Close tab', '✕ 탭 닫기'), async () => { await invoke('tab_close', { label: t.label }); closePanel(); }],
      [L('✕ Close menu', '✕ 메뉴 닫기'), closePanel],
    ], (t.title || t.url || '') + (t.suspended ? ' 💤' : '') + (t.pinned ? ' 📌' : ''));
  }

  $('bookmark').onclick = toggleBookmark;
  $('bookmarkList').onclick = openBookmarkDropdown;
  $('pin').onclick = async () => {
    const a = activeTab();
    if (a) { await invoke('tab_set_pinned', { label: a.label, pinned: !a.pinned }).catch(() => {}); refresh(); }
  };
  $('onetab').onclick = () => sendToOneTab(tabs);
  $('suspend').onclick = async () => {
    const n = await invoke('tabs_suspend_others').catch(() => 0);
    setPanel(menuItems(), L('Suspended ' + n + ' tab(s).', n + '개 탭을 휴면했습니다.'));
    refresh();
  };
  $('menu').onclick = openMenu;
  $('downloadsBtn').onclick = openDownloads;
  $('settingsBtn').onclick = () =>
    invoke('show_settings', { section: 'settings' }).catch(() => {});

  /* ---- v11 mouseover names for the big-icon row ----
     Native title tooltips are slow and sometimes never appear in
     WebKitGTK, so show the button name in #tip right away, floating
     above the button (below would be clipped by the shell edge).
     The title attribute stays the source of truth (language switch
     rewrites it); it is parked in dataset.tip while shown so the
     native tooltip does not double up. */
  (function initTips() {
    const tip = $('tip');
    if (!tip) return;
    let timer = null;
    function hide() { tip.style.display = 'none'; }
    function show(el) {
      const text = el.title || el.dataset.tip || '';
      if (!text) return;
      el.dataset.tip = text;
      el.removeAttribute('title');
      tip.textContent = text;
      tip.style.display = 'block';
      const r = el.getBoundingClientRect();
      const w = tip.offsetWidth;
      let x = r.left + r.width / 2 - w / 2;
      x = Math.max(4, Math.min(x, window.innerWidth - w - 4));
      tip.style.left = x + 'px';
      tip.style.top = Math.max(2, r.top - tip.offsetHeight - 6) + 'px';
    }
    document.querySelectorAll('#iconbar button, #toolbar button, #newTab, #shield')
      .forEach(el => {
        el.addEventListener('mouseenter', () => {
          clearTimeout(timer);
          timer = setTimeout(() => show(el), 120);
        });
        el.addEventListener('mouseleave', () => { clearTimeout(timer); hide(); });
        el.addEventListener('focus', () => show(el));
        el.addEventListener('blur', hide);
        el.addEventListener('click', hide);
      });
  })();

  async function pollShield() {
    const a = activeTab();
    if (!a || !a.url) { $('shield').textContent = '🛡 0'; return; }
    try {
      const r = await invoke('tab_eval', { label: a.label, js: 'window.__bbBlocked||0' });
      const n = parseInt(r, 10);
      $('shield').textContent = '🛡 ' + (isNaN(n) ? 0 : n);
    } catch (e) { /* page loading etc. */ }
  }
  // v15: events drive updates; only a slow shield-count poll remains
  // (the old 2.5s eval + 3s full refresh kept the shell busy).
  setInterval(() => { if (!document.hidden) pollShield(); }, 10000);

  if (window.__TAURI__.event && window.__TAURI__.event.listen) {
    window.__TAURI__.event.listen('tabs-changed', e => {
      if (Array.isArray(e.payload)) { tabs = e.payload; render(); saveSessionSnapshot(); }
      else refresh();
    });
    window.__TAURI__.event.listen('tab-navigated', e => {
      if (typeof e.payload !== 'string' || !e.payload) return;
      let hist = load('bb-history', []);
      if (!Array.isArray(hist)) hist = [];
      const prev = hist.find(h => h && h.url === e.payload);
      hist = [{ url: e.payload, ts: Date.now(), count: (prev ? prev.count || 1 : 0) + 1 },
        ...hist.filter(h => h && h.url !== e.payload)].slice(0, 300);
      save('bb-history', hist);
    });
    window.__TAURI__.event.listen('tab-title', e => {
      const d = e.payload || {};
      if (!d.url || !d.title) return;
      let hist = load('bb-history', []);
      if (!Array.isArray(hist)) return;
      const entry = hist.find(h => h && h.url === d.url);
      if (entry && entry.title !== d.title) {
        entry.title = d.title;
        save('bb-history', hist);
      }
    });
    window.__TAURI__.event.listen('bookmark-current', () => toggleBookmark());
    window.__TAURI__.event.listen('bookmark-all', () => bookmarkAll());
    window.__TAURI__.event.listen('bookmark-list', () => openBookmarkDropdown());
    window.__TAURI__.event.listen('download-event', e => {
      const d = e.payload || {};
      const toast = $('toast');
      if (!toast) return;
      const name = String(d.path || '').split(/[\\/]/).pop();
      toast.textContent = d.status === 'started'
        ? L('⬇ Downloading: ' + name, '⬇ 다운로드 중: ' + name)
        : d.status === 'finished'
          ? L('✅ Downloaded: ' + d.path, '✅ 다운로드 완료: ' + d.path)
          : L('❌ Download failed: ' + name, '❌ 다운로드 실패: ' + name);
      toast.title = d.path || '';
      toast.onclick = () => { openDownloads(); };
      toast.style.display = 'block';
      clearTimeout(toast._timer);
      toast._timer = setTimeout(() => { toast.style.display = 'none'; },
        d.status === 'started' ? 4000 : 8000);
    });
    window.__TAURI__.event.listen('downloads-changed', e => {
      if (Array.isArray(e.payload)) {
        downloadItems = e.payload;
        updateDownloadBadge();
        if (panelOpen && panelKind === 'downloads') renderDownloadsPanel();
      }
    });
    window.__TAURI__.event.listen('focus-address', () => {
      $('addr').focus();
      $('addr').select();
    });
  }
  window.addEventListener('storage', () => { applyThemeLang(); pushSettings(); render(); });

  applyThemeLang();
  pushSettings();
  // v16: show which Chromium this actually is, next to the app version.
  invoke('get_versions').then(v => {
    if (!v) return;
    const chromeMajor = String(v.chrome || '').split('.')[0];
    $('ver').textContent = 'v' + v.app + (chromeMajor ? ' · Chromium ' + chromeMajor : '');
    $('ver').title = 'BuffloBrowser v' + v.app
      + '\nChromium ' + (v.chrome || '?')
      + '\nElectron ' + (v.electron || '?')
      + '\n' + L('Downloads folder: ', '다운로드 폴더: ') + (v.downloadDir || '');
  }).catch(() => {});
  invoke('list_downloads').then(items => {
    if (Array.isArray(items)) { downloadItems = items; updateDownloadBadge(); }
  }).catch(() => {});
  refresh().then(pollShield);
})();
