#!/usr/bin/env python3
"""
guide_cards.py: the tutor's first, fast look-up (BM25, no network, no extra packages).

Two local sources, both generated from SeeC's real nodes:
  dataset_guide_cards.jsonl   worked guides: every node, library functions, classic programs, and
                              what SeeC doesn't do, and how to use the app: running, saving,
                              debugging, levels ... (written by scripts/build_guide_cards.ts)
  node_registry.json          each node's description, fields and common mistakes

find() ranks them and says how sure it is, which decides what the tutor does next:
  Match.exact      nearly the same question as a card's: the card itself can be the answer
  Match.coverage   share of the question's topic words the entry covers, rare words counting more.
                   From COVERED up, it is good reference text and nothing else is looked up.

CLI: python rag/guide_cards.py "how do I sort an array"
"""
from __future__ import annotations

import json
import math
import re
import threading
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
CARDS_PATH = SCRIPT_DIR / "dataset_guide_cards.jsonl"
REGISTRY_PATH = SCRIPT_DIR / "node_registry.json"

COVERED = 0.5          # Match.coverage from which an entry answers the question's topic
RELATED = 0.3         # Match.exact from which a whole program is close enough to be the model's example
DIRECT = 0.8           # Match.exact from which a card is the answer
DIRECT_TROUBLE = 0.95  # the same when the learner describes a problem of their own
MAX_DIRECT_CHARS = 160 # a longer question has details a ready-made card can't know about
BM25_K1, BM25_B = 1.4, 0.6

TOKEN_RE = re.compile(r"%\.?\d*l?[dfcs]\b|&&|\+\+|\|\||==|[a-z_][a-z0-9_]*|\b\d+d?\b|[&*^](?=\s|$)")
# if, for, while ... are ordinary English words unless they're clearly the C ones.
KEYWORD_RES = [
    # Things done in the app. Their words ("run", "node", "connect", "add") are otherwise ignored or
    # mean something else in a question about C.
    (re.compile(r"^(?:how (?:do|can|to|should) ?(?:i|you|we)? ?|where do i |i want to )(?:run|start|execute|compile)(?: (?:my|the|a|this|c))* (?:program|code|project|it)\W*$"), " apprun "),
    (re.compile(r"\brun button\b"), " apprun "),
    (re.compile(r"\bexplain button\b"), " appexplain "),
    (re.compile(r"(?:(?<=check)|(?<=chat)|(?<=stop)|(?<=hint)) button\b"), " "),
    (re.compile(r"\b(?:what(?:'s| is)|(?:how (?:do|can) i|how to) use|get(?:ting)? started with|what can i do (?:in|with)|what does) seec(?: do)?\W*$"), " appabout "),
    (re.compile(r"\b(?:start|launch|open|install) seec\W*$"), " appserver "),
    (re.compile(r"\.seec\b"), " appfile "),
    (re.compile(r"\bstop\b(?= (?:my|the|a|this) (?:running )?program\W*$)"), " appstop "),
    (re.compile(r"\b(?:add|place|put|drag|insert|find)\b(?=(?: [\w-]+){0,3} (?:nodes?|palette)\b)"), " appadd "),
    (re.compile(r"\b(?:connect|wire|link|join|attach)\b(?=(?: [\w-]+){0,4} nodes?\b)|\bhandles?\b"), " appconnect "),
    (re.compile(r"\b(?:disconnect|unlink)\b|\b(?:remove|delete|break|undo)\b(?=(?: \w+){0,2} (?:connections?|wires?|lines?|edges?)\b)"), " appunwire "),
    (re.compile(r"\b(?:delete|remove|erase)\b(?=(?: [\w-]+){0,2} nodes?\b)"), " appdelete "),
    (re.compile(r"\bstep(?:ping)? (?:into|over|out)\b|(?<=program )step by step\b|(?<=code )step by step\b|\bline by line\b|\bdebug(?:ger|ging)?(?: mode)?\b"), " appdebug "),
    (re.compile(r"\b(?:tutorial )?step(?= (?:pass|not pass|doesn'?t|won'?t|is not|isn'?t))|(?<=reset )(?:a |the |this )?step\b|(?<=skip )(?:a |the |this )?step\b|(?<=stuck on )(?:a |the |this )?step\b"), " appstep "),
    (re.compile(r"\bdo[\s-]+while\b"), " kwdowhile "),
    (re.compile(r"\belse[\s-]+if\b"), " kwelseif "),
    (re.compile(r"\bif[\s-]+else\b"), " kwif kwelse "),
    (re.compile(r"\belse\b"), " kwelse "),
    (re.compile(r"\bif\b(?=\s*\(|\s+(?:node|statement|condition|body|block)\b)|(?<=nested )if\b"), " kwif "),
    (re.compile(r"\bfor\b(?=\s*\(|\s+(?:node|loops?|statement)\b)"), " kwfor "),
    (re.compile(r"\bwhile\b(?=\s*\(|\s+(?:node|loops?|statement)\b)|(?<=between )while\b"), " kwwhile "),
]
IGNORE = set("""
a an and any are as at be been but by can could did do does each for from get give go goes had has have help
how i if im in into is it its just kind let like make makes making me more my need needs new of off on one
or our out please possible program programs project put say seec should show so some something tell than that
the their them then there these they thing this those to too up us use used uses using want was way we were
what when where which while who why will with work works would write writes writing you your c code
node nodes here connect connected connection wire next step level handle handles drag run runs explain mean means language programming beginner simple example about give inside create
""".split())
# Different words for the same idea become one word.
SAME = {w: group.split()[0] for group in (
    "max largest biggest maximum highest greatest larger", "min smallest minimum lowest",
    "input read reads reading take takes scan ask enter typed types typing keyboard",
    "string text word words name sentence", "print display output prints printing screen",
    "reverse backwards backward around", "average mean", "sum add total adding addition adds",
    "sort order arrange sorting sorted ascending", "search find finding locate look", "repeat loop loops repeating iterate again",
    "swap exchange interchange", "random dice rand", "function functions method", "constant fixed", "memory ram",
    "gcd hcf divisor", "character letter char letters characters", "pattern triangle pyramid",
    "number numbers integer integers", "element elements item items value values", "array arrays list",
    "2d matrix matrices grid table", "power exponent", "uppercase capital toupper", "library header headers libraries",
    "change update modify set", "free release", "bigger resize grow", "condition conditions", "thread threads multithreading pthread parallel",
    "website html webpage", "gui window windows button buttons graphics", "decimal decimals float double", "stop exit quit end",
    "length size count long", "second third fourth fifth", "compare comparing equal same", "join concatenate combine", "whole full entire", "xp points score", "light white", "dark black", "undo deleted mistake", "note comment comments",
) for w in group.split()}
TROUBLE_RE = re.compile(r"\b(my|mine|error|errors|wrong|crash\w*|bug|fix|fails?|failed|broken|stuck|not working|doesn'?t|isn'?t|won'?t)\b", re.I)
CODE_RE = re.compile(r"[;{}]|\n")
NUMBER_RE = re.compile(r"\b\d+\b")
FOLLOW_UP_RE = re.compile(r"^\s*(and|but|so|then|ok|okay|what about|how about)\b|\b(that|this|it|these|those)\b", re.I)


def tokens(text: str) -> list[str]:
    text = text.lower().replace("’", "'")
    for pattern, name in KEYWORD_RES:
        text = pattern.sub(name, text)
    out = []
    for w in TOKEN_RE.findall(text):
        if w in IGNORE:
            continue
        # "from 100 to 200" and "from 1 to 5" are the same topic; direct_answer compares the numbers.
        w = "0" if w.isdigit() else SAME.get(w, w)
        if len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
            w = SAME.get(w[:-1], w[:-1])
        out.append(w)
    return out


@dataclass
class Entry:
    id: str
    title: str
    kind: str                     # a card's category, or "registry"
    context: str                  # short reference text for the model
    answer: str = ""              # the finished guide card ('' for registry entries)
    numbers: frozenset[str] = frozenset()  # the numbers in the card's own questions
    asks: list[frozenset[str]] = field(default_factory=list, repr=False)
    counts: Counter = field(default_factory=Counter, repr=False)


@dataclass
class Match:
    entry: Entry
    score: float
    coverage: float
    exact: float


class GuideCards:
    def __init__(self, cards_path: Path = CARDS_PATH, registry_path: Path = REGISTRY_PATH) -> None:
        self.cards_path, self.registry_path = cards_path, registry_path
        self._lock = threading.Lock()
        self._signature: tuple = ()
        self._entries: list[Entry] = []
        self._idf: dict[str, float] = {}
        self._avg_len = 1.0
        self._unknown = 1.0       # weight of a word no entry has: the rarest of all
        self.node_names: list[str] = []

    @staticmethod
    def _mtime(path: Path) -> int:
        try:
            return path.stat().st_mtime_ns
        except OSError:
            return 0

    def refresh(self) -> None:
        """Loads the two files, again only when one of them has changed."""
        signature = (self._mtime(self.cards_path), self._mtime(self.registry_path))
        if signature == self._signature:
            return
        with self._lock:
            if signature == self._signature:
                return
            entries = self._load_cards()
            names, registry = self._load_registry()
            entries += registry
            df = Counter(w for e in entries for w in e.counts)
            n = max(1, len(entries))
            self._idf = {w: math.log(1 + (n - c + 0.5) / (c + 0.5)) for w, c in df.items()}
            self._unknown = math.log(1 + (n + 0.5) / 0.5)
            self._avg_len = sum(sum(e.counts.values()) for e in entries) / n or 1.0
            self._entries, self.node_names, self._signature = entries, names, signature

    def _load_cards(self) -> list[Entry]:
        if not self.cards_path.exists():
            return []
        out = []
        for line in self.cards_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            asks = [tokens(q) for q in row["questions"]]
            title = tokens(row["title"])
            goal = row["context"].split("\n")[1] if "\n" in row["context"] else ""
            # The title counts double: it names the topic; the goal only describes the example.
            counts = Counter(title + title + [w for a in asks for w in a] + tokens(goal))
            out.append(Entry(row["id"], row["title"], row["category"], row["context"], row["messages"][-1]["content"],
                             frozenset(NUMBER_RE.findall(" ".join(row["questions"]))),
                             [frozenset(a) for a in [*asks, title] if a], counts))
        return out

    def _load_registry(self) -> tuple[list[str], list[Entry]]:
        if not self.registry_path.exists():
            return [], []
        names: dict[str, None] = {}
        out = []
        for node in json.loads(self.registry_path.read_text(encoding="utf-8")).get("nodes", []):
            fields = ", ".join(f["label"] for f in node.get("fields", []))
            mistakes = " ".join(node.get("commonMistakes", [])[:2])
            context = (f"{node['displayName']} (SeeC lesson)\n{node['description'][:420]}"
                       + (f"\nFields: {fields}." if fields else "") + (f"\nCommon mistakes: {mistakes}" if mistakes else ""))
            out.append(Entry(node["id"], node["displayName"], "registry", context,
                             counts=Counter(tokens(node["displayName"]) * 2 + tokens(node["description"] + " " + mistakes))))
        # The palette's own names; a level title such as "2D Arrays" is not a node.
        for line in (self.cards_path.read_text(encoding="utf-8").splitlines() if self.cards_path.exists() else []):
            for name in json.loads(line)["nodes_needed"] if line.strip() else []:
                names.setdefault(name.split(" × ")[0])
        return sorted(names), out

    def find(self, question: str, k: int = 2) -> list[Match]:
        """The `k` best entries, best first. Only entries that share a topic word are returned."""
        self.refresh()
        q = set(tokens(question))
        if not q:
            return []
        weight = lambda w: self._idf.get(w, self._unknown)
        total = sum(map(weight, q))
        found = []
        for e in self._entries:
            shared = q & e.counts.keys()
            if not shared:
                continue
            norm = BM25_K1 * (1 - BM25_B + BM25_B * sum(e.counts.values()) / self._avg_len)
            score = sum(weight(w) * e.counts[w] * (BM25_K1 + 1) / (e.counts[w] + norm) for w in shared)
            # How alike the question and the closest way of asking for this card are (both directions).
            exact = max((2 * sum(map(weight, q & a)) / (total + sum(map(weight, a))) for a in e.asks), default=0.0)
            # Asked almost word for word counts more than sharing a few words with a long entry.
            found.append(Match(e, score * (1 + exact) ** 2, sum(map(weight, shared)) / total, exact))
        # The very question of a card comes first, whatever else shares its words.
        found.sort(key=lambda m: (m.exact < 0.999, -m.score, m.entry.id))
        return found[:k]

    def direct_answer(self, question: str, matches: list[Match], follow_up: bool = False) -> Entry | None:
        """The card that already answers this question, or None when the model should write the answer:
        the match isn't clear, the question has code or details of its own, or it refers back to
        an earlier message ("can you explain that?")."""
        best = next((m for m in matches if m.entry.answer), None)
        if best is None or best is not matches[0] or len(question) > MAX_DIRECT_CHARS or CODE_RE.search(question):
            return None
        if follow_up and FOLLOW_UP_RE.search(question):
            return None
        if not set(NUMBER_RE.findall(question)) <= best.entry.numbers:
            return None  # the learner wants other numbers than the card's example
        # "How do I save my project?" is no trouble: "my" only matters in questions about C code.
        trouble = TROUBLE_RE.search(question) and best.entry.kind != "app"
        needed = DIRECT_TROUBLE if trouble else DIRECT
        # Every topic word must be the card's too: "sort an array of strings" isn't "sort an array".
        return best.entry if best.exact >= needed and best.coverage > 0.999 else None

    def app_facts(self) -> str:
        """What the app can do, one line per topic (for Online mode, where a longer prompt costs little)."""
        self.refresh()
        return "\n".join(["How the SeeC app works. This list is complete: never mention a button, view or feature of "
                          "SeeC that isn't in it; if they ask for one, say SeeC doesn't have it.", *(
            f"- {e.title}: {' '.join(e.context.splitlines()[1:])}" for e in self._entries if e.kind == "app")])

    def names_line(self) -> str:
        self.refresh()
        return ("SeeC's only nodes are: " + ", ".join(self.node_names) + ". Never name any other node."
                if self.node_names else "")

    def stats(self) -> dict[str, int]:
        self.refresh()
        return {"cards": sum(1 for e in self._entries if e.answer), "entries": len(self._entries)}


if __name__ == "__main__":
    import sys
    import time
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    cards = GuideCards()
    cards.refresh()
    question = " ".join(sys.argv[1:]) or "how do I sort an array"
    start = time.perf_counter()
    matches = cards.find(question, k=4)
    print(f"{(time.perf_counter() - start) * 1000:.1f} ms, {cards.stats()}")
    for m in matches:
        print(f"{m.score:6.1f}  coverage {m.coverage:.2f}  exact {m.exact:.2f}  {m.entry.id}: {m.entry.title}")
    direct = cards.direct_answer(question, matches)
    print("answers directly:", direct.id if direct else "no, the model writes the answer")
    print(cards.names_line())
