// 把一行“键 = 值”读成一对，空行和注释不算。
export interface Pair {
  key: string;
  value: string;
}

export function parseLine(line: string): Pair | null {
  const text = line.trim();
  if (!text || text.startsWith("#")) return null;
  const at = text.indexOf("=");
  if (at < 0) return null;
  return { key: text.slice(0, at).trim(), value: text.slice(at + 1).trim() };
}

export const parseAll = (source: string): Pair[] => source.split(/\r?\n/).map(parseLine).filter((pair): pair is Pair => pair !== null);
