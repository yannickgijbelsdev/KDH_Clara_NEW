"""Turn a playout playlist (PDF) into rundown blocks.

PowerStudio prints a playlist as a table: Start time, Artist, Title,
Intro, Duration. Every row becomes a block; a commercial break (the rows
between "PUB IN" and "PUB OUT") becomes one ad block that lists its spots.
Each block lasts until the next row starts, so the times Clara works out
from the show's start match the playlist to the second.
"""
import re
from dataclasses import dataclass, field

SOURCES = {"powerstudio": "PowerStudio"}

TIME = re.compile(r"^\d{1,2}:\d{2}:\d{2}$")
SHORT = re.compile(r"^\d{1,2}:\d{2}$")
JINGLE_MAX_SECONDS = 45  # shorter than this and not music: a station element


class PlaylistError(ValueError):
    pass


@dataclass
class Row:
    start: int  # seconds since midnight
    artist: str
    title: str
    intro: int
    duration: int


@dataclass
class Block:
    type: str
    title: str
    start: int
    seconds: int = 0
    notes: str = ""
    spots: list = field(default_factory=list)


def _secs(text: str) -> int:
    parts = [int(p) for p in text.split(":")]
    out = 0
    for p in parts:
        out = out * 60 + p
    return out


def clock(seconds: int) -> str:
    seconds %= 24 * 3600
    return f"{seconds // 3600:02d}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}"


def length(seconds: int) -> str:
    """Rundown duration: minutes:seconds (minutes may pass 59)."""
    seconds = max(0, int(seconds))
    return f"{seconds // 60}:{seconds % 60:02d}"


def _fix(text: str) -> str:
    """'PathÃ©' (UTF-8 read as Latin-1 by the playout system) -> 'Pathé'."""
    text = " ".join(text.split())
    if "Ã" in text or "Â" in text:
        try:
            text = text.encode("latin-1").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
    return text


def read_powerstudio(pdf_bytes: bytes) -> tuple:
    """Rows of a PowerStudio playlist PDF, plus its date line if present."""
    import fitz  # PyMuPDF

    try:
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    except Exception:
        raise PlaylistError("This isn't a PDF Clara can read.")
    rows, title_line = [], ""
    for page in doc:
        words = page.get_text("words")  # x0, y0, x1, y1, text, block, line, word
        cols = None
        lines = {}
        for w in words:
            lines.setdefault(round(w[1]), []).append(w)
        for y in sorted(lines):
            ws = sorted(lines[y], key=lambda w: w[0])
            texts = [w[4] for w in ws]
            joined = " ".join(texts)
            if texts[:2] == ["Start", "time"] or ("Artist" in texts and "Title" in texts and "Duration" in texts):
                x = {w[4]: w[0] for w in ws}
                cols = (x.get("Artist"), x.get("Title"), x.get("Intro"), x.get("Duration"))
                if None in cols:
                    cols = None
                continue
            if not title_line and re.search(r"\d{1,2}-\d{1,2}-\d{4}", joined):
                title_line = joined
            if not cols or not TIME.match(texts[0]):
                continue
            a_x, t_x, i_x, d_x = cols
            artist = [w[4] for w in ws[1:] if a_x - 3 <= w[0] < t_x - 3]
            title = [w[4] for w in ws[1:] if t_x - 3 <= w[0] < i_x - 3]
            intro = [w[4] for w in ws if i_x - 3 <= w[0] < d_x - 3]
            dur = [w[4] for w in ws if w[0] >= d_x - 3]
            if not dur or not (TIME.match(dur[-1]) or SHORT.match(dur[-1])):
                continue
            rows.append(Row(
                start=_secs(texts[0]),
                artist=_fix(" ".join(artist)),
                title=_fix(" ".join(title)),
                intro=_secs(intro[-1]) if intro and (SHORT.match(intro[-1]) or TIME.match(intro[-1])) else 0,
                duration=_secs(dur[-1]),
            ))
    if not rows:
        raise PlaylistError("No playlist rows found. Is this a PowerStudio playlist (Start time, Artist, Title, Intro, Duration)?")
    return rows, title_line


def _is_marker(row: Row, word: str) -> bool:
    return re.sub(r"\s+", " ", row.title).strip().upper() == word


def to_blocks(rows: list) -> list:
    """Rows -> blocks. Each block runs until the next one starts."""
    blocks, ad = [], None
    for r in rows:
        if _is_marker(r, "PUB IN"):
            ad = Block(type="ad", title="Commercial break", start=r.start)
            blocks.append(ad)
            continue
        if _is_marker(r, "PUB OUT"):
            ad = None
            continue
        name = f"{r.artist} – {r.title}" if r.artist and r.title else (r.title or r.artist or "Untitled")
        if ad is not None:
            ad.spots.append((name, r.duration))
            continue
        music = r.duration > JINGLE_MAX_SECONDS
        notes = []
        if r.intro:
            notes.append(f"Intro {length(r.intro)}")
        notes.append(f"Playlist {clock(r.start)} · {length(r.duration)}")
        blocks.append(Block(type="music" if music else "item", title=name, start=r.start, notes=" · ".join(notes)))
    # Length = until the next block starts; the last one keeps its own length.
    last = rows[-1]
    end_of_list = last.start + last.duration
    for n, b in enumerate(blocks):
        nxt = blocks[n + 1].start if n + 1 < len(blocks) else end_of_list
        b.seconds = max(0, nxt - b.start)
        if b.type == "ad":
            k = len(b.spots)
            b.title = f"Commercial break · {k} spot{'s' if k != 1 else ''}"
            b.notes = "\n".join(f"{i + 1}. {name} ({length(s)})" for i, (name, s) in enumerate(b.spots))
            b.notes += f"\nPlaylist {clock(b.start)}"
    return blocks


def parse(source: str, data: bytes) -> dict:
    if source not in SOURCES:
        raise PlaylistError("Unknown playlist source.")
    rows, title_line = read_powerstudio(data)
    blocks = to_blocks(rows)
    return {
        "source": SOURCES[source],
        "title": title_line,
        "starts_at": clock(blocks[0].start) if blocks else None,
        "ends_at": clock(rows[-1].start + rows[-1].duration),
        "items": [
            {"type": b.type, "title": b.title[:300], "duration": length(b.seconds), "notes": b.notes,
             "start": clock(b.start)}
            for b in blocks
        ],
    }
