# SeeC tutor backend

The Python side of SeeC's tutorial: it builds the knowledge base from the node registry,
searches it for each question, and serves hints, chat and step checks to the app, using a
local 4-bit GGUF model (or the online AI service when available).

| File | Role |
| --- | --- |
| `rag_server.py` | FastAPI app on port 8000: `/api/tutor/health`, `/api/tutor/levels/{id}/theory`, `/api/tutor/hint`, `/api/tutor/chat`, `/api/validate-step` |
| `llm.py` | The models: Gemini when it's usable, else `llama-server` or the in-process GGUF model |
| `steps.py` | Tutorial levels and steps from `node_registry.json`, and the rules that check a step |
| `error_reply.py` | Answers "what's wrong?" from the compiler's message, without a model |
| `answer_check.py` | Compiles the C code in a local answer and has it corrected once if it's wrong |
| `guide_cards.py` | SeeC's guide cards: ready-made answers and reference text |
| `web_search.py` | Looks a C question up on trusted sites when the lessons don't cover it |
| `rag_pipeline.py` | Retrieval: chunks the knowledge base, finds the passages for a question (keyword search, or optional vector search) and builds a short prompt context |
| `compiler.py` | Compiles and runs C with GCC under tight limits, for "execute" steps |
| `registry_to_markdown.py` | Builds `knowledge_base/` and the app's `src/data/theory.json` from `node_registry.json` (run via `npm run generate-docs`) |
| `plain_errors.json` | GCC errors in plain words, shared by `compiler.py` and the browser |
| `requirements.txt` | Packages for everything above |
| `requirements-llm.txt` | Optional: llama-cpp-python, to load the model inside the server |
| `requirements-vector.txt` | Optional: ChromaDB, for vector search |

## Setup

Run these from the repository root.

**1. Python.** Python 3.10 or newer. Prebuilt Windows wheels exist for everything here,
including Python 3.14 (checked with chromadb 1.5.9, onnxruntime 1.31.1 and the CPU build of
llama-cpp-python 0.3.36), so no C++ compiler is needed.

**2. A virtual environment and the packages.**

```bash
python -m venv .venv
```
```bash
.venv\Scripts\activate
```
(macOS/Linux: `source .venv/bin/activate`)
```bash
pip install -r rag/requirements.txt
```

**3. Optional: the in-process model.** Skip this if you always run `npm run dev` too: the app
already serves the model through `llama-server`, and the tutor server uses that.

```bash
pip install -r rag/requirements-llm.txt --prefer-binary --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu
```

**4. The model.** Put a 4-bit GGUF at `models/seec-tutor.gguf` (or set `SEEC_MODEL_PATH`).

**5. The knowledge base.** Already done if `rag/knowledge_base/` exists; run this after
changing nodes. The tutor server picks up the new documents by itself.

```bash
npm run generate-docs
```

It works from the local page cache in `knowledge_base/web_references/` and never touches the
network. It also writes `src/data/theory.json`, the cleaned Theory of every level, which the app
bundles: the Theory tab reads it directly, with no request and no scraping at runtime, in online
and offline mode alike. Both hold cached W3Schools text, so both stay out of git. Without the file
the Theory tab shows SeeC's own summary. To fetch pages that are missing from the cache, run
`node scripts/run_python.mjs rag/registry_to_markdown.py --online` (or `--refresh` to re-fetch all).

**6. Run everything with one command:**

```bash
npm run dev
```

This starts the app (http://localhost:3000) and the tutor server (http://127.0.0.1:8000) in
one terminal, each line labelled `[app]` or `[tutor]`. Ctrl+C stops both. If the tutor server
can't start, the app keeps running and hints use their written text.

`npm run dev:app` (the app alone) and `npm run tutor-server` still work on their own, for two terminals.

npm uses the repo's `.venv` when it works, else the installed Python with the most of these packages.
Set `PYTHON` to an interpreter's path to choose another one.
`http://127.0.0.1:8000/api/tutor/health` shows the status of each part.

The page reaches the tutor through the app server (`server/tutorProxy.ts`), so forwarding port 3000
alone is enough. Anyone who opens a forwarded address can compile and run C programs on your
computer, so keep it private.

## Online mode and Local Offline Mode

The tutor answers hints and chat in one of two ways, and switches by itself:

| Mode | When | Speed |
| --- | --- | --- |
| **Online mode** | `GEMINI_API_KEY` is set and the internet is reachable | about 1.5–3 s |
| **Local Offline Mode** | no key, no internet, or Gemini fails or is slow | depends on free RAM (see below) |

- **Order:** each request tries Gemini first, with 6 s for a hint or 15 s for chat. If that fails
  (no connection, timeout, quota used up, key rejected), the same request goes to the local model
  without the learner doing anything.
- **Back-off:** a failing online service is skipped for a while (30 s to 10 min depending on the error), so
  being offline doesn't slow every request down.
- **Showing the mode:** the tutorial card shows the current mode in its header and in the Tutor
  tab, and every answer is labelled "Online mode" or "Local Offline Mode".

Settings:
- **The key:** `GEMINI_API_KEY` is read from the environment or the repo's `.env`, the same key
  the app's Chatbox uses. The tutor server reads `.env` the way `dotenv` does, so an inline
  `# comment` after the value is ignored.
- **The model:** `SEEC_CLOUD_MODEL` picks the Gemini model (default `gemini-3.5-flash-lite`),
  for the app's Chatbox too. It can also be set in `.env`.
- **Local only:** set `SEEC_CLOUD_AI=off`.

**Privacy:** in Online mode the learner's question, the generated C code, a summary of the
canvas and the step text are sent to Google's Gemini API. Use `SEEC_CLOUD_AI=off` where that
isn't acceptable.

## Working offline (live demos)

Nothing to prepare: the tutor works fully offline as it is. GCC, the GGUF model and the
knowledge base are all local, the tutor server never downloads anything, and with no internet
it answers in Local Offline Mode (Online mode is only used when it's reachable).
Pages the tutor looked up online earlier (see the next section) are kept on disk and still used
with no internet.

## Guide cards (the first look-up)

`dataset_guide_cards.jsonl` holds 132 ready-made guides: every SeeC node, common library functions,
classic programs that no level builds (sorting, searching, palindromes, a dynamic array ...), and
what SeeC doesn't do (Python, threads, windows) with the closest thing it does. Each has a goal,
the nodes needed, step-by-step wiring, why it works, the C code, its output and a tip. 27 of them are
about the app itself: running, input, errors, crashes, debugging, saving, shortcuts, levels, XP, AI modes.

The Tutor tab and the main Chat both use `/api/tutor/chat`, so they know the same things. If this
server isn't running, the browser asks the app's own AI route instead, without the guides.

For every chat question, `guide_cards.py` ranks the cards and the node registry with BM25 in a few
milliseconds. What happens next:

| Match | Local Offline Mode | Online mode |
| --- | --- | --- |
| Clear: nearly the card's own question, no code or problem of the learner's own | The card is the answer, at once, with no model | The card is reference text for the model |
| On the topic | The best card (at most 800 characters) goes to the model | Up to 4 whole cards |
| None | Lesson passages, then the web if they don't cover it either (next section) | Lesson passages |

Online mode also gets a summary of every app card, with the rule not to mention a feature that isn't in
it. If Online mode fails, the question starts again as an offline one, with its own short prompt.
In Local Offline Mode, the learner's program is only sent when the question is about it, and "what's
wrong?" after a failed compile is answered at once from the compiler's message (`compile_error_reply`)
when `plain_errors.json` explains every error.

The prompt also lists SeeC's real node names, so the model has no reason to invent one. The list is
in the part of the prompt that never changes, which llama-server reads once and reuses. If no model
is available, a card on the topic is shown instead of an error. `SEEC_GUIDE_ANSWERS=off` always lets
the model write the answer.

## What the learner can tune

The app's **Settings** are kept in the browser and sent with every hint and chat question (`AISettings` in
`src/shared/ai.ts` and `rag_server.py`):

| Setting | Default | Applies to |
| --- | --- | --- |
| Answer length | Normal | Chat answers, online and offline |
| Warn about uncertain code | On, at `SEEC_LOCAL_MIN_LOGPROB` | Offline chat and hints |
| Creativity (temperature) | 0.3 | Offline chat and hints |
| Ready-made guides | On | Offline chat; `SEEC_GUIDE_ANSWERS=off` turns them off for everyone |
| Look things up online | On | Offline chat; `SEEC_WEB_SEARCH=off` turns it off for everyone |

## How sure the local model is

llama-server reports how probable the model found each token it wrote. When the average log-probability
of the code in an answer is **-0.030 or lower**, the code counts as likely wrong:

- **Chat:** a guide card on the topic is shown instead, or else the answer with a warning above it.
- **Hints:** the step's written hint is shown instead.
- **The app's own Offline AI** (no tutor server): the answer gets the same warning.

If the compile check had the program corrected, the corrected one is judged.

A confident model can still copy the reference example instead of answering. So a whole-program card that
only shares a few words with the question isn't given to it (`RELATED` in `guide_cards.py`), it is told when
the question has other numbers than the example, and an unchanged copy gets the warning too.

Answers without a code block aren't judged. The limit comes from the Qwen2.5-Coder 1.5B benchmark (seed 42;
seeds 67 and 69 gave -0.022). It doesn't make the model better, and it is weak: on 80 answers to
`eval/datasets/tutor_qa.json` it flagged 54 of the 58 with code, of which 14 were wrong. Measure it again
for another model. The learner can change the limit or turn the check off in the app's **Settings**;
`SEEC_LOCAL_MIN_LOGPROB` (in `.env` or the environment) sets what is used until they do.
The in-process backend doesn't report probabilities, so nothing is checked there.

## Checking the code the model writes

When the local model writes a full C program, `answer_check.py` compiles it after the answer is on
screen (a second or two). If it needs no input it is also run, and the learner sees what it really
prints, not the model's guess. If it doesn't compile, crashes or never stops, the model gets one try at
correcting it; if that fails too, the answer carries a warning. Short snippets are only searched for
C++ and for node names used as C. Guide cards (compiled when built), Online mode and a program already
checked are not compiled again. Compiling can't tell whether a program does what was asked.

Because the program is run anyway, the model stops writing at its "Expected Output" section. The Tutor
tab shows the answer as it is written (`"stream": true` on `/api/tutor/chat`, NDJSON).

## Node steps, or the concept when there is no node

The AI never writes wiring steps. It writes an explanation and a C program; `src/services/nodeGuide.ts`
runs that program through SeeC's own parser and shows "Build it with SeeC nodes" under the answer, with
the real nodes, box values and handles. The same code writes the steps of the guide cards. If the nodes
would not give the same program back, no steps are shown.

`node_gaps.json` lists the C features SeeC has no node for (enums, typedef, unions, files, function
pointers, goto, command-line arguments, `#ifdef`). When the question or the program uses one, the learner
sees "SeeC has no node for ..., but I can teach you the concept", and the AI is told to teach it with
theory and code. If SeeC gains a node for one of these, delete its line. `npm run check-node-guide`
tests both halves.

`npm run check-import` tests the parser these steps depend on: 77 C programs go through SeeC's nodes and
back, and must still print the same. Add a program to `scripts/eval/import_programs.ts` when one breaks.

## Changing the guide cards

**Adding or changing a card.** Edit `scripts/guide_cards/*.ts` and run `npm run build-cards`. You
write the C program, its expected output and the explanation. The node list, field values and wiring
come from SeeC's own parser, so a card can't name a node or option that doesn't exist, and each
program is compiled with `-Wall -Wextra`, run, and compared with the expected output. Any mismatch
stops the build. Cards about the app (`app.ts`) have no program; each name in **bold** is looked up in
`src/`, so renaming a button without updating its card stops the build. Don't edit the `.jsonl` by hand. `npm run check-cards` rechecks every card, and
`npm run eval:guide-cards` tests the look-up. The `messages` field is in chat format, so the file can
also be used for fine-tuning later. The current model was not trained on it.

## Looking things up online (web search for the local model)

SeeC's cards and lessons cover what SeeC teaches. When a learner asks about something else in
C, such as enums, files or "what is a segmentation fault", the small local model would
otherwise guess. So in Local Offline Mode, when the internet is reachable, the tutor looks the
question up first (`web_search.py`):

1. **Is a lookup needed?** Only for a question about C that no guide card covers and the lessons
   don't either: it is on a topic SeeC teaches nowhere (enums, files, function pointers ...), names
   a C library function no retrieved lesson mentions, or shares under half of its topic words
   with every lesson passage. Vague questions about the level itself ("what do I connect next?") never
   trigger one. A learner who says "search" or "look it up" always gets one.
2. **W3Schools first.** `OUTSIDE_TOPICS` and `OTHER_TOPICS` map a topic straight to its W3Schools
   C page, so there is no search to wait for. A page saved before is used without any network.
3. **Search.** For other topics, cppreference.com's C symbol index (for library names) and Wikipedia's search are
   asked at the same time; `SEEC_SEARXNG_URL` adds your own SearXNG instance. Only pages from a
   short list of trusted C sites are used (`TRUSTED_SITES`), and C++ pages are skipped.
4. **Read.** The best two or three pages are fetched, menus and footnotes removed, cut into
   passages, and the passage sharing the most topic words with the question is chosen. Only its
   most relevant ~320 characters are kept (shorter than a lesson passage).
5. **Answer.** That passage takes the second lesson passage's place in the prompt (so the prompt
   stays the same size), and the model is told to prefer the lessons and use its own words.

Answers don't say that something was looked up or where. (The server still returns the pages in
`webSources`, for testing.) Without internet, a small line says "Offline: answered from SeeC's
lessons only".

**Online and offline.** Before searching, one quick check opens a connection to the reference
sites (at most 1 second, even on a dead or captive network). Offline, the tutor skips the web
and searches only the pages saved earlier, so there is no wait. After a failed check or request
it stays offline for 30 seconds; a good check is trusted for a minute. A live lookup is capped
at about 6 seconds, and any failure just means the answer uses the lessons (and saved pages).
Hints are not affected: they are about the current step, which the lessons cover.

**The cache** is `rag/knowledge_base/web_cache/`, kept apart from the lessons in
`knowledge_base/node_registry/` (the retriever never indexes it) and ignored by git. It holds at
most 30 pages (oldest removed first, under 1 MB) and cppreference's list of C names. Learners'
questions are never saved. Pages are re-fetched after 60 days. Deleting the folder is always safe.

In Online mode Gemini already knows these things, so no lookup is done (`SEEC_WEB_SEARCH=always`
changes that). `GET /api/tutor/health` reports the state under `webSearch`. To try it from a
terminal: `python rag/web_search.py what does strcmp return`.

**Privacy:** only the learner's question is sent to the search services (cppreference.com,
Wikipedia, or your SearXNG; W3Schools only sees which page is fetched), never their code, canvas or errors, and only when the lessons
don't cover it. Set `SEEC_WEB_SEARCH=off` to turn lookups off completely.

## Searching the knowledge base

By default the tutor uses **keyword search**: it needs nothing extra, picks up new or changed
lessons on the next request, and keeps memory free for the AI model. It handles SeeC's
lessons well, and the lesson for the learner's current level is always ranked first.

**Optional vector search** (ChromaDB) matches questions by meaning, so "make something happen
again and again" finds the loop lessons without the word "loop". It costs a few hundred MB of
RAM and a one-time ~80 MB download. Consider it with many more lessons (roughly 100+),
heavily overlapping topics, or a laptop with plenty of free memory. To turn it on:

```bash
pip install -r rag/requirements-vector.txt
```

Set `SEEC_VECTOR_SEARCH=on` (in `.env` or the environment), then run this once while online:

```bash
npm run index-kb
```

It downloads the embedding model (resuming if the connection drops: just run it again),
builds the index in `rag/knowledge_base/chroma/` and runs a test search. Re-run it after
`npm run generate-docs`; it only re-embeds lessons that changed. If anything about vector
search fails, the tutor falls back to keyword search by itself.

## Choosing a model for a laptop

The model is the only part that needs much memory. Pick the size by the RAM you have free
with the app and a browser open:

| Free RAM | Model size (4-bit, Q4_K_M) | File size |
| --- | --- | --- |
| 3–4 GB | up to 1.5B parameters | about 1 GB |
| 5–6 GB | up to 3B | about 2 GB |
| 8 GB or more | up to 7–8B | about 4.5 GB |

On CPU, expect roughly 5–15 tokens per second for a 1–1.5B model on 2–4 cores.

## How it stays fast on a low-RAM laptop

On a CPU, reading the prompt takes about as long as writing the answer, so both are small:

| Setting | Value |
| --- | --- |
| Retrieved passages | top 2, each cut to ~450 characters |
| Canvas, code and error sent along | 800, 1,500 and 500 characters at most |
| Chat history | last 4 messages |
| Answer length | 150 tokens for hints; chat 420 offline and 700 online (600 and 1,000 for a detailed answer) |
| Time limit (local model) | none: it answers however long it takes; Online mode keeps 6 s (hints) and 15 s (chat) before falling back to local |

Also:

- **Streaming, no cut-off:** answers are streamed and the local model writes the whole answer.
  The app shows "Generating response..." with a seconds counter meanwhile. Only a llama-server
  that sends nothing for 10 minutes is given up on.
- **Prompt reuse:** `llama-server` caches the prompt it has read, so asking again on the same
  step mostly skips re-reading it.
- **Warm-up:** when the tutor server starts, it sends the model one tiny request as soon as
  `llama-server` is ready. That loads the weights and caches the system prompt.
- **One slot:** the app starts `llama-server` with a single slot (`-np 1`). Its default of 4
  slots reserves context memory four times over, which on a small laptop pushes the model out
  of RAM.

If no model is available at all, a hint falls back to the step's written text with a note
saying why. These values are at the top of `rag_server.py` (prompt and answer sizes) and `llm.py` (the models).

**Measured on a 2-core laptop with 5.9 GB RAM and only 0.4–0.5 GB free:**
- **Answer speed:** the model read prompts at about 5 tokens/s and wrote 2–3 tokens/s,
  because it was being paged in and out of memory.
- **Once warm:** hints arrived in 3–5 s and a chat reply in 5.5 s.
- **First hint on a new step:** it can take 15-60 s while the model reads the new prompt.
  Asking again on the same step is fast.
- **Fixing it for good:** closing other apps to free 1.5–2 GB makes the first answer fast
  too.

## How it avoids running out of memory

- **One copy of the model.** With `SEEC_LLM_BACKEND=auto`, the server uses the app's
  `llama-server` when it's running and only loads the model itself when it isn't.
- **Warned, not refused.** The in-process backend checks free RAM (model file + context
  cache + 300 MB) and logs a warning when it's low, but still loads: it runs slower instead of
  refusing to answer.
- **Small context.** `n_ctx` is 2048 tokens and prompts are kept well inside it (see above);
  old chat turns are dropped first if one still runs long.
- **Memory-mapped and CPU-only.** Weights are mapped from disk, not locked into RAM; GPU
  offload is off unless you set `SEEC_GPU_LAYERS`.
- **One request at a time.** Generation is serialised, and threads equal physical cores.
- **Contained programs.** Learner programs run with a 256 MB memory cap, 5 s time limit and
  64 KB output cap.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `GEMINI_API_KEY` | from `.env` | Enables Online mode (same key as the app's Chatbox) |
| `SEEC_VECTOR_SEARCH` | `off` | `on` uses optional vector search (needs `requirements-vector.txt` and `npm run index-kb`) |
| `SEEC_CLOUD_AI` | `auto` | `auto` (Online mode when possible) or `off` (always local) |
| `SEEC_GUIDE_ANSWERS` | `on` | `off`: a clear guide-card match is given to the model instead of being the answer |
| `SEEC_WEB_SEARCH` | `auto` | Online lookups: `auto` (only when the local model answers), `always` (also in Online mode), `off` |
| `SEEC_SEARXNG_URL` | | Optional SearXNG instance searched first, e.g. `http://localhost:8888` |
| `SEEC_CLOUD_MODEL` | `gemini-3.5-flash-lite` | Gemini model for Online mode and the app's Chatbox |
| `SEEC_LLM_BACKEND` | `auto` | Local model: `auto`, `server` (always use `SEEC_LLM_URL`), `inprocess` (always llama-cpp-python), `off` |
| `SEEC_LOCAL_MIN_LOGPROB` | `-0.030` | Code in a local answer is flagged at or below this average log-probability; `off` turns it off; see "How sure the local model is" |
| `SEEC_LLM_URL` | `http://127.0.0.1:8080/v1/chat/completions` | The app's llama-server endpoint |
| `SEEC_MODEL_PATH` | `models/seec-tutor.gguf` | GGUF file for the in-process backend |
| `SEEC_CTX` | `2048` | Context size in tokens |
| `SEEC_GPU_LAYERS` | `0` | Layers to offload to a GPU (needs a GPU build of llama-cpp-python) |
| `SEEC_TUTOR_PORT` | `8000` | Port for the tutor server |
| `SEEC_TUTOR_ORIGINS` | | Extra CORS origins, comma-separated (localhost:3000 is always allowed) |
| `SEEC_GCC` | `gcc/bin/gcc.exe`, then PATH | GCC used by `compiler.py` |

## Useful commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Everything in one terminal: the app + compiler (with llama-server) and the tutor server. Ctrl+C stops it all |
| `npm run dev:app` / `npm run tutor-server` | Each on its own |
| `npm run index-kb` | Only for optional vector search: download its model and build the index |
| `npm run generate-docs` | Rebuild the knowledge base and `src/data/theory.json` after changing nodes (offline, from the cache) |

```bash
python rag/rag_pipeline.py --query "what does a for loop do" --level for_loop_node
```
```bash
python rag/rag_pipeline.py --reindex
```
```bash
python rag/compiler.py program.c --stdin "5\n"
```

## Notes

- **Why no LangChain:** the pipeline talks to ChromaDB and llama.cpp directly. LangChain would add a large
  dependency tree without adding anything this pipeline needs.
- **Compiler limits:** `compiler.py` is meant for a local, single-user tutor. It blocks process,
  file-deletion and network calls, and on Windows runs programs in a Job Object that can't
  start other processes. It is not a sandbox for code from strangers on the internet.
