#!/usr/bin/env python3
"""
rag_pipeline.py — retrieval over SeeC's knowledge base for the local tutor.

Finds the passages of the Markdown knowledge base (./knowledge_base/node_registry/*.md, written
by registry_to_markdown.py) that best match a learner's question, favouring the level they're
playing.

  Default    keyword search. It needs nothing extra, picks up new or changed documents on the
             next request, and leaves the laptop's memory to the AI model.
  Optional   vector search with ChromaDB, matching by meaning rather than words. Turn it on with
             SEEC_VECTOR_SEARCH=on and run `npm run index-kb` once while online. Worth it with
             many more lessons, overlapping topics, or plenty of free RAM.

  Chunking   one chunk per "##" section; the long W3Schools theory section is split further
             (~900 characters, never inside a code block). Each chunk starts with
             "<node> / <section>" so the embedding knows what it is about.
  Index      persistent at ./knowledge_base/chroma, embedded with ChromaDB's default model
             (all-MiniLM-L6-v2 via ONNX, ~80 MB, downloaded once). Only documents whose
             content_hash changed are re-embedded; removed nodes are dropped.
  Retrieval  up to 2 hits from the current level, then the best hits from all levels,
             trimmed to a character budget that fits a 2048-token model context.
  Fallback   if chromadb or the embedding model is unavailable, keyword search over the same
             chunks is used instead.
  Offline    the tutor server never downloads anything. `npm run index-kb` (--build) fetches the
             embedding model (resumable) and builds the index once; after that it's fully offline.

CLI:
  python rag/rag_pipeline.py --build          (= npm run index-kb)
  python rag/rag_pipeline.py --reindex
  python rag/rag_pipeline.py --query "what does \\n do" --level printf_node
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

log = logging.getLogger("rag_pipeline")

SCRIPT_DIR = Path(__file__).resolve().parent
DOCS_DIR = SCRIPT_DIR / "knowledge_base" / "node_registry"
CHROMA_DIR = SCRIPT_DIR / "knowledge_base" / "chroma"
COLLECTION = "seec_knowledge_v1"
CHUNK_CHARS = 900

# Vector search (ChromaDB + a ~80 MB embedding model) is optional and off by default: keyword
# search covers SeeC's lessons well and leaves the laptop's memory to the AI model.
# SEEC_VECTOR_SEARCH=on turns it on (then run `npm run index-kb` once while online).
KEYWORD_ONLY_STATUS = "keyword search (vector search is off)"


def env_value(name: str) -> str | None:
    """An environment variable, else the same name from the repo's .env (as server.ts loads it).
    Surrounding quotes are dropped, like createGeminiClient() in server/aiProviders.ts."""
    value = os.environ.get(name)
    env_file = SCRIPT_DIR.parent / ".env"
    if not value and env_file.is_file():
        for line in env_file.read_text(encoding="utf-8", errors="replace").splitlines():
            key, sep, rest = line.strip().removeprefix("export ").partition("=")
            if not sep or key.strip() != name:
                continue
            rest = rest.strip()
            # dotenv rules: a quoted value ends at its closing quote; an unquoted one at " #".
            if rest[:1] in ("'", '"') and rest[0] in rest[1:]:
                value = rest[1:rest.index(rest[0], 1)]
            else:
                value = re.split(r"\s+#", rest, maxsplit=1)[0]
            break
    value = (value or "").strip().strip("'\"")
    return value or None


def vector_search_enabled() -> bool:
    return (env_value("SEEC_VECTOR_SEARCH") or "off").lower() in ("on", "1", "true", "yes")


DEFAULT_BUDGET_CHARS = 2400  # ~650 tokens: leaves room for the question and answer in n_ctx=2048

# --------------------------------------------------------------------------- #
# Embedding model (all-MiniLM-L6-v2, ONNX): where ChromaDB looks for it, and a download that
# survives slow or dropping connections. ChromaDB's own downloader starts from zero after any
# failure; this one resumes, checks the same SHA-256, and unpacks into ChromaDB's cache, so
# ChromaDB finds the model and never downloads anything itself.
# --------------------------------------------------------------------------- #
def _embedding_spec(ask_chromadb: bool = False) -> dict[str, Any]:
    """Where the model lives and where it comes from. ChromaDB's own values are preferred (in
    case a release changes them) when it's already imported or `ask_chromadb` is set; importing
    it takes seconds, so the quick readiness check doesn't do that on its own."""
    spec = {
        "dir": Path.home() / ".cache" / "chroma" / "onnx_models" / "all-MiniLM-L6-v2",
        "url": "https://chroma-onnx-models.s3.amazonaws.com/all-MiniLM-L6-v2/onnx.tar.gz",
        "sha256": "913d7300ceae3b2dbc2c50d1de4baacab4be7b9380491c27fab7418616a16ec3",
        "archive": "onnx.tar.gz", "folder": "onnx",
    }
    if ask_chromadb or "chromadb" in sys.modules:
        try:
            from chromadb.utils.embedding_functions.onnx_mini_lm_l6_v2 import ONNXMiniLM_L6_V2 as m
            spec.update(dir=Path(m.DOWNLOAD_PATH), url=m.MODEL_DOWNLOAD_URL, sha256=m._MODEL_SHA256,
                        archive=m.ARCHIVE_FILENAME, folder=m.EXTRACTED_FOLDER_NAME)
        except (ImportError, AttributeError):  # not installed (or a broken install): use the defaults
            pass
    return spec


EMBEDDING_FILES = ("config.json", "model.onnx", "special_tokens_map.json", "tokenizer_config.json", "tokenizer.json", "vocab.txt")


def embedding_model_ready() -> bool:
    """Whether the model's files are on disk. Fast: a few file checks, no import, no network."""
    spec = _embedding_spec()
    return all((spec["dir"] / spec["folder"] / f).is_file() for f in EMBEDDING_FILES)


def download_embedding_model(retries: int = 30, progress=print) -> None:
    """Downloads and unpacks the embedding model, resuming after interruptions."""
    import hashlib
    import tarfile
    from urllib.error import HTTPError, URLError
    from urllib.request import Request, urlopen

    if embedding_model_ready():
        return
    spec = _embedding_spec(ask_chromadb=True)
    spec["dir"].mkdir(parents=True, exist_ok=True)
    archive = spec["dir"] / spec["archive"]
    partial = archive.with_name(archive.name + ".part")

    def sha256(path: Path) -> str:
        h = hashlib.sha256()
        with path.open("rb") as f:
            for block in iter(lambda: f.read(1 << 20), b""):
                h.update(block)
        return h.hexdigest()

    if archive.exists() and sha256(archive) != spec["sha256"]:
        # A half-finished download by ChromaDB itself: keep the bytes and resume from there.
        if partial.exists():
            archive.unlink()
        else:
            archive.rename(partial)

    attempt = 0
    while not archive.exists():
        have = partial.stat().st_size if partial.exists() else 0
        req = Request(spec["url"], headers={"Range": f"bytes={have}-", "User-Agent": "SeeC-index-kb"})
        try:
            with urlopen(req, timeout=30) as resp:
                if resp.status == 200 and have:  # server ignored the range: start over
                    have = 0
                    partial.unlink(missing_ok=True)
                total = have + int(resp.headers.get("Content-Length") or 0)
                started, done, last_report = time.monotonic(), have, 0.0
                with partial.open("ab") as f:
                    while block := resp.read(64 * 1024):
                        f.write(block)
                        done += len(block)
                        now = time.monotonic()
                        if now - last_report > 2:
                            rate = (done - have) / max(now - started, 0.001)
                            eta = (total - done) / rate if rate and total else 0
                            progress(f"  embedding model: {done / 2**20:5.1f} / {total / 2**20:.1f} MB "
                                     f"({rate / 1024:.0f} KB/s, about {eta / 60:.0f} min left)")
                            last_report = now
            attempt = 0
        except HTTPError as exc:
            if exc.code == 416:  # range past the end: the file is already complete
                pass
            else:
                raise RuntimeError(f"download failed: HTTP {exc.code}") from exc
        except (URLError, OSError, TimeoutError) as exc:
            attempt += 1
            if attempt > retries:
                raise RuntimeError(f"download kept failing ({exc}); run the command again to resume") from exc
            progress(f"  connection problem ({exc}); resuming in 5 s (attempt {attempt}/{retries})")
            time.sleep(5)
            continue
        if sha256(partial) != spec["sha256"]:
            partial.unlink()
            raise RuntimeError("the downloaded model was corrupt and has been deleted; run the command again")
        partial.rename(archive)

    with tarfile.open(archive, "r:gz") as tar:
        try:
            tar.extractall(path=spec["dir"], filter="data")
        except TypeError:  # Python < 3.12 has no extraction filters
            tar.extractall(path=spec["dir"])
    if not embedding_model_ready():
        raise RuntimeError(f"the model archive didn't contain the expected files in {spec['dir'] / spec['folder']}")


FRONT_MATTER_RE = re.compile(r"^---\n(.*?)\n---\n", re.S)
WORD_RE = re.compile(r"[a-z_][a-z0-9_]+")
STOPWORDS = set("the and for you your with this that what how why can does are is was not but from into "
                "when then than have has use using its will would should could about which there".split())


# --------------------------------------------------------------------------- #
# Documents -> chunks
# --------------------------------------------------------------------------- #
@dataclass
class Chunk:
    id: str
    node_id: str
    display_name: str
    level_index: int
    section: str
    text: str
    score: float = 0.0
    words: set[str] = field(default_factory=set, repr=False)

    def metadata(self, content_hash: str) -> dict[str, Any]:
        return {"node_id": self.node_id, "display_name": self.display_name, "level_index": self.level_index,
                "section": self.section, "content_hash": content_hash}


@dataclass
class Document:
    node_id: str
    meta: dict[str, Any]
    chunks: list[Chunk]

    @property
    def content_hash(self) -> str:
        return str(self.meta.get("content_hash", ""))


def _parse_front_matter(raw: str) -> tuple[dict[str, Any], str]:
    m = FRONT_MATTER_RE.match(raw)
    if not m:
        return {}, raw
    meta: dict[str, Any] = {}
    for line in m.group(1).splitlines():
        key, sep, value = line.partition(":")
        if not sep:
            continue
        try:
            meta[key.strip()] = json.loads(value.strip())
        except ValueError:
            meta[key.strip()] = value.strip()
    return meta, raw[m.end():]


def _blocks(text: str) -> list[str]:
    """Splits on blank lines, keeping fenced code blocks whole."""
    blocks, current, in_code = [], [], False
    for line in text.splitlines():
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
    return blocks


def _pack(text: str, limit: int) -> list[str]:
    pieces, current = [], ""
    for block in _blocks(text):
        if current and len(current) + len(block) + 2 > limit:
            pieces.append(current)
            current = ""
        current = f"{current}\n\n{block}" if current else block
    if current:
        pieces.append(current)
    return pieces


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "section"


def load_documents(docs_dir: Path = DOCS_DIR) -> list[Document]:
    documents = []
    for path in sorted(docs_dir.glob("*.md")):
        meta, body = _parse_front_matter(path.read_text(encoding="utf-8"))
        node_id = str(meta.get("node_id") or path.stem.split("_", 1)[-1])
        name = str(meta.get("display_name", node_id))
        level = int(meta.get("level_index", 0) or 0)
        chunks: list[Chunk] = []
        for part in re.split(r"^## ", body, flags=re.M)[1:]:
            heading, _, text = part.partition("\n")
            heading, text = heading.strip(), text.strip()
            if not text:
                continue
            if heading.startswith("Theory"):
                text = re.sub(r"^_Source:.*?_\n+", "", text, count=1)
                pieces = _pack(text, CHUNK_CHARS)
            else:
                pieces = [text[:CHUNK_CHARS * 2]]
            for i, piece in enumerate(pieces):
                chunk = Chunk(f"{node_id}::{_slug(heading)}::{i}", node_id, name, level, heading,
                              f"{name} / {heading}\n{piece}")
                chunk.words = set(WORD_RE.findall(chunk.text.lower())) - STOPWORDS
                chunks.append(chunk)
        documents.append(Document(node_id, meta, chunks))
    return documents


def docs_signature(docs_dir: Path = DOCS_DIR) -> tuple:
    return tuple((p.name, p.stat().st_mtime_ns) for p in sorted(docs_dir.glob("*.md"))) if docs_dir.exists() else ()


# --------------------------------------------------------------------------- #
# Retriever
# --------------------------------------------------------------------------- #
def _cut(text: str, room: int) -> str:
    """`text` cut to about `room` characters at the latest line break, else sentence end, else
    word, that keeps at least 60% of the room (one long paragraph must not shrink to its heading)."""
    head = text[:room]
    for sep in ("\n", ". ", " "):
        at = head.rfind(sep)
        if at >= room * 0.6:
            return head[: at + (1 if sep == ". " else 0)].rstrip() + " …"
    return head.rstrip() + " …"


class Retriever:
    """Vector retrieval with ChromaDB, falling back to keyword search."""

    def __init__(self, docs_dir: Path = DOCS_DIR, chroma_dir: Path = CHROMA_DIR, use_vectors: bool | None = None,
                 allow_download: bool = False):
        """`use_vectors`: None follows SEEC_VECTOR_SEARCH (off unless set to "on").
        `allow_download`: may fetch the embedding model if it's missing. The tutor server leaves
        this off so it never uses the network; `npm run index-kb` turns it on."""
        self.docs_dir = docs_dir
        self.chroma_dir = chroma_dir
        self.use_vectors = vector_search_enabled() if use_vectors is None else use_vectors
        self.allow_download = allow_download
        self.mode = "keyword"        # becomes "vector" once the index is ready
        self.status = ("starting: keyword search until the vector index is checked" if self.use_vectors
                       else KEYWORD_ONLY_STATUS)
        self._lock = threading.RLock()           # documents: held only briefly
        self._index_lock = threading.Lock()      # vector sync: slow (first run downloads a model)
        self._index_stale = True
        self._next_retry = 0.0
        self._documents: list[Document] = []
        self._chunks: dict[str, Chunk] = {}
        self._signature: tuple = ()
        self._collection = None

    # ----- index maintenance -----
    RETRY_AFTER_S = 300

    def refresh(self, wait: bool = False) -> dict[str, int]:
        """Reloads the documents if they changed on disk and brings the vector index up to date.

        The vector sync runs in a background thread unless `wait` is set, so a search never
        waits for it (the first sync downloads the embedding model). Until the index is ready,
        or if it fails, retrieval uses keyword search; a failed sync is retried every 5 minutes."""
        with self._lock:
            signature = docs_signature(self.docs_dir)
            changed = signature != self._signature or not self._documents
            if changed:
                self._documents = load_documents(self.docs_dir)
                self._chunks = {c.id: c for d in self._documents for c in d.chunks}
                self._signature = signature
                self._index_stale = True
            stats = {"documents": len(self._documents), "chunks": len(self._chunks), "changed": 0}
        if not self.use_vectors:
            self.status = KEYWORD_ONLY_STATUS
            return stats
        if not (self._index_stale and time.monotonic() >= self._next_retry):
            return stats
        if wait:
            stats["changed"] = self._sync()
        elif not self._index_lock.locked():
            threading.Thread(target=self._sync, name="vector-sync", daemon=True).start()
        return stats

    def _sync(self) -> int:
        if not self._index_lock.acquire(blocking=False):
            return 0  # another thread is already syncing
        try:
            if not embedding_model_ready():
                if not self.allow_download:
                    raise RuntimeError("the embedding model isn't downloaded yet; run `npm run index-kb` once while online")
                self.status = "downloading the embedding model"
                download_embedding_model(progress=log.info)
            if self.mode != "vector":
                self.status = "indexing"
            with self._lock:
                documents = list(self._documents)
            changed = self._sync_vectors(documents)
            self._index_stale = False
            self.mode, self.status = "vector", "ready"
            return changed
        except Exception as exc:  # not installed, model missing, corrupt index...
            self._next_retry = time.monotonic() + self.RETRY_AFTER_S
            reason = ("ChromaDB isn't installed (pip install -r rag/requirements.txt)"
                      if isinstance(exc, ImportError) else str(exc))
            self.mode, self.status = "keyword", f"vector index unavailable: {reason}"
            log.warning("using keyword retrieval (retrying in %d s): %s", self.RETRY_AFTER_S, reason)
            return 0
        finally:
            self._index_lock.release()

    def _open_collection(self):
        if self._collection is None:
            import chromadb
            from chromadb.config import Settings
            from chromadb.utils import embedding_functions

            self.chroma_dir.mkdir(parents=True, exist_ok=True)
            client = chromadb.PersistentClient(path=str(self.chroma_dir), settings=Settings(anonymized_telemetry=False))
            self._collection = client.get_or_create_collection(
                COLLECTION,
                embedding_function=embedding_functions.DefaultEmbeddingFunction(),
                metadata={"hnsw:space": "cosine"},
            )
        return self._collection

    def _sync_vectors(self, documents: list[Document]) -> int:
        collection = self._open_collection()
        stored: dict[str, str] = {}
        existing = collection.get(include=["metadatas"])
        for meta in existing.get("metadatas") or []:
            if meta:
                stored[str(meta.get("node_id"))] = str(meta.get("content_hash", ""))

        changed = 0
        current_ids = {d.node_id for d in documents}
        for node_id in set(stored) - current_ids:
            collection.delete(where={"node_id": node_id})
        for doc in documents:
            if stored.get(doc.node_id) == doc.content_hash and doc.content_hash:
                continue
            if doc.node_id in stored:
                collection.delete(where={"node_id": doc.node_id})
            if doc.chunks:
                collection.add(ids=[c.id for c in doc.chunks], documents=[c.text for c in doc.chunks],
                               metadatas=[c.metadata(doc.content_hash) for c in doc.chunks])
            changed += 1
        if changed:
            log.info("vector index: re-embedded %d document(s), %d chunks total", changed, collection.count())
        return changed

    # ----- retrieval -----
    def retrieve(self, query: str, level_id: str | None = None, k: int = 4, open_slot: bool = True) -> list[Chunk]:
        """The k best chunks for `query`, favouring the level the learner is on (`level_id`).
        `open_slot`: keep the last slot for the best match from ANY other level, so a question about
        another topic (asking about loops while on the Printf level) still finds its lesson."""
        self.refresh()
        with self._lock:
            if not self._chunks:
                return []
            if self.mode == "vector":
                try:
                    return self._vector_search(query, level_id, k, open_slot)
                except Exception as exc:
                    log.warning("vector search failed, using keywords: %s", exc)
            return self._keyword_search(query, level_id, k, open_slot)

    def _vector_search(self, query: str, level_id: str | None, k: int, open_slot: bool = True) -> list[Chunk]:
        collection = self._open_collection()
        hits: list[Chunk] = []

        def take(result: dict, limit: int):
            for cid, dist in zip(result["ids"][0], result["distances"][0]):
                if cid in self._chunks and all(h.id != cid for h in hits) and len(hits) < limit:
                    chunk = self._chunks[cid]
                    chunk.score = round(1.0 - float(dist), 4)  # cosine similarity
                    hits.append(chunk)

        if level_id and any(c.node_id == level_id for c in self._chunks.values()):
            from_level = min(2, k - 1) if open_slot and k >= 2 else 2
            take(collection.query(query_texts=[query], n_results=from_level, where={"node_id": level_id}), from_level)
        take(collection.query(query_texts=[query], n_results=k + 2), k)
        return hits

    def _keyword_search(self, query: str, level_id: str | None, k: int, open_slot: bool = True) -> list[Chunk]:
        q = set(WORD_RE.findall(query.lower())) - STOPWORDS
        scored = []
        for chunk in self._chunks.values():
            score = len(q & chunk.words) + (2.5 if chunk.node_id == level_id else 0)
            if score > 0:
                chunk.score = float(score)
                scored.append(chunk)
        scored.sort(key=lambda c: -c.score)
        top = scored[:k]
        if open_slot and level_id and k >= 2:
            # The best word match from another level (scored is sorted, so the first one) takes the
            # last slot only if it matches the question better than that slot's own words do.
            other = next((c for c in scored if c.node_id != level_id), None)
            if other is not None and other not in top and len(top) == k:
                words = lambda c: len(q & c.words)
                if words(other) > words(top[-1]):
                    top = top[:k - 1] + [other]
        return top

    # ----- prompt context -----
    @staticmethod
    def build_context(chunks: list[Chunk], budget_chars: int = DEFAULT_BUDGET_CHARS, per_chunk: int | None = None) -> str:
        """Concise reference text for the prompt: each passage cut to `per_chunk` characters and
        the whole to `budget_chars`, at a line break where possible (small context windows)."""
        parts, used = [], 0
        for chunk in chunks:
            room = budget_chars - used
            if per_chunk:
                room = min(room, per_chunk)
            if room < 120:
                break
            text = chunk.text if len(chunk.text) <= room else _cut(chunk.text, room)
            parts.append(text)
            used += len(text) + 2
        return "\n\n".join(parts)

    def document(self, node_id: str) -> Document | None:
        self.refresh()
        return next((d for d in self._documents if d.node_id == node_id), None)

    def stats(self) -> dict[str, Any]:
        return {"mode": self.mode, "status": self.status, "documents": len(self._documents), "chunks": len(self._chunks)}


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):  # Windows consoles default to cp1252
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    logging.basicConfig(level=logging.INFO, format="%(levelname)-7s %(message)s")
    parser = argparse.ArgumentParser(description="Index or query SeeC's knowledge base.")
    parser.add_argument("--build", action="store_true",
                        help="Download the embedding model if needed, build the vector index and test it "
                             "(npm run index-kb). Afterwards the tutor needs no network.")
    parser.add_argument("--reindex", action="store_true", help="Rebuild the vector index from scratch.")
    parser.add_argument("--query", help="Question to retrieve context for.")
    parser.add_argument("--level", help="Current level id, e.g. printf_node.")
    parser.add_argument("--keyword", action="store_true", help="Use keyword retrieval only.")
    args = parser.parse_args()

    if args.build:
        print("1/3 Embedding model")
        if embedding_model_ready():
            print("  already downloaded")
        else:
            try:
                download_embedding_model()
            except RuntimeError as exc:
                print(f"  {exc}")
                sys.exit(1)
            print("  downloaded and unpacked")
        print("2/3 Vector index")
        retriever = Retriever(use_vectors=True, allow_download=False)
        stats = retriever.refresh(wait=True)
        if retriever.mode != "vector":
            print(f"  failed: {retriever.status}")
            sys.exit(1)
        print(f"  {stats['documents']} documents, {stats['chunks']} chunks ({stats['changed']} re-embedded) in {CHROMA_DIR}")
        print("3/3 Test search")
        hits = retriever.retrieve("how do I repeat code five times", None, k=3)
        for h in hits:
            print(f"  {h.score:.2f}  {h.display_name} / {h.section}")
        print("Ready: the tutor server can now search the knowledge base with no network connection.")
        sys.exit(0)

    if args.reindex and CHROMA_DIR.exists():
        import shutil
        shutil.rmtree(CHROMA_DIR)
    retriever = Retriever(use_vectors=not args.keyword, allow_download=True)
    print(json.dumps({**retriever.refresh(wait=True), **retriever.stats()}, indent=2))
    if args.query:
        hits = retriever.retrieve(args.query, args.level)
        for h in hits:
            print(f"- {h.score:6.3f}  {h.node_id} / {h.section}")
        print("\n--- context ---\n" + Retriever.build_context(hits))
