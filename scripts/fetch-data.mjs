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
async function cf(h) {
  const u = encodeURIComponent(h);
  const info = (await (await get(`https://codeforces.com/api/user.info?handles=${u}`)).json()).result[0];
  await sleep(500);
  const subs = (await (await get(`https://codeforces.com/api/user.status?handle=${u}`)).json()).result;
  const first = {};
  for (const s of subs) {
    if (s.verdict !== 'OK') continue;
    const k = `${s.problem.contestId}${s.problem.index}`;
    if (!first[k] || s.creationTimeSeconds < first[k]) first[k] = s.creationTimeSeconds;
  }
  const days = {};
  for (const t of Object.values(first)) days[day(t)] = (days[day(t)] || 0) + 1;
  return { rating: info.rating ?? null, max: info.maxRating ?? null, rank: info.rank ?? null, solved: Object.keys(first).length, days };
}

// LeetCode: public GraphQL. Heatmap = accepted+other submissions per day (LeetCode's own calendar).
async function lc(u) {
  const q = 'query($u:String!){matchedUser(username:$u){submitStatsGlobal{acSubmissionNum{difficulty count}} userCalendar{submissionCalendar}} userContestRanking(username:$u){rating}}';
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
  return { solved, rating: r ? Math.round(r) : null, days };
}

// CodeChef: no official API, so this reads the public profile page (best effort).
async function cc(u) {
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
  return { rating, solved: solved ?? 0, days };
}

const members = JSON.parse(await readFile('members.json', 'utf8'));
const old = await readFile('docs/data.json', 'utf8').then(JSON.parse).catch(() => ({ members: [] }));
const out = [];
for (const m of members) {
  const prev = old.members.find((x) => x.name === m.name);
  const r = { ...m, data: {}, errors: {} };
  for (const [p, fn] of [['cf', cf], ['lc', lc], ['cc', cc]]) {
    if (!m.handles[p]) continue;
    try { r.data[p] = await fn(m.handles[p]); console.log('ok  ', m.name, p); }
    catch (e) {
      r.errors[p] = e.message; console.warn('FAIL', m.name, p, e.message);
      if (prev?.data?.[p]) r.data[p] = prev.data[p]; // keep last good data
    }
    await sleep(600);
  }
  out.push(r);
}
await writeFile('docs/data.json', JSON.stringify({ updated: new Date().toISOString(), members: out }));
console.log('Wrote docs/data.json');
