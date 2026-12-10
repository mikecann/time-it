#!/usr/bin/env node
// Condenses Earshot transcripts for one work day (04:00 to 04:00 local) into conversation blocks, for docs/autofill-task.md.
//   node scripts/autofill-earshot.mjs --day 2026-12-09 --tz America/Los_Angeles
// Earshot files clips by Perth day, so this reads every Perth day the local day overlaps.
// Read-only: it runs Earshot's internal agentReads:day query on prod. Exits 1 if any read failed, after printing what it got.
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const EARSHOT = join(homedir(), "dev/me/earshot");
const GAP = 10 * 60_000;
const a = Object.fromEntries(process.argv.slice(2).reduce((pairs, v, i, all) => (v.startsWith("--") ? [...pairs, [v.slice(2), all[i + 1]]] : pairs), []));
if (!a.day || !a.tz) { console.error("Usage: autofill-earshot.mjs --day YYYY-MM-DD --tz Zone"); process.exit(2); }

// The work day a moment belongs to: its local date, four hours earlier.
const workDay = ms => new Intl.DateTimeFormat("en-CA", { timeZone: a.tz }).format(new Date(ms - 4 * 3_600_000));
const perthDay = ms => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Perth" }).format(new Date(ms));
const time = ms => new Date(ms).toLocaleTimeString("en-GB", { timeZone: a.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// Noon UTC on the day, plus or minus a day and a half, covers every Perth day a 04:00-to-04:00 local day can touch.
const noon = Date.parse(`${a.day}T12:00:00Z`);
const perthDays = [...new Set([-1.5, -1, -0.5, 0, 0.5, 1, 1.5].map(d => perthDay(noon + d * 86_400_000)))];
const failed = [];

const lines = [];
for (const day of perthDays) {
  let clips;
  try {
    clips = JSON.parse(execFileSync("npx", ["convex", "run", "--prod", "agentReads:day", JSON.stringify({ day })], { cwd: EARSHOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 }));
  } catch (error) { failed.push(day); console.error(`Earshot ${day}: ${String(error.stderr || error.message).slice(0, 300)}`); continue; }
  for (const clip of clips) for (const l of clip.lines) {
    if (l.background || l.voiceType || workDay(l.start) !== a.day) continue;
    lines.push({ start: l.start, end: l.end ?? l.start, speaker: l.speaker || l.label || "?", text: l.text.trim() });
  }
}
lines.sort((x, y) => x.start - y.start);

const blocks = [];
for (const l of lines) {
  const last = blocks.at(-1);
  if (last && l.start - last.end <= GAP) { last.end = Math.max(last.end, l.end); last.lines.push(l); }
  else blocks.push({ start: l.start, end: l.end, lines: [l] });
}

const named = s => !/^(Speaker \d+|Unknown|\?|Convex Office)$/.test(s);
console.log(`Earshot conversation blocks for ${a.day} 04:00 to 04:00 next morning (${a.tz}). Blocks split at ${GAP / 60_000}+ minute silences; background and dictation left out. Each person shows when they last spoke in the block.`);
if (!blocks.length) console.log("No conversation recorded.");
for (const b of blocks) {
  const people = {};
  for (const l of b.lines) if (named(l.speaker)) people[l.speaker] = { n: (people[l.speaker]?.n ?? 0) + 1, last: l.end };
  const who = Object.entries(people).sort((x, y) => y[1].n - x[1].n).slice(0, 8).map(([p, { last }]) => `${p} (to ${time(last)})`).join(", ") || "unnamed voices";
  const mikeLines = b.lines.filter(l => l.speaker === "Mike").length;
  const sample = b.lines.filter((_, i) => i % Math.max(1, Math.floor(b.lines.length / 3)) === 0).slice(0, 3).map(l => l.text.slice(0, 70)).join(" | ");
  console.log(`${time(b.start)}-${time(b.end)}  ${b.lines.length} lines (Mike ${mikeLines})  with: ${who}\n    "${sample}"`);
}
if (failed.length) {
  console.log(`INCOMPLETE: Earshot couldn't be read for Perth day ${failed.join(", ")}, so conversations are missing above.`);
  process.exit(1);
}
