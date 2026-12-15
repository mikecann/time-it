# Daily auto-fill

A scheduled run reads this and does it. Mike asked for it on 10 Dec 2026: instead of starting and stopping the timer, an agent fills in yesterday's work block each morning from his Mac activity, Earshot and his agent threads.

The result is one entry per working day in the Convex category, from when work started to when it finished, the same way Mike logged it by hand. Don't subtract lunch, side projects or breaks inside the day: his own blocks never did. A team lunch, all-hands, office chat or a team dinner with colleagues counts as work. A party doesn't (a holiday party, an offsite party, a night out), even with colleagues.

## 1. Which day, which time zone

- The day is yesterday in Mike's local time. Get the zone from `readlink /etc/localtime` (the Mac follows him when he travels). That's today's zone: if he flew that day, or you're doing an older day, use the zone he spent that day's working hours in (Perth is `Australia/Perth`; the Mac history shows when the clock changed).
- If the schedule message names a day, do that day instead. If it says dry run, pass `--dry-run` and write nothing.
- A day runs until 04:00 the next morning, so a dinner or late session that ends at 00:30 belongs to it. Write times past midnight as `24:30`, `25:10` and so on.

## 2. Check before gathering anything

    node scripts/autofill.mjs entries --day <YYYY-MM-DD> --tz <zone>

This reads production and the Time It data on this Mac, so time Mike logged offline counts. If `autoEntry` is already there, or `otherEntries` has anything that started between 04:00 that day and 04:00 the next (Mike logged it himself, or a timer is still running), stop: write nothing and end quietly. A running timer that started that day means he is still logging by hand.

## 3. Gather the sources

1. **Mac activity:** `find_computer_history` (agent-archive MCP) with `resolution: "10min"`, `since` 04:00 on the day and `until` 04:00 the next day, both with the zone's offset, `limit: 25`, following the cursor to the end. A 10-minute summary only exists when the Mac was in use, so a gap means he was away from it. The listing prints times in UTC and the Mac's current zone, which may not be the day's zone: convert. Read the descriptions, then open the full summaries (`read_computer_history_summary`) for the first and last work windows to pin the minute.
2. **Earshot** (conversations away from the Mac):

       node scripts/autofill-earshot.mjs --day <YYYY-MM-DD> --tz <zone>

   It covers 04:00 to 04:00 the next morning and lists when each person last spoke in a block, so you can tell when colleagues left. If it ends with `INCOMPLETE` (exit 1), Earshot is a stale source: see below.
   Colleagues in a block mean work. Speaker names can be wrong (a Zoom call once came out as a family member), so judge by what's said as well as who. Family, his kids, or blocks of unnamed voices where Mike doesn't speak (a café, a bus, a TV) aren't work and aren't activity.
3. **Typed messages:** `list_user_messages` (agent-archive) for the same window, only to fill a gap where the other two are silent.
4. **Work calendar:** `gcalwork__list_events` for the day. A meeting only counts if Earshot or the Mac shows he was there. The calendar's times may come back in the Mac's current zone: convert. Ignore declined, tentative and all-day events (including "Home" or "Office"). On leave, count only work Mike actually did.

If the Mac history has nothing after about 20:00 and Earshot is empty for the evening, check that both have caught up (a summary or clip from this morning exists). If a source looks stale or failed, write nothing (an entry is never overwritten once written). Instead book a retry for that day with `schedule_message`: `when: "3h"`, `new_thread: true`, `folder` this repo, `pool: "claude"`, `model: "opus"`, `effort: "high"`, and text that names the day and zone and says to follow this doc. Book at most one retry per day: if the message you got is already a retry, ask Mike instead.

## 4. Decide the block

**Does the day count?** Log any actual Convex work, however short, on any day including weekends and travel days. There is no minimum duration. Count work in Slack, PRs, docs, evals, Convex videos, meetings, office events and agent threads on Convex repos, even inside Threadbear. A work chat with a Convex user over dinner counts even if it's the only work that day. Seeing a notification alone doesn't establish that Mike worked. Personal time and Mike's own projects don't qualify on their own.

**Short sessions on an otherwise personal day.** Use the actual times for a single session. If there are several, add up the time worked, excluding the gaps. Keep one entry ending when the last session finished, with the start calculated from the total. Mention the separate sessions and any estimate in the note. A mixed 10-minute Mac summary may contain only a few minutes of work. Skip the usual workday rules below in this case.

**Regular workdays** include lunch, breaks and personal projects within the workday as before. If Mike also did separate work before or after his day, add just those minutes to the block and mention them in the note. A late reply from home shouldn't turn the whole evening into work.

**Start:** the first work signal, walked back through continuous Mac activity before it (no gap over 30 minutes), at most 60 minutes back. Conversations with family or background voices don't extend the walk back. An isolated early check of messages, followed by a gap, is not the start. Use the earliest time inside the first window (a 10-minute window `08:50 to 09:00` that clearly starts his day means about 08:50; Earshot gives exact minutes).

**End:** the last work signal, carried through a team dinner or after-work drinks with colleagues that follow straight on. Mike decided a party doesn't count (on 11 Dec the Convex holiday party ran 17:30 to 00:31 and the day was cut to 17:06), so end the block where the party starts. If you can't tell a dinner from a party, stop at the end of the working day. Personal or own-project activity after the last work signal doesn't extend the block. If only the 10-minute window is known, use its later edge.

Use minute precision for all entries. Double-check blocks over 15 hours before writing.

## 5. Write it

    node scripts/autofill.mjs write --day <YYYY-MM-DD> --tz <zone> --start HH:MM --end HH:MM --note "<summary>"

- The note is one line of 60 to 140 characters on what the day was, in plain words, for example `Office day: all-hands, state machines slides, SF shoot prep, team dinner`. No names of people outside Convex, nothing personal.
- The end must be after the start. The script refuses to overwrite anything, to write over time Mike logged, or to write a block over 18 hours. If it refuses, don't work round it: report why.
- The entry's id is `auto-<day>`. Mike can edit or delete it in Time It; his change wins and the script never touches that day again.

## 6. Finish

End the turn with `needs: "nothing"`, `archive: true` and a one-line byline like `Wed 9 Dec: 08:45 to 21:03, 12.3h`. Mike asked on 16 Dec 2026 not to see these runs unless they need him, so a clean run archives itself instead of waiting for Quiet inbox. Also archive when you stopped early because the day was already logged. In the reply, give the block, the hours, the note, and one line each on how the start and end were decided. Ask Mike (`needs: "you"`) only when something needs him: a refusal, a stale source, or a day you couldn't call either way (say what you'd write and let him choose). Never archive a run that asks him something.

Don't change this repo, commit, or message anyone. If this doc got something wrong, say what in the reply.
