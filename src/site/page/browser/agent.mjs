// The Agent's window: a small program of its own, in front of the lower corner of Gallery's. As the page opens a request is typed in its box and sent, the button is pressed, and it
// says line by line what it does, along with the moments of the act the window plays (./window.mjs). Then it offers what else can be asked: a press, and the Agent does it. The box is
// a real one, but no model is connected: words of the visitor's own are answered that this is only an example. It goes under the screen's edge for the other acts; closed, it stays away.
//
// Its size stands: only the lines in it move, and where they no longer fit they go up, to be scrolled back to.
import { talk } from "../set.mjs";
import { calm, move, still as rest } from "./move.mjs";

const BEFORE = 700; // ms the page has stood there when the first letter comes
const TYPED = 1150; // ms the typing of it takes, whatever the language, as uneven as a hand is
const pace = (all, i) => (TYPED / all.length) * (.72 + ((i * 37) % 57) / 100) + (/[，。,.]/.test(all[i]) ? 110 : 0);
const READ = 440; // the whole request stands in the box
const DOWN = 190; // the button is held down
const THEN = 300; // from the empty box to the first line
const DEEP = 40; // px under the screen's edge, beside its height

const sign = (drawn) => `<svg class="sign" viewBox="0 0 16 16" aria-hidden="true">${drawn}</svg>`;
const SIGNS = { read: sign('<path d="M4.25 2.75h4.9l2.6 2.6v7.9h-7.5zM9 2.9v2.6h2.6"/>'), edit: sign('<path d="m3.2 12.8.55-2.5 6.9-6.9a1.38 1.38 0 0 1 1.95 1.95l-6.9 6.9z"/>') };
const make = (tag, more, words = "") => { const el = Object.assign(document.createElement(tag), more); if (words) el.innerHTML = words; return el; };

export function createAgent({ language, agent: words }) {
  const box = document.querySelector(".agent");
  const [room, list, asks, form] = [".agent-room", "ol", ".agent-asks", ".agent-box"].map((each) => box.querySelector(each));
  const [typed, input, send] = [form.querySelector(".agent-typed > span"), form.querySelector("input"), form.querySelector(".send")];
  let gallery = null; // once the window is live
  let look = async () => ""; // what the Agent says where its document is not there any more (a visitor can put it in the trash); "": it is there
  let lost = ""; // that, as it was last looked up: then it has changed nothing, and nothing more is asked of it
  let [up, closed] = [true, false];
  let busy = true; // it is at work, or the request is still on its way: nothing else is taken
  let sent = false;
  let round = 0; // each time all of it stands there anew, what was under way before is over
  let said = 0; // how many of the act's moments have been told
  const had = new Set(); // what has been asked for and done, until it is taken back
  let tell = null;
  const asked = new Promise((resolve) => { tell = resolve; }); // the request has been sent

  // ---------- the lines ----------
  room.addEventListener("scroll", () => box.toggleAttribute("data-scrolled", room.scrollTop > 1), { passive: true });
  const quick = (still) => still || calm.matches || !up;
  const end = (still) => room.scrollTo({ top: room.scrollHeight, behavior: quick(still) ? "instant" : "smooth" });
  function add(line, still = false) {
    list.append(line);
    if (!quick(still)) void move(line, { y: 0, o: 1 }, { from: { y: 6, o: 0 }, time: 0.34, times: { o: 0.24 } });
    end(still);
  }
  const step = (what, kind) => make("li", { className: "step" }, `${SIGNS[kind]}<span>${talk(what, language)}</span>`);
  const answer = (what) => make("li", { className: "answer" }, talk(what, language));
  const [finished, possible] = words.end;
  let stop = null; // the full stop that stands for `possible` until the window is live
  /** What it says at the end of its work. */
  const ended = () => { const [li, rest] = [answer(finished), make("span", {}, talk(gallery ? possible : possible.at(-1), language))]; li.append(rest); stop = gallery ? null : rest; return li; };
  const request = (what) => make("li", { className: "unseen", textContent: `${words.asked} ${what}` }); // (there is no picture of it, only of what comes of it: a reader's voice is told)
  const working = (is) => { busy = is; list.toggleAttribute("data-busy", is); };
  const ORDER = [...Object.keys(words.steps), "end"];
  /** What belongs to the act's moments up to `name`, whatever of it has not been said yet. */
  function say(name, still = false) {
    const most = ORDER.indexOf(name) + 1;
    const now = ORDER.slice(said, most).filter((each) => !lost || each === "start" || each === "end");
    said = Math.max(said, most);
    for (const each of now) {
      if (each === "end") { working(false); add(lost ? answer(lost) : ended(), still); continue; }
      const what = words.steps[each];
      if (!/^[,、]/.test(what)) { add(step(what, each === "start" ? "read" : "edit"), still); continue; }
      const more = make("span", {}, talk(what, language)); // (the same line goes on)
      [...list.querySelectorAll(".step > span")].at(-1)?.append(more);
      if (!quick(still)) void move(more, { o: 1 }, { from: { o: 0 }, time: 0.24 });
    }
  }

  // ---------- the box ----------
  let hurry = null; // ends the pause of the moment: the visitor's own hand does not wait
  let hurried = false;
  const nap = (ms) => new Promise((resolve) => { if (hurried) return resolve(); const ring = setTimeout(resolve, ms); hurry = () => { clearTimeout(ring); resolve(); }; });
  const ready = () => { send.disabled = !(typed.textContent || input.value.trim()); };
  let typing = []; // the letters on their way
  const write = (what) => { for (const each of typing.splice(0)) each.cancel(); typed.textContent = what; form.toggleAttribute("data-typed", Boolean(what)); ready(); };
  /** The request typed, letter by letter, as uneven as a hand is. It keeps its pace while the window is being started on this page's thread, where a timer would stand still with every script
   * of that: all of it is written at once, under an edge that goes from letter to letter, the caret with it, and the browser moves these apart from the thread. */
  async function type(what) {
    write(what);
    const [cover, all] = [make("span", { className: "typing" }), make("span", { textContent: what })];
    cover.append(all);
    typed.replaceChildren(cover);
    const range = document.createRange();
    const ends = Array.from(what, (_, i) => { range.setStart(all.firstChild, 0); range.setEnd(all.firstChild, i + 1); return range.getBoundingClientRect().width; });
    const left = ends.map((end) => ends.at(-1) - end); // px of it still to come
    const over = typed.offsetWidth - typed.parentElement.clientWidth; // px of it that the row has no room for: they go out in front
    let time = 0;
    const times = ends.map((_, i) => { const from = time; time += pace(what, i); return from; });
    const go = (el, x, more) => el.animate([...times.map((from, i) => ({ transform: `translateX(${x(i)}px)`, offset: from / time, easing: "steps(1, end)" })), { transform: `translateX(${x(times.length - 1)}px)`, offset: 1 }], { duration: time, fill: "both", ...more });
    typing = [go(cover, (i) => -left[i]), go(all, (i) => left[i]), go(typed, (i) => -left[i], { pseudoElement: "::after" }), ...(over > 0 ? [go(typed, (i) => Math.min(over, left[i]))] : [])];
    await Promise.race([typing[0].finished.catch(() => {}), nap(60000)]); // (begun with the first frame that has it, however late that is)
    hurry();
    if (hurried && typing.length) write(what);
  }
  /** What stands in the box is sent: the button goes down, and the box is empty. */
  async function press(mine) {
    send.toggleAttribute("data-down", true);
    await nap(DOWN);
    send.removeAttribute("data-down");
    if (mine === round) write("");
  }
  const own = () => { sent = true; tell(); };
  /** The page has just been opened on its first screen: the request is typed and sent. */
  async function begin() {
    const mine = round;
    const over = () => mine !== round;
    if (!calm.matches) {
      if (document.hidden) await new Promise((resolve) => document.addEventListener("visibilitychange", resolve, { once: true }));
      await nap(BEFORE);
      if (over()) return;
      if (hurried) write(words.ask); else await type(words.ask);
      await nap(READ);
      if (over()) return;
      await press(mine);
      await nap(THEN);
      if (over()) return;
    }
    hurried = false;
    list.append(request(words.ask));
    working(true);
    say("start");
    own();
  }
  /** The visitor's hand does not wait for the request to be typed. */
  const hasten = () => { if (sent || !up) return; hurried = true; hurry?.(); };
  for (const name of ["pointerdown", "focus"]) input.addEventListener(name, hasten);
  input.addEventListener("input", ready);
  input.addEventListener("keydown", (event) => { if (event.key === "Enter" && (event.isComposing || event.keyCode === 229)) event.preventDefault(); }); // (the key that takes a word of an input method sends nothing)
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!sent) return hasten();
    const what = input.value.trim();
    if (!what || busy) return;
    const mine = round;
    input.value = "";
    ready();
    busy = true;
    list.querySelector(".alone")?.remove(); // (it says it once)
    list.append(request(what));
    await nap(calm.matches ? 0 : 420);
    if (mine !== round) return;
    const said = answer(words.own[asks.childElementCount ? 0 : 1]);
    said.classList.add("alone");
    add(said);
    busy = false;
  });

  // ---------- what else can be asked ----------
  let offered = "";
  /** Each a button over the box; none while the Agent is at work, or where the window is not live. */
  function offer(still = false) {
    const all = busy || lost || said < ORDER.length ? [] : (gallery?.agent.asks() ?? []).filter(({ id }) => !had.has(id));
    const now = String(all.map(({ id }) => id));
    if (now === offered) return;
    offered = now;
    asks.replaceChildren(...all.map(({ id, words: what }) => {
      const [li, button] = [make("li"), make("button", { type: "button" }, talk(what, language))];
      button.addEventListener("click", () => void put(id, what));
      li.append(button);
      return li;
    }));
    if (all.length && !quick(still)) void move(asks, { o: 1 }, { from: { o: 0 }, time: 0.24 });
    end(still);
  }
  /** One of them pressed: it stands in the box, is sent as the first one was, and is done. */
  async function put(id, what) {
    if (busy) return;
    working(true);
    const mine = round;
    if (asks.querySelector(":focus-visible")) input.focus({ preventScroll: true }); // (pressed by a key: the keyboard stays here)
    offer();
    if (!calm.matches) { write(what); await nap(360); if (mine !== round) return; await press(mine); }
    const name = gallery.agent.file().split("/").at(-1);
    if (mine !== round) return;
    list.append(request(what));
    add(step(`${words.read} ${name}`, "read"));
    const [done] = await Promise.all([gallery.agent.ask(id).catch(() => null), nap(calm.matches ? 0 : 520)]);
    if (mine !== round) return; // (the page has gone on)
    if (done?.lines.length) { add(step(`${words.edit} ${name}`, "edit")); await nap(calm.matches ? 0 : 380); if (mine !== round) return; }
    if (done) { had.add(id); add(answer(done.says)); }
    working(false);
    setTimeout(offer, calm.matches ? 0 : 320);
  }

  /** All of the act has been said: so it stands there when the page comes back to it. */
  function whole() {
    round++;
    [said, hurried] = [0, false];
    had.clear();
    write("");
    send.removeAttribute("data-down");
    list.replaceChildren(request(words.ask));
    own();
    say("end", true);
    offer(true);
  }

  // ---------- its place ----------
  let coming = 0; // it is to come up with the window (to, beat)
  function rise(still) {
    clearTimeout(coming); coming = 0;
    if (up || closed) return;
    up = true;
    box.removeAttribute("data-sunk");
    end(true);
    if (still) rest(box); else if (calm.matches) void move(box, { o: 1 }, { from: { o: 0 }, time: 0.14 }); else void move(box, { y: 0 }, { ...(box.getAnimations().length ? {} : { from: { y: box.offsetHeight + DEEP } }), time: 0.42 });
  }
  async function sink(still) {
    clearTimeout(coming); coming = 0;
    if (!up) return;
    up = false;
    if (!still && !(await (calm.matches ? move(box, { o: 0 }, { time: 0.1 }) : move(box, { y: box.offsetHeight + DEEP }, { time: 0.42 })))) return;
    if (up) return;
    rest(box);
    box.toggleAttribute("data-sunk", true);
  }
  box.querySelector(".agent-close").addEventListener("click", () => { hasten(); closed = true; void sink(); });

  return {
    begin, hasten,
    /** The page is on another screen: `name`; still: it is simply there, nothing moves. behind: the window still shows another act. */
    to(name, { still = false, behind = false } = {}) {
      if (name !== "start") { if (!sent) { round++; write(""); } return void sink(still); }
      whole();
      const mine = round;
      void look().catch(() => "").then((now) => { if (mine !== round || now === lost) return; lost = now; whole(); });
      // The window gets to the act's end behind the file it shows until then: they come together, not this over the other file.
      if (behind && !still && !up) { clearTimeout(coming); coming = setTimeout(rise, 1200); } else rise(still);
    },
    /** What the window has come to in its act: "lead", …, "end". */
    async beat(name) {
      if (coming && name === "end") return rise();
      if (!sent || !ORDER.includes(name)) return;
      const mine = round;
      if (name === "end") lost = await look().catch(() => "");
      if (mine !== round) return; // (the page has gone on)
      say(name);
      if (name === "end") setTimeout(offer, 420);
    },
    /** The window is live: what has been changed can be accepted there, and more can be asked for. */
    live(it) {
      gallery = it;
      if (stop?.isConnected) {
        stop.innerHTML = talk(possible, language);
        if (!quick(false)) void move(stop, { o: 1 }, { from: { o: 0 }, time: 0.24 });
        end(false);
      }
      look = async () => { const all = await it.files(); return it.acts.files("agent").every((each) => all.includes(each)) ? "" : (await it.agent.ask(it.agent.asks()[0].id)).says; };
      it.on("reverted", () => { had.clear(); offer(); });
      offer();
    },
    /** A promise: the request has been sent. */
    asked,
    get sent() { return sent; },
    /** Whether all of the act has been said. */
    get whole() { return said === ORDER.length; },
  };
}
