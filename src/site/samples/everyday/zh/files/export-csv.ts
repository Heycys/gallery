// 任务列表导出成 CSV：一行一个任务，日期按北京时间写
import { writeFile } from "node:fs/promises";

interface Task {
  id: string;
  repo: string;
  title: string;
  rounds: number;
  finishedAt: Date;
}

const COLUMNS = ["编号", "仓库", "任务", "改了几轮", "完成日期"];

/** 完成的那一天，例如 2026-11-16 */
function dayOf(task: Task): string {
  return task.finishedAt.toLocaleDateString("sv-SE", {
    timeZone: "Asia/Shanghai",
  });
}

/** 带逗号、引号或换行的字，外面加一层引号 */
function quoted(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function exportTasks(tasks: Task[], file: string) {
  const rows = tasks.map((task) => [task.id, task.repo, task.title, task.rounds, dayOf(task)]);
  const lines = [COLUMNS, ...rows].map((row) => row.map(quoted).join(","));
  await writeFile(file, `${lines.join("\n")}\n`);
}
