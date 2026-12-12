<div align="center">

# JapaType

**Learn Japanese by typing it, with romaji on a normal keyboard.**

You type romaji on your normal English keyboard and the Japanese sentence fills in as you go.
Every key clicks, words chime and burst into sakura petals, and kanji light up as you type their readings.

<img src="docs/demo.gif" alt="JapaType demo: typing romaji fills in Japanese sentences with particles and animations" width="100%">

</div>

---

## Screenshots

<table>
  <tr>
    <td colspan="2"><img src="docs/typing.png" alt="Typing a sentence: completed kanji glow white while the caret moves through the reading"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/mistake.png" alt="Wrong letters stay on screen in red until you backspace them"><br><sub><b>Mistakes stay on screen.</b> Wrong letters show in red and block you until you backspace them.</sub></td>
    <td width="50%"><img src="docs/tweak-panel.png" alt="Live tweak panel for colours, animation curves, particles and sound"><br><sub><b>Tweak panel</b> (<kbd>`</kbd>). Change colours, easing, particles and sound live.</sub></td>
  </tr>
</table>

## Features

- **Romaji in, Japanese out.** No IME and no switching keyboard layouts. The matcher accepts the common spellings: `shi`/`si`, `chi`/`ti`, `tsu`/`tu`, `fu`/`hu`, `ja`/`zya`/`jya`, doubled consonants for っ (`kitte`, `matcha`), and `n`, `nn` or `n'` for ん.
- **Particles read as spoken.** は is `wa`, を is `o`, へ is `e` (the written forms `ha`, `wo`, `he` work too).
- **Kanji fill per character.** Each kanji is matched to its reading (行きます is 行=い き ま す, 学校 is 学=がっ 校=こう). The caret sits on the big characters and moves on as soon as each reading is typed, while the furigana above fills in.
- **Endless, and it adapts to you.** No lessons or levels to pick. Each next sentence is chosen from what you know: words you're about to forget come back, new words arrive one at a time (15 a day, up to 30 while you’re getting nearly everything right), and harder sentences show up as the easy ones become comfortable. 100 sentences in five levels, from greetings to て-form.
- **Help fades as you learn.** New words show romaji, furigana and English. Each word loses them one at a time as you type it correctly over the days (spaced repetition with FSRS, graded from your mistakes and speed), and gets them back if you forget. Hold <kbd>Space</kbd> to peek; help also comes back by itself if you're stuck.
- **Romaji under each new word**, with typed letters highlighted, so you always know what's next.
- **Backspace that works like a text editor.** It removes wrong letters first, then correct ones, and can go back across words.
- **Feedback on every key:**
  - Synthesized key clicks, plus a pentatonic chime for each kana that rises with your combo
  - A chord when you finish a sentence
  - Petal and sparkle bursts, plus a small screen kick when you finish a word
  - Shake plus an error tone on mistakes
- **No audio files.** Every sound is made live with the Web Audio API.
- **Live stats:** WPM, accuracy and combo.
- **Sync between devices** with a private code instead of an account. Typing works offline; progress uploads when the connection is back.

## Controls

| Key | Action |
| --- | --- |
| letters | type the romaji |
| <kbd>Backspace</kbd> | delete the last letter (wrong or correct) |
| <kbd>Tab</kbd> | skip to the next sentence |
| <kbd>Esc</kbd> | restart the sentence |
| hold <kbd>Space</kbd> | peek at the hidden help (counts as not knowing the word) |
| <kbd>`</kbd> | open/close the tweak panel |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>M</kbd> | mute |

On a phone or tablet, tap the sentence to bring up the keyboard. Skip, restart, tweak and mute are buttons just above it. (Tested on iOS Safari so far; Android keyboards aren't tested yet.)

## Running it

JapaType is a web app with a small sync server. It needs Node 24+ (the server uses the built-in `node:sqlite`).

```bash
npm install
npm run dev        # http://localhost:5173 with hot reload (sync API included, data in data/dev.db)
npm run dev:lan    # same, but also reachable from other devices on your Wi-Fi
npm run build      # the app in dist/
npm start          # production: serves dist/ and the sync API on http://localhost:8787
npm test           # unit tests (node:test, no extra packages)
```

### Syncing

Open the tweak panel (<kbd>`</kbd>) and use the **Sync** folder. **Create a sync code** on one device, then enter that code on your others. There are no accounts: the code is the only key to your synced progress, so keep a copy. The server stores only a hash of it.

### Running the server

`npm start` runs one Node process with a SQLite file. Put HTTPS in front of it (a reverse proxy, or your host's), because browsers only allow some features the app relies on over HTTPS. It is configured with environment variables:

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `8787` | |
| `HOST` | `0.0.0.0` | |
| `DATA_DIR` | `./data` | where `japatype.db` is kept; back this folder up |
| `JAPATYPE_SIGNUPS` | open | `closed` stops handing out new sync codes (existing codes keep working) |
| `JAPATYPE_TRUST_PROXY` | off | `1` reads the client IP from `X-Forwarded-For`, for the new-code rate limit. Only set it behind your own proxy |

## Adding sentences

Sentences live in [`src/sentences.js`](src/sentences.js), one line each:

```js
S('school', 3, 'I go to school.', '学校|がっこう へ 行きます|いきます=行く 。'),
```

- `school` is the id. It names the sentence in the progress log, so keep it when you edit the sentence.
- `3` is the level (1–5). It only orders sentences: the app brings in harder ones as you learn.
- `学校|がっこう` is a word and its kana reading. Kana-only words are written once (`です`).
- `=行く` is the dictionary form of a conjugated word. Progress is tracked per dictionary form, so 行きます and 行きたい both count toward 行く.
- `は`, `へ` and `を` are typed as spoken (`wa`, `e`, `o`). `が に で と も の か …` are typed but not tracked. `。、！？` fill in automatically.

Kanji-to-reading alignment is automatic. For compounds whose reading can't be split evenly, add the kana per kanji to `SPLITS` (`日本語: [1, 2, 1]`), or after the word (`日本語|にほんご#1,2,1`).

Every tracked word's dictionary form must be in `VOCAB` (same file), with its reading and an English gloss. `npm test` checks all of this, and types every sentence through the matcher.

## How it's built

| | |
| --- | --- |
| App | Web app built with Vite, vanilla JS (no framework) |
| Animation | [GSAP](https://gsap.com/) for text, `<canvas>` for particles |
| Sound | Web Audio API, fully synthesized |
| Tweaks | [Tweakpane](https://tweakpane.github.io/docs/), settings saved to `localStorage` |
| Progress | each finished word is logged in the browser (IndexedDB); FSRS-5 (built in) replays the log into what you know. Plan and status in [TODO.md](TODO.md) |
| Server | plain Node 24 `http` and `node:sqlite` (no packages): serves the app and a small sync API |

```
src/
  romaji.js     romaji → kana matcher (units, alternate spellings, っ/ん handling)
  main.js       rendering, input, effects
  align.js      kanji ↔ reading alignment
  softkeys.js   on-screen keyboard input for phones and tablets
  attempts.js   records how each word was typed, for progress tracking
  store.js      saves those records in the browser (IndexedDB), with an outbox for upload
  sync.js       uploads and downloads records through the server
  synccode.js   sync code format (shared with the server)
  syncpanel.js  the Sync folder in the tweak panel
  items.js      the tracked words, worked out from sentences.js
  grade.js      turns how a word was typed into Again / Hard / Good / Easy
  progress.js   replays the log into per-word FSRS cards and help stages
  session.js    picks the next sentence and the help each word gets
  audio.js      synthesized sound effects
  particles.js  canvas petal/sparkle system
  panel.js      live tweak panel
  settings.js   every tunable value + defaults
  sentences.js  practice sentences and their vocabulary
server/
  index.js      production server (npm start)
  api.js        the JSON API under /api
  db.js         SQLite schema and migrations
  static.js     serves dist/ with security headers
  vite-plugin.js  the same API inside `npm run dev`
test/           unit tests (npm test)
```
