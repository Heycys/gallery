import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { TAG_MOST, TEXT_MOST, XmlError, createXmlReader, decodeEntities, readXml } from "../../src/formats/xlsx/xml.mjs";
import { unescapeText } from "../../src/formats/xlsx/strings.mjs";

// The workbook's XML reader (src/formats/xlsx/xml.mjs; docs/folders.md "Excel workbooks"): what it hands over of a part is the same
// however the bytes are cut into blocks (every place in two, a byte at a time, UTF-8 and UTF-16 with their marks), and a file can
// make it do nothing but read: a document type or an entity declaration refused at once, no entity but XML's own ever expanded, a
// tag, a comment and a text held to a size, an element left open, a tag cut off and a part with no element at all refused as damaged.

/** The events of a part: ["<", name, qname, self, attributes], ["t", text], [">", name]. */
function eventsOf(blocks, { text = true } = {}) {
  const events = [];
  const reader = createXmlReader({
    open(tag) {
      events.push(["<", tag.name, tag.qname, tag.self, tag.entries()]);
    },
    text(value) {
      events.push(["t", value]);
    },
    close(name) {
      events.push([">", name]);
    },
  });
  reader.state.keepText = text;
  for (const block of blocks) reader.write(block);
  reader.end();
  return events;
}
const bytes = (text) => Buffer.from(text, "utf8");
const reasonOf = (fn) => {
  try {
    fn();
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
    return error.reason;
  }
  return null;
};

const DOCUMENT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<x:worksheet xmlns:x="urn:main" xmlns:r='urn:rels' x14ac:dyDescent="0.25">`
  + `<!-- a comment with <tags> and > in it -->\r\n<x:row r="1" hidden='1'><x:c r="A1" t="s" r:id="rId7"/><x:c r="B1"\n\t t="str" note="a &quot;b&quot; &#x4E2D;&#25991;\r\nc"><x:f>A1&amp;"&lt;中&gt;"</x:f>`
  + `<x:v>中文 &unknown; 1 &#8212; 2\r\nnext\rline</x:v></x:c></x:row>`
  + `<x:t xml:space="preserve"> <![CDATA[<b> & ]] ]]> &apos;tail&apos;</x:t><?pi target > ?></x:worksheet>\n`;

// ---------- what it hands over ----------
const whole = eventsOf([bytes(DOCUMENT)]);
{
  const tags = whole.filter(([kind]) => kind === "<");
  assert.deepEqual(tags.map(([, name, qname, self]) => [name, qname, self]), [["worksheet", "x:worksheet", false], ["row", "x:row", false], ["c", "x:c", true], ["c", "x:c", false], ["f", "x:f", false], ["v", "x:v", false], ["t", "x:t", false]], "names without their prefix, a closed element told");
  assert.deepEqual(new Map(tags[3][4]).get("note"), 'a "b" 中文 c', "an attribute's entities, numeric references, line breaks as spaces");
  const value = whole.filter(([kind]) => kind === "t").map(([, text]) => text);
  assert.ok(value.includes('A1&"<中>"'), `a formula's text: ${JSON.stringify(value)}`);
  assert.ok(value.includes("中文 &unknown; 1 — 2\nnext\nline"), "an entity XML does not define stays as written; CR LF and CR are LF");
  assert.ok(value.includes(" <b> & ]]  'tail'"), `CDATA as written, joined with the text around it: ${JSON.stringify(value)}`);
  assert.equal(whole.filter(([kind]) => kind === "<").length, whole.filter(([kind]) => kind === ">").length, "every element closed");
  const self = whole.findIndex(([kind, name, , closed]) => kind === "<" && name === "c" && closed);
  assert.deepEqual(whole[self + 1], [">", "c"], "a closed element's end follows it");
}
{
  // get() by the qualified name, else the local part; never through an object's keys
  let seen = null;
  readXml(bytes(`<a constructor="1" r:id="2" toString="3" __proto__="4"/>`), { open(tag) { seen = { own: tag.get("constructor"), local: tag.get("id"), proto: tag.get("__proto__"), none: tag.get("valueOf"), has: tag.has("toString") }; } });
  assert.deepEqual(seen, { own: "1", local: "2", proto: "4", none: null, has: true }, "attributes by name, none of them an object's key");
}
// Text is skipped unless the handler asks for it.
assert.equal(eventsOf([bytes(DOCUMENT)], { text: false }).some(([kind]) => kind === "t"), false, "no text unless wanted");

// ---------- cut anywhere, the same ----------
{
  // Ordinary one-letter tags, other spellings of those tags, then a value made of more than one piece.
  const short = bytes('<c r="A1"><v>42</v><f>a&amp;b\r\nc</f><v/><v >中</v ><t>a<![CDATA[&amp;]]>b&amp;</t><v>0</v></c>');
  const events = eventsOf([short]);
  assert.deepEqual(events.filter(([kind]) => kind === "t").map(([, text]) => text), ["42", "a&b\nc", "中", "a&amp;b&", "0"]);
  assert.deepEqual(events.filter(([kind]) => kind === ">").map(([, name]) => name), ["v", "f", "v", "v", "t", "v", "c"]);
  assert.deepEqual(events[0][4], [["r", "A1"]]);
  assert.deepEqual(events[1][4], []);
  for (let at = 0; at <= short.length; at += 1) {
    assert.deepEqual(eventsOf([short.subarray(0, at), short.subarray(at)]), events, `plain tags cut at byte ${at}`);
  }
}
const source = bytes(DOCUMENT);
const same = (blocks, what) => assert.deepEqual(eventsOf(blocks), whole, what);
for (let at = 0; at <= source.length; at += 1) same([source.subarray(0, at), source.subarray(at)], `cut at byte ${at}`);
same(Array.from(source, (_, at) => source.subarray(at, at + 1)), "a byte at a time");
same([Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), source])], "a UTF-8 mark is no character");
{
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(DOCUMENT, "utf16le")]);
  const be = Buffer.from(le);
  be.swap16();
  for (const [name, encoded] of [["UTF-16 LE", le], ["UTF-16 BE", be]]) {
    same([encoded], name);
    same(Array.from(encoded, (_, at) => encoded.subarray(at, at + 1)), `${name}, a byte at a time`);
  }
}

// ---------- what a file may not do ----------
const BOMB = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]><a>&lol2;</a>';
for (let at = 0; at <= BOMB.length; at += 1) assert.equal(reasonOf(() => eventsOf([bytes(BOMB.slice(0, at)), bytes(BOMB.slice(at))])), "doctype", `a DOCTYPE cut at ${at} refused`);
assert.equal(reasonOf(() => eventsOf([bytes("<!doctype html><a/>")])), "doctype", "in any case");
assert.equal(reasonOf(() => eventsOf([bytes('<a><!ENTITY x "y"></a>')])), "doctype", "an entity declaration inside");
assert.equal(reasonOf(() => eventsOf([bytes("<a><!ELEMENT b></a>")])), "markup", "other declarations: not a workbook's XML");
assert.equal(eventsOf([bytes("<a>&lol2;&#65;&#xD800;&#0;&#1114112;</a>")]).find(([kind]) => kind === "t")[1], "&lol2;A���", "an undefined entity stays, a reference to no character is U+FFFD");
assert.equal(decodeEntities("&lt;&gt;&amp;&quot;&apos;&amp;lt;"), "<>&\"'&lt;", "the five, once");

for (const [text, reason] of [["<a><b></a>", "truncated"], ["<a></a", "truncated"], ["<a b='1'", "truncated"], ["", "empty"], ["  \n", "empty"], ["<?xml version='1.0'?>", "empty"], ["<a/></a>", "markup"], ["< a/>", "markup"]]) {
  assert.equal(reasonOf(() => eventsOf([bytes(text)])), reason, `${JSON.stringify(text)} is ${reason}`);
}
// A tag and a comment held to TAG_MOST, whether they come in one block or many.
const long = "x".repeat(TAG_MOST + 10);
assert.equal(reasonOf(() => eventsOf([bytes(`<a b="${long}`), bytes(`"/>`)])), "large", "a tag past TAG_MOST");
assert.equal(reasonOf(() => eventsOf([bytes(`<a><!-- ${long}`), bytes("--></a>")])), "large", "a comment past it");
assert.equal(eventsOf([bytes(`<a b="${"x".repeat(1000)}"/>`)])[0][4][0][1].length, 1000, "a tag within it is whole");
{
  const text = "y".repeat(1 << 16);
  const events = eventsOf([bytes("<a>"), ...Array.from({ length: (TEXT_MOST >> 16) + 4 }, () => bytes(text)), bytes("</a>")]);
  assert.equal(events.find(([kind]) => kind === "t")[1].length, TEXT_MOST, "a text past TEXT_MOST cut there");
}
// halted: nothing more is read, and the end asks for nothing
{
  let opened = 0;
  const reader = createXmlReader({ open() { opened += 1; reader.state.halted = true; } });
  reader.write(bytes("<a><b><c>"));
  reader.write(bytes("<!DOCTYPE"));
  reader.end();
  assert.equal(opened, 1, "a halted read hands over nothing more");
}

// ---------- Excel's own escapes in a text ----------
assert.equal(unescapeText("a_x000D_b_x005F_x000A_c_xZZZZ_"), "a\rb_x000A_c_xZZZZ_", "_xHHHH_ read once");

console.log(`Checked the workbook XML reader: what a part hands over (names without prefixes, attributes and their entities, text, CDATA, comments and instructions skipped, the marks), the same cut at each of ${source.length + 1} bytes, a byte at a time and in UTF-16; a document type or an entity refused, none expanded; an element left open, a cut tag, no element refused; a tag, a comment and a text held to a size; Excel's escapes.`);
