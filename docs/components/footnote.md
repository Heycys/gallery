# Footnotes

A footnote is a container block (容器块) of the kit's, the same markup a local folder's Markdown page shows its footnotes in: a reference in the text, a small raised number, and the footnote's blocks in the footnotes' area at the end of the page. In the preview the reader writes a new one (the format bar's 更多 › 脚注 after selected words, "/" 脚注, Ctrl+Alt+F), edits its blocks where they show, and deletes a reference and its footnote together.

<!-- the file holds -->
```html
<p>The benchmark scores rose this quarter<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="1"><sup>1</sup></span>.</p>
<p>Latency stayed flat<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="method"><sup>method</sup></span>.</p>

<section class="doc-md-footnotes">
  <div class="doc-md-footnote" data-md-footnote="1"><p>Measured on the March build.</p></div>
  <div class="doc-md-footnote" data-md-footnote="method">
    <p>P95 over the week:</p>
    <ul><li>three regions</li><li>warm caches only</li></ul>
  </div>
</section>
```

A reference is one atom in its line: `data-md-fn` names its footnote's label and its `<sup>` holds the label too, for a page nothing numbers. A footnote is `div.doc-md-footnote` with its label in `data-md-footnote`, holding blocks, its first a paragraph. A label is a number or a word of small letters, digits, `-` and `_`; one made in the preview is the first whole number no footnote has. A reference the preview makes carries `data-md` (a hash of `[^label]`); one written without it is the same reference. A reference may stand in a detail card too: a click on it closes the card and goes to its footnote, and ↩ opens the card again. Words copied with references bring the footnotes they name when pasted into another document (a Gallery document or a Markdown page): a label that document already has becomes the first whole number free there, the references with it.

The numbers are in no file. Each footnote is numbered by where it is first referred to, the text's references in order, then those in the footnotes numbered so far; a footnote referred to again keeps its number, and one no reference names stands last with a dash and 没有被引用. The page's script draws them and orders the area by them as the reader types, so a reference put in front renumbers what shows and changes no byte of the others. An offline HTML file, a PDF, 历史版本 and a page shown read-only get the same numbers from the server: each reference a link to its footnote with its first paragraph's words under the pointer (`title`), each footnote a ↩ back, which work with no script at all.

The footnotes' area is the page's last block, straight in `<main>`: only the detail cards (`<dialog>`) stand after it. Nothing is made below it, and a block dropped past it lands before it. `gallery check` names a reference to no footnote, a label two footnotes have, a footnote outside the area and a block after the area, each with how to fix it.
