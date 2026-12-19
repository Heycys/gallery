# The media corpus

The pictures, PDFs, videos and sounds that the segments which show a file as it is hold themselves to (M0 of the media viewers:
the type table and the reader of a picture's size, the byte route, the picture, PDF and player views). Each is here with the
facts a test may rely on (its size in pixels, its pages, its codecs, what Chrome does with it) and one sentence of what it
tests; the table below is made from `index.mjs` (`node tests/fixtures/media/index.mjs --readme`, a unit checks it).

- `image/`, `pdf/`, `video/`, `audio/` the small samples, kept in git byte for byte (`.gitattributes` says `-text` for this
  folder: git never changes a line ending, and a hand-written PDF's cross-reference table counts its bytes). 35 files, under
  0.8 MB together. Every one is made here, from this repository's own code, ffmpeg and Chrome: no one else's picture, page or
  recording is in them, and the one font a PDF has (the outline PDF's) is the open-licensed one a document's formulas use.
- `index.mjs` the list (`SAMPLES`: file, kind, format, traits, facts, note), `readSample`, `samplesOf(kind)`,
  `samplesWith(trait)`, `materialize(directory)` (a copy of the samples where a test can open them as a folder) and `signatureOk`
  (does a sample start as its format does).
- `build.mjs` the bytes that need no tool, which a test may also use to make a big one it never keeps: `writeBigPdf(file,
  { pages, bytes })` (a PDF of hundreds of pages and tens of MiB, written a page at a time, for the reader that asks a big file
  by pieces), `wavOf({ seconds, rate, hz })` (a long sound the player must seek in), `pngPadded(bytes)` (a valid PNG as big
  as a byte limit asks), `pngBomb(width, height)`, `alphaPixels`, `pngOf`, `bmpOf`, `icoOf`, `asciiPdf`, `scannedPdf`,
  `encryptedPdf`, `cjkPdf`, `jpegWithOrientation`. The same arguments make the same bytes.
- `makers.mjs` what makes each sample (`MAKERS`: `js`, `derived`, `ffmpeg` or `chrome`) and `makeAll`; `make.mjs` is the command.
- `check.mjs` what the unit and `make.mjs --check` read the samples with: a header reader for every picture format, an ISO box
  reader, pdf.js, ffprobe when it is here, and Chrome on request. It does not use the product's code to say what a sample is.
- `SHA256SUMS` the hash of every sample, in `sha256sum`'s format: `make.mjs --write` writes it, the unit checks it.

## Making them again

```
node tests/fixtures/media/make.mjs --list                        what makes what, and which tools this machine has
node tests/fixtures/media/make.mjs --write [--only a,b]          make them (a sample whose tool is missing is skipped and said)
node tests/fixtures/media/make.mjs --check [--again] [--browser]  read the committed ones; make them all anew and compare; load each in Chrome
```

ffmpeg and ffprobe come from the PATH (`FFMPEG` and `FFPROBE` name them otherwise); Chrome is found as the product finds it
(`GALLERY_BROWSER` or the usual places). Every sample is made with fixed arguments, one thread, no tag of a writer's name or
version or of a time, and the outline PDF's two dates set to a fixed one: on this corpus's machine (ffmpeg 9.0.2, Chrome 158)
`--check --again` found all 35 the same bytes as the committed ones. Another ffmpeg or Chrome may make other bytes; the committed
ones are the truth, and a test never makes a sample, it reads it.

What Chrome does with them (`--browser`, Chrome 158 on Windows 11, H.264 and AAC decoders present): every picture loads at the
size `facts` says, a picture's script does not run and an outside address in a picture is never asked; every video and sound plays
(`currentTime` runs on) except `mpeg4-aac.mp4`, whose sound plays and whose `videoWidth` stays 0, and `truncated.mp4`, which
raises an error at once. An SVG with only a viewBox is 300 by 150 on the screen, a header reader says 200 by 100. A browser
without the proprietary decoders (Electron's own ffmpeg: the desktop segment checks it) may not play the H.264 ones; HEVC is not
in the corpus because it depends on the graphics card.

## Not in the corpus

HEIC, TIFF and PSD (a browser cannot show them; the type table leaves them out). MKV, OGV, Opus alone, `.oga`, `.aac` and `.m4v` have no sample: they are the same containers and codecs as the ones here, and a test that wants one renames a copy. A PDF of hundreds of pages and a PNG, a sound or a video past a byte limit are made by the test (above).

<!-- samples:start -->
| File | Kind | Facts | Traits | What it tests |
| --- | --- | --- | --- | --- |
| `image/alpha.png` | image | 96×64 | alpha | A diagonal color ramp, clear in the four corners and half clear on the right third: what the checkerboard shows and a white or a black background hides. |
| `image/photo.jpg` | image | 160×120 | - | An ordinary JPEG with a JFIF header: size from its SOF, shown as stored. |
| `image/photo-rotated.jpg` | image | 160×120 | exif-rotated | The same pixels with an Exif orientation of 6: stored 160 by 120, shown 120 by 160 (a size read from the header and the size on the screen differ). |
| `image/animated.gif` | image | 64×48 | animated | Four frames, looping: size from the logical screen; copy takes the first frame. |
| `image/lossy.webp` | image | 160×120 | - | A lossy WebP in the plain VP8 form: its size is in the frame header. |
| `image/lossless.webp` | image | 160×120 | - | A lossless WebP (VP8L): the size is packed in 14-bit fields. |
| `image/alpha.webp` | image | 96×64 | alpha | A WebP with an alpha plane in the extended form (VP8X): the canvas size is in the VP8X chunk, minus one. |
| `image/photo.avif` | image | 160×120 | - | An AVIF: the size is in the ispe box, inside meta, past an ftyp the other ISO files share. |
| `image/plain.bmp` | image | 41×30 | - | A 24-bit BMP 41 pixels wide (a row is padded to four bytes), stored bottom-up. |
| `image/icons.ico` | image | 256×256 | - | Three pictures, the 256-pixel one (size byte 0) between the others: the size is the largest entry's, not the first's. |
| `image/plain.svg` | image | 120×80 | - | An SVG with a width, a height and a viewBox. |
| `image/viewbox-only.svg` | image | 200×100 | - | An SVG with a viewBox and no width or height: a header reader says the viewBox's 200 by 100, Chrome shows it 300 by 150 (the default size of an object, the viewBox's proportion kept). |
| `image/external-image.svg` | image | 120×80 | external | An SVG whose <image> names an address on the web (an address that cannot be reached, example.invalid): an img element loads no outside resource, so none is asked. |
| `image/script.svg` | image | 120×80 | script | An SVG with a script, an onload and a link: shown as a picture none of them runs. |
| `image/bomb.png` | image | 50000×50000 | bomb | The header says 50000 by 50000 and the file is a few KB: refused from its header, never decoded. |
| `image/truncated.png` | image | 96×64 | truncated | A PNG cut at two thirds, no IEND: it reads its size and does not decode whole. |
| `image/not-an-image.png` | image | - | fake | An HTML page named .png: no PNG signature, so it is not a picture (and is never run as a page). |
| `pdf/outline-3pages.pdf` | pdf | 3 pages | outline, links | Printed by Chrome: three pages of text with a text layer, an outline two levels deep, an address link and a link to a place in it, and the word needle three times. |
| `pdf/scanned.pdf` | pdf | 1 page | no-text | One page that is a picture and nothing else: no text layer, so no find and no selecting. |
| `pdf/truncated.pdf` | pdf | - | truncated | The outline PDF cut at three fifths: no cross-reference table, no trailer; the reader says it is damaged. |
| `pdf/ascii-minimal.pdf` | pdf | 1 page | ascii | A hand-written one-page PDF of ASCII bytes only: a sniff for text says it is text, the type table must say it is a PDF. |
| `pdf/encrypted-r2.pdf` | pdf | 1 page; password gallery | encrypted | Standard security handler, revision 2 (RC4, 40 bits): asks for a password, opens with gallery, says so when it is wrong. |
| `pdf/cjk-nonembedded.pdf` | pdf | 1 page | ascii, cjk | Chinese in a font the file does not carry (STSong-Light, the GB1 character set, UCS-2 codes): the text is read only through pdf.js's character maps. |
| `video/h264-aac-faststart.mp4` | video | 320×240; h264 + aac, 3 s; Chrome: plays | faststart | H.264 and AAC, the index first: plays while it loads, any seek is one range request. |
| `video/h264-aac-moov-end.mp4` | video | 320×240; h264 + aac, 3 s; Chrome: plays | moov-end | The same, the index last: the browser must read the end of the file first (a range request) before it can play. |
| `video/vp9-opus.webm` | video | 320×240; vp9 + opus, 3 s; Chrome: plays | - | VP9 and Opus in WebM: no ISO box, an EBML header. |
| `video/h264-aac.mov` | video | 320×240; h264 + aac, 3 s; Chrome: plays | faststart | H.264 and AAC in a QuickTime container: ftyp says qt, Chrome plays it. |
| `video/mpeg4-aac.mp4` | video | 320×240; mpeg4 + aac, 3 s; Chrome: audio-only | no-picture | MPEG-4 Part 2 for the picture (Chrome has no decoder) and AAC for the sound: the sound plays, videoWidth stays 0, the player must say there is no picture. |
| `video/truncated.mp4` | video | Chrome: error | truncated, moov-end | The moov-at-the-end file cut at three fifths: the index is gone, nothing can be played (the error the browser raises is the same as for a codec it lacks). |
| `audio/tone.mp3` | audio | mp3, 2 s; Chrome: plays | id3 | MP3 with an ID3v2 tag in front: recognised by ID3. |
| `audio/tone-no-id3.mp3` | audio | mp3, 2 s; Chrome: plays | no-id3 | MP3 that starts at the first frame: recognised by the frame sync, 0xFF 0xE0 and up. |
| `audio/tone.wav` | audio | pcm_s16le, 2 s; Chrome: plays | - | PCM in a RIFF/WAVE, 16 kHz mono: plays, and seeks by byte offset. |
| `audio/tone.ogg` | audio | vorbis, 2 s; Chrome: plays | - | Vorbis in Ogg: OggS. |
| `audio/tone.m4a` | audio | aac, 2 s; Chrome: plays | - | AAC in an MP4 audio file: ftyp M4A, the same box layout as the videos. |
| `audio/tone.flac` | audio | flac, 2 s; Chrome: plays | - | FLAC: fLaC. |
<!-- samples:end -->
