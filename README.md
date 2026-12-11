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
- **Romaji under every word**, with typed letters highlighted, so you always know what's next.
- **Backspace that works like a text editor.** It removes wrong letters first, then correct ones, and can go back across words.
- **Feedback on every key:**
  - Synthesized key clicks, plus a pentatonic chime for each kana that rises with your combo
  - A chord when you finish a sentence
  - Petal and sparkle bursts, plus a small screen kick when you finish a word
  - Shake plus an error tone on mistakes
- **No audio files.** Every sound is made live with the Web Audio API.
- **Live stats:** WPM, accuracy and combo.

## Controls

| Key | Action |
| --- | --- |
| letters | type the romaji |
| <kbd>Backspace</kbd> | delete the last letter (wrong or correct) |
| <kbd>Tab</kbd> | skip to the next sentence |
| <kbd>Esc</kbd> | restart the sentence |
| <kbd>`</kbd> | open/close the tweak panel |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>M</kbd> | mute |

On a phone or tablet, tap the sentence to bring up the keyboard. Skip, restart, tweak and mute are buttons just above it. (Tested on iOS Safari so far; Android keyboards aren't tested yet.)

## Running it

JapaType is a web app. It needs Node 20.19+ or 22.12+ (for Vite).

```bash
npm install
npm run dev        # http://localhost:5173 with hot reload
npm run dev:lan    # same, but also reachable from other devices on your Wi-Fi
npm run build      # static site in dist/
npm run preview    # serve the build locally
```

## Adding sentences

Sentences live in [`src/sentences.js`](src/sentences.js). Each word has its display form and its kana reading:

```js
{ en: 'I go to school.', words: [
  { jp: '学校', kana: 'がっこう' },
  P('へ'),                                   // particle: accepts "e" or "he"
  { jp: '行きます', kana: 'いきます' },
  D('。'),                                   // punctuation fills in automatically
] }
```

Kanji-to-reading alignment is automatic. For compounds whose reading can't be split evenly, add a `split` with the number of kana per kanji, e.g. `{ jp: '日本語', kana: 'にほんご', split: [1, 2, 1] }`.

## How it's built

| | |
| --- | --- |
| App | Web app built with Vite, vanilla JS (no framework) |
| Animation | [GSAP](https://gsap.com/) for text, `<canvas>` for particles |
| Sound | Web Audio API, fully synthesized |
| Tweaks | [Tweakpane](https://tweakpane.github.io/docs/), settings saved to `localStorage` |

```
src/
  romaji.js     romaji → kana matcher (units, alternate spellings, っ/ん handling)
  main.js       rendering, input, kanji alignment, effects
  softkeys.js   on-screen keyboard input for phones and tablets
  audio.js      synthesized sound effects
  particles.js  canvas petal/sparkle system
  panel.js      live tweak panel
  settings.js   every tunable value + defaults
  sentences.js  practice sentences
```
