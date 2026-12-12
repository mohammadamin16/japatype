# TODO: progress tracking (spaced repetition)

Goal: know which words and kanji the user knows, and how well, so the app decides **when** to show
each one, **how often**, and **how** (how much help to show). Like Anki's scheduling, but the
grading comes from typing instead of Again/Hard/Good/Easy buttons.

**Status:** Phases 1–5 are built and tested locally (2026-12-12). Every finished word is saved in
the browser and synced through the Node server. The app picks each next sentence itself and hides
each word's help as it is learned. There are 100 hand-written sentences in five levels, with 170 words.
**Next:** pick a host for the server (Phase 2's last open item). Then: phone peek, kanji items, and
reverse mode (Phase 6).

Items marked *(proposal)* either weren't in the original plan or fill in a detail it left open.
Confirm or change them before building.

## Decided

- **Track items, not sentences.** Items are words (like 学校), plus kanji (like 学, shared by
  学校 / 大学 / 学生) if decision 1 says so. Sentences are only the vehicle that carries them.
- **Each item has a score per skill**, tracked as an `(item, skill)` pair:

  | Skill | Question | Help that must be hidden to test it |
  |---|---|---|
  | reading | 学校 → がっこう? | furigana + romaji |
  | meaning | 学校 → "school"? | English |
  | production | "school" → 学校? | the Japanese itself |
- **Grading is automatic**, worked out from the typing (wrong keys, backspaces, speed, peeking).
- **Only grade the skill whose help was hidden.** Typing with the furigana visible is copying, so it
  is logged as *exposure* and doesn't move the schedule.
- **Help is shown or hidden per word, not per sentence.** In one sentence, 私 can show nothing while
  学校 still has furigana.
- **The scheduler is FSRS** (FSRS-5, built in; see Phase 3 for why not `ts-fsrs`). FSRS is the
  algorithm Anki added in 23.10, where it is opt-in.
- **Web app with a server.** Electron is gone, so the same app runs in desktop and phone browsers,
  and progress syncs through a server so a session can continue on another device.
- **Storage: the server holds the progress.** This changed twice: the plan said `better-sqlite3`,
  then SQLite inside Electron, and both went away with Electron.
  - The raw log of typed attempts is the source of truth: the schedule can always be recomputed
    from it.
  - Each browser saves attempts locally first (IndexedDB, built in Phase 1) and uploads them
    later (Phase 2), so typing never waits on the network and studying works offline.
- **Words are tracked by dictionary form** (decision 4). 飲む is one item, and 飲みます and
  飲みましょう both count toward it.
- **The server is one Node 24 process** (decision 5). It serves the built app, a small JSON API and
  a SQLite file through the built-in `node:sqlite` (worked in Node 24.21 here with no warning;
  check its stability status in the Node docs before relying on it). It runs on a VPS or an app
  platform.
- **Devices pair with a private sync code, with no accounts** (decision 6). The first device
  creates a long secret code, and you enter it on your other devices.

## Open decisions

1. **Kanji:** track kanji as separate items, scored from the word reviews they appear in
   (recommended), or only through the words that contain them? If separate, which skills do they
   get? *(proposal: only reading, scored from words)*
   - Fact: KANJIDIC2 (kanji meanings and readings) is CC BY-SA 4.0 under the EDRDG licence. Its
     SKIP codes are CC BY-NC-SA, so leave those out.
2. **Where sentences come from:** keep writing them by hand in `src/sentences.js` (100 so far,
   in a one-line-per-sentence format, 2026-12-12), or import from
   Tatoeba and tag the words automatically?
   - Fact: Tatoeba sentences are CC BY 2.0 FR (some are also CC0), and authors must be credited.
     Audio licenses vary by contributor, and some audio can't be reused at all.
   - Fact: [`jpn_indices.tar.bz2`](https://downloads.tatoeba.org/exports/jpn_indices.tar.bz2)
     (2.9 MB, about 150k lines, tab-separated even though the file is named `.csv`) links each
     Japanese sentence to an English one and lists its words as JMdict headwords.
     - Example: `4709⇥1284⇥直ぐに{すぐに} 戻る{戻ります}` gives the headword (lemma) and the
       `{surface form}`, with an optional `(reading)` and `[sense]`.
     - A `~` after a headword marks the sentence as a checked, good example **of that word**.
       About 29.6k lines have at least one.
     - It does **not** give the kana for each surface form.
     - EDRDG warns that this corpus isn't natural text and still has errors.
   - Fact: JMdict (glosses and unique entry IDs) is CC BY-SA 4.0. The EDRDG licence says software
     using it doesn't have to be open source, but data files derived from it stay CC BY-SA. It
     also requires credit in the docs and a link to the licence.
3. **Reverse mode answers:** is typing the kana (がっこう) enough for 学校, or should the user
   eventually have to pick the right kanji?
   - *(proposal, changes the plan's "English shown, you type the Japanese")*: show it as a
     **fill-in-the-blank**. The English word appears as the blank's gloss, inside the Japanese
     sentence for context, along with the English sentence. A free English→Japanese translation
     has many valid answers, and the matcher accepts only one.
4. ~~Word identity~~: **decided**, dictionary form (see Decided).
5. ~~Hosting~~: **decided**, one Node 24 server with `node:sqlite` (see Decided). Still to pick:
   which VPS or app platform to run it on.
6. ~~Accounts~~: **decided**, a private sync code (see Decided).
7. **Where scheduling runs** *(new)*: in the browser (works offline; each device rebuilds the
   schedule by replaying the log) or on the server (one authority)? *(proposal: one pure JS
   module that runs in both, and only the log is synced)*

## Phase 1: data model and logging, in the browser (no visible change)

Done when: every finished word writes a row to the browser's IndexedDB, with the signals below,
and the app looks and plays exactly as it does now. **Built on 2026-12-11.** To look at the rows,
run `npm run dev` and type `await __jt.attempts()` in the browser console.

- [x] Item IDs: words by dictionary form, e.g. `w:飲む` (decision 4). `k:学` is kept for kanji,
      but there are no kanji items until decision 1 is settled. *(proposal for the ID format)*
      JMdict IDs only arrive with Phase 7, so each item has an `ext_id` (null for now) for that
      mapping, so old rows aren't orphaned.
  - Two different words with the same spelling (e.g. 人 read ひと, and the suffix 人 read じん)
    would share an ID. None of the current sentences has one; `ext_id` or a reading in the ID
    can split them later.
- [x] `src/sentences.js`: each sentence has an `id` (e.g. `water`), and each conjugated word a
      `lemma` (飲みます → 飲む).
- [x] `src/sentences.js`: a `VOCAB` table has one entry per item, with the dictionary form, its
      reading and an English gloss. `checkSentences()` in `src/items.js` (run by the tests and
      on startup in dev) reports words missing from it, readings that disagree, and unused
      entries.
- [x] Non-items are marked `item: false`: punctuation (`D()`), particles (`P()`) and が.
  - が stays a plain word rather than `P()`, because `P()` would also color it like は/へ/を
    (a visible change). Whether it should look like a particle is still open.
  - *(proposal)* です is an item, and ですか counts toward it. ございます is its own item (JMdict
    has it as an entry, 御座います). Change `VOCAB` and the `lemma`s if you disagree.
- [x] `src/store.js`: an IndexedDB database `japatype` with an append-only `attempts` store
      (indexed by `ts` and `item_id`) and a `meta` store that holds the device ID.
  - Every row gets an ID made on the device, so uploading it twice is harmless and merging two
    devices is just a union.
  - `crypto.randomUUID()` only exists on HTTPS and localhost. On `npm run dev:lan` (plain http
    on your Wi-Fi) it's missing, so IDs fall back to `crypto.getRandomValues()`.
  - If IndexedDB isn't available or a write fails, rows are kept in memory for the visit.
    Saving never blocks typing.
  - The cache of card state moves to Phase 3, when there are cards.
- [x] Data model. The log stores raw **attempts**, one row per word typed. Skill, grade and
      exposure-or-review aren't stored; Phase 3 works them out from each row.
  - `attempts(id, v, type, ts, device, sentence_id, word_index, item_id, stage, shown, kana,
    rejects, reject_pos, undos, ms, lead_ms)`. `type` is `word` or `abandoned`, and `v` is the
    row format version (1).
  - `items(id, kind, lemma, reading, gloss, ext_id)` and
    `sentence_items(sentence_id, word_index, item_id)` are worked out from `sentences.js`
    (`buildItems()`, `sentenceItems()`) and not stored, until sentences come from somewhere
    else (Phase 7).
  - `item_skill_state(item_id, skill, stage, due, fsrs_card_json)` comes with Phase 3.
- [x] Rejects (wrong keys) and undos (correct keys removed with Backspace) are counted separately,
      in `src/attempts.js`. `wordHadError` is unchanged and still drives the combo.
  - One reject per error burst, not one per key added to `errBuf`. It counts for the word the
    caret is in after the wrong key. A wrong key after 本's final `n` completes ん first, so it
    counts for です.
  - `reject_pos` has the kana index in the word where each burst started, so kanji grades can be
    worked out later from the raw log.
  - On phones, an autocorrect that rewrites the typed text shows up as undos followed by retyped
    keys.
- [x] Per-word timing: `ms` runs from the word's first correct key to its last, and `lead_ms` is
      the pause before its first key (since the previous correct key, or since the sentence
      started taking keys).
  - The `word` event isn't used as the end. A word-final ん typed as `n` before a consonant
    (本|です) only commits, and fires `word`, on the next key.
  - Each gap is capped at 5 s, so walking away doesn't count as "slow".
  - `ts` is the clock time (`Date.now()`) of the word's last key. `performance.now()` is only
    used for the gaps, because it can stop while a laptop sleeps.
- [x] Attempts are buffered per sentence and saved once, on `done`, with one row per word index.
      Backing up into a finished word and retyping it still gives one row.
- [x] Each row logs the help that was **shown**: `{ furigana, romaji, english }` (`furigana` is
      null for words without kanji). Today all of it is always visible, so every row so far is
      exposure, and `stage` is 0.
- [x] Tab (skip), Esc (restart) and their buttons: the words typed so far are dropped, and an
      `abandoned` row records the sentence, the `reason` (`skip` or `restart`) and the counts
      of keys, rejects and undos. Nothing is logged if nothing was typed. *(proposal, built as
      planned; it also drops words finished before leaving)*
- [x] Dev helpers: `await __jt.attempts(n)` lists the latest rows, `__jt.items()` the items.
- [x] Tests: `npm test` runs `node:test` on `test/`: the recorder driven by the real matcher, and
      the sentence data.

## Phase 2: server and sync

Done when: progress typed on one device shows up on another, and attempts typed offline upload
once the device is back online.

- [ ] Pick where the Node server runs (a VPS or an app platform), with HTTPS and a persistent
      disk for `DATA_DIR`. Everything else below is built and runs locally.
- [x] `server/`: one Node 24 process (decision 5), plain `node:http` plus a SQLite file through
      `node:sqlite`, with no npm packages. `npm start` runs it; `npm run dev` mounts the same API
      inside Vite (data in `data/dev.db`).
  - `POST /api/attempts {rows}`: upload up to 500 rows. Rows are keyed by (code, device-made ID),
    so sending one twice is harmless. Each row is checked (id, device, ts, v, type, ≤ 4 KB); bad
    rows are refused one by one and the rest are stored.
  - `GET /api/attempts?after=<cursor>&limit=`: rows from all of the code's devices, in pages. The
    cursor is a sequence number the server assigns, so device clocks don't affect paging.
  - Serves the built app (`dist/`) from the same origin, with a CSP and other security headers.
  - Schema changes are numbered migrations (`PRAGMA user_version`).
- [x] Sync code (decision 6):
  - 120 random bits, shown as 24 Crockford base32 characters in groups of 4 (O/I/L typos are
    forgiven). `POST /api/codes` makes one, limited to 5 per IP per hour *(proposal)*.
    `JAPATYPE_SIGNUPS=closed` stops new codes *(proposal: open by default)*.
  - Every request sends the code as a bearer token, and the server only keeps its SHA-256.
  - The Sync folder at the top of the tweak panel shows the code, a copy button and a reminder to
    save it somewhere.
- [x] `src/sync.js`: uploads unsent rows (an IndexedDB `outbox`) after each sentence, when the
      browser comes back online, and when the tab is hidden (a `keepalive` upload, since phones
      close background tabs). Downloads new rows on startup and when the tab is shown again.
  - Joining a code uploads everything this device already logged under it.
  - "Stop syncing" forgets the code; the progress stays on the device.
- [x] Tests: `test/server.test.js` (the API over real HTTP) and `test/sync.test.js` (two devices
      syncing through a real server: offline, lost responses, paging, unknown codes).
- [x] Checked live in Brave: two browser profiles share a code, each sees the other's words, and
      words typed offline upload once back online. The production build (`npm start`) runs
      with no CSP violations.
- [x] Rebuild the cards by replaying the merged log: done in Phase 3 (`buildProgress`).
- [ ] Serve production over HTTPS: `crypto.randomUUID()`, service workers and
      `navigator.storage.persist()` all need a secure origin. (Depends on the host.)
- [x] Don't treat the browser copy as safe; upload promptly.
  - Safari deletes a site's stored data after 7 days of Safari use without a visit. Home Screen
    web apps are exempt.
  - `navigator.storage.persist()` is called when a code is created or entered (not on every
    visit: Firefox shows a prompt for it). It might protect against eviction when storage runs
    low (Safari can also deny the request), but it isn't documented to lift the 7-day rule. An
    installable web app (see Later) avoids the 7-day rule.
- [ ] ~~Sync settings (theme, sound) through the server too.~~ *(proposal: skip)* Most settings
      are per device (font size, sound, animation, particles; an e-ink screen wants them calm),
      so they stay in each browser's localStorage.

## Phase 3: automatic grading + FSRS

Done when: every word has a card and a due date that update from typed attempts, and the grading
rules have unit tests. **Built** (2026-12-12), with these changes from the plan:

- [x] **FSRS-5 built in, not `ts-fsrs`** (`src/progress.js`, ~60 lines: the published formulas and
      default weights). Why the change:
  - ts-fsrs 6 makes its scheduler asynchronously and gives each card a random ID, so a replay of
    the log isn't byte-for-byte deterministic.
  - It adds a dependency, `@open-spaced-repetition/srs-kit`, which is **BSD-3-Clause**, not MIT.
  - Our code needs `review(card, grade, now)` and nothing else.
  - Switching to ts-fsrs later only changes `fsrsReview()`.
- [x] Options: retention 0.9, no fuzz, no short-term learning steps. Reviews the same day use
      FSRS-5's same-day formula: Good ×1.41 stability, Again ×0.5.
- [x] **One card per word for now**, not one per (word, skill). Reading, meaning and production
      split up when reverse mode (Phase 6) needs it.
- [x] Cards aren't stored. `buildProgress(rows)` replays the whole attempts log, sorted by
      (ts, id), at startup and whenever another device's rows arrive (`createSync({ onRows })`).
      Rows typed here are applied as they're saved. Replays of thousands of rows take milliseconds.
- [x] `src/grade.js`: peek, or 3+ mistakes (rejects + undos) → Again; 1–2 → Hard; none → Good;
      none and at most 0.75× the user's usual pace (median ms per kana over the last 200 clean
      words, once there are 20), with no pause over 2.5 s first → Easy.
- [x] What was on screen decides: a row at stage 0 (all help drawn) is a copy, not a review.
- [ ] Kanji items and kanji reading grades (decision 1).
- [x] Tests (`test/learn.test.js`): the grading table, FSRS numbers, stage movement, and rebuild
      order-independence (all rows at once = reversed = one at a time).

## Phase 4: help shown or hidden per word

**Built** (2026-12-12). Hiding is automatic; there is no button.

- [x] Stages: `0 New` all help, typing is copying → after **2 clean copies**, `1 Seen` romaji
      hidden, graded from here → stability ≥ 2 days: `2 Learning` furigana hidden → ≥ 10 days:
      `3 Known` English hidden → ≥ 40 days: `4 Mastered` (drawn like Known until Phase 6).
  - Up at most one stage per review. Known and above only on a review a day or more after the
    one before, so one long sitting can't strip a word bare.
  - A lapse lowers stability, so the word drops back to the stage that fits it.
- [x] Hidden help keeps its space (no layout jumps), and what's typed still appears: typed letters
      under the word, typed kana over the kanji.
- [x] Particles and grammar words follow the weakest word in their sentence. The sentence's
      English hides once every tracked word in it is Known.
- [x] Peek: hold **Space** for the active word's hidden help (and the English). Help also comes
      back by itself after a second burst of wrong keys in the word, or after 6 s stuck mid-sentence.
      Either way the row gets `peek: true`, which grades Again.
- [x] After a sentence, a small label over a word says what changed ("romaji off", "help back"…).
- [x] Panel → Learning: "always all help" (debug) and new words per day.
- [ ] Phones have no Space to hold: add a long-press on the word.

## Phase 5: the endless session

**Built** (2026-12-12). No lessons, levels to pick or session end: `src/session.js` scores every
sentence before each pick.

- [x] Score: words still being copied, then low recall chance and due words, then words on their
      way up; minus sentences shown lately (never one of the last 6).
- [x] i+1: at most one new word per sentence, or the fewest any reachable sentence has (at the
      very start every sentence is new).
- [x] Difficulty adapts: each sentence has a `level` 1–5. Sentences above the user's frontier
      (one past the hardest level with a sentence whose words are all Learning or better) wait.
- [x] New words per day: 15 (panel), stretching to 30 while nothing is still being copied and under
      10% of recent reviews were Again. New words pause while a third or more were Again. Past
      the cap the stream keeps going with reviews.
- [x] Header shows words met and known (hover for the count per stage) instead of the dots.
- [x] Simulated perfect user typing 40 sentences a day: about 20 new words a day, 130 met by day 13, and
      level 4–5 sentences by about day 4. The first new words come in sevens, each followed by
      its repeat, because a sentence can't come back within 6.
- [ ] End-of-day summary (reviews done, words learned, what's due tomorrow).

## Phase 6: reverse mode (production)

Done when: stage-4 items show the English and ask for the Japanese (in the form chosen in decision
3), and the answer grades the production skill.

- [ ] Rendering: fill-in-the-blank *(proposal, see decision 3)*. The other words stay visible, and
      the target word shows as a blank with its English gloss. The matcher is unchanged.
- [ ] Depends on open decision 3 (kana only, or picking the kanji too).

## Phase 7: a much bigger sentence pool

Done when: hundreds or more sentences are tagged with item IDs, kanji/reading alignment is
automatic, and attribution is shown in the README and the app.

- [ ] Build-time script `scripts/import-sentences.mjs` (only if decision 2 is "import"): Tatoeba
      sentences + English links + `jpn_indices` → our sentence format with lemma IDs.
- [ ] Kana for each surface form (`jpn_indices` doesn't have it): either the JMdict reading of the
      headword plus okurigana, or a tokenizer. Options: `kuromoji` (0.1.2, Apache-2.0, last
      updated 2022) or `lindera-wasm` (7.4.1, MIT, actively maintained; check which dictionary it
      ships and that it runs in Node).
- [ ] Fill `ext_id` with the JMdict `ent_seq` (a unique number per entry).
  - Check whether IDs ever get reassigned between releases. That's why `ext_id` is a mapping
    column, not the primary key.
  - Some `jpn_indices` tokens carry a number like `が(#2028930)` that looks like an `ent_seq`, but
    it isn't documented, so confirm it before relying on it.
  - jmdict-simplified exposes an `id: string`; confirm it equals `ent_seq`.
- [ ] Per-word glosses from JMdict senses. The `[NN]` number in `jpn_indices` probably picks the
      sense, but check it against JMdict's sense order.
- [ ] Automatic furigana alignment from [JmdictFurigana](https://github.com/Doublevil/JmdictFurigana)
      (released monthly, CC BY-SA, the same licence as JMdict):
      `{"text":"学校","reading":"がっこう","furigana":[{"ruby":"学","rt":"がっ"},{"ruby":"校","rt":"こう"}]}`.
  - It is matched on text + reading, since there's no `ent_seq` in it.
  - It solves only about 76% of entries.
  - It groups some compounds differently: 日本語 is 日本|にほん + 語|ご, while ours is
    `split: [1,2,1]`.
  - So keep `alignWord()` and `split` as the fallback and the override.
- [ ] Credit Tatoeba (CC BY 2.0 FR, with author names), EDRDG/JMdict (CC BY-SA 4.0) and
      JmdictFurigana (CC BY-SA) with licence links, in the README and on an About/Sources screen.
      Check EDRDG's sample wording and its rule about keeping bundled data up to date.
- [ ] Ship the data as JSON in `src/data/` (or load it into the server's database). Filter by
      frequency or JLPT level to keep the bundle small.

## Later

- Leeches: items failed again and again get special treatment (pulled out, or shown with a
  mnemonic).
- Stats screen: activity heatmap, items per stage, retention.
- Export and backup of progress: a JSON export, plus regular backups of the server's SQLite file.
- Text-to-speech / a listening skill (Web Speech API with a Japanese voice). Tatoeba audio
  licenses vary, so it can't be reused across the board.
- Fit FSRS parameters to the user's own review log. `@open-spaced-repetition/binding` (0.6.3, MIT)
  does this, but it's a native addon with a WASI fallback, so check that it installs and loads on
  the server.
- "I already know this": mark words as known for new users who aren't beginners.
- Track kana per character for complete beginners.
- Installable web app (PWA): opens like an app, works offline, and Home Screen web apps are
  exempt from Safari's 7-day storage wipe.
- Phone polish (parked for now): test typing with Android's Gboard and on the e-ink tablet, and
  add a calm mode for e-ink screens (no particles, little animation).
