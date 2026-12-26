import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { wordDiff } from "../../src/editor/page/word-diff.mjs";
import { wordMarks } from "../../src/editor/page/changes/words.mjs";

// The words marked as changed read as a person changed them (src/editor/page/word-diff.mjs; docs/editor.md "Agent's
// changes"): a phrase, a clause or a sentence replaced is one run added and one taken out, a word changed that word alone.
// Each pair: before, after, and how the two are marked ([+added], [-taken out]).

const PAIRS = [
  // A phrase replaced: no common space, short word or comma holds its pieces apart.
  ["Forbidden City", "Temple of Heaven", "[+Temple of Heaven][-Forbidden City]"],
  ["Temple of Heaven", "Forbidden City", "[+Forbidden City][-Temple of Heaven]"],
  ["Jingshan Park", "Qianmen Street", "[+Qianmen Street][-Jingshan Park]"],
  ["The red fox has left the garden.", "The brown bear has left the garden.", "The [+brown bear][-red fox] has left the garden."],
  ["Buy milk and eggs on the way back.", "Buy bread and butter on the way back.", "Buy [+bread and butter][-milk and eggs] on the way back."],
  ["cat and dog", "cow and pig", "[+cow and pig][-cat and dog]"],
  ["Friday, 27 March 2026, 14:00", "Monday, 30 March 2026, 15:30", "[+Monday, 30][-Friday, 27] March 2026, [+15:30][-14:00]"],
  ["Le café est fermé.", "Le musée est ouvert.", "Le [+musée est ouvert][-café est fermé]."],
  ["Он читает книгу", "Он пишет письмо", "Он [+пишет письмо][-читает книгу]"],
  // A sentence replaced, alone and in a paragraph.
  ["Both of you write at once, without interruption", "Write at the same time as your agent", "[+Write at the same time as your agent][-Both of you write at once, without interruption]"],
  ["In April we pour six teas for twenty-four guests. Two teas are still untested.", "In April we pour six teas for twenty-four guests. All six have been brewed and written down.",
    "In April we pour six teas for twenty-four guests. [+All six have been brewed and written down][-Two teas are still untested]."],
  ["Arrange cards for a countdown, and ask your agent for a card that isn't there.", "Arrange cards for a countdown, and if the card you want doesn't exist, ask your agent to make it.",
    "Arrange cards for a countdown, and [+if the card you want doesn't exist, ask your agent to make it][-ask your agent for a card that isn't there]."],
  ["In April we pour six teas.", "On the second Saturday in April we pour six teas.", "[+On the second Saturday in][-In] April we pour six teas."],
  // One word is that word; two far apart, or in two sentences, are two.
  ["We finish at four, and everyone takes a menu home.", "We finish at five, and everyone takes a menu home.", "We finish at [+five][-four], and everyone takes a menu home."],
  ["Jingshan Park", "Beihai Park", "[+Beihai][-Jingshan] Park"],
  ["The red fox jumps over the lazy dog and runs home.", "The brown fox jumps over the sleepy dog and runs home.", "The [+brown][-red] fox jumps over the [+sleepy][-lazy] dog and runs home."],
  ["the cat sat on the mat", "the dog sat on the rug", "the [+dog][-cat] sat on the [+rug][-mat]"],
  ["Everyone leaves at four. Nobody stays.", "Everyone leaves at five. Everybody stays.", "Everyone leaves at [+five][-four]. [+Everybody][-Nobody] stays."],
  ["Paris (France)", "Rome (Italy)", "[+Rome][-Paris] ([+Italy][-France])"],
  ["const port = 8080; const host = 'a';", "const port = 9090; const host = 'b';", "const port = [+9090][-8080]; const host = '[+b][-a]';"],
  // A word or a number the diff cut into is whole.
  ["It doesnt need Node.js, and it wont ask for it.", "It doesn't need Node.js, and it won't ask for it.", "It [+doesn't][-doesnt] need Node.js, and it [+won't][-wont] ask for it."],
  ["¥1,250.00 (12.5%)", "¥1,480.00 (14.8%)", "¥[+1,480.00][-1,250.00] ([+14.8][-12.5]%)"],
  ["Node.js 22.13 or newer", "Node.js 24.2 or newer", "Node.js [+24.2][-22.13] or newer"],
  ["Set GALLERY_DATA_DIR first.", "Set GALLERY_ASSETS_DIR first.", "Set [+GALLERY_ASSETS_DIR][-GALLERY_DATA_DIR] first."],
  ["2026-12-22", "2026-12-25", "2026-12-[+25][-22]"],
  // Words only added, or only taken out, are never said to be both.
  ["Meet the team at noon.", "Meet all of the new team at noon.", "Meet [+all of ]the[+ new] team at noon."],
  ["Open the file read it and close it.", "Open the file, read it, and close it.", "Open the file[+,] read it[+,] and close it."],
  ["Gallery keeps a version.", "Gallery, it keeps a version.", "Gallery[+, it] keeps a version."],
  ["Gallery, it keeps a version.", "Gallery keeps a version.", "Gallery[-, it] keeps a version."],
  ["Nothing is copied. Markdown opens as a page.", "Nothing is copied. Nothing is converted either. Markdown opens as a page.", "Nothing is copied. [+Nothing is converted either. ]Markdown opens as a page."],
  // Chinese, character by character: a word is that word, a sentence rewritten one run.
  ["我们先理解材料，然后再动手写正文。", "我们先读懂材料，然后再动手写正文。", "我们先[+读懂][-理解]材料，然后再动手写正文。"],
  ["通过了全部侧试。", "通过了全部测试。", "通过了全部[+测][-侧]试。"],
  ["红色的苹果放在桌子上。", "绿色的香蕉放在桌子上。", "[+绿][-红]色的[+香蕉][-苹果]放在桌子上。"],
  ["他理解了材料。", "他读懂了资料。", "他[+读懂][-理解]了[+资][-材]料。"],
  ["会议上午九点开始，中午结束，下午自由活动。", "会议上午十点开始，中午结束，晚上自由活动。", "会议上午[+十][-九]点开始，中午结束，[+晚上][-下午]自由活动。"],
  ["就能像用 Notion 一样看和改里面的文档。", "就能像用 Notion 一样阅读和编辑里面的文档。", "就能像用 Notion 一样[+阅读和编辑][-看和改]里面的文档。"],
  ["先看文件再写正文最后检查。", "先看文件，再写正文，最后检查。", "先看文件[+，]再写正文[+，]最后检查。"],
  ["请二十四位客人喝六种茶，还差两种没有试泡。", "请二十四位客人喝六种茶，六种都试泡过了，水温和时间写在下面的表里。", "请二十四位客人喝六种茶，[+六种都试泡过了，水温和时间写在下面的表里][-还差两种没有试泡]。"],
  ["这次的活动是由市场部的同事负责组织的，时间定在了周五的下午。", "因为天气的原因，原来的安排取消了，新的日期是下个月的第一个周末。", "[+因为天气的原因，原来的安排取消了，新的日期是下个月的第一个周末][-这次的活动是由市场部的同事负责组织的，时间定在了周五的下午]。"],
  ["完成率 87.5%，比上月高 2 个百分点。", "完成率 91.2%，比上月高 6 个百分点。", "完成率 [+91.2][-87.5]%，比上月高 [+6][-2] 个百分点。"],
  ["3,200 元", "2,980 元", "[+2,980][-3,200] 元"],
  // Nothing on one side, or the same on both.
  ["", "new", "[+new]"],
  ["old", "", "[-old]"],
  ["same", "same", "same"],
];

const show = (runs) => runs.map(({ tag, text }) => (tag ? `[${tag === "ins" ? "+" : "-"}${text}]` : text)).join("");
for (const [was, now, marked] of PAIRS) assert.equal(show(wordDiff(was, now)), marked);

// ---------- the runs give both texts back whole ----------
// Whichever way round and whatever the two are (any two of the texts above, halves of them too), joined or as compared:
// what is not added is the text before, what is not taken out the text after, byte for byte; an added run stands before the
// one taken out beside it, and no two runs of a kind stand side by side.
function whole(was, now) {
  for (const phrases of [true, false]) {
    const runs = wordDiff(was, now, { phrases });
    const side = (tag) => runs.filter((run) => run.tag === null || run.tag === tag).map((run) => run.text).join("");
    assert.equal(side("del"), was);
    assert.equal(side("ins"), now);
    runs.forEach((run, at) => {
      assert.ok(run.text, "no empty run");
      const before = runs[at - 1];
      if (before) assert.ok(before.tag !== run.tag && !(before.tag === "del" && run.tag === "ins"), show(runs));
    });
  }
}
const texts = [...new Set(PAIRS.flatMap(([was, now]) => [was, now])), "a  b", " a b ", "a\nb", "\u{1F600} b", "e\u0301a 1.", "1,2,3", "'a'", "_a_b_"];
for (const was of texts) {
  for (const now of texts) {
    whole(was, now);
    whole(was.slice(was.length >> 1), now.slice(0, (now.length >> 1) + 1));
  }
}

// ---------- the marks on the page are the same runs, a formula one word nothing is joined to or across ----------
{
  assert.deepEqual(wordMarks("Forbidden City", "Temple of Heaven"), { ins: [[0, 16]], cuts: [{ at: 16, text: "Forbidden City" }] });
  const was = String.raw`The mass \(m = 3\) and force \(F\) or none.`;
  const now = String.raw`The weight \(m = 4\) and energy \(F\) at last.`;
  const { ins, cuts } = wordMarks(was, now);
  assert.deepEqual(ins.map(([from, to]) => now.slice(from, to)), ["weight", String.raw`\(m = 4\)`, "energy", "at last"]);
  assert.deepEqual(cuts.map((cut) => cut.text.trim()), ["mass", "force", "or none"]);
}

console.log("word-diff: ok");
