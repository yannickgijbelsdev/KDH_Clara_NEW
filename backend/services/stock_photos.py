"""Search and fetch royalty-free photos from public stock libraries.

Every provider returns the same shape so the UI never cares where a photo
comes from. Unsplash, Pexels and Pixabay need a (free) API key; Openverse and
Wikimedia Commons work without one.
"""
import asyncio
import ipaddress
import logging
import os
import re
import socket
from html import unescape
from typing import Optional
from urllib.parse import urlparse

import httpx

logger = logging.getLogger(__name__)

UA = "Clara/1.0 (https://clr.koodh.com; newsroom stock search)"
TIMEOUT = httpx.Timeout(12.0, connect=6.0)
MAX_BYTES = 15 * 1024 * 1024

PROVIDERS = {
    "unsplash": {
        "name": "Unsplash", "site": "https://unsplash.com", "needs_key": True, "env": "UNSPLASH_ACCESS_KEY",
        "key_url": "https://unsplash.com/oauth/applications",
        "license": "Unsplash License", "license_url": "https://unsplash.com/license",
    },
    "pexels": {
        "name": "Pexels", "site": "https://www.pexels.com", "needs_key": True, "env": "PEXELS_API_KEY",
        "key_url": "https://www.pexels.com/api/new/",
        "license": "Pexels License", "license_url": "https://www.pexels.com/license/",
    },
    "pixabay": {
        "name": "Pixabay", "site": "https://pixabay.com", "needs_key": True, "env": "PIXABAY_API_KEY",
        "key_url": "https://pixabay.com/api/docs/",
        "license": "Pixabay Content License", "license_url": "https://pixabay.com/service/license-summary/",
    },
    "openverse": {
        "name": "Openverse", "site": "https://openverse.org", "needs_key": False,
        "license": "Creative Commons", "license_url": "https://creativecommons.org/licenses/",
    },
    "wikimedia": {
        "name": "Wikimedia Commons", "site": "https://commons.wikimedia.org", "needs_key": False,
        "license": "Free license", "license_url": "https://commons.wikimedia.org/wiki/Commons:Licensing",
    },
}


class StockError(Exception):
    pass


def _strip_tags(value: str) -> str:
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", value or ""))).strip()


def _photo(provider, pid, *, thumb, preview, width=None, height=None, title="", author="",
           author_url="", page_url="", license_name=None, license_url=None):
    meta = PROVIDERS[provider]
    return {
        "id": str(pid), "provider": provider, "provider_name": meta["name"],
        "thumb": thumb, "preview": preview or thumb,
        "width": width, "height": height, "title": (title or "").strip()[:200],
        "author": (author or "").strip() or "Unknown", "author_url": author_url or "",
        "page_url": page_url or "",
        "license": license_name or meta["license"], "license_url": license_url or meta["license_url"],
    }


# ── Unsplash ────────────────────────────────────────────────────────────

def _unsplash_item(p):
    user = p.get("user") or {}
    utm = "?utm_source=clara&utm_medium=referral"
    return _photo(
        "unsplash", p["id"], thumb=p["urls"]["small"], preview=p["urls"]["regular"],
        width=p.get("width"), height=p.get("height"),
        title=p.get("alt_description") or p.get("description") or "",
        author=user.get("name"), author_url=((user.get("links") or {}).get("html") or "") + utm,
        page_url=((p.get("links") or {}).get("html") or "") + utm,
    )


async def _unsplash_search(client, key, q, page, per_page, lang, orientation):
    params = {"query": q, "page": page, "per_page": per_page, "content_filter": "high"}
    if lang:
        params["lang"] = lang
    if orientation:
        params["orientation"] = "squarish" if orientation == "square" else orientation
    r = await client.get("https://api.unsplash.com/search/photos", params=params,
                         headers={"Authorization": f"Client-ID {key}", "Accept-Version": "v1"})
    r.raise_for_status()
    data = r.json()
    return [_unsplash_item(p) for p in data.get("results", [])], data.get("total", 0)


async def _unsplash_get(client, key, pid):
    h = {"Authorization": f"Client-ID {key}", "Accept-Version": "v1"}
    r = await client.get(f"https://api.unsplash.com/photos/{pid}", headers=h)
    r.raise_for_status()
    p = r.json()
    # Unsplash asks apps to ping this endpoint whenever a photo is actually used.
    try:
        await client.get(p["links"]["download_location"], headers=h)
    except Exception as e:
        logger.info("Unsplash download ping failed: %s", e)
    raw = p["urls"]["raw"]
    return _unsplash_item(p), f"{raw}{'&' if '?' in raw else '?'}w=2400&q=85&fm=jpg&fit=max"


# ── Pexels ──────────────────────────────────────────────────────────────

def _pexels_item(p):
    return _photo(
        "pexels", p["id"], thumb=p["src"]["medium"], preview=p["src"]["large"],
        width=p.get("width"), height=p.get("height"), title=p.get("alt") or "",
        author=p.get("photographer"), author_url=p.get("photographer_url"), page_url=p.get("url"),
    )


async def _pexels_search(client, key, q, page, per_page, lang, orientation):
    params = {"query": q, "page": page, "per_page": per_page}
    if lang == "nl":
        params["locale"] = "nl-NL"
    if orientation:
        params["orientation"] = orientation
    r = await client.get("https://api.pexels.com/v1/search", params=params, headers={"Authorization": key})
    r.raise_for_status()
    data = r.json()
    return [_pexels_item(p) for p in data.get("photos", [])], data.get("total_results", 0)


async def _pexels_get(client, key, pid):
    r = await client.get(f"https://api.pexels.com/v1/photos/{pid}", headers={"Authorization": key})
    r.raise_for_status()
    p = r.json()
    return _pexels_item(p), p["src"].get("large2x") or p["src"]["original"]


# ── Pixabay ─────────────────────────────────────────────────────────────

def _pixabay_item(p):
    tags = p.get("tags") or ""
    return _photo(
        "pixabay", p["id"], thumb=p.get("webformatURL") or p.get("previewURL"), preview=p.get("largeImageURL"),
        width=p.get("imageWidth"), height=p.get("imageHeight"), title=tags,
        author=p.get("user"), author_url=f"https://pixabay.com/users/{p.get('user')}-{p.get('user_id')}/",
        page_url=p.get("pageURL"),
    )


async def _pixabay_search(client, key, q, page, per_page, lang, orientation):
    params = {"key": key, "q": q[:100], "image_type": "photo", "safesearch": "true",
              "page": page, "per_page": max(3, per_page)}
    if lang:
        params["lang"] = lang
    if orientation in ("horizontal", "vertical"):
        params["orientation"] = orientation
    elif orientation in ("landscape", "portrait"):
        params["orientation"] = "horizontal" if orientation == "landscape" else "vertical"
    r = await client.get("https://pixabay.com/api/", params=params)
    r.raise_for_status()
    data = r.json()
    return [_pixabay_item(p) for p in data.get("hits", [])], data.get("totalHits", 0)


async def _pixabay_get(client, key, pid):
    r = await client.get("https://pixabay.com/api/", params={"key": key, "id": pid})
    r.raise_for_status()
    hits = r.json().get("hits") or []
    if not hits:
        raise StockError("Photo not found")
    return _pixabay_item(hits[0]), hits[0]["largeImageURL"]


# ── Openverse ───────────────────────────────────────────────────────────

def _cc_name(p):
    lic = (p.get("license") or "").lower()
    ver = p.get("license_version") or ""
    if lic in ("cc0", "pdm"):
        return "CC0" if lic == "cc0" else "Public Domain"
    return f"CC {lic.upper()} {ver}".strip()


def _openverse_item(p):
    return _photo(
        "openverse", p["id"], thumb=p.get("thumbnail") or p.get("url"), preview=p.get("url"),
        width=p.get("width"), height=p.get("height"), title=p.get("title") or "",
        author=p.get("creator"), author_url=p.get("creator_url"),
        page_url=p.get("foreign_landing_url"), license_name=_cc_name(p), license_url=p.get("license_url"),
    )


async def _openverse_search(client, key, q, page, per_page, lang, orientation):
    # Only licences that allow commercial use and changes (cropping) — what a newsroom needs.
    params = {"q": q, "page": page, "page_size": per_page, "license_type": "commercial,modification",
              "mature": "false"}
    if orientation == "landscape":
        params["aspect_ratio"] = "wide"
    elif orientation == "portrait":
        params["aspect_ratio"] = "tall"
    elif orientation == "square":
        params["aspect_ratio"] = "square"
    r = await client.get("https://api.openverse.org/v1/images/", params=params, headers={"User-Agent": UA})
    r.raise_for_status()
    data = r.json()
    return [_openverse_item(p) for p in data.get("results", [])], data.get("result_count", 0)


async def _openverse_get(client, key, pid):
    if not re.fullmatch(r"[0-9a-f-]{36}", pid):
        raise StockError("Photo not found")
    r = await client.get(f"https://api.openverse.org/v1/images/{pid}/", headers={"User-Agent": UA})
    r.raise_for_status()
    p = r.json()
    return _openverse_item(p), p["url"]


# ── Wikimedia Commons ───────────────────────────────────────────────────

def _wikimedia_item(page):
    info = (page.get("imageinfo") or [{}])[0]
    meta = info.get("extmetadata") or {}
    val = lambda k: _strip_tags((meta.get(k) or {}).get("value", ""))
    title = val("ObjectName") or re.sub(r"^File:|\.\w+$", "", page.get("title", ""))
    return _photo(
        "wikimedia", page["pageid"], thumb=info.get("thumburl") or info.get("url"),
        preview=info.get("thumburl") or info.get("url"),
        width=info.get("width"), height=info.get("height"), title=title,
        author=val("Artist") or "Wikimedia Commons contributor",
        page_url=info.get("descriptionurl"),
        license_name=val("LicenseShortName") or None, license_url=val("LicenseUrl") or None,
    )


async def _wikimedia_query(client, params):
    base = {"action": "query", "format": "json", "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata", "iiextmetadatafilter": "Artist|LicenseShortName|LicenseUrl|ObjectName|NonFree"}
    r = await client.get("https://commons.wikimedia.org/w/api.php", params={**base, **params}, headers={"User-Agent": UA})
    r.raise_for_status()
    return r.json()


def _wikimedia_ok(page):
    info = (page.get("imageinfo") or [{}])[0]
    meta = info.get("extmetadata") or {}
    if (meta.get("NonFree") or {}).get("value") in ("true", True):
        return False
    return info.get("mime") in ("image/jpeg", "image/png", "image/webp")


async def _wikimedia_search(client, key, q, page, per_page, lang, orientation):
    data = await _wikimedia_query(client, {
        "generator": "search", "gsrsearch": f"{q} filetype:bitmap", "gsrnamespace": 6,
        "gsrlimit": per_page, "gsroffset": (page - 1) * per_page, "iiurlwidth": 640,
    })
    pages = sorted((data.get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 0))
    items = [_wikimedia_item(p) for p in pages if _wikimedia_ok(p)]
    total = ((data.get("query") or {}).get("searchinfo") or {}).get("totalhits", len(items))
    return items, total


async def _wikimedia_get(client, key, pid):
    if not str(pid).isdigit():
        raise StockError("Photo not found")
    data = await _wikimedia_query(client, {"pageids": pid, "iiurlwidth": 2400})
    page = ((data.get("query") or {}).get("pages") or {}).get(str(pid))
    if not page or not _wikimedia_ok(page):
        raise StockError("Photo not found")
    info = page["imageinfo"][0]
    return _wikimedia_item(page), info.get("thumburl") or info["url"]


SEARCH = {"unsplash": _unsplash_search, "pexels": _pexels_search, "pixabay": _pixabay_search,
          "openverse": _openverse_search, "wikimedia": _wikimedia_search}
GET = {"unsplash": _unsplash_get, "pexels": _pexels_get, "pixabay": _pixabay_get,
       "openverse": _openverse_get, "wikimedia": _wikimedia_get}


async def search(provider: str, key: Optional[str], q: str, page: int = 1, per_page: int = 24,
                 lang: Optional[str] = None, orientation: Optional[str] = None):
    async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=True) as client:
        try:
            return await SEARCH[provider](client, key, q, page, per_page, lang, orientation)
        except httpx.HTTPStatusError as e:
            code = e.response.status_code
            if code in (401, 403):
                raise StockError(f"{PROVIDERS[provider]['name']} rejected the API key")
            if code == 429:
                raise StockError(f"{PROVIDERS[provider]['name']} rate limit reached, try again in a minute")
            raise StockError(f"{PROVIDERS[provider]['name']} is not responding ({code})")
        except httpx.HTTPError:
            raise StockError(f"{PROVIDERS[provider]['name']} is not responding")


async def search_many(providers: dict, q: str, page: int, per_page: int, lang, orientation):
    """Search several providers at once and interleave the results."""
    names = list(providers)
    share = max(6, per_page // max(1, len(names)))
    results = await asyncio.gather(
        *(search(n, providers[n], q, page, share, lang, orientation) for n in names), return_exceptions=True)
    lists, errors, total = [], {}, 0
    for n, res in zip(names, results):
        if isinstance(res, Exception):
            errors[n] = str(res) if isinstance(res, StockError) else "Search failed"
            continue
        lists.append(res[0])
        total += res[1] or 0
    merged = []
    for i in range(max((len(x) for x in lists), default=0)):
        merged.extend(x[i] for x in lists if i < len(x))
    return merged, total, errors


def _public_host(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.scheme not in ("https", "http") or not parsed.hostname:
        return False
    try:
        infos = socket.getaddrinfo(parsed.hostname, None)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    return True


async def fetch(provider: str, key: Optional[str], pid: str):
    """Look the photo up again at the source (never trust a URL from the browser) and download it."""
    async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=8.0), follow_redirects=True) as client:
        try:
            item, url = await GET[provider](client, key, pid)
        except httpx.HTTPStatusError as e:
            raise StockError("Photo not found" if e.response.status_code == 404 else "The stock library did not answer")
        except httpx.HTTPError:
            raise StockError("The stock library did not answer")
        if not await asyncio.to_thread(_public_host, url):
            raise StockError("This photo can't be downloaded")
        chunks, size = [], 0
        async with client.stream("GET", url, headers={"User-Agent": UA}) as r:
            if r.status_code != 200:
                raise StockError("Download failed")
            mime = (r.headers.get("content-type") or "").split(";")[0].strip()
            if mime not in ("image/jpeg", "image/png", "image/webp"):
                raise StockError("The source did not return an image")
            async for chunk in r.aiter_bytes():
                size += len(chunk)
                if size > MAX_BYTES:
                    raise StockError("The image is too large")
                chunks.append(chunk)
    return item, b"".join(chunks), mime


# ── Search suggestions from a headline ──────────────────────────────────

_STOP = set("""
de het een en of maar want dus dan als in op aan bij met van voor naar uit over onder tussen door tot
om te ter ten is zijn was waren wordt worden werd werden heeft hebben had hadden kan kunnen zal zullen
gaat gaan moet moeten mag mogen wil willen niet geen wel ook nog al nu hier daar er die dat deze dit
wat wie waar hoe waarom welke wanneer zo zeer heel veel meer minder ons onze jouw jullie hun hen haar
hij zij ze we wij jij je ik mij me men u uw zich zelf alle alles iets niets iemand niemand toch weer
na sinds tijdens zonder tegen langs binnen buiten boven achter naast rond via per eerste tweede nieuwe
nieuw grote groot kleine klein goed beste meest steeds vandaag morgen gisteren jaar jaren dag dagen
week weken maand uur keer toe mee af in op ofwel zowel ondanks dankzij
the a an and or but so then if of in on at by with from for to into over under between through
is are was were be been being has have had can could will would shall should may might must not
no yes this that these those what who whom where when why how which it its they them their there
here we us our you your he she his her i me my all any some more most new first last after before
about up down out off again also just than too very only own same today tomorrow yesterday year
years day days week month says said vs via amid
zorgt zorgen trekt trekken krijgt krijgen maakt maken komt komen staat staan blijft blijven opent geopend
start wint winnen neemt nemen geeft geven zegt zeggen lanceert gelanceerd onthult kondigt aan
unveils launches opens wins gets makes takes gives announces reveals hits sees brings
""".split())


def guess_lang(text: str) -> str:
    words = re.findall(r"[a-zà-ÿ]+", (text or "").lower())
    nl = sum(w in {"de", "het", "een", "en", "van", "voor", "met", "op", "naar", "bij", "niet", "zijn", "wordt", "over"} for w in words)
    en = sum(w in {"the", "and", "of", "for", "with", "to", "is", "are", "on", "at", "from", "by"} for w in words)
    return "nl" if nl > en else "en"


def suggest(title: str, extra: str = "", limit: int = 8) -> list:
    """Turn a headline into a handful of short photo searches.

    Proper nouns and longer words rank first; the first idea is the headline
    boiled down to its two or three strongest words.
    """
    title = _strip_tags(title)
    if not title:
        return []
    tokens = re.findall(r"[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’-]*", title)
    scored, seen = [], set()
    for i, tok in enumerate(tokens):
        word = tok.strip("'’-")
        low = word.lower()
        if len(low) < 3 or low in _STOP or low.isdigit() or low in seen:
            continue
        seen.add(low)
        score = min(len(low), 10) / 10
        if word[0].isupper() and i > 0:
            score += 0.6  # names and places mid-sentence
        if extra and low in extra.lower():
            score += 0.3
        scored.append((score, i, low))
    if not scored:
        return []
    best = sorted(scored, key=lambda x: (-x[0], x[1]))
    top = [w for _, _, w in sorted(best[:3], key=lambda x: x[1])]
    ideas = [" ".join(top)]
    if len(top) == 3:
        ideas.append(" ".join(top[:2]))
    ideas += [w for _, _, w in best]
    # Keep pairs of neighbouring keywords ("radio studio", "jazz festival")
    order = [w for _, _, w in sorted(scored, key=lambda x: x[1])]
    ideas += [f"{a} {b}" for a, b in zip(order, order[1:])]
    out = []
    for idea in ideas:
        if idea and idea not in out:
            out.append(idea)
    return out[:limit]


def provider_key_from_env(provider: str) -> str:
    env = PROVIDERS[provider].get("env")
    return os.environ.get(env, "") if env else ""
