// How the page's sentences are set, as HTML: done once, as the page is built, so that the first picture has it and nothing of it moves later.
//
//   head(text, language)   a headline: a row ends between two words
//   line(text, language)   a centred sentence. A Chinese comma or stop fills the left half of its square: at the end of a row it hangs outside, so that every row
//                          stands in the middle, and inside a row the space behind it gives back what the sign lets go. Rows end at a sign or a space
//   text(text, language)   running text: in Chinese a row ends between two words, and the last words stay together, so that no row holds one alone
//   talk(text, language)   the same in a narrow box that is read row by row: in Chinese its rows end at a sign or a space
export const safe = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const chinese = (language) => language === "zh";
const words = (text) => [...new Intl.Segmenter("zh", { granularity: "word" }).segment(text)].map(({ segment, index }) => ({ word: segment, index }));
const HAN = /\p{Script=Han}/u;
// Words the segmenter's dictionary takes apart, and some that read as one: no row ends inside them.
const WHOLE = /在线文档|文档|本地文件|的地方|工作台|工作汇报|灰度数据|浏览器|编辑器|服务商|预览版|未签名|新版本|新会话|提示词|大模型|云同步|多人|开源|账号|联网|调用|上传|链接|页面|改动|同一份|点一下|标出来|排个序|要不要|不花钱|改好了|装好|装进|存回|发给/g;
const inside = (text) => new Set([...text.matchAll(WHOLE)].flatMap(({ 0: word, index }) => Array.from({ length: word.length - 1 }, (_, i) => index + i + 1)));

// One character that belongs to the Latin word before it stays with it ("Mac 版", "macOS 上的"), a number with its measure ("500 次"); a name of two words is one, a file's too.
const NAMES = /Claude (?=Code)|(?:安装|Install) (?=Skill)|\w+ (?=\w+\.(?:html|md|csv|jsonl|xlsx|ts)\b)/g;
const bound = (text, language) => (chinese(language) ? text.replace(/([A-Za-z0-9.]) (?=[版上里的中时年月日元天次个件])/g, "$1\u00a0").replace(/([年月]) (?=\d)/g, "$1\u00a0").replace(/Agent (?=改过)/g, "Agent\u00a0") : text).replace(NAMES, (words) => `${words.slice(0, -1)}\u00a0`);
/** Where the last words begin that stay together (0: all of it does): in Chinese four or five characters, in English two words. */
function tail(text, language) {
  if (!chinese(language)) {
    const all = text.split(" ");
    let [i, much] = [all.length - 1, all.at(-1).length];
    while (i > 0 && (all.length - i < 2 || much < 8) && !all[i - 1].includes("\u00a0")) much += 1 + all[--i].length;
    return i ? all.slice(0, i).join(" ").length + 1 : 0;
  }
  const all = words(text);
  let [i, much] = [all.length, 0];
  const kept = inside(text);
  while (i && (much < 4 || (han(all, i) && !ends(all, i, kept)))) much += all[--i].word.replace(/[\s\p{P}]/gu, "").length;
  while (i > 1 && all[i - 1].word === "\u00a0") i -= 2;
  return i ? all[i].index : 0;
}
const han = (all, i) => i > 0 && HAN.test(all[i - 1].word.at(-1)) && HAN.test(all[i].word[0]);
/** Whether a row may end before the Chinese word i: 的, 了, 里 and their like stay with the word before them, and one character that begins a clause stays with the word after it. */
const ends = (all, i, kept) => !kept.has(all[i].index) && !/^(的.*|[了吗呢吧着过得地上下里中时们等版夹])$/.test(all[i].word) && !(i > 1 && all[i - 1].word.length === 1 && /^[，。；：、「]$/.test(all[i - 2].word));
const broken = (text, language) => {
  if (!chinese(language)) return safe(text);
  const kept = inside(text);
  return words(text).map(({ word }, i, all) => (han(all, i) && ends(all, i, kept) ? "<wbr>" : "") + safe(word)).join("");
};

export const head = (said, language) => broken(bound(said, language), language);
export const line = (said, language) => (chinese(language) ? safe(bound(said, language)).replace(/[，。；：、]/g, (sign, at, all) => `<span class="stop">${sign}</span>${at < all.length - 1 ? '<i class="give"> </i>' : ""}`) : safe(said));
export const text = (said, language) => {
  const whole = bound(said, language);
  const from = tail(whole, language);
  return from ? `${broken(whole.slice(0, from), language)}<wbr><span class="tail">${safe(whole.slice(from))}</span>` : safe(whole); // (a <wbr> breaks a row even where rows may not break)
};
export const talk = (said, language) => (chinese(language) ? safe(bound(said, language)) : text(said, language));
