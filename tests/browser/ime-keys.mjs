// A Chinese input method's keys as a real one sends them (Microsoft Pinyin in Chrome on Windows), through the Chrome
// DevTools Protocol: the scenarios that type Chinese where a key starts an edit (a table's cell selected, nothing open
// yet). A real input method is on only while the focus is in a field (an input, a textarea not read-only, what is
// contenteditable): Chrome turns it off on anything else (a table's own focus, a div with a tabindex), and Firefox and
// Safari too, so a key typed there comes as a plain letter. Its keys in a field: a keydown of "Process" (keyCode 229)
// before the composition is updated, then the letter's keyup (the user's 2026-12-04); on a Mac, Chrome and Safari say
// the letter as the keydown's key (still keyCode 229, isComposing false on the first): `{ macKey: true }`.

// Whether the focus is in a field: in `context` (the page, or the frame of a page the workbench shows: Input events go to
// the frame with the focus), its own active element, through any frame it holds. What is editable counts only with the
// selection in it, as Chrome has it (its input method is off where the selection has no editable root: text selected
// across blocks drawn by the page, the browser's own taken away).
const fieldFocused = (context) => context.evaluate(() => {
  let node = document.activeElement;
  while (node?.tagName === "IFRAME" && node.contentDocument) node = node.contentDocument.activeElement;
  if (!node) return false;
  if (node.isContentEditable) {
    const selection = node.ownerDocument.getSelection();
    const at = selection?.rangeCount ? selection.anchorNode : null;
    return Boolean((at?.nodeType === 1 ? at : at?.parentElement)?.isContentEditable);
  }
  return /^(INPUT|TEXTAREA)$/.test(node.tagName) && !node.readOnly && !node.disabled;
});

const keyCode = (letter) => (letter === "'" ? 222 : letter.toUpperCase().charCodeAt(0));
const codeOf = (letter) => (letter === "'" ? "Quote" : `Key${letter.toUpperCase()}`);

/**
 * `letters` (pinyin, "ni'hao") typed through the input method into what has the focus, `word` chosen at the end (its
 * commit: Input.insertText). Each letter while no field has the focus and nothing is composed yet comes as a plain key
 * (a keydown and its keyup with the letter's text, as the input method off sends it); from the first that finds a field,
 * the input method composes them all; `during(composed)` is awaited after each letter it composed. `frame`: where to look
 * for the focus (a frame of the page; the page itself by default). Returns what it did: { plain: the letters sent plain,
 * composed: those composed }.
 */
export async function typePinyin(page, letters, word, { macKey = false, during = null, frame = null } = {}) {
  const client = await page.createCDPSession();
  let composed = "";
  let plain = "";
  try {
    for (const letter of letters) {
      const code = codeOf(letter);
      const vk = keyCode(letter);
      if (!composed && !(await fieldFocused(frame ?? page))) {
        plain += letter;
        await client.send("Input.dispatchKeyEvent", { type: "keyDown", key: letter, code, text: letter, unmodifiedText: letter, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
        await client.send("Input.dispatchKeyEvent", { type: "keyUp", key: letter, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
        continue;
      }
      composed += letter;
      await client.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: macKey ? letter : "Process", code, windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
      await client.send("Input.imeSetComposition", { text: composed, selectionStart: composed.length, selectionEnd: composed.length });
      await client.send("Input.dispatchKeyEvent", { type: "keyUp", key: letter, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await during?.(composed);
    }
    if (composed) await client.send("Input.insertText", { text: word });
  } finally {
    await client.detach();
  }
  return { plain, composed };
}

/**
 * What an input method puts in at once, with no composition (a Chinese comma typed in its Chinese mode): the key's keydown
 * of "Process" (keyCode 229), then the text inserted.
 */
export async function commitAtOnce(page, text, { letter = "," } = {}) {
  const client = await page.createCDPSession();
  try {
    await client.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Process", code: "Comma", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
    await client.send("Input.insertText", { text });
    await client.send("Input.dispatchKeyEvent", { type: "keyUp", key: letter, code: "Comma", windowsVirtualKeyCode: 188, nativeVirtualKeyCode: 188 });
  } finally {
    await client.detach();
  }
}
