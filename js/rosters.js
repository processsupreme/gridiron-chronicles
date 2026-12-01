// ── ROSTER OUTLOOK ──────────────────────────────────────────
// Rates the lineup each team can actually field in each remaining week.
//
// A team's scoring average says what its roster did; it says nothing about
// the starters who have since been hurt. Replaying weeks 5–11 of 2026, a
// team's average told us almost nothing about its next score (correlation
// 0.07), while the best lineup of the players who were actually available
// told us a good deal more (0.27). So the forecast works from this instead:
//
//   player value   what he scores in a game he plays (weeks he scored nothing,
//                  through injury or a bye, are left out), pulled toward a
//                  bench-level player at his position when he has played little
//   availability   his bye week, and Yahoo's injury designation
//   lineup         the best legal lineup from who is available that week
//
// Pure: rosters in, numbers out.

const BASE = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const FLEX = { W: 'WR', R: 'RB', T: 'TE', Q: 'QB' }; // a "W/R/T" slot takes any of these
const PRIOR_GAMES = 2;      // a player's average is trusted as if he had also played this many bench-level games
const BENCH_LEVEL = 0.3;    // "bench-level" = the 30th percentile of rostered players at the position

/** The chance a player suits up: this week, next week, the week after.
 *  Out and doubtful players are mostly still out a week later; a player on IR
 *  cannot be back before the regular season ends. */
export const AVAILABILITY = {
  Q: [0.75, 0.9, 0.95],
  D: [0.15, 0.5, 0.7],
  O: [0, 0.35, 0.55],
};
const GONE = /^(IR|PUP|NA|NFI|SUSP|COVID|DNR)/i;       // off the field for the rest of the regular season
const SEASON_ENDING = /ACL|Achilles|torn|season/i;      // injury notes that mean the same thing

const playedGames = p => (p.pts || []).filter(v => v != null && v !== 0);
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Chance the player is available `ahead` weeks from the current one (0 = this week). */
export function availability(p, week, currentWeek) {
  if (p.bye === week) return 0;
  const status = p.status || (p.slot === 'IR' ? 'IR' : '');
  if (!status) return 1;
  if (GONE.test(status) || SEASON_ENDING.test(p.note || '')) return 0;
  const curve = AVAILABILITY[status];
  if (!curve) return 1;
  return curve[Math.min(curve.length - 1, Math.max(0, week - currentWeek))];
}

/** Best legal lineup: fixed positions first, then flex slots, highest value first. */
export function bestLineup(players, slots, valueOf) {
  const pool = players.map(p => ({ p, v: valueOf(p), pos: (p.elig || []).filter(x => BASE.includes(x)) }))
    .map(x => (x.pos.length ? x : { ...x, pos: [x.p.pos] }))
    .sort((a, b) => b.v - a.v);
  const used = new Set(), picks = [];
  const take = (slot, allowed) => {
    const hit = pool.find(x => !used.has(x) && x.pos.some(q => allowed.includes(q)));
    if (hit) { used.add(hit); picks.push({ slot, player: hit.p, value: hit.v }); }
  };
  const fixed = slots.filter(s => BASE.includes(s.pos)), flex = slots.filter(s => !BASE.includes(s.pos));
  fixed.forEach(s => { for (let i = 0; i < s.count; i++) take(s.pos, [s.pos]); });
  flex.forEach(s => { const allowed = s.pos.split('/').map(c => FLEX[c]).filter(Boolean); for (let i = 0; i < s.count; i++) take(s.pos, allowed); });
  return { total: picks.reduce((a, x) => a + x.value, 0), picks };
}

/** Whether the lineup a manager has set on Yahoo is ready for `week`: every
 *  starting spot filled, and nobody in one who is on a bye or ruled out.
 *  Until then Yahoo's projection and win chance for the team count an empty
 *  spot as zero, which says nothing about the team it will actually field. */
export function lineupSet(players, slots, week, currentWeek) {
  const ready = {};
  players.forEach(p => { if (availability(p, week, currentWeek) > 0) ready[p.slot] = (ready[p.slot] || 0) + 1; });
  return slots.every(s => (ready[s.pos] || 0) >= s.count);
}

const cache = new WeakMap();

/**
 * The outlook for every team in season S (needs S.rosters from the live feed).
 * Returns null when there are no rosters, else:
 *   { weeks, tagWeek, byKey: Map(team_key → { weeks: Map(week → { lineup, healthy, edge }), hurt[], cost, edge, set }) }
 *   lineup   expected points from the best available lineup that week
 *   healthy  the same with every injury ignored (byes still count)
 *   edge     lineup minus the league's average lineup that week
 *   hurt     players carrying an injury designation, most valuable first
 *   cost     points a week the injuries take off the lineup (next week to be played)
 *   set      whether the lineup set on Yahoo for `tagWeek` (the next week to be played) is ready
 */
export function rosterOutlook(S) {
  const R = S.rosters;
  if (!R || !R.teams || !R.teams.length || R.season !== S.year) return null;
  if (cache.has(S)) return cache.get(S);

  // Bench level at each position, from everyone rostered in the league.
  const byPos = {};
  R.teams.forEach(t => t.players.forEach(p => { const g = playedGames(p); if (g.length >= 2) (byPos[p.pos] = byPos[p.pos] || []).push(mean(g)); }));
  const bench = {};
  Object.entries(byPos).forEach(([pos, xs]) => { xs.sort((a, b) => a - b); bench[pos] = xs[Math.floor(xs.length * BENCH_LEVEL)]; });
  const value = p => { const g = playedGames(p); return (g.reduce((a, b) => a + b, 0) + (bench[p.pos] ?? 5) * PRIOR_GAMES) / (g.length + PRIOR_GAMES); };

  // Injury designations are about the next game to be played. That is Yahoo's
  // current week, or the week after once every game of the current one is
  // final and Yahoo has yet to roll the league over (Monday night).
  const open = S.games.filter(g => g.kind === 'reg' && !g.played).reduce((mn, g) => Math.min(mn, g.week), Infinity);
  const tagWeek = Math.max(R.week, S.currentWeek, open === Infinity ? 0 : open);
  const weeks = [];
  for (let w = tagWeek; w < S.poStart; w++) weeks.push(w);
  const focus = weeks.find(w => S.games.some(g => g.kind === 'reg' && g.week === w && !g.played && !g.underway)) ?? weeks[0];

  const byKey = new Map();
  R.teams.forEach(t => {
    if (!S.teams.has(t.team_key)) return;
    const vals = new Map(t.players.map(p => [p, value(p)]));
    const perWeek = new Map();
    weeks.forEach(w => {
      const now = bestLineup(t.players, R.slots, p => vals.get(p) * availability(p, w, tagWeek));
      const healthy = bestLineup(t.players, R.slots, p => (p.bye === w ? 0 : vals.get(p)));
      perWeek.set(w, { lineup: now.total, healthy: healthy.total, picks: now.picks, wouldStart: new Set(healthy.picks.map(x => x.player)) });
    });
    const at = perWeek.get(focus);
    const hurt = t.players
      .filter(p => p.bye !== focus && availability(p, focus, tagWeek) < 1)
      .map(p => ({ name: p.name, pos: p.pos, status: p.status || 'IR', note: p.note || '', value: vals.get(p), starter: !!at && at.wouldStart.has(p), chance: availability(p, focus, tagWeek) }))
      .sort((a, b) => (b.starter - a.starter) || b.value - a.value);
    byKey.set(t.team_key, { weeks: perWeek, hurt, cost: at ? at.healthy - at.lineup : 0, set: lineupSet(t.players, R.slots, tagWeek, tagWeek) });
  });

  // Each team against the league's average lineup that week.
  weeks.forEach(w => {
    const all = [...byKey.values()].map(o => o.weeks.get(w).lineup), avg = mean(all);
    byKey.forEach(o => { o.weeks.get(w).edge = o.weeks.get(w).lineup - avg; });
  });
  byKey.forEach(o => { o.edge = focus != null && o.weeks.get(focus) ? o.weeks.get(focus).edge : 0; });

  const out = { weeks, tagWeek, focus, byKey, bench };
  cache.set(S, out);
  return out;
}
