// Fetches stats for every member in members.json -> docs/data.json  (Node 18+, no dependencies)
import { readFile, writeFile } from 'node:fs/promises';

const UA = 'Mozilla/5.0 (compatible; codec-dashboard)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (ts) => new Date(ts * 1000 + 19800000).toISOString().slice(0, 10); // IST date
const get = async (url, opt = {}) => {
  const r = await fetch(url, { ...opt, headers: { 'User-Agent': UA, ...opt.headers } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
};

// Codeforces: official API. Heatmap = problems first solved per day.
async function cf(h, ids = []) {
  const u = encodeURIComponent(h);
  const info = (await (await get(`https://codeforces.com/api/user.info?handles=${u}`)).json()).result[0];
  await sleep(500);
  const subs = (await (await get(`https://codeforces.com/api/user.status?handle=${u}`)).json()).result;
  const first = {}, prate = {};
  for (const s of subs) {
    if (s.verdict !== 'OK') continue;
    const k = `${s.problem.contestId}${s.problem.index}`;
    prate[k] = s.problem.rating || 0;
    if (!first[k] || s.creationTimeSeconds < first[k]) first[k] = s.creationTimeSeconds;
  }
  const rb = {}; // solved problems per difficulty rating (0 = unrated)
  for (const k of Object.keys(first)) rb[prate[k]] = (rb[prate[k]] || 0) + 1;
  await sleep(500);
  let contestCount = null; // rated contests taken part in
  try { contestCount = (await (await get(`https://codeforces.com/api/user.rating?handle=${u}`)).json()).result.length; } catch {}
  const days = {};
  for (const t of Object.values(first)) days[day(t)] = (days[day(t)] || 0) + 1;
  const contests = {}; // contest participation = CONTESTANT submissions (virtual/practice excluded)
  for (const s of subs) {
    const id = String(s.contestId);
    if (!ids.includes(id) || s.author.participantType !== 'CONTESTANT') continue;
    const c = (contests[id] ||= { att: true, ok: new Set() });
    if (s.verdict === 'OK') c.ok.add(s.problem.index);
  }
  for (const c of Object.values(contests)) { c.solved = c.ok.size; delete c.ok; }
  return { rating: info.rating ?? null, max: info.maxRating ?? null, rank: info.rank ?? null, solved: Object.keys(first).length, days, contests, rb, contestCount };
}

// LeetCode: public GraphQL. Heatmap = accepted+other submissions per day (LeetCode's own calendar).
async function lc(u, ids = []) {
  const q = 'query($u:String!){matchedUser(username:$u){submitStatsGlobal{acSubmissionNum{difficulty count}} userCalendar{submissionCalendar}} userContestRanking(username:$u){rating attendedContestsCount} userContestRankingHistory(username:$u){attended problemsSolved totalProblems ranking contest{title}}}';
  const j = await (await get('https://leetcode.com/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: 'https://leetcode.com' },
    body: JSON.stringify({ query: q, variables: { u } }),
  })).json();
  const m = j.data?.matchedUser;
  if (!m) throw new Error('user not found');
  const solved = m.submitStatsGlobal.acSubmissionNum.find((x) => x.difficulty === 'All').count;
  const days = {};
  for (const [t, c] of Object.entries(JSON.parse(m.userCalendar.submissionCalendar || '{}'))) days[day(+t)] = (days[day(+t)] || 0) + c;
  const r = j.data.userContestRanking?.rating;
  const contests = {};
  for (const h of j.data.userContestRankingHistory || [])
    if (h.attended && ids.includes(h.contest.title)) contests[h.contest.title] = { att: true, solved: h.problemsSolved, total: h.totalProblems, rank: h.ranking };
  const diff = {};
  for (const x of m.submitStatsGlobal.acSubmissionNum) if (x.difficulty !== 'All') diff[x.difficulty] = x.count;
  return { solved, rating: r ? Math.round(r) : null, days, contests, diff, contestCount: j.data.userContestRanking?.attendedContestsCount ?? 0 };
}

// CodeChef: no official API, so this reads the public profile page (best effort).
async function cc(u, ids = []) {
  const html = await (await get(`https://www.codechef.com/users/${encodeURIComponent(u)}`)).text();
  const num = (re) => { const m = html.match(re); return m ? +m[1].replace(/,/g, '') : null; };
  const rating = num(/rating-number">\s*([\d,]+)/);
  const solved = num(/Total Problems Solved:\s*(\d+)/i);
  const days = {};
  const m = html.match(/userDailySubmissionsStats\s*=\s*(\[.*?\]);/s);
  if (m) for (const x of JSON.parse(m[1])) {
    const [y, mo, d] = x.date.split('-');
    days[`${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`] = +x.value;
  }
  if (rating == null && solved == null) throw new Error('could not parse profile (blocked?)');
  let contestCount = null;
  const contests = {}; // CodeChef only exposes rated-contest participation + rank, not problems solved
  const ar = html.match(/all_rating\s*=\s*(\[.*?\]);/s);
  if (ar) contestCount = JSON.parse(ar[1]).length;
  if (ar) for (const x of JSON.parse(ar[1])) {
    const id = ids.filter((i) => String(x.code).startsWith(i)).sort((a, b) => b.length - a.length)[0];
    if (id) contests[id] = { att: true, solved: null, rank: +x.rank || null };
  }
  return { rating, solved: solved ?? 0, days, contests, contestCount };
}

async function listContests() {
  const now = Date.now(), all = [];
  const add = (p, id, name, start, dur, url) => all.push({ p, id: String(id), name, start, dur: Math.round(dur), url });
  const gql = (query) => get('https://leetcode.com/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://leetcode.com' }, body: JSON.stringify({ query }) }).then((r) => r.json());
  try {
    for (const c of (await (await get('https://codeforces.com/api/contest.list')).json()).result)
      if (c.startTimeSeconds) add('cf', c.id, c.name, c.startTimeSeconds * 1000, c.durationSeconds / 60, 'https://codeforces.com/contest/' + c.id);
  } catch (e) { console.warn('CF contests', e.message); }
  try {
    for (const c of (await gql('{allContests{title titleSlug startTime duration}}')).data.allContests)
      add('lc', c.title, c.title, c.startTime * 1000, c.duration / 60, 'https://leetcode.com/contest/' + c.titleSlug);
  } catch (e) { console.warn('LC contests', e.message); }
  try { // CodeChef: Starters only (rated contests)
    const j = await (await get('https://www.codechef.com/api/list/contests/all?sort_by=START&sorting_order=asc&offset=0&mode=all')).json();
    for (const c of [...(j.future_contests || []), ...(j.present_contests || []), ...(j.past_contests || [])])
      if (/starters/i.test(c.contest_name)) add('cc', c.contest_code, c.contest_name, Date.parse(c.contest_start_date_iso), +c.contest_duration, 'https://www.codechef.com/' + c.contest_code);
  } catch (e) { console.warn('CC contests', e.message); }
  const out = { upcoming: [], past: [] };
  for (const p of ['cf', 'lc', 'cc']) {
    const l = all.filter((c) => c.p === p), live = (c) => c.start + c.dur * 60000 > now;
    out.upcoming.push(...l.filter(live).sort((a, b) => a.start - b.start).slice(0, 4));
    out.past.push(...l.filter((c) => !live(c)).sort((a, b) => b.start - a.start).slice(0, 4));
  }
  out.upcoming.sort((a, b) => a.start - b.start); out.past.sort((a, b) => b.start - a.start);
  return out;
}
const C = await listContests();
const ids = {};
for (const p of ['cf', 'lc', 'cc']) ids[p] = C.past.filter((c) => c.p === p).map((c) => c.id);
const members = JSON.parse(await readFile('members.json', 'utf8'));
const old = await readFile('docs/data.json', 'utf8').then(JSON.parse).catch(() => ({ members: [] }));
const out = [];
for (const m of members) {
  const prev = old.members.find((x) => x.name === m.name);
  const r = { ...m, data: {}, errors: {} };
  for (const [p, fn] of [['cf', cf], ['lc', lc], ['cc', cc]]) {
    if (!m.handles[p]) continue;
    try { r.data[p] = await fn(m.handles[p], ids[p]); console.log('ok  ', m.name, p); }
    catch (e) {
      r.errors[p] = e.message; console.warn('FAIL', m.name, p, e.message);
      if (prev?.data?.[p]) r.data[p] = prev.data[p]; // keep last good data
    }
    await sleep(600);
  }
  out.push(r);
}
await writeFile('docs/data.json', JSON.stringify({ updated: new Date().toISOString(), contests: C, members: out }));
console.log('Wrote docs/data.json');
