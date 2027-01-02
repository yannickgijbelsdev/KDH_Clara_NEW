/* Clara Webview, on the customer's website: shows the published texts, photos
   and links in every element with data-clara="key". Keeps doing so when the
   website (React and the like) draws itself again. Without Clara the website
   simply shows its own texts. */
'use strict';
if (window.__claraWebview) return;

var KINDS = ['text', 'rich', 'image', 'background', 'link', 'block'];
var values = CLARA.values;   // key -> {type, text|html|src|alt|href, hidden}
var originals = new WeakMap(); // element -> what the website itself had there
var shown = new WeakMap();     // element -> the html the browser made of our html
var editing = false;

function fields() { return Array.prototype.slice.call(document.querySelectorAll('[data-clara]')); }

function kindOf(el) {
  var asked = el.getAttribute('data-clara-type');
  if (KINDS.indexOf(asked) >= 0) return asked;
  if (el.tagName === 'IMG') return 'image';
  if (el.querySelector('[data-clara]')) return 'block';
  if (el.tagName === 'A') return 'link';
  return el.children.length ? 'rich' : 'text';
}

function readable(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim(); }

function original(el) {
  var had = originals.get(el);
  if (!had) {
    var kind = kindOf(el);
    had = { kind: kind, display: [el.style.getPropertyValue('display'), el.style.getPropertyPriority('display')], space: el.style.whiteSpace };
    if (kind === 'text') had.text = readable(el);
    if (kind === 'rich') had.html = el.innerHTML;
    if (kind === 'image') { had.src = el.getAttribute('src') || ''; had.srcset = el.getAttribute('srcset'); had.alt = el.getAttribute('alt') || ''; }
    if (kind === 'background') had.background = el.style.backgroundImage;
    if (kind === 'link') { had.href = el.getAttribute('href') || ''; if (!el.children.length) had.text = readable(el); }
    originals.set(el, had);
  }
  return had;
}

function setText(el, text) {
  if (el.childNodes.length === 1 && el.firstChild.nodeType === 3) {
    if (el.firstChild.nodeValue !== text) el.firstChild.nodeValue = text; // the same node, so React still knows it
  } else if (el.textContent !== text || el.children.length) el.textContent = text;
  var space = text.indexOf('\n') >= 0 ? 'pre-line' : originals.get(el).space;
  if (el.style.whiteSpace !== space) el.style.whiteSpace = space;
}

function setHtml(el, html) {
  var last = shown.get(el);
  if (last && last.html === html && el.innerHTML === last.made) return;
  el.innerHTML = html;
  shown.set(el, { html: html, made: el.innerHTML });
}

function setAttr(el, name, value) {
  if (value === null || value === undefined) { if (el.hasAttribute(name)) el.removeAttribute(name); }
  else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/* "javascript:" and the like never, whatever the answer says */
function safe(address) { return /^\s*(?!(?:https?|mailto|tel):)[a-z][a-z0-9+.\-]*:/i.test(address) ? '' : address; }

var touched = new WeakSet();

function show(el) {
  var value = values[el.getAttribute('data-clara')];
  if (!value && !touched.has(el)) { if (editing) original(el); return; }
  var had = original(el), kind = had.kind;
  if (value && value.type !== kind) value = value.hidden ? { hidden: true } : null; // the developer changed the kind of field
  value = value || {};
  touched.add(el);
  if (kind === 'text') setText(el, value.text !== undefined ? value.text : had.text);
  if (kind === 'rich' && !(editing && el.isContentEditable)) {
    if (value.html !== undefined) setHtml(el, value.html);
    else if (shown.has(el)) { el.innerHTML = had.html; shown.delete(el); }
  }
  if (kind === 'image') {
    var src = value.src !== undefined ? safe(value.src) : had.src;
    setAttr(el, 'srcset', value.src !== undefined ? null : had.srcset);
    setAttr(el, 'src', src);
    setAttr(el, 'alt', value.alt !== undefined ? value.alt : had.alt);
    if (value.src !== undefined && el.parentElement && el.parentElement.tagName === 'PICTURE') {
      el.parentElement.querySelectorAll('source').forEach(function (s) { s.removeAttribute('srcset'); });
    }
  }
  if (kind === 'background') {
    var wanted = value.src !== undefined ? 'url("' + safe(value.src).replace(/["\\\n]/g, encodeURIComponent) + '")' : had.background;
    if (el.__claraBackground !== wanted || !el.style.backgroundImage !== !wanted) { el.style.backgroundImage = wanted; el.__claraBackground = wanted; }
  }
  if (kind === 'link') {
    setAttr(el, 'href', value.href !== undefined ? safe(value.href) : had.href);
    if (had.text !== undefined) setText(el, value.text !== undefined ? value.text : had.text);
  }
  if (value.hidden && !editing) {
    if (el.style.getPropertyValue('display') !== 'none') el.style.setProperty('display', 'none', 'important');
    el.__claraHidden = true;
  } else if (el.__claraHidden) {
    el.style.setProperty('display', had.display[0], had.display[1]);
    el.__claraHidden = false;
  }
}

var planned = false;
function apply() {
  planned = false;
  fields().forEach(function (el) { try { show(el); } catch (e) { /* one broken field doesn't stop the rest */ } });
  if (api.onapply) api.onapply();
}
function plan() {
  if (planned) return;
  planned = true;
  // Before the next paint; a page in the background gets no frames
  if (document.hidden) setTimeout(apply, 50); else requestAnimationFrame(apply);
}

var api = window.__claraWebview = {
  clara: CLARA.clara, key: CLARA.key, fields: fields, original: original, apply: apply, readable: readable,
  set: function (next) { values = next; apply(); },
  edit: function (on) { editing = on; apply(); }
};

apply();
document.documentElement.classList.remove('clara-wait');
new MutationObserver(plan).observe(document.documentElement, {
  childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['src', 'srcset', 'href', 'data-clara']
});

/* Opened from Clara: a one-time code after the #, or an edit already going on in this tab */
var code = /[#&]clara-edit=([\w\-]+)/.exec(location.hash);
var token = null;
try { token = sessionStorage.getItem('clara-webview'); } catch (e) { /* storage is off */ }
if (code) history.replaceState(history.state, '', location.pathname + location.search);
if (code || token) {
  api.code = code && code[1];
  api.token = token;
  var script = document.createElement('script');
  script.src = CLARA.clara + '/api/public/webview/editor.js';
  document.head.appendChild(script);
}
