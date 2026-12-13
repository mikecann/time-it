#!/usr/bin/env node
// Writes the daily auto-filled work block into Time It's production backend.
// See docs/autofill-task.md. Usage:
//   node scripts/autofill.mjs entries --day 2026-12-09 --tz America/Los_Angeles
//   node scripts/autofill.mjs write --day 2026-12-09 --tz America/Los_Angeles --start 08:45 --end 21:03 --note "..." [--dry-run]
// --end may be past midnight as 24:30, 25:10 and so on.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEVICE = "time-it-autofill";
const HOUR = 3_600_000;
const FLAGS = new Set(["day", "tz", "start", "end", "note"]);
// Time on this Mac that hasn't synced yet (a timer stopped offline) still counts as Mike's.
const LOCAL_STATE = join(homedir(), "Library/Application Support/com.mikerosoft.time-it/state.json");

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const key = a.slice(2);
    if (key === "dry-run") out.dryRun = true;
    else if (FLAGS.has(key) && i + 1 < argv.length) out[key] = argv[++i];
    else throw new Error(`Unknown or incomplete option ${a}`);
  }
  return out;
}

function convex(fn, payload) {
  const raw = execFileSync("npx", ["convex", "run", "--prod", fn, JSON.stringify(payload)], { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(raw);
}

// Offset of `zone` from UTC at instant `ms`, in milliseconds.
function offset(zone, ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - Math.floor(ms / 1000) * 1000;
}

// The instant of wall-clock `day` + `hh:mm` in `zone`. Hours of 24 or more run into the next day.
// Refuses impossible dates and wall times that daylight saving skips or repeats.
function at(day, hhmm, zone) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{1,2}:\d{2}$/.test(hhmm)) throw new Error(`Bad time ${day} ${hhmm}`);
  const [y, m, d] = day.split("-").map(Number);
  const [h, min] = hhmm.split(":").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || min > 59 || h > 47) throw new Error(`Bad time ${day} ${hhmm}`);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const offsets = new Set(Array.from({ length: 49 }, (_, k) => offset(zone, guess + (k - 24) * HOUR)));
  const matches = [...offsets].map(o => guess - o).filter(ms => offset(zone, ms) === guess - ms);
  if (matches.length !== 1) throw new Error(`${day} ${hhmm} ${matches.length ? "happens twice" : "doesn't exist"} in ${zone} because of daylight saving: pick a time next to it`);
  return matches[0];
}

function localEntries() {
  try { return JSON.parse(readFileSync(LOCAL_STATE, "utf8")).entries ?? []; }
  catch (error) { if (error.code === "ENOENT") return []; throw new Error(`Couldn't read Time It's local data, so nothing was checked: ${error.message}`); }
}

// Production plus anything only on this Mac. The local copy may hold unsynced edits, so it wins unless production has a newer revision.
function allEntries() {
  const entries = [];
  let cursor = null;
  do {
    const page = convex("sync:entriesPage", { paginationOpts: { cursor, numItems: 500 } });
    entries.push(...page.page);
    cursor = page.isDone ? null : page.continueCursor;
  } while (cursor);
  const byId = new Map(entries.map(e => [e.clientId, e]));
  // Same rule as the app's TimeStore.wins: higher revision, then higher deviceId on a tie.
  const wins = (a, b) => a.revision > b.revision || (a.revision === b.revision && a.deviceId >= b.deviceId);
  for (const e of localEntries()) {
    const remote = byId.get(e.clientId);
    if (!remote || wins(e, remote)) byId.set(e.clientId, e);
  }
  return [...byId.values()];
}

const fmt = (ms, zone) => ms == null ? "running" : new Date(ms).toLocaleString("en-AU", { timeZone: zone, weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function main() {
  const a = args(process.argv.slice(2));
  const [command] = a._;
  const zone = a.tz;
  if (!["entries", "write"].includes(command) || !a.day || !zone) {
    console.error("Usage: autofill.mjs entries|write --day YYYY-MM-DD --tz Zone [--start HH:MM --end HH:MM --note text --dry-run]");
    process.exit(2);
  }
  // A work day runs from 04:00 to 04:00 the next morning (docs/autofill-task.md).
  const dayStart = at(a.day, "04:00", zone);
  const dayEnd = at(a.day, "28:00", zone);
  const id = `auto-${a.day}`;
  let everything = allEntries();
  let entries = everything.filter(e => !e.deleted);
  const overlapping = (from, to) => entries.filter(e => e.clientId !== id && e.startedAt < to && (e.endedAt ?? Date.now()) > from);
  const clashes = (from, to) => [...new Set([...overlapping(from, to), ...entries.filter(e => e.clientId !== id && e.startedAt >= dayStart && e.startedAt < dayEnd)])];

  if (command === "entries") {
    const found = overlapping(dayStart, dayEnd);
    const own = everything.find(e => e.clientId === id);
    console.log(JSON.stringify({
      day: a.day, zone,
      autoEntry: own ? { deletedByMike: own.deleted, start: fmt(own.startedAt, zone), end: fmt(own.endedAt, zone), editedByMike: own.deviceId !== DEVICE, note: own.note } : null,
      otherEntries: found.map(e => ({ start: fmt(e.startedAt, zone), end: fmt(e.endedAt, zone), hours: e.endedAt ? +((e.endedAt - e.startedAt) / HOUR).toFixed(2) : null, categoryId: e.categoryId, note: e.note, deviceId: e.deviceId }))
    }, null, 2));
    return;
  }

  if (!a.start || !a.end) throw new Error("write needs --start and --end");
  const note = (a.note ?? "").trim();
  if (!note || note.length > 300) throw new Error("write needs a --note of 1 to 300 characters");
  const startedAt = at(a.day, a.start, zone);
  const endedAt = at(a.day, a.end, zone);
  const hours = (endedAt - startedAt) / HOUR;
  if (startedAt < dayStart || startedAt >= dayEnd) throw new Error("The start must fall between 04:00 on --day and 04:00 the next morning");
  if (endedAt <= startedAt) throw new Error("The end must be after the start");
  if (hours > 18) throw new Error(`Refusing a ${hours.toFixed(2)}h block: the maximum is 18 hours`);
  if (endedAt > Date.now()) throw new Error("The end is in the future");
  const own = everything.find(e => e.clientId === id);
  if (own) throw new Error(`${id} already exists${own.deleted ? " and Mike deleted it" : ""} (${fmt(own.startedAt, zone)} to ${fmt(own.endedAt, zone)}${own.deviceId !== DEVICE ? ", edited by Mike" : ""}). Auto entries are never overwritten.`);
  const clash = clashes(startedAt, endedAt);
  if (clash.length) throw new Error(`Mike already logged time that day, so nothing was written: ${clash.map(e => `${fmt(e.startedAt, zone)} to ${fmt(e.endedAt, zone)}`).join("; ")}`);

  const entry = { clientId: id, categoryId: "convex", note, startedAt, endedAt, deleted: false, revision: 1, deviceId: DEVICE, updatedAt: Date.now() };
  if (a.dryRun) { console.log(JSON.stringify({ dryRun: true, start: fmt(startedAt, zone), end: fmt(endedAt, zone), hours: +hours.toFixed(2), entry }, null, 2)); return; }
  const saved = convex("sync:upload", { categories: [], entries: [entry] }).acknowledgedEntries[0];
  const written = saved.deviceId === DEVICE && saved.revision === 1 && saved.startedAt === startedAt && saved.endedAt === endedAt && saved.note === note && !saved.deleted;
  if (!written) throw new Error(`Another write got there first, so this one wasn't saved. ${id} is ${fmt(saved.startedAt, zone)} to ${fmt(saved.endedAt, zone)}${saved.deleted ? ", deleted" : ""}.`);
  // The check and the write aren't one transaction, so look again: if Mike's own time landed meanwhile, take ours back.
  everything = allEntries();
  entries = everything.filter(e => !e.deleted);
  const late = clashes(startedAt, endedAt);
  if (late.length) {
    convex("sync:upload", { categories: [], entries: [{ ...entry, deleted: true, revision: 2, updatedAt: Date.now() }] });
    throw new Error(`Mike's own time arrived while writing, so the auto entry was deleted again: ${late.map(e => `${fmt(e.startedAt, zone)} to ${fmt(e.endedAt, zone)}`).join("; ")}`);
  }
  console.log(JSON.stringify({ written, start: fmt(saved.startedAt, zone), end: fmt(saved.endedAt, zone), hours: +((saved.endedAt - saved.startedAt) / HOUR).toFixed(2), note: saved.note }, null, 2));
}

try { main(); } catch (error) { console.error(error.message); process.exit(1); }
