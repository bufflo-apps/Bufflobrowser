'use strict';
(function () {
  const invoke = window.__TAURI__.core.invoke;
  const label = window.__TAURI__.webview.getCurrentWebview().label;
  const $ = id => document.getElementById(id);
  const act = action => invoke('private_action', { label, action }).catch(() => {});
  $('back').onclick = () => act('back');
  $('forward').onclick = () => act('forward');
  $('reload').onclick = () => act('reload');
  $('find').onclick = () => act('find');
  $('zoomOut').onclick = () => act('zoom-out');
  $('zoomIn').onclick = () => act('zoom-in');
  $('dark').onclick = () => act('dark');
  $('reader').onclick = () => act('reader');
  $('copy').onclick = async () => {
    try {
      const info = await invoke('private_info', { label });
      await navigator.clipboard.writeText((info.title || '') + '\n' + (info.url || ''));
      $('copy').textContent = '✓';
      setTimeout(() => { $('copy').textContent = '☆'; }, 1200);
    } catch (e) { /* ignore */ }
  };
  $('addr').onkeydown = e => {
    if (e.key === 'Enter') {
      invoke('private_navigate', { label, input: $('addr').value })
        .then(() => $('addr').blur()).catch(err => alert(String(err)));
    } else if (e.key === 'Escape') $('addr').blur();
  };
  async function refresh() {
    try {
      const info = await invoke('private_info', { label });
      if (document.activeElement !== $('addr')) $('addr').value = info.url || '';
      $('shield').textContent = '🛡 ' + (info.blocked || 0);
    } catch (e) { /* window closing */ }
  }
  if (window.__TAURI__.event) {
    window.__TAURI__.event.listen('private-changed', e => {
      if (e.payload && e.payload.label === label) refresh();
    });
    window.__TAURI__.event.listen('focus-address', () => {
      $('addr').focus(); $('addr').select();
    });
  }
  refresh();
})();
