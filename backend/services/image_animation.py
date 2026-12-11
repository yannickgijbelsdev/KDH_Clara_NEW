"""Animated featured images: a countdown over the photo, or a small HTML/CSS scene.

An article keeps one ``image_animation``. Its look is drawn by one renderer,
used for the preview in Clara and for the public embed page that websites
show in place of the plain photo. (An animated GIF / WebP / APNG needs none of
this: it is uploaded as the featured image itself.)

Safety: what people type is cleaned. The HTML loses scripts and handlers, the
CSS can't close its <style> tag or load things, and the page is served with a
CSP that only runs Clara's own countdown script.
"""
import html as html_lib
import json
import re
import secrets
from datetime import datetime
from typing import Optional

KINDS = ("countdown", "html")
POSITIONS = ("top", "center", "bottom")
THEMES = ("glass", "dark", "light", "brand")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_HTML = 20000
MAX_CSS = 20000

STARTER_HTML = """<div class="scene">
  <div class="badge">LIVE</div>
  <h1>Social Club</h1>
  <p>Elke vrijdag 18:00 op GRK</p>
</div>"""

STARTER_CSS = """.scene { position:absolute; inset:0; display:flex; flex-direction:column;
  align-items:center; justify-content:center; color:#fff; text-align:center;
  background: linear-gradient(120deg,#1e1b4b,#7380b6,#0ea5e9); background-size:300% 300%;
  animation: flow 8s ease infinite; font-family: system-ui, sans-serif; }
.scene h1 { font-size: 9cqw; margin: .2em 0 0; letter-spacing:-.02em; }
.scene p { font-size: 3cqw; opacity:.85; margin:.3em 0 0; }
.badge { font-size: 2.2cqw; font-weight:700; padding:.3em .8em; border-radius:999px;
  background:#ef4444; animation: pulse 1.4s ease-in-out infinite; }
@keyframes flow { 50% { background-position: 100% 50%; } }
@keyframes pulse { 50% { transform: scale(1.08); opacity:.8; } }"""


class AnimationError(ValueError):
    pass


def _text(v, n):
    return " ".join(str(v or "").split())[:n]


def clean_css(css: str) -> str:
    css = (css or "")[:MAX_CSS]
    css = css.replace("<", "")  # can't close the <style> tag
    css = re.sub(r"@import[^;]*;?", "", css, flags=re.I)
    css = re.sub(r"expression\s*\(|javascript:|behavior\s*:|-moz-binding", "", css, flags=re.I)
    return css


def clean_scene_html(markup: str) -> str:
    from services.html_clean import clean_html
    return clean_html((markup or "")[:MAX_HTML]) or ""


def validate(data: dict) -> dict:
    """The stored form of an animation, or AnimationError."""
    kind = (data or {}).get("kind")
    if kind not in KINDS:
        raise AnimationError("kind must be countdown or html")
    if kind == "countdown":
        c = data.get("countdown") or {}
        target = str(c.get("target") or "").strip()
        try:
            dt = datetime.fromisoformat(target.replace("Z", "+00:00"))
        except ValueError:
            raise AnimationError("Choose the date and time the countdown runs to.")
        if dt.tzinfo is None:
            raise AnimationError("The countdown time needs a time zone.")
        accent = str(c.get("accent") or "#7380b6")
        return {"kind": "countdown", "countdown": {
            "target": dt.isoformat(),
            "label": _text(c.get("label"), 80),
            "ended_text": _text(c.get("ended_text"), 80),
            "position": c.get("position") if c.get("position") in POSITIONS else "bottom",
            "theme": c.get("theme") if c.get("theme") in THEMES else "glass",
            "accent": accent if HEX.match(accent) else "#7380b6",
            "show_days": c.get("show_days", True) is not False,
        }}
    h = data.get("html") or {}
    markup = str(h.get("html") or "")
    if len(markup) > MAX_HTML or len(str(h.get("css") or "")) > MAX_CSS:
        raise AnimationError("Keep the HTML and the CSS under 20,000 characters each.")
    cleaned = clean_scene_html(markup)
    if not cleaned.strip():
        raise AnimationError("Add some HTML for the scene.")
    return {"kind": "html", "html": {
        "html": cleaned,
        "css": clean_css(h.get("css") or ""),
        "show_photo": h.get("show_photo", True) is not False,
    }}


_BASE_CSS = """*{box-sizing:border-box}html,body{margin:0;height:100%;background:transparent;overflow:hidden}
.stage{position:relative;width:100%;height:100%;container-type:size;overflow:hidden;background:#0f172a}
.photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.cd{position:absolute;left:0;right:0;display:flex;justify-content:center;padding:4cqh 4cqw;
  font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
.cd.top{top:0}.cd.center{top:50%;transform:translateY(-50%)}.cd.bottom{bottom:0}
.box{display:flex;flex-direction:column;align-items:center;gap:1.4cqh;padding:2.6cqh 3.4cqw;border-radius:2.6cqw}
.glass .box{background:rgba(15,23,42,.45);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
  color:#fff;border:1px solid rgba(255,255,255,.18)}
.dark .box{background:rgba(2,6,23,.85);color:#fff}
.light .box{background:rgba(255,255,255,.92);color:#0f172a}
.brand .box{background:var(--accent);color:#fff}
.label{font-size:clamp(10px,3.2cqw,26px);font-weight:600;letter-spacing:.02em;text-align:center}
.units{display:flex;gap:2.8cqw}
.u{display:flex;flex-direction:column;align-items:center;min-width:10cqw}
.n{font-size:clamp(16px,7.5cqw,64px);font-weight:800;line-height:1;font-variant-numeric:tabular-nums}
.glass .n,.dark .n{color:#fff}
.t{font-size:clamp(8px,1.8cqw,13px);text-transform:uppercase;letter-spacing:.12em;opacity:.75;margin-top:.6cqh}
.n.tick{animation:tick .45s ease}
@keyframes tick{0%{transform:translateY(-18%);opacity:.3}100%{transform:none;opacity:1}}
.ended{font-size:clamp(14px,5cqw,44px);font-weight:800;animation:pop 1.2s ease-in-out infinite}
@keyframes pop{50%{transform:scale(1.06)}}
.scene-wrap{position:absolute;inset:0}"""

_COUNTDOWN_JS = """(function(){var r=document.getElementById('cd');if(!r)return;
var to=Date.parse(r.dataset.target),days=r.dataset.days==='1',ended=r.dataset.ended||'';
var u=r.querySelector('.units'),done=r.querySelector('.ended');var last={};
function pad(n){return n<10?'0'+n:''+n}
function set(k,v){var el=r.querySelector('[data-k="'+k+'"]');if(!el)return;if(last[k]!==v){el.textContent=v;
el.classList.remove('tick');void el.offsetWidth;el.classList.add('tick');last[k]=v}}
function step(){var s=Math.max(0,Math.floor((to-Date.now())/1000));
if(s<=0){if(u)u.style.display='none';if(done){done.textContent=ended||'00:00:00';done.style.display='block'}return}
var d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60),x=s%60;
if(!days){h+=d*24;d=0}var du=r.querySelector('[data-u="d"]');if(du)du.style.display=(days&&d>0)?'':'none';
set('d',''+d);set('h',pad(h));set('m',pad(m));set('s',pad(x));setTimeout(step,1000-Date.now()%1000)}
step()})();"""


def render(anim: Optional[dict], image_url: Optional[str], *, nonce: Optional[str] = None,
           labels: Optional[dict] = None) -> tuple:
    """(html page, nonce). The page fills its frame; give it a 16:9 box."""
    nonce = nonce or secrets.token_urlsafe(12)
    labels = {"d": "dagen", "h": "uur", "m": "min", "s": "sec", **(labels or {})}
    esc = html_lib.escape
    photo = f'<img class="photo" src="{esc(image_url, quote=True)}" alt="">' if image_url else ""
    body, css, script = photo, "", ""
    if anim and anim.get("kind") == "countdown":
        c = anim["countdown"]
        units = "".join(
            f'<div class="u" data-u="{k}"><span class="n" data-k="{k}">00</span><span class="t">{esc(labels[k])}</span></div>'
            for k in ("d", "h", "m", "s")
        )
        label = f'<div class="label">{esc(c.get("label") or "")}</div>' if c.get("label") else ""
        body += (
            f'<div id="cd" class="cd {c["position"]} {c["theme"]}" style="--accent:{c["accent"]}" '
            f'data-target="{esc(c["target"], quote=True)}" data-days="{1 if c.get("show_days", True) else 0}" '
            f'data-ended="{esc(c.get("ended_text") or "", quote=True)}">'
            f'<div class="box">{label}<div class="units">{units}</div>'
            f'<div class="ended" style="display:none"></div></div></div>'
        )
        script = f'<script nonce="{nonce}">{_COUNTDOWN_JS}</script>'
    elif anim and anim.get("kind") == "html":
        h = anim["html"]
        if not h.get("show_photo", True):
            body = ""
        body += f'<div class="scene-wrap">{h["html"]}</div>'
        css = h.get("css") or ""
    page = (
        '<!doctype html><html><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"<style>{_BASE_CSS}</style><style>{css}</style></head>"
        f'<body><div class="stage">{body}</div>{script}</body></html>'
    )
    return page, nonce


def csp(nonce: str) -> str:
    return (
        "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; "
        f"script-src 'nonce-{nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors *"
    )


def public_summary(item: dict, base: str) -> Optional[dict]:
    """What the API tells websites about an article's animated image."""
    anim = item.get("image_animation")
    if not anim or anim.get("kind") not in KINDS:
        return None
    out = {"kind": anim["kind"], "embed_url": f"{base}/api/news/articles/{item.get('slug') or item['id']}/image",
           "aspect_ratio": "16:9"}
    if anim["kind"] == "countdown":
        c = anim["countdown"]
        out["countdown"] = {k: c.get(k) for k in ("target", "label", "ended_text")}
    return out


def dumps(anim: dict) -> str:
    return json.dumps(anim, ensure_ascii=False)
