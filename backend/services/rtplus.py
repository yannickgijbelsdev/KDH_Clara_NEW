"""RadioText Plus (RT+) for Magic RDS 4 and other encoders.

Plain Radiotext is one line of up to 64 characters; a receiver can't tell
which part is the artist and which the title. RT+ marks up to two parts of
that text with a class, so modern car radios and DAB/FM receivers show
"Artist" and "Title" on their own lines (and can keep them in a list).

Magic RDS 4 reads the classes from inline tags in its text source when the
source has "Enable RT+" ticked:

    <item.artist>COLDPLAY</item.artist> - <item.title>Yellow</item.title>

The tags are stripped before broadcast, so the RT on air stays readable.
Two tags at most, no nesting, and the visible text must fit in 64 chars.
"""
import re
from typing import Optional

RT_MAX = 64
SEPARATORS = (" - ", " – ", " — ", "\n")

# RDS Forum RT+ content types (class numbers in brackets)
CLASSES = {
    "artist": "item.artist",        # 4
    "title": "item.title",          # 1
    "programme": "programme.now",   # 33
    "host": "programme.host",       # 36
}


def clean(text: str) -> str:
    """Undo the two-line padding: collapse runs of spaces and the line break."""
    text = (text or "").replace("\r", "")
    if "\n" in text:
        a, b = text.split("\n", 1)
        text = f"{a.rstrip()} - {b.strip()}"
    return re.sub(r"[ \t]{2,}", " ", text).strip()


def split_song(text: str) -> tuple:
    t = clean(text)
    for sep in SEPARATORS[:3]:
        if sep in t:
            artist, title = t.split(sep, 1)
            if artist.strip() and title.strip():
                return artist.strip(), title.strip()
    return None, None


def _fit(a: str, b: str, joiner: str) -> tuple:
    """Shorten the longer part until both fit with the joiner in 64 characters."""
    room = RT_MAX - len(joiner)
    a, b = a.strip(), b.strip()
    while len(a) + len(b) > room:
        if len(b) >= len(a):
            b = b[:-1]
        else:
            a = a[:-1]
    return a.rstrip(), b.rstrip()


def describe(text: str, item_type: Optional[str]) -> dict:
    """What a receiver gets: the plain RT and the tagged fields."""
    plain = clean(text)
    fields = {"text": plain[:RT_MAX], "artist": None, "title": None, "programme": None, "host": None, "type": item_type or ""}
    if not plain:
        return fields
    if item_type == "now_playing" or (item_type in (None, "", "audio_trigger") and split_song(plain)[0]):
        artist, title = split_song(plain)
        if artist:
            artist, title = _fit(artist, title, " - ")
            fields.update(artist=artist, title=title, text=f"{artist} - {title}")
            return fields
    if item_type == "show_name":
        fields["programme"] = plain[:RT_MAX]
    elif item_type == "presenter_name":
        fields["host"] = plain[:RT_MAX]
    return fields


def tagged(text: str, item_type: Optional[str]) -> str:
    """The Radiotext with Magic RDS 4 inline RT+ tags."""
    f = describe(text, item_type)
    if f["artist"]:
        return f"<{CLASSES['artist']}>{f['artist']}</{CLASSES['artist']}> - <{CLASSES['title']}>{f['title']}</{CLASSES['title']}>"
    if f["programme"]:
        return f"<{CLASSES['programme']}>{f['programme']}</{CLASSES['programme']}>"
    if f["host"]:
        return f"<{CLASSES['host']}>{f['host']}</{CLASSES['host']}>"
    # Custom and scheduled texts: leave any tags the editor typed, otherwise plain.
    return f["text"]
