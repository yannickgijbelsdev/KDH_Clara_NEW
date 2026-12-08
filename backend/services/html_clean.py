"""Clean HTML before it is stored.

Article bodies, liveblog entries and video embeds are shown in Clara and
handed on, unchanged, to external sites through the News API. Cleaning them
on the way in keeps scripts and event handlers out of both. Players may be
embedded only from the hosts below.
"""
from urllib.parse import urlparse

import nh3

EMBED_HOSTS = {
    "www.youtube.com", "youtube.com", "www.youtube-nocookie.com", "youtube-nocookie.com",
    "player.vimeo.com",
    "www.dailymotion.com", "geo.dailymotion.com",
    "player.twitch.tv", "clips.twitch.tv",
    "open.spotify.com",
    "w.soundcloud.com",
    "www.facebook.com",
    "platform.twitter.com",
    "www.instagram.com",
    "embed.tiktok.com", "www.tiktok.com",
}

_TAGS = set(nh3.ALLOWED_TAGS) | {"iframe", "video", "audio", "source"}
_ATTRIBUTES = {
    **{tag: set(attrs) for tag, attrs in nh3.ALLOWED_ATTRIBUTES.items()},
    "*": {"class", "style", "title", "align"},
    "a": {"href", "target", "title"},
    "img": {"src", "alt", "width", "height", "loading", "title"},
    "iframe": {"src", "width", "height", "allow", "allowfullscreen", "frameborder", "title", "loading", "referrerpolicy"},
    "video": {"src", "controls", "preload", "width", "height", "poster"},
    "audio": {"src", "controls", "preload"},
    "source": {"src", "type"},
}


def is_allowed_embed(src: str) -> bool:
    try:
        url = urlparse(src or "")
    except ValueError:
        return False
    return url.scheme == "https" and url.hostname in EMBED_HOSTS


def _attribute_filter(tag, attribute, value):
    if tag == "iframe" and attribute == "src" and not is_allowed_embed(value):
        return None
    return value


def clean_html(html):
    """Formatting, links, images and allowed embeds stay; scripts and handlers go."""
    if not html:
        return html
    return nh3.clean(
        html,
        tags=_TAGS,
        attributes=_ATTRIBUTES,
        attribute_filter=_attribute_filter,
        link_rel="noopener noreferrer",
        url_schemes={"http", "https", "mailto", "tel"},
    )
