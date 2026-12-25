// Everwake Travel · the chat bubble on an agency's own website:
//   <script src="https://…/widget.js" data-chat="…" async></script>
// Optional: data-lang="ar|en" (otherwise the page's own language), data-side="left|right".
// Everything lives in a shadow root and one iframe, so it cannot change the site and the site cannot change it.
(function () {
  var tag = document.currentScript || document.querySelector('script[data-chat]');
  if (!tag || window.__everwakeChat) return;
  window.__everwakeChat = true;
  var base = new URL(tag.src, location.href).origin;
  var token = tag.getAttribute('data-chat') || '';

  function build(info) {
    var root = document.documentElement;
    var ar = /^ar/i.test(tag.getAttribute('data-lang') || root.lang || navigator.language || '');
    var rtl = getComputedStyle(root).direction === 'rtl';
    var side = tag.getAttribute('data-side') || (rtl ? 'left' : 'right');
    var words = ar ? { open: 'راسل ' + info.name_ar, close: 'إغلاق المحادثة', fresh: 'رسائل جديدة' } : { open: 'Chat with ' + info.name, close: 'Close the chat', fresh: 'new messages' };
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;z-index:2147483000;bottom:0;' + (side === 'left' ? 'left:0' : 'right:0');
    var shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<style>' +
      ':host{all:initial}*{box-sizing:border-box}' +
      '.b{position:fixed;bottom:calc(20px + env(safe-area-inset-bottom));' + side + ':20px;width:60px;height:60px;border:0;border-radius:50%;background:var(--bg);color:var(--on);cursor:pointer;display:grid;place-items:center;box-shadow:0 4px 16px rgba(11,34,46,.28);transition:transform 160ms cubic-bezier(.23,1,.32,1)}' +
      '.b:active{transform:scale(.96)}.b:focus-visible{outline:3px solid var(--bg);outline-offset:3px}.b svg{width:27px;height:27px}' +
      '.n{position:absolute;top:-3px;' + side + ':-3px;min-width:22px;height:22px;border-radius:11px;padding:0 6px;background:#fff;color:#0b222e;border:2px solid var(--bg);font:600 12px/18px system-ui,sans-serif;text-align:center}.n[hidden]{display:none}' +
      '.p{position:fixed;bottom:calc(92px + env(safe-area-inset-bottom));' + side + ':20px;width:392px;height:min(640px,calc(100dvh - 116px));border-radius:16px;overflow:hidden;background:#fff;box-shadow:0 12px 40px rgba(11,34,46,.24);visibility:hidden;opacity:0;transform:translateY(8px);transition:opacity 160ms ease-out,transform 160ms cubic-bezier(.23,1,.32,1),visibility 0s 160ms}' +
      '.p.on{visibility:visible;opacity:1;transform:none;transition:opacity 200ms ease-out,transform 200ms cubic-bezier(.23,1,.32,1)}' +
      'iframe{display:block;width:100%;height:100%;border:0}' +
      '@media (max-width:480px){.p{inset:0;width:100%;height:100dvh;border-radius:0}.p.on~.b{display:none}}' +
      '@media (prefers-reduced-motion:reduce){.p,.p.on{transform:none;transition:opacity 120ms}.b{transition:none}}' +
      '@media print{.b,.p{display:none}}</style>' +
      '<div class="p" role="dialog"></div><button class="b" type="button" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.8-.8L3 21l1.9-5.2A8.4 8.4 0 0 1 12 3.1a8.4 8.4 0 0 1 9 8.4z"/></svg><span class="n" hidden></span></button>';
    var panel = shadow.querySelector('.p'), button = shadow.querySelector('.b'), badge = shadow.querySelector('.n'), frame = null;
    [panel, button].forEach(function (x) { x.style.setProperty('--bg', info.bg); x.style.setProperty('--on', info.on); });
    panel.setAttribute('aria-label', words.open); button.setAttribute('aria-label', words.open);

    function tell(what) { if (frame && frame.contentWindow) frame.contentWindow.postMessage({ everwake: what }, base); }
    // loaded only when somebody shows interest: the site stays as fast as it was
    function load() {
      if (frame) return;
      frame = document.createElement('iframe');
      frame.src = base + '/chat/' + encodeURIComponent(token) + '?in=site&lang=' + (ar ? 'ar' : 'en');
      frame.title = words.open; frame.allow = 'microphone'; panel.appendChild(frame);
    }
    function set(open) {
      if (open) load();
      panel.classList.toggle('on', open); button.setAttribute('aria-expanded', String(open)); button.setAttribute('aria-label', open ? words.close : words.open);
      if (open) { badge.hidden = true; tell('open'); } else { tell('closed'); button.focus({ preventScroll: true }); }
    }
    button.addEventListener('click', function () { set(!panel.classList.contains('on')); });
    button.addEventListener('pointerenter', load, { once: true });
    addEventListener('keydown', function (e) { if (e.key === 'Escape' && panel.classList.contains('on')) set(false); });
    addEventListener('message', function (e) {
      if (!frame || e.source !== frame.contentWindow || e.origin !== base || !e.data) return;
      if (e.data.everwake === 'ready') tell(panel.classList.contains('on') ? 'open' : 'closed');
      if (e.data.everwake === 'close') set(false);
      if (e.data.everwake === 'unread' && !panel.classList.contains('on')) { badge.textContent = String(Math.min(99, e.data.n)); badge.hidden = false; button.setAttribute('aria-label', words.open + ', ' + e.data.n + ' ' + words.fresh); }
    });
    document.body.appendChild(host);
  }

  fetch(base + '/api/chat?c=' + encodeURIComponent(token)).then(function (r) { return r.ok ? r.json() : null; }).then(function (info) {
    if (!info) return;
    if (document.body) build(info); else addEventListener('DOMContentLoaded', function () { build(info); });
  }).catch(function () { /* the site goes on without it */ });
})();
