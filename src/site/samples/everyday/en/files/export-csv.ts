// Exports the list of tasks to CSV: one line for each task, dates in San Francisco time
import { writeFile } from "node:fs/promises";

interface Task {
  id: string;
  repo: string;
  title: string;
  rounds: number;
  finishedAt: Date;
}

const COLUMNS = ["ID", "Repo", "Task", "Rounds", "Finished"];

/** The day it was finished, such as 2026-11-16 */
function dayOf(task: Task): string {
  return task.finishedAt.toLocaleDateString("sv-SE", {
    timeZone: "America/Los_Angeles",
  });
}

/** Text with a comma, a quote or a line break goes in quotes */
function quoted(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function exportTasks(tasks: Task[], file: string) {
  const rows = tasks.map((task) => [task.id, task.repo, task.title, task.rounds, dayOf(task)]);
  const lines = [COLUMNS, ...rows].map((row) => row.map(quoted).join(","));
  await writeFile(file, `${lines.join("\n")}\n`);
}
