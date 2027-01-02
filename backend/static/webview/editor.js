/* Clara Webview editor, loaded on the customer's website only for somebody who
   opened it from Clara. Click something, change it, publish. Every change is
   saved as a draft in Clara; visitors see it after Publish. */
(function () {
'use strict';
var site = window.__claraWebview;
if (!site || site.editor) return;
site.editor = true;

var API = site.clara + '/api/public/webview/edit/';
var token = site.token;
var live = {}, drafts = {}, canUpload = false;
var mode = 'edit';
var chosen = null;     // {el, key, kind}
var saving = 0, timers = {}, problem = '';
var inClara = window.parent !== window;

// ── Talking to Clara ────────────────────────────────────────────────────
function answer(r) {
  return r.json().catch(function () { return {}; }).then(function (data) {
    if (r.ok) return data;
    var e = new Error(typeof data.detail === 'string' ? data.detail : 'Clara could not save this. Try again.');
    e.status = r.status;
    throw e;
  });
}
function call(action, body, last) {
  // Plain text on purpose: no preflight request, no cookies
  return fetch(API + action, { method: 'POST', credentials: 'omit', keepalive: !!last, body: JSON.stringify(Object.assign({ token: token }, body)) })
    .then(answer, function () { throw new Error('No connection with Clara. Your last change is not saved yet.'); });
}
function tell(event) { if (inClara) window.parent.postMessage({ clara: 'webview', key: site.key, event: event, path: location.pathname }, site.clara); }
function remember(t) {
  token = t;
  try { t ? sessionStorage.setItem('clara-webview', t) : sessionStorage.removeItem('clara-webview'); } catch (e) { /* this page only */ }
}

// ── What the page shows: published values with the drafts on top ─────────
function current(key) { return key in drafts ? drafts[key] : live[key]; }
function draw() {
  var all = Object.assign({}, live);
  Object.keys(drafts).forEach(function (k) { if (drafts[k]) all[k] = drafts[k]; else delete all[k]; });
  site.set(all);
}
function nameOf(el) {
  var key = el.getAttribute('data-clara');
  var name = el.getAttribute('data-clara-label') || key.replace(/[._:\-]+/g, ' ').trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}
function change(key, kind, part) {
  var value = part === null ? null : Object.assign({}, (current(key) || {}).type === kind ? current(key) : {}, part, { type: kind });
  if (value && !value.hidden) delete value.hidden;
  if (value && Object.keys(value).length === 1) value = null;
  drafts[key] = value;
  draw();
  bar();
  clearTimeout((timers[key] || {}).timer);
  timers[key] = { kind: kind, timer: setTimeout(function () { save(key); }, 600) };
}
function save(key, last) {
  var job = timers[key];
  if (!job) return Promise.resolve();
  clearTimeout(job.timer);
  delete timers[key];
  var value = drafts[key] ? Object.assign({}, drafts[key]) : null;
  if (value) delete value.type;
  saving++; bar();
  return call('save', { key: key, type: job.kind, value: value }, last).then(function (r) {
    problem = '';
    if (!timers[key]) { // nothing newer: does it still differ from what is published?
      var was = live[key] ? Object.assign({}, live[key]) : null;
      if (was) delete was.type;
      if (JSON.stringify(sorted(r.value)) === JSON.stringify(sorted(was))) delete drafts[key];
      else drafts[key] = r.value && Object.assign({}, r.value, { type: job.kind }); // as Clara cleaned it
    }
    tell('draft');
  }).catch(function (e) {
    failed(e);
    if (!timers[key]) timers[key] = { kind: job.kind, timer: 0 }; // tried again with the next change or Publish
    throw e;
  }).finally(function () { saving--; bar(); });
}
function sorted(v) { if (!v) return null; var o = {}; Object.keys(v).sort().forEach(function (k) { o[k] = v[k]; }); return o; }
function saveAll(last) { return Promise.all(Object.keys(timers).map(function (k) { return save(k, last); })); }
function failed(e) {
  problem = e.message;
  if (e.status === 401) { remember(null); ended = true; tell('ended'); }
  bar();
}
var ended = false;

// ── The editor's own screen, apart from the styles of the website ────────
var host = document.createElement('div');
host.setAttribute('data-clara-editor', '');
host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
var root = host.attachShadow({ mode: 'open' });
var CSS = [
  ':host{color-scheme:light}',
  '*{box-sizing:border-box;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;margin:0}',
  '.frame{position:fixed;border:2px solid #7380b6;border-radius:6px;pointer-events:none;display:none}',
  '.frame.hover{border-style:dashed}',
  '.frame b{position:absolute;left:-2px;bottom:100%;background:#7380b6;color:#fff;font-size:11px;line-height:1;font-weight:600;padding:4px 7px;border-radius:5px 5px 0 0;white-space:nowrap}',
  '.frame.in b{bottom:auto;top:-2px;border-radius:5px 0 5px 0}',
  '.bar,.panel{pointer-events:auto;position:fixed;background:#fff;color:#18181b;box-shadow:0 10px 40px rgba(24,24,27,.22),0 0 0 1px rgba(24,24,27,.07)}',
  '.bar{left:50%;bottom:16px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;border-radius:999px;padding:6px;max-width:calc(100vw - 20px)}',
  '.bar p{font-size:13px;padding:0 8px;color:#52525b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
  '.bar p.bad{color:#b91c1c;white-space:normal}',
  'button{font-size:13px;font-weight:500;border:0;border-radius:999px;height:36px;padding:0 14px;background:#f4f4f5;color:#27272a;cursor:pointer;white-space:nowrap;flex:none}',
  'button:hover{background:#e4e4e7}button:disabled{opacity:.45;cursor:default}',
  'button.main{background:#7380b6;color:#fff}button.main:hover{background:#5f6ca3}',
  'button.on{background:#18181b;color:#fff}',
  'button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #7380b6;outline-offset:1px}',
  '.switch{display:flex;background:#f4f4f5;border-radius:999px;flex:none}',
  '.panel{width:340px;max-width:calc(100vw - 20px);max-height:calc(100vh - 90px);overflow:auto;border-radius:16px;padding:14px;display:none}',
  '.panel header{display:flex;align-items:center;gap:8px;margin-bottom:10px}',
  '.panel h2{font-size:14px;font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.panel header button{width:32px;height:32px;padding:0;font-size:18px;line-height:1}',
  'label{display:block;font-size:12px;color:#52525b;margin:10px 0 4px}',
  'input[type=text],textarea{width:100%;border:1px solid #d4d4d8;border-radius:10px;padding:9px 11px;font-size:16px;color:#18181b;background:#fff;line-height:1.4}',
  'textarea{resize:vertical;min-height:80px}',
  '.row{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}',
  '.tools button{min-width:36px;padding:0 11px}',
  '.note{font-size:12px;color:#71717a;margin-top:10px;line-height:1.45}',
  '@media(max-width:560px){.panel{left:10px!important;right:10px;top:auto!important;width:auto;max-height:55vh}.bar{flex-wrap:wrap;justify-content:center;border-radius:22px;width:max-content}.bar p{order:-1;flex-basis:100%;text-align:center;padding:4px 8px 0}.panel{bottom:96px}}'
].join('\n');
try { var sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); root.adoptedStyleSheets = [sheet]; }
catch (e) { var st = document.createElement('style'); st.textContent = CSS; root.appendChild(st); }

function make(tag, props, children) {
  var el = document.createElement(tag);
  Object.keys(props || {}).forEach(function (k) { if (k === 'class') el.className = props[k]; else if (k.slice(0, 5) === 'aria-') el.setAttribute(k, props[k]); else el[k] = props[k]; });
  (children || []).forEach(function (c) { if (c) el.append(c); });
  return el;
}
var hover = make('div', { class: 'frame hover' }, [make('b')]);
var frame = make('div', { class: 'frame' }, [make('b')]);
var panel = make('div', { class: 'panel' });
panel.setAttribute('role', 'dialog');
var tray = make('div', { class: 'bar' });
root.append(hover, frame, panel, tray);

function place(box, el) {
  var r = el && el.isConnected && el.getBoundingClientRect();
  if (!r || (!r.width && !r.height)) { box.style.display = 'none'; return; }
  box.style.cssText = 'display:block;left:' + (r.left - 4) + 'px;top:' + (r.top - 4) + 'px;width:' + (r.width + 8) + 'px;height:' + (r.height + 8) + 'px';
  box.classList.toggle('in', r.top < 26);
  box.firstChild.textContent = nameOf(el) + ((current(el.getAttribute('data-clara')) || {}).hidden ? ' (hidden)' : '');
}
function follow() { place(frame, chosen && chosen.el); place(hover, mode === 'edit' && over !== (chosen && chosen.el) ? over : null); }
var over = null;

// ── The bar at the bottom ───────────────────────────────────────────────
function bar() {
  var count = Object.keys(drafts).length;
  var text = problem || (saving || Object.keys(timers).length ? 'Saving…'
    : count ? count + (count === 1 ? ' change' : ' changes') + ' not published yet' : 'Click something to change it');
  tray.replaceChildren();
  if (!ended) tray.append(make('div', { class: 'switch' }, [
    make('button', { textContent: 'Edit', class: mode === 'edit' ? 'on' : '', 'aria-pressed': mode === 'edit', onclick: function () { setMode('edit'); } }),
    make('button', { textContent: 'Browse', class: mode === 'browse' ? 'on' : '', 'aria-pressed': mode === 'browse', onclick: function () { setMode('browse'); } })]));
  var line = make('p', { textContent: text, class: problem ? 'bad' : '' });
  line.setAttribute('role', 'status');
  tray.append(line);
  if (!ended) tray.append(make('button', { class: 'main', textContent: 'Publish', disabled: !count || busy, onclick: publish }));
  if (!inClara) tray.append(make('button', { textContent: 'Close', onclick: stop }));
}
var busy = false;
function publish() {
  busy = true; close(); bar();
  saveAll().then(function () { return call('publish', {}); }).then(function (state) {
    live = state.live; drafts = state.drafts; problem = ''; draw(); tell('published');
  }).catch(failed).finally(function () { busy = false; bar(); });
}
function stop() {
  saveAll().catch(function () {}).then(function () { remember(null); location.reload(); });
}
function setMode(m) { mode = m; over = null; close(); bar(); follow(); }

// ── Choosing something on the page ──────────────────────────────────────
function inEditor(e) { return e.composedPath().indexOf(host) >= 0; }
function at(x, y) { // also finds a photo that lies under a layer of the website
  var all = document.elementsFromPoint(x, y), blocks = null;
  for (var i = 0; i < all.length; i++) {
    var el = all[i].closest('[data-clara]');
    if (!el) continue;
    if (site.original(el).kind !== 'block') return el;
    blocks = blocks || el;
  }
  return blocks;
}
function typing(e) { return chosen && chosen.kind === 'rich' && chosen.el.contains(e.target); }

document.addEventListener('mousemove', function (e) {
  if (mode !== 'edit') return;
  over = inEditor(e) ? null : at(e.clientX, e.clientY);
  follow();
}, true);
['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'touchstart', 'touchend'].forEach(function (name) {
  window.addEventListener(name, function (e) {
    // A slider or menu of the website should not react to choosing a text
    if (mode === 'edit' && !inEditor(e) && !typing(e) && e.target.closest && e.target.closest('[data-clara]')) e.stopPropagation();
  }, { capture: true, passive: true });
});
window.addEventListener('click', function (e) {
  if (mode !== 'edit' || inEditor(e)) return;
  if (typing(e)) { if (e.target.closest('a')) e.preventDefault(); return; }
  var el = e.clientX || e.clientY ? at(e.clientX, e.clientY) : e.target.closest && e.target.closest('[data-clara]');
  if (el) { e.preventDefault(); e.stopImmediatePropagation(); choose(el); return; }
  close();
  var link = e.target.closest && e.target.closest('a[href]');
  if (link && (link.origin !== location.origin || link.target === '_blank')) e.preventDefault();
}, true);
window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && chosen) { close(); e.stopPropagation(); } }, true);
window.addEventListener('scroll', follow, { capture: true, passive: true });
window.addEventListener('resize', function () { follow(); position(); });
window.addEventListener('pagehide', function () { saveAll(true).catch(function () {}); });

function close() {
  if (!chosen) return;
  if (chosen.kind === 'rich') { chosen.el.removeAttribute('contenteditable'); chosen.el.style.outline = chosen.outline || ''; chosen.el.removeEventListener('input', typed); chosen.el.removeEventListener('paste', pasted); }
  save(chosen.key).catch(function () {});
  chosen = null;
  panel.style.display = 'none';
  follow();
}
function position() {
  if (!chosen || !chosen.el.isConnected) return;
  var r = chosen.el.getBoundingClientRect(), w = panel.offsetWidth, h = panel.offsetHeight;
  var top = r.bottom + 12;
  if (top + h > innerHeight - 70) top = r.top - h - 12;
  if (top < 10) top = Math.max(10, innerHeight - h - 74);
  var left = Math.min(Math.max(10, r.left), innerWidth - w - 10);
  if (top < r.bottom && top + h > r.top && r.right + w + 20 < innerWidth) left = r.right + 12; // no room above or below
  panel.style.left = left + 'px'; panel.style.top = top + 'px';
}

function field(label, value, big, oninput) {
  var box = make(big ? 'textarea' : 'input', { value: value || '', oninput: function () { oninput(box.value); follow(); position(); }, id: 'f' + label.replace(/\W/g, '') });
  if (!big) box.type = 'text';
  return [make('label', { textContent: label, htmlFor: box.id }), box];
}

function choose(el) {
  close();
  var key = el.getAttribute('data-clara'), had = site.original(el), kind = had.kind;
  chosen = { el: el, key: key, kind: kind };
  over = null;
  build(true);
}

function build(focus) {
  var el = chosen.el, key = chosen.key, kind = chosen.kind, had = site.original(el);
  var value = (current(key) || {}).type === kind ? current(key) : {};
  var hidden = !!(current(key) || {}).hidden;
  var use = function (part) { change(key, kind, part); };
  panel.replaceChildren(make('header', {}, [make('h2', { textContent: nameOf(el) }), make('button', { textContent: '×', title: 'Close', 'aria-label': 'Close', onclick: close })]));
  panel.setAttribute('aria-label', nameOf(el));
  var add = function () { panel.append.apply(panel, arguments); };

  if (kind === 'text') add.apply(null, field('Text', value.text !== undefined ? value.text : had.text, true, function (v) { use({ text: v }); }));
  if (kind === 'link') {
    if (had.text !== undefined) add.apply(null, field('Text', value.text !== undefined ? value.text : had.text, false, function (v) { use({ text: v }); }));
    add.apply(null, field('Goes to', value.href !== undefined ? value.href : had.href, false, function (v) { use({ href: address(v) }); }));
  }
  if (kind === 'image' || kind === 'background') {
    var file = make('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', hidden: true });
    var pick = make('button', { class: 'main', textContent: 'Choose another photo', disabled: !canUpload, onclick: function () { file.click(); } });
    var note = make('p', { class: 'note', textContent: canUpload ? 'JPG, PNG, WebP or GIF, at most 20 MB.' : 'Clara can\'t store pictures at the moment.' });
    file.onchange = function () {
      if (!file.files[0]) return;
      pick.disabled = true; note.textContent = 'Uploading…';
      var form = new FormData();
      form.append('token', token); form.append('file', file.files[0]);
      fetch(API + 'picture', { method: 'POST', credentials: 'omit', body: form }).then(answer).then(function (r) {
        use({ src: r.url }); note.textContent = 'The photo is in place.';
      }).catch(function (e) { note.textContent = e.status ? e.message : 'The photo could not be uploaded. Try again.'; })
        .finally(function () { pick.disabled = false; file.value = ''; });
    };
    add(pick, file, note);
    if (kind === 'image') add.apply(null, field('Description, for people who can\'t see the photo', value.alt !== undefined ? value.alt : had.alt, false, function (v) { use({ alt: v }); }));
  }
  if (kind === 'rich') {
    el.setAttribute('contenteditable', 'true');
    chosen.outline = el.style.outline; el.style.outline = 'none'; // our own frame shows what is chosen
    el.addEventListener('input', typed);
    el.addEventListener('paste', pasted);
    var run = function (name, arg) { return function () { el.focus(); document.execCommand('styleWithCSS', false, false); document.execCommand(name, false, arg); typed(); }; };
    var tool = function (text, title, fn) { return make('button', { textContent: text, title: title, 'aria-label': title, onmousedown: function (e) { e.preventDefault(); }, onclick: fn }); };
    var url = make('input', { type: 'text', placeholder: 'https://', hidden: true, 'aria-label': 'Address of the link' });
    var range = null;
    url.onkeydown = function (e) {
      if (e.key !== 'Enter' || !range) return;
      e.preventDefault();
      el.focus();
      var s = getSelection(); s.removeAllRanges(); s.addRange(range);
      document.execCommand(url.value.trim() ? 'createLink' : 'unlink', false, address(url.value));
      url.hidden = true; typed();
    };
    add(make('p', { class: 'note', textContent: 'Type in the text on the page itself.' }),
      make('div', { class: 'row tools' }, [
        tool('B', 'Bold', run('bold')), tool('I', 'Italic', run('italic')), tool('U', 'Underline', run('underline')),
        /^(DIV|SECTION|ARTICLE|MAIN|TD|LI)$/.test(el.tagName) && tool('• List', 'List', run('insertUnorderedList')),
        tool('Link', 'Link', function () {
          var s = getSelection();
          range = s.rangeCount && el.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null;
          url.hidden = false; url.placeholder = range && !range.collapsed ? 'https://… and press Enter' : 'Select some words first';
          if (range && !range.collapsed) url.focus();
        })]), url);
    url.style.marginTop = '8px';
  }
  if (kind === 'block') add(make('p', { class: 'note', textContent: 'This is a whole part of the page. You can hide it from visitors.' }));
  if (hidden) add(make('p', { class: 'note', textContent: 'Hidden: visitors don\'t see this.' }));

  var around = el.parentElement && el.parentElement.closest('[data-clara]');
  add(make('div', { class: 'row' }, [
    make('button', { textContent: hidden ? 'Show again' : 'Hide', onclick: function () { use({ hidden: !hidden }); build(); } }),
    current(key) && make('button', { textContent: 'Back to original', onclick: function () {
      if (kind === 'rich') el.removeAttribute('contenteditable');
      use(null); build(); } }),
    around && make('button', { textContent: 'Part around it', title: nameOf(around), onclick: function () { choose(around); } }),
    kind === 'link' && el.href && /^https?:/.test(el.href) && el.origin === location.origin && make('button', { textContent: 'Open page', onclick: function () { var to = el.href; saveAll().catch(function () {}).then(function () { location.href = to; }); } })
  ]));
  panel.style.display = 'block';
  follow(); position();
  if (focus && innerWidth > 560) { var first = kind === 'rich' ? el : panel.querySelector('textarea,input[type=text]'); if (first) first.focus({ preventScroll: true }); }
}

function typed() { if (chosen) { change(chosen.key, 'rich', { html: chosen.el.innerHTML }); follow(); } }
function pasted(e) { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData || { getData: function () { return ''; } }).getData('text/plain')); }
function address(v) {
  v = v.trim();
  if (/^[^\s@\/:]+@[^\s@\/]+\.[a-z]{2,}$/i.test(v)) return 'mailto:' + v;
  if (/^(www\.|[a-z0-9\-]+(\.[a-z0-9\-]+)*\.(com|be|nl|eu|org|net|fm|dev|fr|de|info|shop)(\/|$))/i.test(v)) return 'https://' + v;
  return v;
}

// ── Telling Clara what can change on this page ──────────────────────────
var told = '';
function report() {
  var seen = {};
  var list = site.fields().filter(function (el) { var k = el.getAttribute('data-clara'); return /^[\w.:\-]{1,120}$/.test(k) && !seen[k] && (seen[k] = true); }).map(function (el) {
    var had = site.original(el), text = { text: had.text, image: had.src, link: had.text !== undefined ? had.text : had.href }[had.kind];
    if (had.kind === 'rich') { var d = new DOMParser().parseFromString(had.html.replace(/<\/(p|h\d|li|div|blockquote)>|<br\b[^>]*>/gi, '$& '), 'text/html'); text = site.readable(d.body); }
    return { key: el.getAttribute('data-clara'), type: had.kind, label: nameOf(el), page: location.pathname, original: String(text || '').slice(0, 2000) };
  });
  var now = location.pathname + '|' + list.map(function (f) { return f.key; }).join();
  if (now === told || !list.length || ended) return;
  told = now;
  call('fields', { fields: list }).then(function () { tell('fields'); }).catch(function () { told = ''; });
}
var reporting;
site.onapply = function () {
  follow();
  site.fields().forEach(function (el) {
    var h = (current(el.getAttribute('data-clara')) || {}).hidden;
    if (!!h !== !!el.__claraDim) { el.style.opacity = h ? '.35' : ''; el.__claraDim = h; }
  });
  if (!host.isConnected) document.documentElement.appendChild(host); // a website that replaced its whole page
  if (!reporting) reporting = setTimeout(function () { reporting = 0; report(); }, 1000);
};

call('open', site.code ? { code: site.code } : {}).then(function (state) {
  if (state.token) remember(state.token);
  live = state.live; drafts = state.drafts; canUpload = state.can_upload;
  document.documentElement.appendChild(host);
  site.edit(true); draw(); bar(); tell('ready');
}).catch(function (e) {
  if (!site.code && e.status) { remember(null); return tell('ended'); } // an old tab: just the website
  document.documentElement.appendChild(host);
  failed(e); ended = true; bar(); tell('ended');
});
})();
