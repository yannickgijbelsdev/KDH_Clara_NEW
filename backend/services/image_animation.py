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
LOOKS = ("clean", "flip")  # flip = split-flap cards, like a station clock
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
            "look": c.get("look") if c.get("look") in LOOKS else "clean",
            "show_labels": c.get("show_labels", True) is not False,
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
.scene-wrap{position:absolute;inset:0}
/* Flip clock: every digit a split-flap card, groups split by a colon */
.flip .box{gap:1.8cqh}
.flip .units{gap:1.2cqw;align-items:flex-start}
.flip .u{min-width:0}
.grp{display:flex;gap:.7cqw}
.sep{font-size:clamp(16px,7cqw,60px);font-weight:800;line-height:1.35;align-self:flex-start;padding:0 .2cqw;opacity:.9}
.fd{--h:clamp(26px,11cqw,96px);position:relative;width:calc(var(--h)*.68);height:var(--h);border-radius:calc(var(--h)*.12);
  perspective:calc(var(--h)*5);font-size:calc(var(--h)*.78);font-weight:800;font-variant-numeric:tabular-nums;line-height:var(--h);
  text-align:center;color:var(--fg);background:var(--card);box-shadow:inset 0 0 0 max(2px,.22cqw) var(--edge),0 .6cqh 1.4cqh rgba(0,0,0,.25)}
.fd>span{position:absolute;left:0;right:0;height:50%;overflow:hidden;backface-visibility:hidden;-webkit-backface-visibility:hidden}
.fd .up,.fd .fu{top:0;border-radius:calc(var(--h)*.12) calc(var(--h)*.12) 0 0}
.fd .dn,.fd .fb{bottom:0;border-radius:0 0 calc(var(--h)*.12) calc(var(--h)*.12)}
.fd .dn>i,.fd .fb>i{display:block;margin-top:calc(var(--h)*-.5)}
.fd i{font-style:normal}
.fd .fu,.fd .fb{background:var(--card);box-shadow:inset 0 0 0 max(2px,.22cqw) var(--edge)}
.fd .fu{transform-origin:50% 100%;z-index:2}
.fd .fb{transform-origin:50% 0;transform:rotateX(90deg);z-index:2}
.fd.go .fu{animation:fu .3s ease-in forwards}
.fd.go .fb{animation:fb .3s .3s ease-out forwards}
@keyframes fu{to{transform:rotateX(-90deg)}}
@keyframes fb{to{transform:rotateX(0)}}
.fd::after{content:"";position:absolute;left:0;right:0;top:50%;height:max(1px,.18cqw);background:var(--edge);opacity:.55;z-index:3}
.flip.glass,.flip.dark{--card:#111827;--fg:#fff;--edge:#f8fafc}
.flip.light{--card:#fff;--fg:#0f172a;--edge:#0f172a}
.flip.brand{--card:var(--accent);--fg:#fff;--edge:#fff}
.flip .box{background:none!important;border:0!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;padding:0}
.flip .label,.flip .t,.flip .sep,.flip .ended{color:#fff;text-shadow:0 1px 6px rgba(0,0,0,.45)}
.flip.light .label,.flip.light .t,.flip.light .sep,.flip.light .ended{color:#0f172a;text-shadow:0 1px 6px rgba(255,255,255,.6)}
.nolabels .t{display:none}"""

_COUNTDOWN_JS = """(function(){var r=document.getElementById('cd');if(!r)return;
var to=Date.parse(r.dataset.target),days=r.dataset.days==='1',ended=r.dataset.ended||'';
var u=r.querySelector('.units'),done=r.querySelector('.ended');var last={};
function pad(n){return n<10?'0'+n:''+n}
function set(k,v){var el=r.querySelector('[data-k="'+k+'"]');if(!el)return;if(last[k]!==v){el.textContent=v;
el.classList.remove('tick');void el.offsetWidth;el.classList.add('tick');last[k]=v}}
var flip=r.classList.contains('flip');
function card(el,v){var o=el.dataset.v;if(o===v)return;el.dataset.v=v;
if(o===undefined){el.innerHTML='<span class="up"><i>'+v+'</i></span><span class="dn"><i>'+v+'</i></span>';return}
el.classList.remove('go');el.innerHTML='<span class="up"><i>'+v+'</i></span><span class="dn"><i>'+o+'</i></span>'+
'<span class="fu"><i>'+o+'</i></span><span class="fb"><i>'+v+'</i></span>';void el.offsetWidth;el.classList.add('go');
setTimeout(function(){if(el.dataset.v===v){el.classList.remove('go');el.innerHTML='<span class="up"><i>'+v+'</i></span><span class="dn"><i>'+v+'</i></span>'}},650)}
function setFlip(k,v){var g=r.querySelector('[data-g="'+k+'"]');if(!g)return;var cs=g.querySelectorAll('.fd');
while(cs.length<v.length){var c=document.createElement('span');c.className='fd';g.appendChild(c);cs=g.querySelectorAll('.fd')}
while(cs.length>v.length){g.removeChild(cs[0]);cs=g.querySelectorAll('.fd')}
for(var i=0;i<v.length;i++)card(cs[i],v.charAt(i))}
function step(){var s=Math.max(0,Math.floor((to-Date.now())/1000));
if(s<=0){if(u)u.style.display='none';if(done){done.textContent=ended||'00:00:00';done.style.display='block'}return}
var d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60),x=s%60;
if(!days){h+=d*24;d=0}var du=r.querySelector('[data-u="d"]');if(du)du.style.display=(days&&d>0)?'':'none';
var dsep=r.querySelector('[data-sep="d"]');if(dsep)dsep.style.display=(days&&d>0)?'':'none';
if(flip){setFlip('d',pad(d));setFlip('h',pad(h));setFlip('m',pad(m));setFlip('s',pad(x))}
else{set('d',''+d);set('h',pad(h));set('m',pad(m));set('s',pad(x))}setTimeout(step,1000-Date.now()%1000)}
step()})();"""


# Phones refuse to autoplay a <video> in battery saver / iOS Low Power Mode, and
# Safari then draws a play button on it that CSS can't remove. Animated pictures
# do keep moving there, so a refused video is swapped for its WebP copy
# (services/video_preview.py), or for the plain photo while there is none.
_VIDEO_JS = """(function(){var v=document.querySelector('video.photo');if(!v)return;
function swap(){if(!v)return;var src=v.dataset.still||v.getAttribute('poster');
if(src){var i=new Image();i.className='photo';i.alt='';i.src=src;v.parentNode.insertBefore(i,v)}
v.parentNode.removeChild(v);v=null}
v.muted=true;v.addEventListener('error',swap);
var p=v.play();if(p&&p.catch)p.catch(function(e){if(e&&e.name!=='AbortError')swap()})})();"""


def render(anim: Optional[dict], image_url: Optional[str], *, video_url: Optional[str] = None,
           video_still_url: Optional[str] = None, nonce: Optional[str] = None, labels: Optional[dict] = None) -> tuple:
    """(html page, nonce). The page fills its frame; give it a 16:9 box.
    With a video (featured MP4) it loops, silent, in place of the photo;
    ``video_still_url`` is its animated picture for phones that won't autoplay."""
    nonce = nonce or secrets.token_urlsafe(12)
    labels = {"d": "dagen", "h": "uur", "m": "min", "s": "sec", **(labels or {})}
    esc = html_lib.escape
    if video_url:
        poster = f' poster="{esc(image_url, quote=True)}"' if image_url else ""
        still = f' data-still="{esc(video_still_url, quote=True)}"' if video_still_url else ""
        photo = (f'<video class="photo" src="{esc(video_url, quote=True)}"{poster}{still} autoplay muted loop playsinline '
                 f'disablepictureinpicture></video>')
    else:
        photo = f'<img class="photo" src="{esc(image_url, quote=True)}" alt="">' if image_url else ""
    body, css, script = photo, "", ""
    if anim and anim.get("kind") == "countdown":
        c = anim["countdown"]
        if c.get("look") == "flip":
            parts = []
            for n, k in enumerate(("d", "h", "m", "s")):
                if n:
                    parts.append(f'<span class="sep" data-sep="{"d" if k == "h" else ""}">:</span>')
                parts.append(f'<div class="u" data-u="{k}"><div class="grp" data-g="{k}"></div>'
                             f'<span class="t">{esc(labels[k])}</span></div>')
            units = "".join(parts)
        else:
            units = "".join(
                f'<div class="u" data-u="{k}"><span class="n" data-k="{k}">00</span><span class="t">{esc(labels[k])}</span></div>'
                for k in ("d", "h", "m", "s")
            )
        label = f'<div class="label">{esc(c.get("label") or "")}</div>' if c.get("label") else ""
        body += (
            f'<div id="cd" class="cd {c["position"]} {c["theme"]} {"flip" if c.get("look") == "flip" else ""} '
            f'{"" if c.get("show_labels", True) else "nolabels"}" style="--accent:{c["accent"]}" '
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
    if video_url:
        script += f'<script nonce="{nonce}">{_VIDEO_JS}</script>'
    page = (
        '<!doctype html><html><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"<style>{_BASE_CSS}</style><style>{css}</style></head>"
        f'<body><div class="stage">{body}</div>{script}</body></html>'
    )
    return page, nonce


def csp(nonce: str) -> str:
    return (
        "default-src 'none'; img-src https: data:; media-src https:; style-src 'unsafe-inline'; font-src https: data:; "
        f"script-src 'nonce-{nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors *"
    )


def public_summary(item: dict, base: str) -> Optional[dict]:
    """What the API tells websites about an article's animated image."""
    anim = item.get("image_animation")
    video = item.get("featured_video") or {}
    if not anim or anim.get("kind") not in KINDS:
        anim = None
    if not anim and not video.get("url"):
        return None
    out = {"kind": anim["kind"] if anim else "video",
           "embed_url": f"{base}/api/news/articles/{item.get('slug') or item['id']}/image",
           "aspect_ratio": "16:9"}
    if video.get("url"):
        out["video_url"] = video["url"]
        out["video_type"] = video.get("mime_type") or "video/mp4"
    if anim and anim["kind"] == "countdown":
        c = anim["countdown"]
        out["countdown"] = {k: c.get(k) for k in ("target", "label", "ended_text")}
    return out


def dumps(anim: dict) -> str:
    return json.dumps(anim, ensure_ascii=False)
