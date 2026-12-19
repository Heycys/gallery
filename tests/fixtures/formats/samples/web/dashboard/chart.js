// 读旁边的 data.json，画卡片、柱状图和明细表；再试着联网读实时汇率（文件夹受限时会被拦下）。
const data = await fetch("./data.json").then((response) => response.json());
const months = data.months;
const total = months.reduce((sum, each) => sum + each.revenue, 0);
const orders = months.reduce((sum, each) => sum + each.orders, 0);
const best = months.reduce((top, each) => (each.revenue > top.revenue ? each : top));

const cards = [
  ["全年收入", `${total} ${data.unit}`],
  ["全年订单", `${orders} 单`],
  ["最好的月份", `${best.month}`],
  ["月均收入", `${(total / months.length).toFixed(1)} ${data.unit}`],
];
document.getElementById("cards").innerHTML = cards.map(([name, value]) => `<div class="card"><span>${name}</span><b>${value}</b></div>`).join("");

const svg = document.getElementById("chart");
const [width, height, left, bottom, top] = [720, 300, 36, 32, 16];
const most = Math.max(...months.map((each) => each.revenue));
const step = (width - left - 12) / months.length;
const scale = (value) => ((height - bottom - top) * value) / most;
let shapes = `<line class="axis" x1="${left}" y1="${height - bottom}" x2="${width - 6}" y2="${height - bottom}"/>`;
months.forEach((each, at) => {
  const x = left + at * step + step * 0.18;
  const h = scale(each.revenue);
  const y = height - bottom - h;
  shapes += `<rect class="bar" x="${x}" y="${y}" width="${step * 0.64}" height="${h}" rx="4"><title>${each.month}：${each.revenue} ${data.unit}</title></rect>`;
  shapes += `<text class="value" x="${x + step * 0.32}" y="${y - 4}" text-anchor="middle">${each.revenue}</text>`;
  shapes += `<text class="label" x="${x + step * 0.32}" y="${height - 10}" text-anchor="middle">${each.month}</text>`;
});
svg.innerHTML = shapes;

document.querySelector("#detail tbody").innerHTML = months.map((each, at) => {
  const before = months[at - 1];
  const change = before ? ((each.revenue - before.revenue) / before.revenue) * 100 : null;
  const cell = change === null ? "—" : `<span class="${change >= 0 ? "up" : "down"}">${change >= 0 ? "+" : ""}${change.toFixed(1)}%</span>`;
  return `<tr><td>${each.month}</td><td>${each.revenue}</td><td>${each.orders}</td><td>${cell}</td></tr>`;
}).join("");

// localStorage：在内容源自己的源里，能用
const visits = Number(localStorage.getItem("看板打开次数") || 0) + 1;
localStorage.setItem("看板打开次数", String(visits));
document.getElementById("visits").textContent = `这个页面在这台电脑上打开过 ${visits} 次（存在 localStorage 里）。`;

// 联网：受限时被 CSP 拦下，顶上出现提示条；文件夹设置里信任之后能读到
const rate = document.getElementById("rate");
fetch("https://open.er-api.com/v6/latest/USD")
  .then((response) => response.json())
  .then((answer) => { rate.textContent = `1 美元 = ${answer.rates.CNY} 人民币`; })
  .catch(() => { rate.textContent = "没有联网：这个文件夹现在是受限的，页面不能访问外网。"; });
