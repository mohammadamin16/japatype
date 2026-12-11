# TODO: progress tracking (spaced repetition)

Goal: know which words and kanji the user knows, and how well, so the app decides **when** to show
each one, **how often**, and **how** (how much help to show). Like Anki's scheduling, but the
grading comes from typing instead of Again/Hard/Good/Easy buttons.

**Status:** nothing built yet. JapaType is now a web app (Electron was removed), so it can run in
phone browsers and sync through a server. Decisions 4–6 were settled on 2026-12-11.
**Next:** Phase 1 (saves everything in the browser, so nothing blocks it).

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
- **The scheduler is FSRS**, using `ts-fsrs`. FSRS is the algorithm Anki added in 23.10, where it
  is opt-in.
- **Web app with a server.** Electron is gone, so the same app runs in desktop and phone browsers,
  and progress syncs through a server so a session can continue on another device.
- **Storage: the server holds the progress.** This changed twice: the plan said `better-sqlite3`,
  then SQLite inside Electron, and both went away with Electron.
  - The raw review log is the source of truth: the schedule can always be recomputed from it.
  - *(proposal)* Each browser saves attempts locally first (IndexedDB) and uploads them later, so
    typing never waits on the network and studying works offline.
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
2. **Where sentences come from:** keep writing them by hand in `src/sentences.js`, or import from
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
and the app looks and plays exactly as it does now.

- [ ] Item IDs: words by dictionary form, e.g. `w:飲む` (decision 4), and `k:学` for kanji
      *(proposal for the ID format)*. JMdict
      IDs only arrive with Phase 7, so start with readable IDs and keep an `ext_id` mapping column
      for them, so old reviews aren't orphaned.
- [ ] `src/sentences.js`: add an `id` to each sentence and a `lemma` (dictionary form, e.g. 飲む
      for 飲みます) to each content word.
- [ ] `src/sentences.js`: add an English `gloss` to each content word. Only the sentence-level `en`
      exists today, and the meaning skill and per-word English need glosses.
- [ ] Mark non-items explicitly (e.g. `item: false`): punctuation (`D()`) and particles. `P()` only
      covers は, へ and を, so が in 日本語が好きです is a plain word today. Decide about です,
      ですか and ございます.
- [ ] Add `src/store.js`: an IndexedDB store with an append-only `reviews` store and a cache of
      card state *(proposal)*.
  - Every row gets an ID made on the device, so uploading it twice is harmless and merging two
    devices is just a union.
  - `crypto.randomUUID()` only exists on HTTPS and localhost. On `npm run dev:lan` (plain http
    on your Wi-Fi) it's missing, so fall back to an ID built from `crypto.getRandomValues()`.
- [ ] Data model (the same shape in the browser and, later, on the server):
  - `items(id, kind, lemma, reading, gloss, ext_id)`
  - `item_skill_state(item_id, skill, stage, due, fsrs_card_json)`
  - `reviews(id, ts, device, item_id, skill, stage, shown, rejects, reject_pos, undos, ms, kana, grade, kind, sentence_id)`
  - `sentence_items(sentence_id, word_index, item_id)`
- [ ] `src/main.js`: split `wordHadError` into **rejects** (wrong keys in `onType`) and **undos**
      (correct keys removed by `undoKey`). Today both set the same flag.
  - Count one reject per error burst, not one per key added to `errBuf`.
  - Log where in the word each reject happened (kana index), so kanji grades can be worked out
    later from the raw log.
- [ ] Per-word timing: measure from the word's first accepted key to its last accepted key.
  - Don't use the `word` event as the end. A word-final ん typed as `n` before a consonant
    (本|です) only commits, and fires `word`, on the next key.
  - Cap idle gaps (for example at 5 s) so walking away doesn't count as "slow".
- [ ] Buffer the attempts for each sentence and save them once, on `done`. `undoKey` can back up
      into a finished word, and retyping its last key fires a second `word` event, so keep one
      attempt per word index.
- [ ] Log which help was **shown** for each word (furigana `rt`, romaji `ro`, `#english`). Today
      all of it is always visible, so every attempt so far is exposure.
- [ ] Decide what Tab (`gotoSentence(idx+1)`, skip) and Esc (restart) mean. *(proposal: throw away
      the buffered attempts and log an `abandoned` event with no grade)*
- [ ] Dev helper `window.__jt.reviews()` that dumps recent rows, to check the logging by hand.

## Phase 2: server and sync

Done when: progress typed on one device shows up on another, and attempts typed offline upload
once the device is back online.

- [ ] Pick where the Node server runs (a VPS or an app platform), with HTTPS.
- [ ] `server/`: one Node 24 process (decision 5) with a SQLite file through `node:sqlite`, and
      this API:
  - `POST /api/reviews`: upload a batch of rows. Rows are keyed by their device-made ID, so
    sending one twice is harmless.
  - `GET /api/reviews?after=<cursor>`: fetch rows from your other devices. The cursor is a
    sequence number the server assigns, so device clocks don't affect paging.
  - Serve the built app (`dist/`) from the same server, so there's no cross-origin setup.
- [ ] Sync code (decision 6):
  - The first device creates a long random code. Other devices enter it to join.
  - Every request sends the code, e.g. as a bearer token, and the server only keeps a hash of it
    *(proposal)*.
  - Losing the code means losing access to the synced progress, so show it in settings with a
    reminder to save it somewhere.
- [ ] `src/sync.js`: upload unsent rows after each sentence, when the browser comes back online,
      and when the tab is hidden (phones close background tabs). Download new rows on startup.
- [ ] Rebuild the cards by replaying the merged log, ordered by timestamp, then device, then ID.
      ts-fsrs gives the same result with the same version and settings as long as fuzz stays
      off, which is its default.
- [ ] Serve production over HTTPS: `crypto.randomUUID()`, service workers and
      `navigator.storage.persist()` all need a secure origin.
- [ ] Don't treat the browser copy as safe; upload promptly.
  - Safari deletes a site's stored data after 7 days of Safari use without a visit. Home Screen
    web apps are exempt.
  - Also call `navigator.storage.persist()` (Safari 17+). It might protect against eviction when
    storage runs low (Safari can also deny the request), but it isn't documented to lift the
    7-day rule. An installable web app (see Later) avoids the 7-day rule.
- [ ] Sync settings (theme, sound) through the server too, instead of only localStorage.

## Phase 3: automatic grading + FSRS

Done when: each `(item, skill)` has an FSRS card and a due date that update from typed attempts,
and the grading rules have unit tests.

- [ ] Add `ts-fsrs` 6.x (MIT, ESM + CJS; needs Node ≥ 24 on a server). Keep the scheduling code a
      pure module with no DOM or storage access, so it can run in the browser or on the server
      (decision 7).
  - Use the v6 API:
    - `const scheduler = await DefaultScheduler({ … })`
    - `scheduler.newCard({ now })`
    - `scheduler.review({ card, grade, now })`, which returns `{ card, revlog }`
    - `Rating.Again/Hard/Good/Easy` are 1–4
  - `fsrs()`, `createEmptyCard()` and `generatorParameters()` (seen in most online examples) are
    deprecated in v6.
  - Check the v6 card field names (probably camelCase, e.g. `dueAt`) before finalizing the schema.
- [ ] Choose options. The defaults:
  - `desiredRetention: 0.9`, `enableFuzz: false`, model FSRS-7, `enableShortTerm: true`.
  - Short-term mode gives new cards 1 min / 10 min learning steps and lapsed cards a 10 min
    relearning step.
  - So either the session has to bring cards back within minutes, or turn short-term mode off and
    schedule only in days.
- [ ] `src/grade.js` (pure function): turn an attempt into a rating.

  | What happened | Rating |
  |---|---|
  | no mistakes, fast | Easy |
  | no mistakes, slow or hesitant | Good |
  | 1–2 rejects or undos | Hard |
  | many mistakes, or peeked at the hidden help | Again |
- [ ] Pick the exact thresholds: how many mistakes is "many", and what counts as fast or slow.
      *(proposal: speed relative to the user's own pace, i.e. the median ms per kana over recent
      attempts, not fixed numbers)*
- [ ] If the help for a skill was visible, write `kind='exposure'` and leave the card alone. The
      first exposure creates the card.
- [ ] Store the new card and the revlog after every graded attempt.
- [ ] Kanji reading grades (if decision 1 makes kanji separate items):
  - Move `alignWord()` out of `src/main.js` into a shared module.
  - Map each reject's kana index to its kanji segment. 学校 splits evenly into 学=がっ and 校=こう.
    `split` is only needed for uneven words like 日本語 `[1,2,1]`.
  - Matcher units can span two kanji (っこ in がっこう is one unit), so pick a rule: count the
    mistake against both kanji, or only the first.
- [ ] Tests with the built-in `node:test` (no new dev dependencies): the grading table, plus "rebuild
      every card from `reviews` and get the same result as what's stored".

## Phase 4: help shown or hidden per word

Done when: within one sentence, each word shows furigana, romaji and English according to its own
stage, and peeking works.

- [ ] The stages, moving up as FSRS stability grows and dropping back on a lapse:
      `0 New` everything shown (copying) → `1 Seen` romaji hidden → `2 Learning` furigana hidden
      (tests reading) → `3 Known` English hidden (tests meaning) → `4 Mastered` reverse mode
      (tests production)
- [ ] Pick the starting stability threshold for each stage. Make them adjustable in the Tweakpane
      panel and tune them with real use.
- [ ] `renderSentence()` and `renderHint()`: per-word switches for `rt`, `ro` and the gloss. Keep
      `ghost` placeholders so the lines don't jump when help is hidden.
- [ ] Decide how the sentence-level `#english` works alongside per-word stages: hide it once every
      word in the sentence is ≥ 3, or show glosses only under the words that need them.
- [ ] Peek: hold **Space** *(proposal)* to show the hidden help for the active word. A peek counts as
      Again for that skill.
  - Space is unused today.
  - Shift won't work, because shifted letters are normal input (the matcher lowercases them), so
    Shift is often held while typing.
  - The handler must call `preventDefault` (otherwise Space presses a focused button, such as
    mute) and ignore `e.repeat`.
  - Phones have no Space to hold, so they need another way to peek, such as a long-press on the
    word.
- [ ] Debug switches in the panel to force each kind of help on or off.

## Phase 5: building the session from what's due

Done when: opening the app gives a queue made of due items plus a capped number of new items, each
in a sentence where every other word is already known.

- [ ] Replace the fixed `state.idx` loop over `SENTENCES` (and its progress dots) with a session
      queue in `src/session.js`.
- [ ] Collect the due `(item, skill)` pairs, most overdue (lowest retrievability) first.
- [ ] Pick sentences that cover them with i+1: at most one new item per sentence, and every other
      word known.
- [ ] Daily limit for new items, adjustable (the plan's example was 10 a day).
- [ ] *(proposal)* A review limit per session, so coming back after a break isn't overwhelming.
- [ ] *(proposal)* Rotate the sentences an item appears in, so the user learns the word and not one
      sentence.
- [ ] *(proposal)* End-of-session screen: reviews done, new items learned, when the next ones are due.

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
