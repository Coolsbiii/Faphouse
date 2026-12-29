#!/usr/bin/env python3
"""Build the Faphouse scene catalogue.

Crawls the Faphouse Originals listing (the site's own 198 exclusive scenes) and the
sites that mirror Faphouse scenes as free full-length videos (porntrex, fullporner,
noodlemagazine, sxyprn), then merges them into data/scenes.json:

  - every playable record is a complete scene, never a trailer/clip
  - a record is flagged `original` when its title+duration match a Faphouse Originals entry
  - playback is either a stable third-party embed iframe or a direct full-length mp4

The sites' markup changes; parsers fail soft per source and the run still writes what it got.
"""

import concurrent.futures
import datetime
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.path.join(ROOT, "data")
# Originals list kept beside the catalogue: faphouse.com geo-blocks / A-B tests the CI
# runner, so a failed live fetch falls back to the last good 198-scene list instead of
# zeroing every Originals match (run 3 wrote originalsTotal 0 that way).
ORIGINALS_CACHE = os.path.join(DATA, "originals.json")
MIN_LIVE_ORIGINALS = 100

# A complete scene under this is a clip/trailer and never ships.
MIN_FULL_SEC = 20 * 60
# Faphouse Originals too short for the floor still ship whole if matched to a full source.
MIN_ORIGINAL_SEC = 10 * 60
# Faphouse Originals page count and porntrex search depth guards (bounded crawls).
MAX_ORIGINAL_PAGES = 8
MAX_PORNTRex_PAGES = 60
MAX_FULLPORNER_PAGES = 30
MAX_FALLBACK_QUERIES = 240

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
HEADERS = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

CATEGORY_WORDS = {
    "anal": ["anal", "assfuck", "ass fuck"],
    "teen": ["teen", "18", "college girl", "schoolgirl"],
    "milf": ["milf", "mature", "mom", "stepmom", "cougar", "gilf"],
    "blonde": ["blonde", "blond"],
    "brunette": ["brunette", "brunet"],
    "redhead": ["redhead", "ginger"],
    "big-tits": ["big tits", "bigtit", "busty", "huge tits", "boobs", "tits"],
    "big-ass": ["big ass", "bigass", "pawg", "bubble butt", "thick"],
    "pov": ["pov"],
    "threesome": ["threesome", "3way", "threeway", "3some"],
    "creampie": ["creampie", "creampied", "creampies", "cum inside"],
    "gangbang": ["gangbang", "gang bang", "gangbanged"],
    "squirt": ["squirt"],
    "bbc": ["bbc", "big black cock", "black cock"],
    "interracial": ["interracial", "ir "],
    "lesbian": ["lesbian", "girl on girl", "girlgirl"],
    "deepthroat": ["deepthroat", "deep throat"],
    "facial": ["facial", "cumshot", "cum on face"],
    "amateur": ["amateur", "homemade"],
    "latina": ["latina", "latino", "mexican", "brazilian", "colombian"],
    "asian": ["asian", "japanese", "korean", "chinese", "thai"],
    "ebony": ["ebony", "black babe", "black girl", "black milf"],
    "petite": ["petite", "tiny", "slim", "slender"],
    "bbw": ["bbw", "chubby", "curvy", "plump"],
    "tattoo": ["tattoo", "tatted", "inked"],
    "massage": ["massage", "masseur", "masseuse"],
    "casting": ["casting", "cast ", "audition", "interview"],
    "teacher": ["teacher", "professor", "tutor", "student"],
    "nurse": ["nurse", "doctor", "hospital"],
    "office": ["office", "secretary", "boss", "coworker", "work"],
    "outdoor": ["outdoor", "pool", "beach", "garden", "forest", "park"],
    "cosplay": ["cosplay", "costume", "halloween"],
    "bdsm": ["bdsm", "bondage", "tied", "domina", "slave"],
    "feet": ["feet", "footjob"],
    "solo": ["solo", "masturbat"],
    "compilation": ["compilation", "best of"],
    "vr": ["vr ", "virtual reality"],
    "stepfamily": ["step", "stepson", "stepmom", "stepdad", "stepsister", "stepbrother"],
}

STOP = {
    "the", "a", "an", "and", "of", "to", "in", "on", "with", "her", "his", "my", "me",
    "for", "at", "by", "new", "faphouse", "faphousecom", "originals", "original", "com",
    "vol", "part", "full", "hd", "4k", "do", "she", "he", "it", "is", "that", "this",
}


def http_get(url, timeout=30, tries=3):
    """GET a page with retries; returns text ("" on final failure)."""
    last = None
    for attempt in range(tries):
        req = urllib.request.Request(url, headers=HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
                charset = r.headers.get_content_charset() or "utf-8"
                return raw.decode(charset, errors="ignore")
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as e:
            last = e
            time.sleep(1.5 * (attempt + 1))
    print(f"  ! GET failed {url}: {last}", flush=True)
    return ""


def parse_duration(text):
    """HH:MM:SS / MM:SS / H:MM:SS -> seconds (0 when unparseable)."""
    if not text:
        return 0
    m = re.search(r"(\d+):(\d{1,2})(?::(\d{1,2}))?", text)
    if not m:
        return 0
    a, b, c = m.groups()
    if c is not None:
        return int(a) * 3600 + int(b) * 60 + int(c)
    return int(a) * 60 + int(b)


def clean_text(s):
    out = html.unescape(s or "")
    for _ in range(2):  # some mirrors double-encode &amp;amp;
        un = html.unescape(out)
        if un == out:
            break
        out = un
    return re.sub(r"\s+", " ", out).strip()


REPORT = []


def report(line):
    """Collect a run report line (written to data/scrape-report.txt at the end)."""
    REPORT.append(line)


def slug_tokens(title):
    t = html.unescape(title or "").lower()
    t = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", t)
    t = re.sub(r"fap\s*house|faphouse(\.com)?", " ", t)
    t = re.sub(r"[^a-z0-9]+", " ", t)
    return {w for w in t.split() if len(w) > 1 and w not in STOP}


# --------------------------------------------------------------------------- originals

def load_originals_cache():
    """Last committed Originals list; [] when missing or unreadable."""
    try:
        with open(ORIGINALS_CACHE, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return []
    return [o for o in data if isinstance(o, dict) and o.get("id") and o.get("title")]


def save_originals_cache(originals):
    os.makedirs(DATA, exist_ok=True)
    with open(ORIGINALS_CACHE, "w", encoding="utf-8") as f:
        json.dump(originals, f, ensure_ascii=False, separators=(",", ":"))


def merge_originals(live, cached):
    """Live list wins per id; cached entries fill whatever the live fetch missed."""
    if len(live) >= MIN_LIVE_ORIGINALS or not cached:
        return live or cached
    by_id = {o["id"]: o for o in cached}
    for o in live:
        by_id[o["id"]] = o
    return list(by_id.values())


def fetch_originals():
    out = []
    seen = set()
    for page in range(1, MAX_ORIGINAL_PAGES + 1):
        url = "https://faphouse.com/originals" + (f"?page={page}" if page > 1 else "")
        body = http_get(url)
        if not body:
            break
        blocks = body.split('<div class="thumb_col4 thumb tv"')[1:]
        got = 0
        for b in blocks:
            b = b.split('<div class="thumb_col4 thumb tv"')[0][:6000]
            m_id = re.search(r'data-id="(\d+)"', b)
            m_href = re.search(r'class="t-vl" href="([^"]+)"', b)
            m_title = re.search(r'class="t-tc" title="([^"]*)"', b)
            m_dur = re.search(r'class="t-vi">[^<]*<span>([^<]+)</span>', b)
            m_thumb = re.search(r'data-poster-src="([^"]+)"', b) or re.search(r'<img class="t-i" src="([^"]+)"', b)
            if not (m_id and m_href):
                continue
            vid = m_id.group(1)
            if vid in seen:
                continue
            seen.add(vid)
            href = m_href.group(1).split("#")[0]
            code_m = re.search(r"/videos/(?:[a-z0-9-]*-)?([A-Za-z0-9]{6})$", href)
            if not code_m:
                code_m = re.search(r"/videos/([A-Za-z0-9]{6})", href)
            credits = [clean_text(c) for _, c in re.findall(r'class="t-ti-s[^"]*" href="([^"]+)">([^<]+)<', b)]
            studios = [c for c in credits if c.lower() not in ("faphouse originals",)]
            out.append({
                "id": vid,
                "code": code_m.group(1) if code_m else "",
                "title": clean_text(m_title.group(1)) if m_title else "",
                "dur": parse_duration(m_dur.group(1) if m_dur else ""),
                "thumb": m_thumb.group(1) if m_thumb else "",
                "url": "https://faphouse.com" + href,
                "models": studios,
            })
            got += 1
        print(f"originals page {page}: {got} (total {len(out)})", flush=True)
        if got == 0:
            break
    return out


# --------------------------------------------------------------------------- porntrex

def parse_porntrex_listing(body):
    items = []
    for block in body.split('<div class="video-preview-screen video-item')[1:]:
        b = block[:8000]
        m_id = re.search(r'data-item-id="(\d+)"', b)
        m_href = re.search(r'href="(https://www\.porntrex\.com/video/[^"]+)"', b)
        m_alt = re.search(r'<img[^>]*alt="([^"]*)"', b)
        m_thumb = re.search(r'data-src="([^"]+)"', b)
        m_dur = re.search(r'class="durations"[^>]*>(?:<i[^>]*></i>)?\s*([^<]+)<', b)
        m_qual = re.search(r'class="quality">([^<]+)<', b)
        if not (m_id and m_href):
            continue
        thumb = m_thumb.group(1) if m_thumb else ""
        if thumb.startswith("//"):
            thumb = "https:" + thumb
        items.append({
            "id": m_id.group(1),
            "url": m_href.group(1),
            "title": clean_text(m_alt.group(1)) if m_alt else "",
            "dur": parse_duration(m_dur.group(1) if m_dur else ""),
            "quality": clean_text(m_qual.group(1)) if m_qual else "",
            "thumb": thumb,
        })
    return items


def fetch_porntrex():
    out = []
    seen = set()
    # Search hits its cap early; the FapHouse tag and channel listings carry the rest.
    sources = [
        ("search:faphouse", "https://www.porntrex.com/search/faphouse/", False),
        ("tag:faphouse", "https://www.porntrex.com/tags/faphouse/", False),
        ("tag:faphouse:30+", "https://www.porntrex.com/tags/faphouse/thirty-all-min/", False),
        ("channel:faphouse", "https://www.porntrex.com/channels/faphouse/", False),
        ("search:faphouse originals", "https://www.porntrex.com/search/faphouse%20originals/", True),
        ("search:fap house", "https://www.porntrex.com/search/fap%20house/", True),
        ("search:faphouse com", "https://www.porntrex.com/search/faphouse%20com/", True),
    ]
    for label, base, strict in sources:
        for page in range(1, MAX_PORNTRex_PAGES + 1):
            url = base + (f"{page}/" if page > 1 else "")
            body = http_get(url)
            if not body:
                break
            items = parse_porntrex_listing(body)
            if strict:  # extra queries match noise ("house", "com"); keep only FapHouse uploads
                items = [it for it in items if "fap" in it["title"].lower()]
            fresh = [it for it in items if it["id"] not in seen]
            for it in fresh:
                seen.add(it["id"])
                out.append(it)
            print(f"porntrex {label} page {page}: {len(items)} items ({len(fresh)} new, total {len(out)})", flush=True)
            report(f"porntrex {label} page {page}: {len(items)} items, {len(fresh)} new")
            if not items or not fresh:
                break
    for it in out:
        it["source"] = "porntrex"
        it["play"] = {"kind": "iframe", "url": f"https://www.porntrex.com/embed/{it['id']}", "page": it["url"]}
    return out


# --------------------------------------------------------------------------- fullporner

def parse_fullporner_listing(body):
    items = []
    for block in body.split('<div class="video-card">')[1:]:
        b = block[:4000]
        m_link = re.search(r'href="/watch/([0-9a-f]+)"', b)
        if not m_link:
            continue
        m_img = re.search(r'data-src="([^"]+)"', b)
        m_title = re.search(r'class="video-title">\s*<a[^>]*>([^<]+)</a>', b) or re.search(r'<img[^>]*alt="([^"]*)"', b)
        m_dur = re.search(r'<div class="time">([^<]+)</div>', b)
        m_tag = re.search(r'class="video-view">\s*(?:<[^>]+>\s*)*([^<]+)<', b)
        items.append({
            "id": m_link.group(1),
            "url": f"https://fullporner.com/watch/{m_link.group(1)}",
            "title": clean_text(m_title.group(1)) if m_title else "",
            "dur": parse_duration(m_dur.group(1) if m_dur else ""),
            "thumb": m_img.group(1) if m_img else "",
            "tag": clean_text(m_tag.group(1)) if m_tag else "",
        })
    return items


def fullporner_player(watch_id):
    body = http_get(f"https://fullporner.com/watch/{watch_id}", timeout=25, tries=2)
    if not body:
        return ""
    m = re.search(r'fullporner\.com/player/([0-9a-f]+)/(\d+)', body)
    if not m:
        return ""
    return f"https://fullporner.com/player/{m.group(1)}/{m.group(2)}"


def fetch_fullporner():
    listed = []
    seen = set()
    queries = ["faphouse", "fap house", "faphouse originals"]
    for query in queries:
        for page in range(1, MAX_FULLPORNER_PAGES + 1):
            url = "https://fullporner.com/search?q=" + urllib.parse.quote(query) + (f"&p={page}" if page > 1 else "")
            body = http_get(url)
            if not body:
                break
            items = parse_fullporner_listing(body)
            if query != "faphouse":  # keep only FapHouse-tagged uploads from the extra queries
                items = [it for it in items if "fap" in (it.get("tag", "") + " " + it["title"]).lower()]
            fresh = [it for it in items if it["id"] not in seen]
            for it in fresh:
                seen.add(it["id"])
                listed.append(it)
            print(f"fullporner '{query}' page {page}: {len(items)} items ({len(fresh)} new, total {len(listed)})", flush=True)
            report(f"fullporner '{query}' page {page}: {len(items)} items, {len(fresh)} new")
            if not items or not fresh:
                break
    # Resolve the stable player embed for every kept listing (parallel, bounded).
    keep = [it for it in listed if it["dur"] >= MIN_ORIGINAL_SEC]
    players = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = {ex.submit(fullporner_player, it["id"]): it["id"] for it in keep}
        for fut in concurrent.futures.as_completed(futs):
            wid = futs[fut]
            try:
                players[wid] = fut.result()
            except Exception as e:  # one bad page never kills the run
                print(f"  ! fullporner player {wid}: {e}", flush=True)
    out = []
    for it in listed:
        p = players.get(it["id"], "")
        if not p:
            continue
        it["source"] = "fullporner"
        it["play"] = {"kind": "iframe", "url": p, "page": it["url"]}
        out.append(it)
    print(f"fullporner: {len(out)} playable of {len(listed)} listed", flush=True)
    return out


# --------------------------------------------------------------------------- noodlemagazine

def parse_noodle_listing(body):
    items = []
    for block in body.split('<div class="item" data-video-title-base="')[1:]:
        b = block[:6000]
        m_link = re.search(r'href="/watch/([^"]+)"', b)
        m_title = re.search(r'class="title" data-video-title-text>([^<]*)<', b)
        m_dur = re.search(r'class="m_time"[^>]*>.*?(\d+(?::\d+)+)<', b, re.S)
        m_thumb = re.search(r'data-src="(https://img[^"]+)"', b)
        if not (m_link and m_title):
            continue
        items.append({
            "id": m_link.group(1),
            "url": f"https://noodlemagazine.com/watch/{m_link.group(1)}",
            "title": clean_text(m_title.group(1)),
            "dur": parse_duration(m_dur.group(1) if m_dur else ""),
            "thumb": m_thumb.group(1) if m_thumb else "",
        })
    return items


def fetch_noodle():
    body = http_get("https://noodlemagazine.com/video/faphouse")
    items = parse_noodle_listing(body) if body else []
    out = []
    for it in items:
        if "faphouse" not in it["title"].lower():
            continue
        it["source"] = "noodle"
        it["play"] = {
            "kind": "mp4",
            "url": "https://noodlemagazine.com/videofile/" + urllib.parse.quote(it["id"]) + ".mp4",
            "page": it["url"],
        }
        out.append(it)
    print(f"noodle: {len(out)} faphouse items", flush=True)
    return out


# --------------------------------------------------------------------------- dredd xxx

# Official Dredd XXX full scenes mirrored on porntrex, surfaced as the site's Dredd channel.
MAX_DREDD_PAGES = 20


def fetch_dredd():
    """Official Dredd XXX full scenes: fullporner's DREDD tag (305+) + porntrex's Dredd model page (27)."""
    out = []
    seen = set()

    # fullporner: DREDD-tagged scenes with stable player iframes (same resolver as the FapHouse crawl).
    listed = []
    for page in range(1, MAX_DREDD_PAGES + 1):
        url = "https://fullporner.com/search?q=dredd" + (f"&p={page}" if page > 1 else "")
        body = http_get(url)
        if not body:
            break
        items = parse_fullporner_listing(body)
        items = [it for it in items if "dredd" in (it.get("tag", "") + " " + it["title"]).lower()]
        fresh = [it for it in items if it["id"] not in seen]
        for it in fresh:
            seen.add(it["id"])
            listed.append(it)
        print(f"dredd fullporner page {page}: {len(items)} items ({len(fresh)} new, total {len(listed)})", flush=True)
        report(f"dredd fullporner page {page}: {len(items)} items, {len(fresh)} new")
        if not items or not fresh:
            break
    keep = [it for it in listed if it["dur"] >= MIN_FULL_SEC]
    players = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = {ex.submit(fullporner_player, it["id"]): it["id"] for it in keep}
        for fut in concurrent.futures.as_completed(futs):
            wid = futs[fut]
            try:
                players[wid] = fut.result()
            except Exception as e:
                print(f"  ! dredd fullporner player {wid}: {e}", flush=True)
    for it in keep:
        p = players.get(it["id"], "")
        if not p:
            continue
        it["source"] = "fullporner"
        it["play"] = {"kind": "iframe", "url": p, "page": it["url"]}
        it["dredd"] = True
        it["models"] = ["Dredd"]
        out.append(it)

    # porntrex: the Dredd model page, embeds only.
    for page in range(1, MAX_DREDD_PAGES + 1):
        url = "https://www.porntrex.com/models/dredd/" + (f"{page}/" if page > 1 else "")
        body = http_get(url)
        if not body:
            break
        items = parse_porntrex_listing(body)
        fresh = [it for it in items if it["id"] not in seen]
        for it in fresh:
            seen.add(it["id"])
            it["source"] = "porntrex"
            it["play"] = {"kind": "iframe", "url": f"https://www.porntrex.com/embed/{it['id']}", "page": it["url"]}
            it["dredd"] = True
            it["models"] = ["Dredd"]
            out.append(it)
        print(f"dredd porntrex page {page}: {len(items)} items ({len(fresh)} new, total {len(out)})", flush=True)
        report(f"dredd porntrex page {page}: {len(items)} items, {len(fresh)} new")
        if not items or not fresh:
            break
    print(f"dredd: {len(out)} Dredd XXX scenes", flush=True)
    return out


# --------------------------------------------------------------------------- sxyprn (metadata)

def fetch_sxyprn():
    out = []
    seen = set()
    for tag in ("NEW-Faphouse-Originals", "Faphouse-Originals", "faphouse", "FapHouse-Com"):
        body = http_get(f"https://sxyprn.net/{tag}")
        if not body:
            continue
        before = len(out)
        for m in re.finditer(r"href='/post/([0-9a-f]{10,})[^']*'[^>]*aria-label='([^']*)'", body):
            pid, label = m.group(1), clean_text(m.group(2))
            if pid in seen or not label or label.lower().startswith("post "):
                continue
            seen.add(pid)
            out.append({"id": pid, "title": re.sub(r"\s*video$", "", label), "dur": 0, "tag": tag})
        print(f"sxyprn {tag}: +{len(out) - before} (total {len(out)})", flush=True)
    return out


# --------------------------------------------------------------------------- merge

def categories_for(title):
    t = " " + title.lower() + " "
    return [slug for slug, words in CATEGORY_WORDS.items() if any(w in t for w in words)]


def title_score(a_tokens, b_tokens):
    if not a_tokens or not b_tokens:
        return 0.0
    inter = len(a_tokens & b_tokens)
    if inter < 3:
        return 0.0
    return inter / max(1, min(len(a_tokens), len(b_tokens)))


def fallback_search(orig):
    """Search porntrex/fullporner by this original's title for a full upload of it."""
    q = re.sub(r"[^a-z0-9 ]", " ", orig["title"].lower())
    q = " ".join(q.split()[:6])
    if len(q) < 6:
        return None
    ot = slug_tokens(orig["title"])
    body = http_get("https://www.porntrex.com/search/" + urllib.parse.quote(q) + "/", timeout=25, tries=1)
    if body:
        for it in parse_porntrex_listing(body):
            score = title_score(slug_tokens(it["title"]), ot)
            if score < 0.7:
                continue
            if orig["dur"] and it["dur"] and abs(orig["dur"] - it["dur"]) > 240:
                continue
            it.update(source="porntrex", play={
                "kind": "iframe", "url": f"https://www.porntrex.com/embed/{it['id']}", "page": it["url"]})
            return it
    body = http_get("https://fullporner.com/search?q=" + urllib.parse.quote(q), timeout=25, tries=1)
    if body:
        for it in parse_fullporner_listing(body):
            score = title_score(slug_tokens(it["title"]), ot)
            if score < 0.7:
                continue
            if orig["dur"] and it["dur"] and abs(orig["dur"] - it["dur"]) > 240:
                continue
            p = fullporner_player(it["id"])
            if not p:
                continue
            it.update(source="fullporner", play={"kind": "iframe", "url": p, "page": it["url"]})
            return it
    return None


def match_originals(scenes, originals):
    """Flag scenes that are a Faphouse Originals entry; returns unmatched originals."""
    orig_tokens = [(o, slug_tokens(o["title"])) for o in originals]
    used = set()
    for s in scenes:
        st = slug_tokens(s["title"])
        if not st:
            continue
        best, best_score = None, 0.0
        for o, ot in orig_tokens:
            if o["id"] in used or not ot:
                continue
            inter = len(st & ot)
            score = inter / max(1, min(len(st), len(ot)))
            if score < 0.6 or inter < 3:
                continue
            if o["dur"] and s["dur"] and abs(o["dur"] - s["dur"]) > 240:
                continue
            if score > best_score:
                best, best_score = o, score
        if best:
            used.add(best["id"])
            s["original"] = True
            s["faphouse"] = {"url": best["url"], "code": best["code"], "id": best["id"]}
            if best.get("thumb"):
                s["thumbFh"] = best["thumb"]
            if best.get("models"):
                s["models"] = best["models"]
            if not s["dur"]:
                s["dur"] = best["dur"]
            s["title"] = best["title"] or s["title"]
    return [o for o in originals if o["id"] not in used]


def dedupe(scenes):
    """One row per distinct scene: prefer Faphouse Original match, then iframe over mp4."""
    by_key = {}
    for s in scenes:
        key = " ".join(sorted(slug_tokens(s["title"]))) or s["id"]
        cur = by_key.get(key)
        rank = (1 if s.get("original") else 0, 1 if s["play"]["kind"] == "iframe" else 0, s["dur"])
        if cur is None or rank > cur[0]:
            by_key[key] = (rank, s)
    return [v[1] for v in by_key.values()]


def main():
    os.makedirs(DATA, exist_ok=True)
    print("== originals ==", flush=True)
    try:
        live_originals = fetch_originals()
    except Exception as e:
        print(f"  ! originals failed: {e}", flush=True)
        live_originals = []
    cached_originals = load_originals_cache()
    originals = merge_originals(live_originals, cached_originals)
    if len(live_originals) < MIN_LIVE_ORIGINALS:
        print(f"  ! live originals fetch returned {len(live_originals)}; using cached list ({len(originals)})", flush=True)
        report(f"originals: live fetch {len(live_originals)}, cache {len(cached_originals)} -> using {len(originals)}")
    if originals:
        save_originals_cache(originals)
    print(f"originals: {len(originals)}", flush=True)
    print("== porntrex ==", flush=True)
    try:
        porntrex = fetch_porntrex()
    except Exception as e:
        print(f"  ! porntrex failed: {e}", flush=True)
        porntrex = []
    print("== fullporner ==", flush=True)
    try:
        fullporner = fetch_fullporner()
    except Exception as e:
        print(f"  ! fullporner failed: {e}", flush=True)
        fullporner = []
    print("== noodle ==", flush=True)
    # NoodleMagazine's /videofile/ endpoint 404s for guests (signed CDN only) -> not a reliable player.
    noodle = []
    print("== sxyprn ==", flush=True)
    try:
        sxyprn = fetch_sxyprn()
    except Exception as e:
        print(f"  ! sxyprn failed: {e}", flush=True)
        sxyprn = []
    print("== dredd xxx ==", flush=True)
    try:
        dredd = fetch_dredd()
    except Exception as e:
        print(f"  ! dredd failed: {e}", flush=True)
        dredd = []

    raw = porntrex + fullporner + noodle + dredd
    # Floor: complete scenes only; Originals may be shorter if matched later, so keep >=10 min for now.
    raw = [s for s in raw if s["dur"] >= MIN_ORIGINAL_SEC]
    scenes = dedupe(raw)
    unmatched = match_originals(scenes, originals)

    # Second pass: originals still unmatched, matched by title only against everything we saw.
    for o in unmatched:
        ot = slug_tokens(o["title"])
        for s in scenes:
            st = slug_tokens(s["title"])
            if not st:
                continue
            inter = len(st & ot)
            if inter >= 3 and inter / max(1, min(len(st), len(ot))) >= 0.6 and not s.get("original"):
                s["original"] = True
                s["faphouse"] = {"url": o["url"], "code": o["code"], "id": o["id"]}
                if o.get("thumb"):
                    s["thumbFh"] = o["thumb"]
                o["matchedTo"] = s["id"]
                break

    # Third pass: originals still missing get a title search on the source sites.
    matched_now = {s.get("faphouse", {}).get("id") for s in scenes if s.get("original")}
    todo = [o for o in originals if o["id"] not in matched_now][:MAX_FALLBACK_QUERIES]
    print(f"== fallback search for {len(todo)} missing originals ==", flush=True)
    report(f"fallback search: {len(todo)} originals")
    found_scenes = []
    if todo:
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            futs = {ex.submit(fallback_search, o): o for o in todo}
            for fut in concurrent.futures.as_completed(futs):
                o = futs[fut]
                try:
                    res = fut.result()
                except Exception as e:
                    print(f"  ! fallback {o['title']}: {e}", flush=True)
                    continue
                if res:
                    res["dur"] = res["dur"] or o["dur"]
                    found_scenes.append(res)
                    report(f"fallback hit: {o['title']} -> {res['source']}")
    if found_scenes:
        raw = raw + found_scenes
        scenes = dedupe(raw)
        match_originals(scenes, originals)
    report(f"fallback hits: {len(found_scenes)}")

    final = []
    for s in scenes:
        if s["dur"] >= MIN_FULL_SEC or (s.get("original") and s["dur"] >= MIN_ORIGINAL_SEC):
            s["thumb"] = s.pop("thumbFh", None) or s.get("thumb", "")
            if s["thumb"].startswith("//"):
                s["thumb"] = "https:" + s["thumb"]
            s["categories"] = categories_for(s["title"])
            if s.get("dredd"):
                if "dredd-xxx" not in s["categories"]:
                    s["categories"].insert(0, "dredd-xxx")
                s["models"] = ["Dredd"]
            else:
                s["models"] = s.get("models", [])
            s.pop("faphouse", None) if not s.get("original") else None
            final.append(s)
    final.sort(key=lambda s: (0 if s.get("original") else 1, -s["dur"]))

    for i, s in enumerate(final):
        s["n"] = i + 1

    matched_ids = {s.get("faphouse", {}).get("id") for s in final if s.get("original")}
    missing = [o for o in originals if o["id"] not in matched_ids]

    out = {
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "stats": {
            "originalsTotal": len(originals),
            "originalsMatched": len(originals) - len(missing),
            "scenes": len(final),
            "bySource": {k: sum(1 for s in final if s["source"] == k) for k in ("porntrex", "fullporner", "noodle")},
            "dredd": sum(1 for s in final if s.get("dredd")),
            "sourcesSeen": {
                "porntrex": len(porntrex), "fullporner": len(fullporner),
                "noodle": len(noodle), "sxyprn": len(sxyprn),
            },
        },
        "originals": originals,
        "missingOriginals": [{"id": o["id"], "title": o["title"], "dur": o["dur"], "url": o["url"],
                              "thumb": o.get("thumb", ""), "models": o.get("models", [])} for o in missing],
        "scenes": final,
    }
    with open(os.path.join(DATA, "scenes.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    report("stats: " + json.dumps(out["stats"]))
    report("missing originals: " + " | ".join(o["title"] for o in missing))
    with open(os.path.join(DATA, "scrape-report.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(REPORT) + "\n")
    print(json.dumps(out["stats"], indent=2), flush=True)
    print(f"wrote data/scenes.json ({os.path.getsize(os.path.join(DATA, 'scenes.json')) // 1024} KB)", flush=True)
    if missing:
        print(f"UNMATCHED originals ({len(missing)}): " + "; ".join(o["title"] for o in missing[:25]), flush=True)


if __name__ == "__main__":
    main()
