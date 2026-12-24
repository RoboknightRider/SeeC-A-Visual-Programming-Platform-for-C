#!/usr/bin/env python3
"""
registry_to_markdown.py — turn SeeC's node registry into a RAG knowledge base.

node_registry.json is GENERATED from src/components/Nodes.tsx by
scripts/export_registry.ts; run `npm run generate-docs` to do both steps.

For every node in node_registry.json this script produces one Markdown document
in ./knowledge_base/node_registry/ that combines:

  * the node's own metadata (description, handles, fields, C template, tutorial steps)
  * theory text for the concept, taken from W3Schools

Theory is resolved in this order, so the script never crashes for lack of network:

  1. cache   - the cached page in ./knowledge_base/web_references/<page>.md (the default:
               a normal build never touches the network)
  2. live    - only with --online / --refresh: scrape the w3schoolsReference URL(s) and
               cache each page once (nodes share pages)
  3. metadata- the node's description / cCodeTemplate / tutorialSteps only

The cleaned Theory of every level is also written to src/data/theory.json, which the app
bundles: the Theory tab reads it directly, so it loads instantly in online and offline mode
and never fetches or parses anything at runtime.

Usage
  python registry_to_markdown.py                  # from the local cache only (no network)
  python registry_to_markdown.py --online         # scrape pages missing from the cache or older than 30 days
  python registry_to_markdown.py --refresh        # re-scrape every page
  python registry_to_markdown.py --only printf_node for_loop_node

Dependencies
  Required: none (standard library only).
  Optional: beautifulsoup4 (needed for live scraping; without it the script runs
            as if offline), requests (used instead of urllib if present),
            jsonschema (full schema validation; otherwise a built-in check runs).

  pip install beautifulsoup4 requests jsonschema

W3Schools content is copyrighted. Cached pages are for local, personal indexing;
keep ./knowledge_base/ and src/data/theory.json out of version control and do not
redistribute them.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import re
import socket
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

try:
    from bs4 import BeautifulSoup, NavigableString, Tag
except ImportError:  # scraping is optional
    BeautifulSoup = None  # type: ignore[assignment]

try:
    import requests
except ImportError:
    requests = None  # type: ignore[assignment]

try:
    import jsonschema
except ImportError:
    jsonschema = None  # type: ignore[assignment]

SCRIPT_DIR = Path(__file__).resolve().parent
THEORY_BUNDLE = SCRIPT_DIR.parent / "src" / "data" / "theory.json"
USER_AGENT = "SeeC-KnowledgeBuilder/1.0 (+offline-first educational indexer)"
REQUEST_TIMEOUT_S = 10
POLITE_DELAY_S = 1.0  # pause between live requests

log = logging.getLogger("registry_to_markdown")


# --------------------------------------------------------------------------- #
# Errors
# --------------------------------------------------------------------------- #
class NetworkUnavailable(Exception):
    """The machine looks offline (DNS failure, refused connection, timeout).
    After the first one we stop trying the network for the rest of the run."""


class PageUnavailable(Exception):
    """This particular page failed (404, empty article, parse error); others may still work."""


# --------------------------------------------------------------------------- #
# Registry loading and validation
# --------------------------------------------------------------------------- #
REQUIRED_NODE_KEYS = (
    "id", "displayName", "category", "levelIndex", "description", "handles",
    "fields", "cCodeTemplate", "w3schoolsReference", "tutorialSteps",
)
STEP_TYPES = {"drag", "configure", "connect", "execute"}


def load_registry(registry_path: Path, schema_path: Path | None) -> list[dict[str, Any]]:
    with registry_path.open(encoding="utf-8") as f:
        registry = json.load(f)

    if jsonschema is not None and schema_path and schema_path.exists():
        with schema_path.open(encoding="utf-8") as f:
            schema = json.load(f)
        validator = jsonschema.Draft202012Validator(schema)
        errors = sorted(validator.iter_errors(registry), key=lambda e: list(e.path))
        if errors:
            for err in errors:
                where = "/".join(str(p) for p in err.path) or "<root>"
                log.error("schema: %s: %s", where, err.message)
            raise SystemExit(f"{registry_path} does not match {schema_path.name} ({len(errors)} error(s)).")
    else:
        log.info("jsonschema not installed - running built-in structural checks only.")

    nodes = registry.get("nodes")
    if not isinstance(nodes, list) or not nodes:
        raise SystemExit(f"{registry_path}: 'nodes' must be a non-empty array.")

    problems: list[str] = []
    seen_ids: dict[str, int] = {}
    seen_levels: dict[int, str] = {}
    for i, node in enumerate(nodes):
        label = node.get("id", f"nodes[{i}]")
        missing = [k for k in REQUIRED_NODE_KEYS if k not in node]
        if missing:
            problems.append(f"{label}: missing {', '.join(missing)}")
            continue
        if node["id"] in seen_ids:
            problems.append(f"{label}: duplicate id")
        seen_ids[node["id"]] = i
        lvl = node["levelIndex"]
        if lvl in seen_levels:
            problems.append(f"{label}: levelIndex {lvl} already used by {seen_levels[lvl]}")
        seen_levels[lvl] = node["id"]
        for j, step in enumerate(node["tutorialSteps"]):
            if step.get("stepType") not in STEP_TYPES:
                problems.append(f"{label}: tutorialSteps[{j}].stepType must be one of {sorted(STEP_TYPES)}")
            if not step.get("targetSelector"):
                problems.append(f"{label}: tutorialSteps[{j}] has no targetSelector")
        if not str(node["w3schoolsReference"].get("url", "")).startswith("https://www.w3schools.com/"):
            problems.append(f"{label}: w3schoolsReference.url must be a https://www.w3schools.com/ URL")

    # Cross-node check the schema cannot express.
    for node in nodes:
        for pre in node.get("prerequisites", []):
            if pre not in seen_ids:
                problems.append(f"{node.get('id')}: unknown prerequisite '{pre}'")

    if problems:
        for p in problems:
            log.error("registry: %s", p)
        raise SystemExit(f"{registry_path} has {len(problems)} problem(s).")

    return sorted(nodes, key=lambda n: n["levelIndex"])


# --------------------------------------------------------------------------- #
# Fetching
# --------------------------------------------------------------------------- #
def fetch_html(url: str) -> str:
    """GET a page. Raises NetworkUnavailable for connectivity problems and
    PageUnavailable for page-specific ones."""
    headers = {"User-Agent": USER_AGENT, "Accept": "text/html"}

    if requests is not None:
        try:
            resp = requests.get(url, headers=headers, timeout=REQUEST_TIMEOUT_S)
        except (requests.ConnectionError, requests.Timeout) as exc:
            raise NetworkUnavailable(str(exc)) from exc
        except requests.RequestException as exc:
            raise PageUnavailable(str(exc)) from exc
        if resp.status_code != 200:
            raise PageUnavailable(f"HTTP {resp.status_code}")
        resp.encoding = resp.encoding or "utf-8"
        return resp.text

    try:
        with urlopen(Request(url, headers=headers), timeout=REQUEST_TIMEOUT_S) as resp:
            charset = resp.headers.get_content_charset() or "utf-8"
            return resp.read().decode(charset, errors="replace")
    except HTTPError as exc:  # subclass of URLError — must come first
        raise PageUnavailable(f"HTTP {exc.code}") from exc
    except (URLError, socket.timeout, TimeoutError, ConnectionError, OSError) as exc:
        raise NetworkUnavailable(str(getattr(exc, "reason", exc))) from exc


# --------------------------------------------------------------------------- #
# HTML -> clean Markdown (W3Schools-specific cleanup)
# --------------------------------------------------------------------------- #
# Elements inside #main that are navigation, ads or interactive widgets.
NOISE_SELECTORS = [
    "script", "style", "noscript", "iframe", "form", "button", "svg",
    ".nextprev", ".w3-clear.nextprev", "#mainLeaderboard", "#midcontentadcontainer",
    ".ws-hide-on-logged-in", ".user-profile-bottom-wrapper", "#user-profile-bottom-wrapper",
    ".exercisewindow", "#exercisecontainer", "#getdiploma", ".w3-panel.w3-info.intro",
    "[class*='ad-']", "[id*='google_ads']", "[id*='snigel']", ".ga-featured",
    "a.w3-btn", "a.ws-btn", ".tryit-button",
]
STOP_HEADINGS = re.compile(r"^(c exercises?|test yourself|exercise|video|quiz|kickstart your career)", re.I)


def _text(node: Tag) -> str:
    return re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()


def _inline(node: Any) -> str:
    """Render inline content, keeping `code` and **bold**."""
    if isinstance(node, NavigableString):
        return re.sub(r"\s+", " ", str(node))
    if not isinstance(node, Tag):
        return ""
    inner = "".join(_inline(c) for c in node.children)
    if node.name == "code":
        return f"`{inner.strip()}`" if inner.strip() else ""
    if node.name in ("b", "strong"):
        return f"**{inner.strip()}**" if inner.strip() else ""
    if node.name in ("i", "em"):
        return f"*{inner.strip()}*" if inner.strip() else ""
    if node.name == "br":
        return "\n"
    return inner


def _code_block(node: Tag) -> str:
    # W3Schools examples use <div class="w3-code"> with <br> line breaks, or <pre>.
    # When <br> marks the line breaks, raw newlines in the HTML source are just
    # formatting and would double every line, so drop them first.
    if node.name != "pre" and node.find("br"):
        for text in node.find_all(string=True):
            text.replace_with(text.replace("\r", "").replace("\n", ""))
    for br in node.find_all("br"):
        br.replace_with("\n")
    code = node.get_text("").replace("\xa0", " ").strip()
    code = "\n".join(line.rstrip() for line in code.splitlines())
    return f"```c\n{code}\n```" if code.strip() else ""


def html_to_markdown(html: str, selector: str) -> str:
    if BeautifulSoup is None:
        raise PageUnavailable("beautifulsoup4 is not installed")
    soup = BeautifulSoup(html, "html.parser")
    root = soup.select_one(selector) or soup.select_one("#main") or soup.body
    if root is None:
        raise PageUnavailable(f"no element matches {selector!r}")

    for sel in NOISE_SELECTORS:
        for el in root.select(sel):
            el.decompose()

    out: list[str] = []

    def walk(container: Tag) -> bool:
        """Append blocks; return False once a 'stop' heading is reached."""
        for el in container.children:
            if not isinstance(el, Tag):
                continue
            name = el.name
            classes = el.get("class") or []
            if name in ("h1", "h2", "h3", "h4"):
                title = _text(el)
                if not title:
                    continue
                if STOP_HEADINGS.match(title):
                    return False
                level = {"h1": "#", "h2": "##", "h3": "###", "h4": "####"}[name]
                out.append(f"{level} {title}")
            elif name == "p":
                txt = _inline(el).strip()
                if txt:
                    out.append(re.sub(r"[ \t]+", " ", txt))
            elif name == "pre" or "w3-code" in classes:
                block = _code_block(el)
                if block:
                    out.append(block)
            elif name in ("ul", "ol"):
                items = [re.sub(r"[ \t]+", " ", _inline(li).strip()) for li in el.find_all("li", recursive=False)]
                bullet = "-" if name == "ul" else "1."
                out.extend(f"{bullet} {it}" for it in items if it)
            elif name == "table":
                rows = [[_escape_cell(_text(c)) for c in tr.find_all(["th", "td"])] for tr in el.find_all("tr")]
                rows = [r for r in rows if any(r)]
                if rows:
                    width = max(len(r) for r in rows)
                    rows = [r + [""] * (width - len(r)) for r in rows]
                    # One block: a blank line between rows would end the table.
                    out.append("\n".join(["| " + " | ".join(rows[0]) + " |", "|" + " --- |" * width,
                                          *("| " + " | ".join(r) + " |" for r in rows[1:])]))
            elif name == "hr":
                continue
            elif name in ("div", "section", "article", "span"):
                if not walk(el):
                    return False
        return True

    walk(root)

    md = "\n\n".join(block for block in out if block.strip())
    md = re.sub(r"\n{3,}", "\n\n", md).strip()
    if len(md) < 200:
        raise PageUnavailable("extracted article text is suspiciously short; page layout may have changed")
    return md


# --------------------------------------------------------------------------- #
# Cache
# --------------------------------------------------------------------------- #
FRONT_MATTER_RE = re.compile(r"^---\n(.*?)\n---\n?", re.S)


@dataclass
class CachedPage:
    markdown: str
    fetched_at: datetime | None
    urls: list[str]


def read_cache(path: Path) -> CachedPage | None:
    if not path.exists():
        return None
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        log.warning("cannot read cache %s: %s", path, exc)
        return None
    meta: dict[str, str] = {}
    m = FRONT_MATTER_RE.match(raw)
    if m:
        for line in m.group(1).splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip()] = v.strip().strip('"')
        raw = raw[m.end():]
    fetched = None
    if meta.get("fetched_at"):
        try:
            fetched = datetime.fromisoformat(meta["fetched_at"])
        except ValueError:
            pass
    body = raw.strip()
    if not body:
        return None
    return CachedPage(body, fetched, [u for u in meta.get("source_urls", "").split(" ") if u])


def write_cache(path: Path, markdown: str, urls: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    content = (
        "---\n"
        f"source_urls: {' '.join(urls)}\n"
        f"fetched_at: {now}\n"
        "license_note: Content (c) W3Schools. Cached for local, personal indexing only.\n"
        "---\n\n"
        f"{markdown}\n"
    )
    tmp = path.with_suffix(".md.tmp")
    tmp.write_text(content, encoding="utf-8")
    tmp.replace(path)  # atomic: never leaves a half-written cache file


# --------------------------------------------------------------------------- #
# Theory resolution: live -> cache -> metadata
# --------------------------------------------------------------------------- #
@dataclass
class Theory:
    source: str  # "live" | "cache" | "metadata"
    markdown: str
    urls: list[str] = field(default_factory=list)
    fetched_at: str | None = None
    note: str | None = None


@dataclass
class Page:
    url: str
    markdown: str
    source: str  # "live" | "cache"
    fetched_at: str | None


class TheoryResolver:
    """Resolves theory text per W3Schools *page*, not per node: several nodes share a
    page (if / else-if / else, switch / case, ...), so each page is fetched and cached
    once per run and stored as web_references/<page>.md."""

    def __init__(self, cache_dir: Path, offline: bool, refresh: bool, max_age: timedelta):
        self.cache_dir = cache_dir
        self.offline = offline or BeautifulSoup is None
        self.refresh = refresh
        self.max_age = max_age
        self._last_request = 0.0
        self._pages: dict[str, Page | None] = {}   # memo for this run
        self._errors: dict[str, str] = {}
        self.stats = {"live": 0, "cache": 0, "missing": 0}
        if BeautifulSoup is None and not offline:
            log.warning("beautifulsoup4 not installed - skipping live scraping (pip install beautifulsoup4).")

    @staticmethod
    def cache_name(url: str) -> str:
        slug = re.sub(r"[^a-z0-9_]+", "_", url.rstrip("/").rsplit("/", 1)[-1].removesuffix(".php").lower())
        return f"{slug or 'page'}.md"

    def _polite_wait(self) -> None:
        wait = POLITE_DELAY_S - (time.monotonic() - self._last_request)
        if wait > 0:
            time.sleep(wait)
        self._last_request = time.monotonic()

    def page(self, url: str, selector: str) -> Page | None:
        if url in self._pages:
            return self._pages[url]
        cache_path = self.cache_dir / self.cache_name(url)
        cached = read_cache(cache_path)
        fresh = (
            cached is not None
            and cached.fetched_at is not None
            and datetime.now(timezone.utc) - cached.fetched_at < self.max_age
        )
        result: Page | None = None

        if not self.offline and not (fresh and not self.refresh):
            self._polite_wait()
            try:
                md = html_to_markdown(fetch_html(url), selector)
                write_cache(cache_path, md, [url])
                result = Page(url, md, "live", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                log.info("  live:  %s -> %s", url, cache_path.name)
            except NetworkUnavailable as exc:
                log.warning("  network unavailable (%s) - switching to offline mode for the rest of this run.", exc)
                self.offline = True
                self._errors[url] = f"network unavailable: {exc}"
            except PageUnavailable as exc:
                log.warning("  could not use %s: %s", url, exc)
                self._errors[url] = f"page unavailable: {exc}"
            except Exception as exc:  # never let one bad page abort the whole build
                log.exception("  unexpected error scraping %s", url)
                self._errors[url] = f"unexpected error: {exc}"

        if result is None and cached is not None:
            result = Page(url, cached.markdown, "cache", cached.fetched_at.isoformat() if cached.fetched_at else None)
            log.info("  cache: %s%s", cache_path.name, " (fresh)" if fresh else "")

        self.stats["live" if result and result.source == "live" else "cache" if result else "missing"] += 1
        self._pages[url] = result
        return result

    def resolve(self, node: dict[str, Any]) -> Theory:
        ref = node["w3schoolsReference"]
        selector = ref.get("contentSelector", "#main")
        primary = self.page(ref["url"], selector)
        if primary is None:
            log.info("  metadata: no web content for %s, using the node's own JSON metadata", ref["url"])
            note = self._errors.get(ref["url"], "offline, no cache")
            return Theory("metadata", metadata_theory(node), [ref["url"]], None, note)

        sections = [clean_theory(primary.markdown)]
        urls = [primary.url]
        for extra in ref.get("additionalUrls", []):
            page = self.page(extra, selector)
            if page is None:
                log.info("  skipping additional page %s (not available)", extra)
                continue
            sections.append(f"---\n\n_Source: {extra}_\n\n{clean_theory(page.markdown)}")
            urls.append(extra)
        note = "; ".join(f"{u}: {self._errors[u]}" for u in urls if u in self._errors) or None
        return Theory(primary.source, "\n\n".join(sections), urls, primary.fetched_at, note)


# --------------------------------------------------------------------------- #
# Theory cleanup: keep the C, drop the W3Schools website around it
# --------------------------------------------------------------------------- #
# SeeC teaches C on its own node canvas, so anything about installing C, using an IDE or terminal,
# W3Schools' online editor and interactive widgets, or its chapter-by-chapter course doesn't apply.
# The cached pages are left untouched; this runs on every build, for cached and freshly fetched
# pages alike. (Setup instructions stay in the cache for a possible future "set up C" level.)

# Whole sections about setting up C or W3Schools' interactive widgets.
_SKIP_SECTION = re.compile(r"^(install\b|visuali[sz]e\b|get started\b|.*\bquickstart\b)", re.I)
# Labels left behind by the widgets and screenshots ("Code", "Output", "Result:").
_WIDGET_LABELS = {"code", "code:", "output", "output:", "explanation", "variables", "how c decides", "result", "result:"}
# Sentences that only make sense on the W3Schools website or in its course.
_DROP_SENTENCE = re.compile(
    r"\bchapters?\b|\bthis tutorial\b|\bour (?:online )?c "
    r"(?:editor|reference)|\btry it yourself\b|\bw3schools\b|\bonline c editor\b|code::blocks|\bbuild and run\b"
    r"|\b(?:choose|step through)\b[^.]*\bbelow\b|\byou will learn (?:more )?about\b|\bdon'?t worry\b"
    r"|\b(?:install|download)\w*\b[^.]*\b(?:compiler|ide|editor|c)\b|\bxcode\b|\bmingw\b|\bterminal\b",
    re.I)
_CHAPTER_ASIDE = re.compile(r"\s*\([^()]*\bchapter\b[^()]*\)")
# Course references attached to real C content: trim the reference, keep the content.
_TRIM_REFERENCES = [
    (re.compile(r",?\s*which you will learn (?:more )?about in (?:a|the) (?:later|next) chapter", re.I), ""),
    (re.compile(r",?\s*like in the [\w ]+ chapter(?=[.!?])", re.I), ""),
    (re.compile(r"\bYou learned from the \w+ chapter that you can\b"), "You can"),
    (re.compile(r"\bAs explained in the \w+ chapter, a\b"), "A"),
]
# Rewrites where dropping a sentence would leave the next one dangling.
_REWRITES = [
    ("You have already seen the `break` statement used in an earlier chapter of this tutorial. "
     "It was used to \"jump out\" of a `switch` statement.",
     "The `break` statement is also used to \"jump out\" of a `switch` statement."),
    ("In this tutorial, we will focus on the most basic ones:", "The most basic ones are:"),
    ("Don't worry if you don't understand how `#include <stdio.h>` works. Just think of it as something that "
     "(almost) always appears in your program.",
     "Almost every C program starts with this line, because it is what makes `printf()` and `scanf()` "
     "available."),
]
_SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z*`\"(])")
_LABEL_ONLY = re.compile(r"^(?:[-*]\s*)?(?:\*\*[^*]+:\*\*|\*\*[^*]+\*\*:?)?\s*$")


def _clean_paragraph(block: str) -> str:
    if block.lstrip().startswith(("```", "|", "#")):
        return block  # code, tables and headings are kept as they are
    prefix_match = re.match(r"^(\s*(?:[-*]|\d+\.)\s+)", block)
    prefix = prefix_match.group(1) if prefix_match else ""
    body = _CHAPTER_ASIDE.sub("", block[len(prefix):])
    sentences = _SENTENCE_SPLIT.split(body)
    kept = [s for s in sentences if not _DROP_SENTENCE.search(s)]
    text = " ".join(kept).strip()
    # A bold lead-in such as "**Tip:**" goes only when the sentence after it was removed;
    # one that introduces real content ("**Good to Remember:**" before a list) stays.
    if not text or (len(kept) < len(sentences) and _LABEL_ONLY.match(text)):
        return ""
    return prefix + text


def _clean_tables(blocks: list[str]) -> list[str]:
    """Joins table rows split by blank lines (pages cached before the scraper kept them together) and
    drops columns whose cells are all empty (W3Schools' "Try it" buttons)."""
    joined: list[str] = []
    for block in blocks:
        if block.startswith("|") and joined and joined[-1].startswith("|"):
            joined[-1] += "\n" + block
        else:
            joined.append(block)
    for i, block in enumerate(joined):
        if not block.startswith("|"):
            continue
        # C's own | in a cell (`x |= 3`) must be escaped, or it splits the cell.
        block = re.sub(r"(?<!\\)\|(?==)", r"\\|", block)
        rows = [[c.strip() for c in re.split(r"(?<!\\)\|", row.strip())[1:-1]] for row in block.split("\n")]
        if len(rows) < 3:
            continue
        width = len(rows[0])
        # `x = x | 3`: the one unescaped | left in a row with a cell too many.
        rows = [r if len(r) <= width else [*r[:width - 2], f"{r[width - 2]} \\| {r[width - 1]}", *r[width:]] for r in rows]
        keep = [c for c in range(width) if any(c < len(r) and r[c] for r in rows[2:])]
        joined[i] = "\n".join("| " + " | ".join(r[c] if c < len(r) else "" for c in keep) + " |" for r in rows)
    return joined


def clean_theory(markdown: str) -> str:
    """W3Schools theory reduced to the C itself: no setup or IDE instructions, no online-editor or
    widget leftovers, no references to other chapters of their course."""
    for old, new in _REWRITES:
        markdown = markdown.replace(old, new)
    for pattern, replacement in _TRIM_REFERENCES:  # also reaches table cells, which step 2 leaves alone
        markdown = pattern.sub(replacement, markdown)

    # 1. Drop whole sections about installing C, IDEs and quickstarts, and widget "Visualize" sections.
    out_lines, skip_level = [], 0
    for line in markdown.splitlines():
        heading = re.match(r"^(#{2,6})\s+(.*)$", line)
        if heading:
            level = len(heading.group(1))
            if skip_level and level > skip_level:
                continue
            skip_level = level if _SKIP_SECTION.match(heading.group(2).strip()) else 0
        if not skip_level:
            out_lines.append(line)

    # 2. Clean paragraph by paragraph, keeping code blocks whole.
    blocks: list[str] = []
    current: list[str] = []
    in_code = False
    for line in out_lines:
        if line.lstrip().startswith("```"):
            in_code = not in_code
        if not line.strip() and not in_code:
            if current:
                blocks.append("\n".join(current))
                current = []
            continue
        current.append(line)
    if current:
        blocks.append("\n".join(current))
    blocks = _clean_tables(blocks)

    cleaned: list[str] = []
    for i, block in enumerate(blocks):
        label = block.strip().lower()
        if label in _WIDGET_LABELS:
            following = blocks[i + 1].lstrip() if i + 1 < len(blocks) else ""
            if not following.startswith("```"):
                continue  # a widget or screenshot label with nothing to show
        block = _clean_paragraph(block)
        if block:
            cleaned.append(block)

    # 3. Drop headings left with nothing under them.
    result: list[str] = []
    for i, block in enumerate(cleaned):
        heading = re.match(r"^(#{1,6})\s", block)
        if heading:
            nxt = cleaned[i + 1] if i + 1 < len(cleaned) else None
            nxt_heading = re.match(r"^(#{1,6})\s", nxt) if nxt else None
            if nxt is None or (nxt_heading and len(nxt_heading.group(1)) <= len(heading.group(1))):
                continue
        result.append(block)
    return "\n\n".join(result)


def metadata_theory(node: dict[str, Any]) -> str:
    """Theory section built only from registry data — the last-resort fallback."""
    parts = [node["description"]]
    template = node["cCodeTemplate"]
    if template.get("completeProgram"):
        parts.append("Example program:\n\n```c\n" + template["completeProgram"].rstrip() + "\n```")
    if node.get("commonMistakes"):
        parts.append("Watch out for:\n\n" + "\n".join(f"- {m}" for m in node["commonMistakes"]))
    parts.append(
        f"_Full W3Schools reference ({node['w3schoolsReference']['topic']}) was not available "
        f"offline: {node['w3schoolsReference']['url']}_"
    )
    return "\n\n".join(parts)


# --------------------------------------------------------------------------- #
# Markdown document generation
# --------------------------------------------------------------------------- #
def _yaml_scalar(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    if value is None:
        return "null"
    return json.dumps(str(value), ensure_ascii=False)  # JSON strings are valid YAML


def _yaml_list(values: Iterable[Any]) -> str:
    return "[" + ", ".join(_yaml_scalar(v) for v in values) + "]"


def _code(text: str, lang: str = "c") -> str:
    return f"```{lang}\n{text.rstrip()}\n```"


def _escape_cell(value: Any) -> str:
    return str(value if value is not None else "").replace("|", "\\|").replace("\n", " ")


def theory_markdown(node: dict[str, Any], theory: Theory) -> str:
    """The level's Theory as shown in the app: SeeC's own note first, then the cleaned
    concept text, with its headings demoted to nest under "## Theory" (# -> ###)."""
    parts = [node["theoryNote"].strip()] if node.get("theoryNote") else []
    parts.append(re.sub(r"^(#{1,4}) ", lambda m: "#" * min(len(m.group(1)) + 2, 6) + " ", theory.markdown, flags=re.M))
    return "\n\n".join(parts).strip()


def write_theory_bundle(path: Path, entries: dict[str, dict[str, Any]], partial: bool) -> None:
    """src/data/theory.json: {levelId: {title, url, source, markdown}}, bundled by the app."""
    if partial and path.exists():  # --only: keep the other levels
        try:
            entries = {**json.loads(path.read_text(encoding="utf-8")).get("levels", {}), **entries}
        except (OSError, ValueError):
            pass
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps({"note": "Generated by rag/registry_to_markdown.py (npm run generate-docs). Do not edit or commit.",
                       "levels": entries}, indent=1, ensure_ascii=False) + "\n"
    if not path.exists() or path.read_text(encoding="utf-8") != text:
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(path)
    log.info("theory bundle: %d level(s) -> %s", len(entries), path)


def build_document(node: dict[str, Any], theory: Theory, ordered_ids: list[str]) -> str:
    """One self-contained Markdown file per node. Each '##' section is a natural
    chunk boundary for the ChromaDB splitter; front matter becomes chunk metadata."""
    nid = node["id"]
    idx = ordered_ids.index(nid)
    template = node["cCodeTemplate"]
    ref = node["w3schoolsReference"]
    steps = node["tutorialSteps"]

    front = {
        "doc_id": f"node::{nid}",
        "node_id": nid,
        "seec_node_type": node.get("seecNodeType", ""),
        "display_name": node["displayName"],
        "category": node["category"],
        "level_index": node["levelIndex"],
        "difficulty": node.get("difficulty", "beginner"),
        "w3schools_url": ref["url"],
        "w3schools_topic": ref["topic"],
        "theory_source": theory.source,
        "theory_fetched_at": theory.fetched_at,
        # "curated" when node_tutorials.json covers the node fully, else what was auto-generated.
        "content_origin": "curated" if not node.get("autoGenerated") else "auto: " + ", ".join(node["autoGenerated"]),
        "total_xp": sum(int(s.get("xpReward", 10)) for s in steps),
    }
    lines = ["---"]
    lines += [f"{k}: {_yaml_scalar(v)}" for k, v in front.items()]
    lines.append(f"prerequisites: {_yaml_list(node.get('prerequisites', []))}")
    lines.append(f"required_headers: {_yaml_list(template.get('requiredHeaders', []))}")
    lines.append(f"previous_level: {_yaml_scalar(ordered_ids[idx - 1] if idx > 0 else None)}")
    lines.append(f"next_level: {_yaml_scalar(ordered_ids[idx + 1] if idx + 1 < len(ordered_ids) else None)}")
    lines.append("---")

    body: list[str] = [
        (f"# {node['displayName']} (taught in the {node['taughtIn'].removesuffix('_node').replace('_', ' ').title()} level)" if node.get("taughtIn")
         else f"# Level {node['levelIndex']}: {node['displayName']}"),
        f"**Category:** {node['category']} · **SeeC node:** `{node.get('seecNodeType', nid)}` · "
        f"**Difficulty:** {node.get('difficulty', 'beginner')}",
        "## What it does",
        node["description"],
    ]

    if node.get("learningObjectives"):
        body += ["## Learning objectives", "\n".join(f"- {o}" for o in node["learningObjectives"])]

    # Generated C
    body.append("## C code generated by this node")
    body.append(_code(template["template"]))
    for variant in template.get("variants", []):
        body.append(f"When {variant['when']}:")
        body.append(_code(variant["template"]))
    body.append("Placeholders: `{{field}}` is replaced with that field's value, `{{body}}` with the "
                "nested statements (one level deeper) and `{{indent}}` with the current indentation.")
    fallbacks = [(f["label"], f["fallbackWhenEmpty"]) for f in node["fields"] if f.get("fallbackWhenEmpty")]
    if fallbacks:
        body.append("If a field is left empty, SeeC uses: "
                    + ", ".join(f"{label} → `{value}`" for label, value in fallbacks) + ".")
    if template.get("requiredHeaders"):
        body.append("Requires: " + ", ".join(f"`#include <{h}>`" for h in template["requiredHeaders"]))
    if template.get("exampleOutput"):
        body += ["With the default field values:", _code(template["exampleOutput"])]
    if template.get("completeProgram"):
        body += ["### Example program", _code(template["completeProgram"])]
    if node.get("syntax"):
        patterns = node["syntax"] + ([node["tailSyntax"]] if node.get("tailSyntax") else [])
        body += ["### C patterns SeeC recognises when importing code",
                 "\n".join(f"- `{p}`" for p in patterns)]

    # Fields
    body.append("## Fields")
    if node["fields"]:
        rows = ["| Key | Label | Input | Default | Required | Help |", "| --- | --- | --- | --- | --- | --- |"]
        for f in node["fields"]:
            input_type = f["inputType"] + (f" ({', '.join(f['options'])})" if f.get("options") else "")
            rows.append("| " + " | ".join(_escape_cell(x) for x in (
                f"`{f['key']}`", f["label"], input_type, f.get("defaultValue", ""),
                "yes" if f.get("required") else "no", f.get("helpText", ""),
            )) + " |")
        body.append("\n".join(rows))
    else:
        body.append("This node has no editable fields.")

    # Handles
    body.append("## Connection handles")
    rows = ["| Direction | Handle id | Label | Carries | Position | Notes |", "| --- | --- | --- | --- | --- | --- |"]
    for direction in ("inputs", "outputs"):
        for h in node["handles"][direction]:
            carries = ", ".join(h.get("allowedTypes") or [h["dataType"]])
            note = h.get("description", "")
            if h.get("maxConnections"):
                note = f"max {h['maxConnections']} connection(s). {note}".strip()
            rows.append("| " + " | ".join(_escape_cell(x) for x in (
                "input" if direction == "inputs" else "output", f"`{h['id']}`", h["label"],
                carries, h.get("position", ""), note,
            )) + " |")
    body.append("\n".join(rows) if len(rows) > 2 else "This node has no handles.")

    # Tutorial
    body.append("## Tutorial walkthrough")
    for n, step in enumerate(steps, 1):
        lines_ = [f"{n}. **{step['stepType'].capitalize()}** — {step['instructionText']}"]
        if step.get("why"):
            lines_.append(f"   - Why: {step['why']}")
        if step.get("hint"):
            lines_.append(f"   - Hint: {step['hint']}")
        for c in step.get("connections") or ([step["connection"]] if step.get("connection") else []):
            lines_.append(f"   - Connect `{c['fromNodeType']}.{c['fromHandle']}` → `{c['toNodeType']}.{c['toHandle']}`")
        if step.get("expectedFields"):
            for key, pattern in step["expectedFields"].items():
                lines_.append(f"   - Field `{key}` must match (regex): `{pattern}`")
        elif step.get("fieldKey"):
            lines_.append(f"   - Field: `{step['fieldKey']}`")
        if step.get("expectedValue") is not None and not step.get("expectedFields"):
            what = "program output" if step["stepType"] == "execute" else "value"
            lines_.append(f"   - Expected {what} (regex): `{step['expectedValue']}`")
        lines_.append(f"   - UI target: `{step['targetSelector']}` · XP: {step.get('xpReward', 10)}")
        body.append("\n".join(lines_))

    if node.get("commonMistakes"):
        body += ["## Common mistakes", "\n".join(f"- {m}" for m in node["commonMistakes"])]

    # Theory
    source_label = {
        "live": "scraped from W3Schools during this build",
        "cache": "from the local W3Schools cache",
        "metadata": "from SeeC's own node metadata (W3Schools content unavailable)",
    }[theory.source]
    body.append(f"## Theory: {ref['topic']}")
    body.append(f"_Source: {source_label}. Reference: {ref['url']}_")
    body.append(theory_markdown(node, theory))

    text = "\n\n".join(body).rstrip() + "\n"
    # Hash of the content (no timestamps) so the indexer can skip unchanged documents.
    lines.insert(-1, f"content_hash: {_yaml_scalar(hashlib.sha256(text.encode('utf-8')).hexdigest()[:16])}")
    return "\n".join(lines) + "\n\n" + text


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #
def parse_args(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Build the SeeC RAG knowledge base from node_registry.json.")
    p.add_argument("--registry", type=Path, default=SCRIPT_DIR / "node_registry.json")
    p.add_argument("--schema", type=Path, default=SCRIPT_DIR / "nodeRegistrySchema.json")
    p.add_argument("--out", type=Path, default=SCRIPT_DIR / "knowledge_base",
                   help="Knowledge base root; writes node_registry/ and web_references/ under it.")
    p.add_argument("--online", action="store_true",
                   help="Scrape pages that are missing from the cache or older than --max-age-days. "
                        "Without it (or --refresh) the build uses the local cache only.")
    p.add_argument("--offline", action="store_true", help="Never use the network (the default; kept for old scripts).")
    p.add_argument("--refresh", action="store_true", help="Re-scrape every page, even if the cache is fresh.")
    p.add_argument("--theory-bundle", type=Path, default=THEORY_BUNDLE,
                   help="Where to write the app's bundled Theory (default src/data/theory.json).")
    p.add_argument("--max-age-days", type=float, default=30, help="Cache freshness window (default 30).")
    p.add_argument("--only", nargs="+", metavar="NODE_ID", help="Process only these node ids.")
    p.add_argument("-v", "--verbose", action="store_true")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(levelname)-7s %(message)s")
    # Windows consoles default to cp1252; keep log output from crashing on non-ASCII.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")

    nodes = load_registry(args.registry, args.schema)
    ordered_ids = [n["id"] for n in nodes]
    if args.only:
        unknown = set(args.only) - set(ordered_ids)
        if unknown:
            log.error("unknown node id(s): %s", ", ".join(sorted(unknown)))
            return 2
        nodes = [n for n in nodes if n["id"] in args.only]

    docs_dir = args.out / "node_registry"
    cache_dir = args.out / "web_references"
    docs_dir.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)

    use_network = (args.online or args.refresh) and not args.offline
    resolver = TheoryResolver(cache_dir, not use_network, args.refresh, timedelta(days=args.max_age_days))
    bundle: dict[str, dict[str, Any]] = {}
    manifest: list[dict[str, Any]] = []
    written: set[str] = set()
    failures = changed = 0

    for node in nodes:
        log.info("[level %d] %s", node["levelIndex"], node["id"])
        try:
            theory = resolver.resolve(node)
            doc = build_document(node, theory, ordered_ids)
            ref = node["w3schoolsReference"]
            bundle[node["id"]] = {"title": ref["topic"], "url": ref["url"], "source": theory.source,
                                  "markdown": theory_markdown(node, theory)}
            out_path = docs_dir / f"{node['levelIndex']:03d}_{node['id']}.md"
            written.add(out_path.name)
            if not out_path.exists() or out_path.read_text(encoding="utf-8") != doc:
                tmp = out_path.with_suffix(".md.tmp")
                tmp.write_text(doc, encoding="utf-8")
                tmp.replace(out_path)
                changed += 1
            manifest.append({
                "node_id": node["id"],
                "level_index": node["levelIndex"],
                "file": out_path.relative_to(args.out).as_posix(),
                "theory_source": theory.source,
                "content_hash": re.search(r'^content_hash: "(\w+)"', doc, re.M).group(1),
                "note": theory.note,
            })
        except Exception:
            failures += 1
            log.exception("  failed to build document for %s", node["id"])

    # Nodes removed or renumbered in Nodes.tsx must not linger in the vector index.
    removed = 0
    if not args.only and not failures:
        for stale in docs_dir.glob("*.md"):
            if stale.name not in written:
                stale.unlink()
                removed += 1
                log.info("removed stale document %s", stale.name)

    write_theory_bundle(args.theory_bundle, bundle, partial=bool(args.only))

    manifest_path = args.out / "manifest.json"
    if args.only and manifest_path.exists():  # keep the entries for nodes we skipped
        try:
            previous = json.loads(manifest_path.read_text(encoding="utf-8")).get("documents", [])
            done = {m["node_id"] for m in manifest}
            manifest = sorted([m for m in previous if m.get("node_id") not in done] + manifest,
                              key=lambda m: m.get("level_index", 0))
        except (OSError, ValueError):
            pass
    manifest_path.write_text(json.dumps({
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "mode": "offline" if resolver.offline else "online",
        "documents": manifest,
    }, indent=2), encoding="utf-8")

    counts = {s: sum(1 for m in manifest if m["theory_source"] == s) for s in ("live", "cache", "metadata")}
    pages = resolver.stats
    log.info("pages: %d scraped, %d from cache, %d unavailable", pages["live"], pages["cache"], pages["missing"])
    log.info("done: %d document(s) (%d changed, %d removed) - theory live %d, cache %d, metadata-only %d, failed %d",
             len(manifest), changed, removed, counts["live"], counts["cache"], counts["metadata"], failures)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
