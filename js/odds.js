// ── THE FORECAST ────────────────────────────────────────────
// Playoff and first-round-bye odds for a regular season in progress.
//
// How it works: the rest of the schedule is played out thousands of times.
// Each team's weekly score is drawn from a bell curve centred on its scoring
// average so far (pulled toward the league average, more strongly early in the
// year when a few weeks say little), with the league's own week-to-week spread.
// Final standings use the league's rule (record, then points for), and the
// odds are simply how often each team finished in a playoff spot or a bye.
//
// This week's games use Yahoo's win probability when it has one, since Yahoo
// knows the lineups and, once games start, the live score.
//
// The two tuning numbers below were chosen by replaying every finished season
// (tests/odds.test.mjs checks the forecast stays honest against that history).
// Pure and deterministic: the same standings always give the same odds.

import { playoffRace } from './league.js';
import { rosterOutlook } from './rosters.js';

export const MODEL = {
  sims: 10000,
  // How much a team's scoring average says about its next game depends on how
  // late it is. Replaying every game since 2014: through the first third of
  // the season it says almost nothing (the higher-scoring team wins about half
  // the time), and by the final three weeks it says a lot (about 68%). So the
  // average is trusted by (games played / a full season) raised to this power.
  trustPower: 2,
  // When the live feed supplies rosters, a team is rated by the lineup it can
  // field that week (js/rosters.js) instead of by its average, and its edge over
  // the league's average lineup counts at this rate. Fitted on 2026 weeks 5–11,
  // where the scoring average added nothing once the lineup was known.
  rosterTrust: 0.65,
  spread: 1.0,      // multiplier on the league's observed week-to-week spread
  priorScores: 24,  // last season's scoring level counts like this many scores (two weeks)
  budget: 250000,   // simulated games per run: early in the year, fewer passes over a longer schedule
};
const FALLBACK = { mean: 100, sd: 24 };
/** Before this many weeks are in, every team is close to a coin flip (replaying
 *  past seasons shows the forecast isn't yet better than one), so it stays shut. */
export const FORECAST_FROM_WEEK = 3;

// Small seeded generator: the forecast must not flicker between repaints.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Standard normal CDF (Abramowitz & Stegun 7.1.26, accurate to ~1e-7).
function phi(x) {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

const cache = new WeakMap();

/**
 * Odds for season S, now or as of the end of an earlier week (`through`).
 * Returns { rows, byKey, spots, byes, weeksLeft, nextWeek, through, sims }.
 * Each row: { team, key, playoffs, bye, winNext, ifWin, ifLose, games, finishes,
 * clinched, clinchedBye, eliminated, noBye } with probabilities as 0–1 fractions.
 *   games    — every game the team has left: opponent and its chance to win
 *   finishes — each record it can end on: how likely, and the odds from there
 */
export function playoffOdds(S, { through = Infinity, model = MODEL, market = through === Infinity, rosters = through === Infinity } = {}) {
  const memoable = model === MODEL;
  const memoKey = through + '|' + (market ? 1 : 0) + '|' + (rosters ? 1 : 0);
  let memo = cache.get(S);
  if (memoable) {
    if (!memo) cache.set(S, memo = new Map());
    if (memo.has(memoKey)) return memo.get(memoKey);
  }

  const race = playoffRace(S, { through });
  const { rows: rr, left, spots, byes } = race;
  const n = rr.length;
  const idx = new Map(rr.map((r, i) => [r.key, i]));

  // League scoring level and spread, from this season once it has enough to say.
  const p = S.priorScoring || FALLBACK;
  const all = rr.flatMap(r => r.scores);
  const N = all.length;
  const sum = all.reduce((a, b) => a + b, 0);
  const mean = (sum + p.mean * model.priorScores) / (N + model.priorScores);
  const ss = all.reduce((a, b) => a + (b - mean) ** 2, 0);
  const sd = Math.sqrt((ss + p.sd * p.sd * model.priorScores) / (N + model.priorScores)) * model.spread;

  // Team strength: its average, pulled toward the league's early in the year.
  const fullSeason = Math.max(1, S.poStart - S.startWeek - 1); // games in hand before the final week
  const strength = rr.map(r => {
    const g = r.scores.length;
    if (!g) return mean;
    const avg = r.scores.reduce((a, b) => a + b, 0) / g;
    return mean + (avg - mean) * Math.min(1, (g / fullSeason) ** model.trustPower);
  });

  // With rosters in hand, rate each team by the lineup it can field that week.
  const outlook = rosters ? rosterOutlook(S) : null;
  const strengthIn = (i, week) => {
    const wk = outlook && outlook.byKey.get(rr[i].key) && outlook.byKey.get(rr[i].key).weeks.get(week);
    return wk ? mean + model.rosterTrust * wk.edge : strength[i];
  };

  const nextWeek = left.length ? Math.min(...left.map(g => g.week)) : null;
  // Yahoo's pregame number is only as good as the two lineups it is reading.
  // With a starting spot empty, or filled by a player on a bye or ruled out,
  // it is rating a lineup nobody will field, so it waits until both are set.
  // (Without rosters there is no telling, and Yahoo's number is taken as it is.)
  const lineupsSet = g => !outlook || g.week !== outlook.tagWeek || [g.a.key, g.b.key].every(k => { const o = outlook.byKey.get(k); return !o || o.set; });
  const games = left.map(g => {
    const a = idx.get(g.a.key), b = idx.get(g.b.key);
    const sa = strengthIn(a, g.week), sb = strengthIn(b, g.week);
    const modelP = phi((sa - sb) / (sd * Math.SQRT2));
    const live = market && g.underway;
    let pA = modelP, fixed = false, open = 1, restA = 0, restB = 0;
    // Yahoo's number counts for the week being played or next up. (That is
    // Yahoo's current week, or the one after it once this week's games are
    // all final and Yahoo has yet to roll the league over.)
    const yahoo = market && g.week === nextWeek && g.a.prob != null && g.b.prob != null && (live || lineupsSet(g));
    if (yahoo) {
      // Before kickoff Yahoo's number and ours each get a vote; once the game
      // is being played, Yahoo's knows the score and ours doesn't.
      // Yahoo rounds to whole percents, so its "100%" is held just short of certain.
      pA = live ? Math.min(0.995, Math.max(0.005, g.a.prob)) : (g.a.prob + modelP) / 2;
      fixed = true;
    }
    if (live) {
      // The points on the board are banked (they are already in the tiebreak
      // totals). What is left to score shrinks as Yahoo grows sure of the
      // result, which is its way of saying most players have finished.
      open = 1 - Math.abs(2 * pA - 1);
      restA = g.a.proj != null ? Math.max(0, g.a.proj - g.a.pts) * open : 0;
      restB = g.b.proj != null ? Math.max(0, g.b.proj - g.b.pts) * open : 0;
    }
    return { g, a, b, sa, sb, pA, fixed, yahoo, live, open, restA, restB, haveA: live ? g.a.pts : 0, haveB: live ? g.b.pts : 0, next: g.week === nextWeek };
  });

  const maxLeft = Math.max(0, ...rr.map(r => r.left));
  const baseW = Float64Array.from(rr, r => r.now), basePf = Float64Array.from(rr, r => r.pfNow);
  const w = new Float64Array(n), pf = new Float64Array(n), key = new Float64Array(n);
  const won = new Uint8Array(n);
  const inCount = new Uint32Array(n), byeCountOf = new Uint32Array(n);
  // What each game is worth to the two teams in it. Every simulated season is
  // read twice per game, once with each winner (the real draw, and the same
  // season with only that result reversed), so even a game sitting at 99% has
  // a full sample of both outcomes. Tracked for the coming week always, and
  // for every remaining game once the schedule is short.
  const tracked = games.map(g => g.next || games.length <= 18);
  const G = games.length;
  // [game][winner: 0 = a, 1 = b] → how often a and b then make the playoffs / get a bye
  const ifIn = [new Uint32Array(G * 2), new Uint32Array(G * 2)], ifBye = [new Uint32Array(G * 2), new Uint32Array(G * 2)];
  const incA = new Float64Array(G), incB = new Float64Array(G), wonA = new Uint8Array(G);
  const stride = maxLeft + 1; // per team, per number of wins still to come
  const finN = new Uint32Array(n * stride), finIn = new Uint32Array(n * stride), finBye = new Uint32Array(n * stride);

  const rand = mulberry32(S.year * 131 + (through === Infinity ? 97 : through));
  let spare = null;
  const gauss = () => {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let u = 0; while (u === 0) u = rand();
    const r = Math.sqrt(-2 * Math.log(u)), th = 2 * Math.PI * rand();
    spare = r * Math.sin(th);
    return r * Math.cos(th);
  };

  const sims = games.length ? Math.max(3000, Math.min(model.sims, Math.round((model.budget || Infinity) / games.length))) : 1;
  for (let s = 0; s < sims; s++) {
    w.set(baseW); pf.set(basePf); won.fill(0);
    for (let k = 0; k < games.length; k++) {
      const g = games[k];
      // What each side scores from here: a whole game, or the rest of one in progress.
      let da, db;
      if (g.live) { da = Math.max(0, g.restA + sd * g.open * gauss()); db = Math.max(0, g.restB + sd * g.open * gauss()); }
      else { da = g.sa + sd * gauss(); db = g.sb + sd * gauss(); }
      let aWon = g.haveA + da > g.haveB + db;
      if (g.fixed) {
        // A game with a set probability picks its winner first, then makes the scores agree with it.
        const pick = rand() < g.pA;
        if (pick !== aWon) {
          const t = da; da = db; db = t;
          if ((g.haveA + da > g.haveB + db) !== pick) { if (pick) da = g.haveB + db - g.haveA + 0.01; else db = g.haveA + da - g.haveB + 0.01; }
          aWon = pick;
        }
      }
      const winner = aWon ? g.a : g.b;
      w[winner] += 1; won[winner]++;
      pf[g.a] += da; pf[g.b] += db;
      incA[k] = da; incB[k] = db; wonA[k] = aWon ? 1 : 0;
    }
    for (let i = 0; i < n; i++) key[i] = w[i] * 1e6 + pf[i]; // record first, then points
    for (let i = 0; i < n; i++) {
      let ahead = 0;
      for (let j = 0; j < n; j++) if (key[j] > key[i]) ahead++;
      const made = ahead < spots, gotBye = ahead < byes;
      if (made) inCount[i]++;
      if (gotBye) byeCountOf[i]++;
      const f = i * stride + won[i];
      finN[f]++; if (made) finIn[f]++; if (gotBye) finBye[f]++;
    }
    for (let k = 0; k < G; k++) {
      if (!tracked[k]) continue;
      const g = games[k], a = g.a, b = g.b;
      for (let side = 0; side < 2; side++) { // side 0: a wins, side 1: b wins
        const real = (wonA[k] === 1) === (side === 0);
        let ka = key[a], kb = key[b];
        if (!real) {
          // Reverse just this result: the win changes hands and so do the scores.
          let da = incB[k], db = incA[k];
          const aWins = side === 0;
          if ((g.haveA + da > g.haveB + db) !== aWins) { if (aWins) da = g.haveB + db - g.haveA + 0.01; else db = g.haveA + da - g.haveB + 0.01; }
          ka = (w[a] + (aWins ? 1 : -1)) * 1e6 + pf[a] - incA[k] + da;
          kb = (w[b] + (aWins ? -1 : 1)) * 1e6 + pf[b] - incB[k] + db;
        }
        let aheadA = kb > ka ? 1 : 0, aheadB = ka > kb ? 1 : 0;
        for (let j = 0; j < n; j++) { if (j === a || j === b) continue; if (key[j] > ka) aheadA++; if (key[j] > kb) aheadB++; }
        const slot = k * 2 + side;
        if (aheadA < spots) ifIn[0][slot]++; if (aheadA < byes) ifBye[0][slot]++;
        if (aheadB < spots) ifIn[1][slot]++; if (aheadB < byes) ifBye[1][slot]++;
      }
    }
  }

  const rows = rr.map((r, i) => {
    // Every game not yet final, in order: the opponent, this team's chance, and
    // (where tracked) its playoff and bye odds if it wins and if it loses.
    const slate = r.slate.map(g => {
      const mine = g.a.key === r.key, opp = S.teams.get(mine ? g.b.key : g.a.key);
      const k = games.findIndex(x => x.g === g), sg = games[k];
      const me = mine ? 0 : 1, winSlot = k * 2 + me, loseSlot = k * 2 + (1 - me);
      const branch = slot => ({ playoffs: ifIn[me][slot] / sims, bye: ifBye[me][slot] / sims });
      return { id: g.id, week: g.week, opp, p: mine ? sg.pA : 1 - sg.pA, live: sg.live, yahoo: sg.yahoo,
        ifWin: tracked[k] ? branch(winSlot) : null, ifLose: tracked[k] ? branch(loseSlot) : null };
    });
    const nextGame = slate.find(g => g.week === nextWeek) || null;
    // Each record the team can still finish with, best first.
    const finishes = [];
    for (let k = r.left; k >= 0; k--) {
      const c = finN[i * stride + k];
      if (!c) continue;
      const wins = r.w + k, losses = r.l + (r.left - k);
      finishes.push({ w: wins, l: losses, t: r.t, p: c / sims, playoffs: finIn[i * stride + k] / c, bye: finBye[i * stride + k] / c });
    }
    const row = {
      team: r.team, key: r.key, record: { w: r.w, l: r.l, t: r.t }, pos: r.pos, left: r.left, games: slate, finishes,
      roster: outlook ? outlook.byKey.get(r.key) || null : null,
      playoffs: inCount[i] / sims, bye: byeCountOf[i] / sims,
      winNext: nextGame ? nextGame.p : null,
      ifWin: nextGame ? nextGame.ifWin : null, ifLose: nextGame ? nextGame.ifLose : null,
      clinched: r.clinched, clinchedBye: r.clinchedBye, eliminated: r.eliminated, noBye: r.noBye,
      // Certain, whatever else happens: what winning or losing its next game settles.
      sureIfWin: r.sureIfWin || null, sureIfLose: r.sureIfLose || null,
    };
    // What is certain overrides what was sampled.
    if (row.clinched) row.playoffs = 1;
    if (row.eliminated) row.playoffs = 0;
    if (row.clinchedBye) row.bye = 1;
    if (row.noBye) row.bye = 0;
    return row;
  }).sort((x, y) => y.playoffs - x.playoffs || y.bye - x.bye || x.pos - y.pos);

  const out = { rows, byKey: new Map(rows.map(r => [r.key, r])), spots, byes, weeksLeft: race.weeksLeft, nextWeek, through, sims, mean, sd,
    rosterWeek: outlook ? outlook.focus : null };
  if (memoable) memo.set(memoKey, out);
  return out;
}

/** The odds now, and where each team stood before the latest week with any
 *  action in it began (`sinceWeek`), so the table can show who moved. */
export function oddsBoard(S) {
  const now = playoffOdds(S);
  const started = S.games.some(g => g.kind === 'reg' && g.week === S.currentWeek &&
    (g.played || (g.status === 'midevent' && (g.a.pts > 0 || g.b.pts > 0))));
  const sinceWeek = started ? S.currentWeek : S.lastPlayedWeek;
  // The "before" picture uses today's rosters too, so the arrows show what the
  // week's results did, not what switching on injury news did.
  const base = sinceWeek >= 1 ? playoffOdds(S, { through: sinceWeek - 1, rosters: true }) : null;
  const rows = now.rows.map(r => ({ ...r, was: base ? base.byKey.get(r.key) : null }));
  return { ...now, rows, sinceWeek: base ? sinceWeek : null };
}

/** A probability as people say it: never "100%" or "0%" unless it is certain. */
export function oddsText(p, certain) {
  if (certain) return p >= 0.5 ? '100%' : '0%';
  const v = Math.round(p * 100);
  return v >= 100 ? '>99%' : v <= 0 ? '<1%' : v + '%';
}
