// Typing on phones and tablets.
//
// On-screen keyboards don't send dependable keydown events: IME-style keyboards (e.g. Android's
// Gboard) report keyCode 229 / "Unidentified" while they compose, and they insert the text
// anyway. So a hidden <input> receives the text, and after every change we diff its value
// against the previous one: removed characters become Backspaces, added ones become keys.
//
// The field always starts with a sentinel space, so Backspace on an "empty" field still has
// something to delete (and still fires an input event). Outside an IME composition the field
// is reset to just the sentinel after every change; during a composition we leave it alone,
// because rewriting the value mid-composition confuses the keyboard.

const SENTINEL = ' ';

/**
 * @param {HTMLInputElement} input
 * @param {{ type: (ch: string) => boolean, backspace: () => void }} handlers
 *   type() returns false when the app dropped the character, so deleting it later must not
 *   delete anything in the app.
 * @returns {{ forget: () => void }} call forget() whenever the app starts a new sentence, so
 *   deleting characters left over from the old one (still in an IME composition) is a no-op.
 */
export function initSoftKeys(input, { type, backspace }) {
  let last = SENTINEL; // value as of the previous input event
  let kept = []; // one flag per character after the sentinel: did the app keep it?
  let composing = false;

  function reset() {
    input.value = SENTINEL;
    last = SENTINEL;
    kept = [];
    if (document.activeElement === input) input.setSelectionRange(SENTINEL.length, SENTINEL.length);
  }

  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => {
    composing = false;
    // Some browsers fire the final input event after compositionend; let it land first.
    setTimeout(() => { if (!composing) reset(); });
  });
  input.addEventListener('focus', reset);

  input.addEventListener('input', () => {
    const v = input.value;
    let i = 0;
    while (i < last.length && i < v.length && last[i] === v[i]) i++;

    // Removed: everything in the old value from the first difference to the end.
    let removedTyped = 0;
    let removedSentinel = false;
    for (let k = last.length - 1; k >= i; k--) {
      if (k < SENTINEL.length) { removedSentinel = true; continue; }
      removedTyped++;
      if (kept.pop()) backspace();
    }
    // Backspace on an "empty" field deletes the sentinel itself.
    if (removedSentinel && removedTyped === 0) backspace();

    // Added: everything in the new value from the first difference on.
    for (let k = i; k < v.length; k++) {
      if (k < SENTINEL.length && v[k] === SENTINEL[k]) continue; // sentinel put back
      kept.push(type(v[k]));
    }

    last = v;
    if (!composing || v === '') reset();
  });

  reset();

  return {
    // Don't rewrite the value here: that would break an IME composition in progress.
    forget() { kept = kept.map(() => false); },
  };
}
