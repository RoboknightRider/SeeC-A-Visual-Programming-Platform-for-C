#!/usr/bin/env python3
"""
web_search.py: lets the tutor look things up online when SeeC's own lessons don't cover a question.

SeeC's guide cards and lessons are always searched first. A learner may ask about something they don't
cover ("what does strcmp return?", "what is a segmentation fault?"). Gemini (Online mode)
already knows such things, but the small local model often doesn't, and guesses. This module
gives the local model a short, relevant passage from a trusted C reference site instead:

  1. needs_web()   decides whether the lessons already answer the question (most of the time
                   they do, and nothing is sent anywhere); about_c() keeps other topics out.
  2. lookup()      goes straight to the W3Schools C page for the topic when there is one
                   (OUTSIDE_TOPICS, OTHER_TOPICS; a saved page needs no network at all). Otherwise it finds pages on a short list of trusted C sites (TRUSTED_SITES), fetches the
                   best two or three, cuts them into passages and picks the one that matches
                   the question best.
  3. The cache     every page fetched is saved in knowledge_base/web_cache/. A later question, even
                   with no internet, is answered from these saved pages (the newest 30 are kept;
                   see CACHE_MAX_PAGES). The questions themselves are never saved or logged.

Privacy: only the learner's question is sent to the search service (never their code, canvas or
errors), and only when the lessons don't cover it. SEEC_WEB_SEARCH=off turns this off.

Settings (environment or the repo's .env):
  SEEC_WEB_SEARCH    auto (default): only when the local model answers
                     always: also in Online mode
                     off: never search; saved pages aren't used either
  SEEC_SEARXNG_URL   optional: your own SearXNG instance (e.g. http://localhost:8888), used
                     before the public search services
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from functools import cached_property
from importlib.util import find_spec
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import quote, unquote, urlparse

from rag_pipeline import STOPWORDS, WORD_RE, _cut, env_value

log = logging.getLogger("web_search")

# The tutor works without these two; web search just stays off. They are imported at the first online
# lookup, because loading them takes a few seconds and most questions never need the web.
INSTALLED = all(find_spec(module) for module in ("requests", "bs4"))

SCRIPT_DIR = Path(__file__).resolve().parent
CACHE_DIR = SCRIPT_DIR / "knowledge_base" / "web_cache"

MODE = (env_value("SEEC_WEB_SEARCH") or "auto").strip().lower()
SEARXNG_URL = (env_value("SEEC_SEARXNG_URL") or "").strip().rstrip("/")
USER_AGENT = "SeeC-Tutor/1.0 (educational C tutor; looks up C reference pages for learners)"

# Only pages from these sites are fetched and shown to the model: reference and teaching sites for C.
TRUSTED_SITES = (
    "w3schools.com", "en.cppreference.com", "cppreference.com", "programiz.com", "geeksforgeeks.org",
    "learn-c.org", "tutorialspoint.com", "gnu.org", "en.wikipedia.org", "cprogramming.com",
    "man7.org", "learn.microsoft.com",
)

PROBE_HOSTS = ("en.cppreference.com", "en.wikipedia.org")  # reachable = online, for this module
PROBE_TIMEOUT_S = 1.0         # the connectivity check, DNS included: offline costs at most this
ONLINE_RECHECK_S = 60         # a good check is trusted this long
OFFLINE_BACKOFF_S = 30        # after a failed check or request, stay offline (cache only) this long
SEARCH_TIMEOUT_S = 3.0        # one search request
FETCH_TIMEOUT_S = 3.5         # one page
TOTAL_BUDGET_S = 6.0          # the whole lookup; the learner is waiting
PAGES_PER_SEARCH = 3          # pages fetched per search
MAX_PAGE_CHARS = 20_000       # text kept from one page (a cached page is at most ~25 KB on disk)
PASSAGE_CHARS = 900           # pages are split into passages this long, then focused (focus())
SNIPPET_CHARS = 320           # web text given to the model: shorter than a lesson passage (450)
CACHE_MAX_PAGES = 30          # oldest pages are removed beyond this (≈0.75 MB at most)
CACHE_MAX_AGE_S = 60 * 24 * 3600  # pages are re-fetched after 60 days (when online)

# Words that say nothing about the topic: a question made only of these is about the lesson itself
# ("what do I connect next?"), and the lessons answer it better than any web page.
GENERIC_WORDS = set("""
    seec node nodes block blocks canvas handle handles level step steps program programs code
    help please explain explains mean means meaning work works working doesn don isn won didn
    want need like make makes know tell show give get got put next now here just still also
    why does did done right wrong error errors problem thing things way example examples
    write wrong output run runs running use used first then again my me they them it
    c language programming on of to in at by or an as be so am
""".split())

# General C topics and the W3Schools page that explains each, most specific first.
def _topics(*pairs: tuple[str, str]) -> list[tuple[re.Pattern, str]]:
    return [(re.compile(rf"\b(?:{words})\b", re.I), f"https://www.w3schools.com/c/{page}.php") for words, page in pairs]


# SeeC has no lesson and no guide card on these: the page is the best source even if a card shares a word.
OUTSIDE_TOPICS = _topics(
    (r"function pointers?|pointers? to (?:a )?functions?|callbacks?", "c_functions_pointers"),
    (r"structs?.*pointers?|pointers?.*structs?|arrow operator", "c_structs_pointers"),
    (r"(?:write|save|append)\b.*\bfiles?|fprintf|fputs", "c_files_write"),
    (r"(?:read|load)\b.*\bfiles?", "c_files_read"),
    (r"(?:open|close|create)\b.*\bfiles?|text files?|fopen|fclose", "c_files"),
    (r"enums?|enumerations?", "c_enums"),
    (r"unions?", "c_unions"),
    (r"typedef", "c_typedef"),
    (r"bitwise|bit ?shift\w*|shift operators?|xor", "c_bitwise_operators"),
    (r"ternary|short ?hand if|conditional operator", "c_conditions_short_hand"),
    (r"type ?cast\w*|casting|type conversion", "c_type_conversion"),
    (r"static|extern|register|storage class\w*", "c_storage_classes"),
    (r"escape (?:characters?|sequences?)", "c_strings_esc"),
    (r"errno|perror|error handling", "c_error_handling"),
    (r"date|clock|localtime|strftime", "c_date_time"),
    (r"strncpy|strncat|strchr|strstr|strtok|memcpy|memset", "c_ref_string"),
)
# SeeC touches on these; the page helps when no card or lesson fits the question.
OTHER_TOPICS = _topics(
    (r"pointers?.*arrays?|arrays?.*pointers?", "c_pointers_arrays"),
    (r"null", "c_null"),
    (r"pointers?|dereferenc\w*", "c_pointers"),
    (r"recursion|recursive\w*", "c_functions_recursion"),
    (r"multi-?dimensional", "c_arrays_multi"),
    (r"booleans?", "c_booleans"),
    (r"logical operators?", "c_operators_logical"),
    (r"debug\w*", "c_debugging"),
    (r"(?:syntax|compile-?time|run-?time|common) errors?", "c_errors"),
    (r"string functions?", "c_strings_functions"),
)
# Words that make a question one about programming in C, even without a topic page.
C_TERMS_RE = re.compile(
    r"\bC\b|\b(compil\w+|linker|preprocessor|header|macro|pointer|array|string|struct|loop|function|variable|integer|"
    r"float|double|char|byte|bits?|memory|stack|heap|buffer|overflow|segmentation|fault|undefined behaviou?r|syntax|"
    r"operator|precedence|scope|recursi\w+|algorithm|sort\w*|queue|linked list|tree|hash|complexity|argc|argv|"
    r"gcc|makefile|inline|const|volatile|goto|sizeof|unsigned|signed|ascii|endian\w*|cast\w*)s?\b")

# The learner asking for an outside answer explicitly.
EXPLICIT_RE = re.compile(r"\b(search|look (it|this|that) up|google|online|on the (web|internet))\b", re.I)


def content_words(text: str) -> set[str]:
    """The topic words of a question: no stopwords, no tutoring words, no one-letter names."""
    return {w for w in WORD_RE.findall(text.lower()) if w not in STOPWORDS and w not in GENERIC_WORDS}


def needs_web(question: str, chunks: Iterable[Any], symbols: Iterable[str] = (), min_coverage: float = 0.5) -> bool:
    """True when SeeC's lessons don't cover the question:
      - it names a C library function or type (`symbols`, e.g. strcmp) that no retrieved lesson
        passage mentions, or
      - it has at least two topic words and no retrieved passage contains half of them.
    Vague questions ("what do I do next?") never need the web."""
    if EXPLICIT_RE.search(question):
        return True
    q = content_words(question)
    chunks = list(chunks)
    seen = set().union(*(getattr(c, "words", set()) for c in chunks)) if chunks else set()
    if any(w in symbols and w not in seen for w in q):
        return True
    if len(q) < 2:
        return False
    best = max((len(q & getattr(c, "words", set())) for c in chunks), default=0)
    return best / len(q) < min_coverage


def w3schools_pages(question: str) -> list[str]:
    """The W3Schools page for the question's topic ([] when none fits)."""
    return next(([url] for pattern, url in OUTSIDE_TOPICS + OTHER_TOPICS if pattern.search(question)), [])


def outside_seec(question: str) -> bool:
    """Whether the question is on a C topic SeeC teaches nowhere (enums, files, function pointers ...)."""
    return any(pattern.search(question) for pattern, _ in OUTSIDE_TOPICS)


def about_c(question: str, symbols: Iterable[str] = ()) -> bool:
    """Whether the question is about programming in C, so that a C reference page could help."""
    return bool(w3schools_pages(question) or C_TERMS_RE.search(question) or EXPLICIT_RE.search(question)
                or any(w in symbols for w in content_words(question)))


def mode_allows(local_answers: bool) -> bool:
    """Whether to look things up for this request, given who will answer it."""
    if MODE == "off" or not INSTALLED:
        return False
    return MODE == "always" or local_answers


@dataclass
class WebPassage:
    url: str
    title: str
    text: str
    score: float = 0.0
    from_cache: bool = False
    words: set[str] = field(default_factory=set, repr=False)

    @property
    def site(self) -> str:
        return urlparse(self.url).netloc.removeprefix("www.")

    def source(self) -> dict[str, Any]:
        return {"title": self.title, "url": self.url, "site": self.site, "cached": self.from_cache}


@dataclass
class Lookup:
    """The result of one look-up. status:
      live     passages from pages fetched just now
      cached   passages from pages saved earlier (the network wasn't needed, or wasn't there)
      offline  no internet and no saved page matched: the lessons answer alone
      none     online, but nothing relevant was found
      off      web search is turned off or not installed"""
    status: str
    passages: list[WebPassage] = field(default_factory=list)


def focus(text: str, q: set[str], limit: int = SNIPPET_CHARS) -> str:
    """The part of `text` (at most `limit` characters) that holds the most question words: the
    best run of whole lines or sentences, so the model gets the answer, not the page around it."""
    if len(text) <= limit:
        return text
    pieces = [p for p in re.split(r"(?<=[.!?])\s+|\n+", text) if p.strip()]
    hits = [len(q & set(WORD_RE.findall(p.lower()))) for p in pieces]
    best, best_score = "", -1.0
    for i in range(len(pieces)):
        if hits[i] == 0 and best:
            continue
        chosen, score, j = [], 0, i
        while j < len(pieces) and len(" ".join(chosen + [pieces[j]])) <= limit:
            chosen.append(pieces[j]); score += hits[j]; j += 1
        if not chosen:  # one piece longer than the limit: cut it at a word
            chosen, score = [pieces[i][:limit].rsplit(" ", 1)[0] + " …"], hits[i]
        if score > best_score:
            best, best_score = " ".join(chosen), score
    return best


def _trusted(url: str) -> bool:
    parsed = urlparse(url)
    host = parsed.netloc.lower().removeprefix("www.")
    if not any(host == s or host.endswith("." + s) for s in TRUSTED_SITES):
        return False
    path = unquote(parsed.path).lower()
    # C, not C++: cppreference and Microsoft Learn cover both, under different paths.
    if host.endswith("cppreference.com"):
        return path.startswith(("/c/", "/w/c/"))
    if host == "learn.microsoft.com":
        return "/c-language/" in path or "/c-runtime-library/" in path
    return "/cpp" not in path and "c++" not in path


def _key(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def split_passages(text: str, limit: int = PASSAGE_CHARS) -> list[str]:
    """Paragraphs grouped into passages of at most `limit` characters."""
    passages, current = [], ""
    for para in (p.strip() for p in re.split(r"\n\s*\n|\n(?=[A-Z#])", text)):
        if not para:
            continue
        while len(para) > limit:  # a very long paragraph: cut at a sentence end
            cut = para.rfind(". ", 0, limit)
            cut = cut + 1 if cut > limit // 3 else limit
            passages.append(para[:cut].strip())
            para = para[cut:].strip()
        if len(current) + len(para) + 2 > limit and current:
            passages.append(current)
            current = para
        else:
            current = f"{current}\n\n{para}" if current else para
    if current:
        passages.append(current)
    return [p for p in passages if len(p) >= 80]


def html_to_text(html: str) -> tuple[str, str]:
    """(title, readable text) of a page: the main content, without menus, ads and scripts."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "html.parser")
    title = (soup.title.get_text(" ", strip=True) if soup.title else "").split(" - ")[0].split(" | ")[0]
    for tag in soup(["script", "style", "noscript", "nav", "header", "footer", "aside", "form", "iframe", "svg", "button"]):
        tag.decompose()
    # Menus and boxes inside the content: cppreference's navigation bar, Wikipedia's navboxes,
    # contents lists, footnote markers and edit links.
    for tag in soup.select(".t-navbar, .navbox, .toc, #toc, .mw-editsection, .reflist, .references, "
                           "sup.reference, .noprint, .sidebar, .hatnote, .metadata, .printfooter, .catlinks"):
        tag.decompose()
    for selector in ("#main", "#mw-content-text", "#content", "main", "article", "div.entry-content", "body"):
        main = soup.select_one(selector)
        if main and len(main.get_text(strip=True)) > 200:
            break
    else:
        main = soup
    lines = []
    for el in main.find_all(["h1", "h2", "h3", "h4", "p", "li", "pre", "td"]):
        if el.find_parent(["li", "pre", "td"]) and el.name != "pre":
            continue  # its text is already in the parent's
        text = el.get_text().strip("\n") if el.name == "pre" else el.get_text(" ", strip=True)
        if len(text) < 2:
            continue
        lines.append(("\n" + text + "\n") if el.name in ("h1", "h2", "h3", "h4", "pre") else text)
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    return title.strip(), text[:MAX_PAGE_CHARS]


class WebSearcher:
    """Searches trusted C sites, fetches pages, and keeps them in a cache on disk."""

    def __init__(self, cache_dir: Path = CACHE_DIR) -> None:
        self.cache_dir = cache_dir
        self.pages_dir = cache_dir / "pages"
        self._lock = threading.Lock()
        self._offline_until = 0.0
        self._online_until = 0.0
        self.last_error: str | None = None
        self._evict()  # a smaller CACHE_MAX_PAGES applies to pages saved before

    @cached_property
    def _session(self):
        import requests
        session = requests.Session()
        session.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "en"})
        return session

    # ----- public -----
    def known_symbols(self) -> set[str]:
        """C library names from the saved cppreference index (no network; empty until the first
        lookup has saved it)."""
        path = self.cache_dir / "cppreference_c_symbols.json"
        try:
            mtime = path.stat().st_mtime
        except OSError:
            return set()
        if getattr(self, "_symbols_mtime", None) != mtime:
            try:
                self._symbols = set(json.loads(path.read_text(encoding="utf-8"))["symbols"])
                self._symbols_mtime = mtime
            except (OSError, ValueError, KeyError):
                return set()
        return self._symbols

    def available(self) -> bool:
        return INSTALLED and MODE != "off"

    def online(self) -> bool:
        """Whether the reference sites can be reached, checked by opening a connection (DNS and
        all) on a worker, so no internet, or a dead or captive network, costs at most
        PROBE_TIMEOUT_S. The answer is kept: ONLINE_RECHECK_S when online, OFFLINE_BACKOFF_S when not."""
        now = time.monotonic()
        if now < self._offline_until:
            return False
        if now < self._online_until:
            return True
        result: list[bool] = []

        def probe() -> None:
            for host in PROBE_HOSTS:
                try:
                    socket.create_connection((host, 443), timeout=PROBE_TIMEOUT_S).close()
                    result.append(True)
                    return
                except OSError:
                    continue

        worker = threading.Thread(target=probe, name="web-probe", daemon=True)
        worker.start()
        worker.join(PROBE_TIMEOUT_S)
        if result:
            self._online_until = time.monotonic() + ONLINE_RECHECK_S
            return True
        self._go_offline("no connection to the reference sites")
        return False

    def _go_offline(self, reason: str) -> None:
        self._offline_until = time.monotonic() + OFFLINE_BACKOFF_S
        self._online_until = 0.0
        self.last_error = reason[:200]

    def status(self) -> dict[str, Any]:
        return {
            "mode": MODE if self.available() else "off",
            # From the last check; never waits on the network (health is polled by the UI).
            "online": self.available() and time.monotonic() >= self._offline_until,
            "cachedPages": len(list(self.pages_dir.glob("*.json"))) if self.pages_dir.exists() else 0,
            "searchProvider": "w3schools, " + ("searxng, " if SEARXNG_URL else "") + "cppreference, wikipedia",
            "lastError": self.last_error,
        }

    def lookup(self, question: str, k: int = 1) -> Lookup:
        """The `k` passages from trusted sites that best match the question, each cut to its most
        relevant SNIPPET_CHARS. Offline (one fast check) it goes straight to the saved pages.
        Never raises."""
        if not self.available():
            return Lookup("off")
        q = content_words(question)
        if not q:
            return Lookup("none")
        # The topic's W3Schools page, when it was saved before: no network, not even a check.
        passages: list[WebPassage] = []
        for url in w3schools_pages(question):
            saved = self._load_page(url)
            if saved and time.time() - saved.get("fetchedAt", 0) < CACHE_MAX_AGE_S:
                passages += self._passages(saved, from_cache=True)
        online = bool(passages) or self.online()
        if online and not passages:
            import bs4  # noqa: F401 - loaded before the time budget starts
            import requests
            try:
                passages = self._search_online(question, time.monotonic() + TOTAL_BUDGET_S)
            except Exception as exc:  # noqa: BLE001 - any failure means "use the cache"
                log.info("web search failed, using saved pages: %s", exc)
                if isinstance(exc, requests.RequestException):
                    self._go_offline(f"{type(exc).__name__}: {exc}")
                    online = False
                else:
                    self.last_error = f"{type(exc).__name__}: {exc}"[:200]
        if not passages:
            passages = self._search_cache(q)
        best = [p for p in self._rank(passages, q) if p.score >= max(1.0, len(q) * 0.34)][:k]
        for p in best:
            p.text = focus(p.text, q)
        if best:
            return Lookup("cached" if all(p.from_cache for p in best) else "live", best)
        return Lookup("none" if online else "offline")

    # ----- online -----
    def _search_online(self, question: str, deadline: float) -> list[WebPassage]:
        # A known topic: one page to fetch, and no search service to wait for.
        for url in w3schools_pages(question):
            if page := self._page(url, deadline):
                self.last_error = None
                return page
        urls = self._find_urls(question, deadline)
        if not urls:
            return []
        with ThreadPoolExecutor(max_workers=PAGES_PER_SEARCH) as pool:
            pages = list(pool.map(lambda u: self._page(u, deadline), urls[:PAGES_PER_SEARCH]))
        self.last_error = None
        return [p for page in pages if page for p in page]

    def _find_urls(self, question: str, deadline: float) -> list[str]:
        """Addresses of pages that may answer the question, best first. The search services are
        asked at the same time; C reference pages come before general encyclopedia pages."""
        terms = " ".join(sorted(content_words(question)))[:150]
        providers = [self._cppreference, self._wikipedia]
        if SEARXNG_URL:
            providers.insert(0, self._searxng)
        timeout = max(1.0, min(SEARCH_TIMEOUT_S, deadline - time.monotonic() - 3))
        results: list[list[str]] = []
        errors: list[str] = []
        with ThreadPoolExecutor(max_workers=len(providers)) as pool:
            futures = [(f.__name__.strip("_"), pool.submit(f, terms, timeout)) for f in providers]
            for name, future in futures:
                try:
                    results.append([u for u in future.result() if _trusted(u)])
                except Exception as exc:  # noqa: BLE001 - the other providers may still answer
                    errors.append(f"{name}: {type(exc).__name__}")  # its message holds the search words
                    results.append([])
        # Nothing found and a provider couldn't be reached: most likely no internet. Raising makes
        # lookup() use the saved pages and stop trying the network for a while.
        if errors and not any(results):
            import requests
            raise requests.ConnectionError("; ".join(errors)[:300])
        # Take turns between providers, so one page from each comes first.
        urls: list[str] = []
        for i in range(max((len(r) for r in results), default=0)):
            urls += [r[i] for r in results if i < len(r)]
        return list(dict.fromkeys(urls))

    def _searxng(self, terms: str, timeout: float) -> list[str]:
        r = self._session.get(f"{SEARXNG_URL}/search", params={"q": f"C programming {terms}", "format": "json"},
                              timeout=timeout)
        r.raise_for_status()
        return [item["url"] for item in r.json().get("results", [])[:5] if item.get("url")]

    def _cppreference(self, terms: str, timeout: float) -> list[str]:
        """The cppreference.com page of every C library name in the question (strcmp, fgets ...),
        found in its symbol index, which is fetched once and kept in the cache."""
        index = self._symbol_index(timeout)
        names = [w for w in terms.split() if w in index]
        return [index[n] for n in names][:2]

    def _symbol_index(self, timeout: float) -> dict[str, str]:
        """name -> page address, for every symbol in cppreference's C symbol index."""
        path = self.cache_dir / "cppreference_c_symbols.json"
        try:
            saved = json.loads(path.read_text(encoding="utf-8"))
            if time.time() - saved.get("fetchedAt", 0) < CACHE_MAX_AGE_S:
                return saved["symbols"]
        except (OSError, ValueError, KeyError):
            saved = None
        try:
            r = self._session.get("https://en.cppreference.com/w/c/symbol_index", timeout=timeout)
            r.raise_for_status()
        except Exception:
            if saved:  # an old index is better than none
                return saved["symbols"]
            raise
        from bs4 import BeautifulSoup
        symbols: dict[str, str] = {}
        for a in BeautifulSoup(r.text, "html.parser").find_all("a", href=True):
            name, href = a.get_text(strip=True).removesuffix("()"), a["href"]
            if href.startswith(("/c/", "/w/c/")) and re.fullmatch(r"[a-z_][a-z0-9_]*", name):
                symbols.setdefault(name, "https://en.cppreference.com" + href)
        if symbols:
            with self._lock:
                self.cache_dir.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"fetchedAt": time.time(), "symbols": symbols}), encoding="utf-8")
        return symbols

    def _wikipedia(self, terms: str, timeout: float) -> list[str]:
        r = self._session.get("https://en.wikipedia.org/w/rest.php/v1/search/page",
                              params={"q": f"C programming {terms}", "limit": 2}, timeout=timeout)
        r.raise_for_status()
        return [f"https://en.wikipedia.org/wiki/{quote(p['key'])}" for p in r.json().get("pages", []) if p.get("key")]

    def _page(self, url: str, deadline: float) -> list[WebPassage] | None:
        """A page's passages, from the cache when fresh, else fetched and saved."""
        saved = self._load_page(url)
        if saved and time.time() - saved.get("fetchedAt", 0) < CACHE_MAX_AGE_S:
            return self._passages(saved, from_cache=True)
        timeout = min(FETCH_TIMEOUT_S, max(1.0, deadline - time.monotonic()))
        try:
            r = self._session.get(url, timeout=timeout, headers={"Accept": "text/html"})
            r.raise_for_status()
            if "html" not in r.headers.get("Content-Type", "html"):
                return None
            title, text = html_to_text(r.text)
        except Exception as exc:  # noqa: BLE001 - a page that fails is skipped
            log.info("could not fetch %s: %s", url, exc)
            return self._passages(saved, from_cache=True) if saved else None
        if len(text) < 200:
            return None
        page = {"url": url, "title": title or urlparse(url).netloc, "fetchedAt": time.time(), "text": text}
        self._save_page(page)
        return self._passages(page, from_cache=False)

    # ----- cache -----
    def _search_cache(self, q: set[str]) -> list[WebPassage]:
        """Saved pages only (no internet): every passage that shares a topic word."""
        if not self.pages_dir.exists():
            return []
        out = []
        for path in self.pages_dir.glob("*.json"):
            try:
                page = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            out += [p for p in self._passages(page, from_cache=True) if q & p.words]
        return out

    def _passages(self, page: dict[str, Any], from_cache: bool) -> list[WebPassage]:
        result = []
        for text in split_passages(page.get("text", "")):
            p = WebPassage(url=page["url"], title=page.get("title") or page["url"], text=text, from_cache=from_cache)
            p.words = set(WORD_RE.findall(text.lower())) - STOPWORDS
            result.append(p)
        return result

    @staticmethod
    def _rank(passages: list[WebPassage], q: set[str]) -> list[WebPassage]:
        """By topic words shared with the question; a passage with code gets a small bonus,
        since beginners learn C best from an example."""
        for p in passages:
            p.score = len(q & p.words) + (0.5 if re.search(r"[;{}]\s*$|#include|printf\(", p.text, re.M) else 0)
        # One passage per page, so the answer doesn't lean on a single source.
        best: dict[str, WebPassage] = {}
        for p in sorted(passages, key=lambda p: -p.score):
            best.setdefault(p.url, p)
        return sorted(best.values(), key=lambda p: -p.score)

    def _load_page(self, url: str) -> dict[str, Any] | None:
        path = self.pages_dir / f"{_key(url)}.json"
        try:
            return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
        except (OSError, ValueError):
            return None

    def _save_page(self, page: dict[str, Any]) -> None:
        with self._lock:
            try:
                self.pages_dir.mkdir(parents=True, exist_ok=True)
                (self.pages_dir / f"{_key(page['url'])}.json").write_text(json.dumps(page, ensure_ascii=False), encoding="utf-8")
            except OSError as exc:
                log.warning("could not save %s: %s", page["url"], exc)
            self._evict()

    def _evict(self) -> None:
        """Oldest-first: keeps the newest CACHE_MAX_PAGES pages."""
        try:
            files = sorted(self.pages_dir.glob("*.json"), key=lambda p: p.stat().st_mtime)
            for old in files[:-CACHE_MAX_PAGES]:
                old.unlink(missing_ok=True)
        except OSError as exc:
            log.warning("could not trim the web cache: %s", exc)


def build_web_context(passages: list[WebPassage], per_passage: int = SNIPPET_CHARS) -> str:
    """Web passages for the prompt, each under its title and cut at a line break."""
    parts = []
    for p in passages:
        text = p.text if len(p.text) <= per_passage else _cut(p.text, per_passage)
        parts.append(f"[{p.title}]\n{text}")
    return "\n\n".join(parts)


if __name__ == "__main__":
    import sys
    for stream in (sys.stdout, sys.stderr):  # Windows consoles default to cp1252
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    question = " ".join(sys.argv[1:]) or "what does strcmp return"
    searcher = WebSearcher()
    start = time.monotonic()
    result = searcher.lookup(question, k=2)
    found = result.passages
    print(f"{result.status}: {len(found)} passage(s) in {time.monotonic() - start:.1f}s; status: {searcher.status()}")
    for p in found:
        print(f"\n--- {p.site} (score {p.score}, cached {p.from_cache}) {p.url}\n{p.text[:600]}")
