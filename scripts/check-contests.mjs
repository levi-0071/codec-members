// Lightweight watcher: decides whether a full refresh (fetch-data.mjs) is due.
// Writes `refresh=true|false` to $GITHUB_OUTPUT. Node 18+, no dependencies.
// It only reads contest schedules (3 requests) and docs/data.json, never member profiles.
import { readFile, appendFile } from 'node:fs/promises';

const UA = 'Mozilla/5.0 (compatible; codec-dashboard)';
const MIN = 60000;
const FULL_REFRESH_MS = 6 * 60 * MIN;          // regular refresh interval
const CHECKPOINTS_MIN = [15, 45, 90];          // refresh this long after a contest ends
const LOOKBACK_MS = 3 * 60 * MIN;              // only contests that ended within this window matter

const get = async (url, opt = {}) => {
  const r = await fetch(url, { ...opt, headers: { 'User-Agent': UA, ...opt.headers } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
};

// Returns [{ p, name, end }] for contests that have already ended (ms timestamps).
async function recentlyEnded(now) {
  const ended = [];
  const add = (p, name, start, durMin) => {
    const end = start + durMin * MIN;
    if (Number.isFinite(end) && end <= now && now - end <= LOOKBACK_MS) ended.push({ p, name, end });
  };

  try {
    const j = await (await get('https://codeforces.com/api/contest.list')).json();
    for (const c of j.result) if (c.startTimeSeconds) add('cf', c.name, c.startTimeSeconds * 1000, c.durationSeconds / 60);
  } catch (e) { console.warn('CF contests:', e.message); }

  try {
    const r = await get('https://leetcode.com/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: 'https://leetcode.com' },
      body: JSON.stringify({ query: '{allContests{title startTime duration}}' }),
    });
    for (const c of (await r.json()).data.allContests) add('lc', c.title, c.startTime * 1000, c.duration / 60);
  } catch (e) { console.warn('LC contests:', e.message); }

  try { // CodeChef Starters only (same filter as fetch-data.mjs)
    const j = await (await get('https://www.codechef.com/api/list/contests/all?sort_by=START&sorting_order=asc&offset=0&mode=all')).json();
    for (const c of [...(j.present_contests || []), ...(j.past_contests || [])])
      if (/starters/i.test(c.contest_name)) add('cc', c.contest_name, Date.parse(c.contest_start_date_iso), +c.contest_duration);
  } catch (e) { console.warn('CC contests:', e.message); }

  return ended;
}

async function decide() {
  const now = Date.now();

  // When did the last successful full refresh happen? (data.json is the only state we keep.)
  let updated = 0;
  try { updated = Date.parse(JSON.parse(await readFile('docs/data.json', 'utf8')).updated) || 0; } catch {}
  if (!updated) return 'no data.json yet';

  if (now - updated >= FULL_REFRESH_MS) return `last refresh was over ${FULL_REFRESH_MS / 3600000}h ago`;

  // A checkpoint is "due" if it has passed and no refresh has happened since it passed.
  for (const c of await recentlyEnded(now)) {
    for (const m of CHECKPOINTS_MIN) {
      const t = c.end + m * MIN;
      if (t <= now && updated < t) return `${c.p.toUpperCase()} "${c.name}" ended; +${m} min checkpoint is due`;
    }
  }
  return null;
}

let reason = null;
try { reason = await decide(); }
catch (e) { console.warn('Check failed, skipping this run:', e.message); }

console.log(reason ? `Refresh needed: ${reason}` : 'No refresh needed.');
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `refresh=${reason ? 'true' : 'false'}\n`);
