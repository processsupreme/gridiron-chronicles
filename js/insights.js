// ── THE LEDGER'S VOICE ──────────────────────────────────────
// Turns the engine's numbers into sentences: what is happening this week and
// what it means against every season on record. Pure functions returning plain
// text (the views escape and place it). Nothing here is hardcoded to a team —
// every line is derived, so it stays true as the league changes.

import { series, playoffRace, weekAwards, ordinal, CLOSE_MARGIN } from './league.js';
import { playoffOdds, oddsBoard, oddsText, FORECAST_FROM_WEEK } from './odds.js';

const pts = n => n.toFixed(n % 1 === 0 ? 1 : 2).replace(/(\.\d)0$/, '$1');
const rec = (w, l, t) => w + '–' + l + (t ? '–' + t : '');
const TAGGED = /^(.{12,}?)\s*\(([A-Z]{2,6})\)\s*$/; // a long name carrying its own abbreviation
export const shortName = name => { const m = String(name).match(TAGGED); return m ? m[2] : String(name); };
/** Full name minus a trailing parenthetical: "Make Joco Great Again (MJGA)" → "Make Joco Great Again". */
export const cleanName = name => { const m = String(name).match(TAGGED); return m ? m[1] : String(name); };
const nameOf = (L, fid, fallback) => { const c = fid && L.career(fid); return c ? shortName(c.teamName) : shortName(fallback || ''); };
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

/** Rank of a score among every counted score in league history (1 = highest). */
export const scoreRank = (L, p) => 1 + L.scores.filter(s => s.pts > p).length;
export const marginRank = (L, m) => 1 + L.margins.filter(x => x.margin > m).length;

const before = (m, g) => m.year < g.year || (m.year === g.year && m.week < g.week);

/** What history says about one matchup. Returns { line, more[] }. */
export function matchupNotes(L, g) {
  const A = g.a, B = g.b;
  if (!A.fid || !B.fid) return { line: '', more: [] };
  const s = series(L, A.fid, B.fid);
  const prior = s.counted.filter(m => before(m, g));
  const an = nameOf(L, A.fid, A.name), bn = nameOf(L, B.fid, B.name);
  if (!prior.length) return { line: 'First meeting that counts between these two.', more: [] };

  let w = 0, l = 0, t = 0;
  prior.forEach(m => { if (m.res === 'W') w++; else if (m.res === 'L') l++; else t++; });
  const line = w === l
    ? 'All-time series is level at ' + rec(w, l, t) + '.'
    : (w > l ? an : bn) + ' leads the all-time series ' + rec(Math.max(w, l), Math.min(w, l), t) + '.';

  const more = [];
  const last = prior[prior.length - 1];
  let run = 0;
  for (let i = prior.length - 1; i >= 0 && prior[i].res === last.res; i--) run++;
  if (run >= 2 && last.res !== 'T') more.push((last.res === 'W' ? an : bn) + ' has won the last ' + run + '.');
  else if (last.res !== 'T') {
    more.push('Last time: ' + (last.res === 'W' ? an : bn) + ' won ' + pts(Math.max(last.me.pts, last.opp.pts)) + '–' + pts(Math.min(last.me.pts, last.opp.pts)) + ' in Week ' + last.week + ', ' + last.year + '.');
  }
  const po = prior.filter(m => m.kind === 'playoff');
  if (g.kind === 'playoff') {
    if (!po.length) more.push('They have never met in the playoffs.');
    else {
      const pw = po.filter(m => m.res === 'W').length, pl = po.length - pw;
      more.push(ordinal(po.length + 1) + ' playoff meeting. ' + (pw === pl ? 'Split ' + pw + '–' + pl : (pw > pl ? an : bn) + ' leads ' + Math.max(pw, pl) + '–' + Math.min(pw, pl)) + ' in those.');
    }
  }
  return { line, more };
}

/** Longest regular-season streaks on record, for comparison. */
function streakRecords(L) {
  let win = { len: 0 }, loss = { len: 0 };
  L.franchises.forEach(c => {
    if (c.bestWinStreak.len > win.len) win = { ...c.bestWinStreak, fid: c.fid };
    if (c.bestLossStreak.len > loss.len) loss = { ...c.bestLossStreak, fid: c.fid };
  });
  return { win, loss };
}

const trailing = form => {
  if (!form.length) return { res: null, len: 0 };
  const res = form[form.length - 1];
  let len = 0;
  for (let i = form.length - 1; i >= 0 && form[i] === res; i--) len++;
  return { res, len };
};
export const currentStreak = T => trailing(T.form);

/** Storylines for a season in progress, most newsworthy first. */
export function seasonStorylines(L, S) {
  const out = [];
  const add = (weight, tone, text, href) => out.push({ weight, tone, text, href: href || null });
  const teams = [...S.teams.values()].filter(t => t.reg.g > 0);
  if (!teams.length) return out;
  const n = Math.max(...teams.map(t => t.reg.g));
  const regWeeks = S.poStart - S.startWeek;
  const priorLines = L.seasonLines.filter(x => x.year < S.year && x.team.reg.g > 0);
  const link = t => (t.fid ? '#/franchise/' + t.fid : null);

  // 1. Streaks against the record book.
  const sr = streakRecords(L);
  teams.forEach(t => {
    const st = currentStreak(t);
    if (st.res === 'W' && st.len >= 4) {
      const ties = st.len >= sr.win.len;
      add(40 + st.len * 4 + (ties ? 30 : 0), ties ? 'gold' : 'hot',
        shortName(t.name) + ' has won ' + st.len + ' straight. ' + (ties
          ? 'That ' + (st.len > sr.win.len ? 'breaks' : 'matches') + ' the longest regular-season win streak on record.'
          : 'The record is ' + sr.win.len + ' (' + nameOf(L, sr.win.fid) + ', ' + sr.win.year + ').'), link(t));
    }
    if (st.res === 'L' && st.len >= 4) {
      const ties = st.len >= sr.loss.len;
      add(34 + st.len * 4 + (ties ? 30 : 0), 'cold',
        shortName(t.name) + ' has lost ' + st.len + ' in a row. ' + (ties
          ? 'That ' + (st.len > sr.loss.len ? 'is a new' : 'ties the') + ' league record.'
          : 'The record skid is ' + sr.loss.len + ' (' + nameOf(L, sr.loss.fid) + ', ' + sr.loss.year + ').'), link(t));
    }
  });

  // 2. Best and worst starts in franchise history (through the same number of games).
  if (n >= 4) {
    teams.forEach(t => {
      if (!t.fid || t.reg.g < n) return;
      const c = L.career(t.fid);
      const past = c.seasons.filter(r => r.year < S.year && r.team.form.length >= n);
      if (past.length < 3) return;
      const winsThrough = r => r.team.form.slice(0, n).filter(x => x === 'W').length;
      const mine = t.form.slice(0, n).filter(x => x === 'W').length;
      const best = Math.max(...past.map(winsThrough)), worst = Math.min(...past.map(winsThrough));
      const record = rec(t.reg.w, t.reg.l, t.reg.t);
      if (mine > best) add(52 + mine, 'hot', shortName(t.name) + ' is ' + record + ', the best start through ' + n + ' games in ' + plural(past.length + 1, 'season') + ' as a franchise.', link(t));
      else if (mine < worst) add(44 + (n - mine), 'cold', shortName(t.name) + ' is ' + record + ', its worst start through ' + n + ' games in ' + plural(past.length + 1, 'season') + '.', link(t));
    });
  }

  // 3. Scoring pace against the single-season record.
  const topSeason = priorLines.filter(x => x.regDone).sort((a, b) => b.team.reg.pf - a.team.reg.pf)[0];
  if (topSeason && n >= 5 && !S.regDone) {
    const pacer = [...teams].sort((a, b) => b.reg.pf / b.reg.g - a.reg.pf / a.reg.g)[0];
    const pace = pacer.reg.pf / pacer.reg.g * regWeeks;
    if (pace >= topSeason.team.reg.pf * 0.97) {
      const over = pace > topSeason.team.reg.pf;
      add(over ? 70 : 46, over ? 'gold' : 'hot',
        shortName(pacer.name) + ' is on pace for ' + Math.round(pace).toLocaleString() + ' points. The regular-season record is ' +
        topSeason.team.reg.pf.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' (' + shortName(topSeason.team.name) + ', ' + topSeason.year + ').', link(pacer));
    }
  }

  // 4. This season's scores and blowouts that crack the all-time lists.
  const seasonScores = L.scores.filter(s => s.year === S.year);
  if (seasonScores.length) {
    const top = seasonScores[0], r = scoreRank(L, top.pts);
    if (r <= 25) {
      add(r === 1 ? 95 : 60 - r, r <= 3 ? 'gold' : 'plain',
        shortName(top.name) + ' put up ' + pts(top.pts) + ' in Week ' + top.week + ', ' + (r === 1 ? 'the highest score in league history.' : 'the ' + ordinal(r) + '-highest score in league history.'),
        '#/records/scores');
    }
  }
  const seasonMargins = L.margins.filter(m => m.year === S.year);
  if (seasonMargins.length) {
    const top = seasonMargins[0], r = marginRank(L, top.margin);
    if (r <= 10) {
      add(r === 1 ? 90 : 50 - r, r <= 3 ? 'gold' : 'plain',
        shortName(top.w.name) + ' beat ' + shortName(top.l.name) + ' by ' + pts(top.margin) + ' in Week ' + top.week + ', the ' + (r === 1 ? 'biggest' : ordinal(r) + '-biggest') + ' blowout on record.',
        '#/records/blowouts');
    }
  }

  // 5. The playoff race.
  if (!S.regDone && n >= Math.ceil(regWeeks / 2)) {
    const race = playoffRace(S);
    const clinched = race.rows.filter(r => r.clinched), out2 = race.rows.filter(r => r.eliminated);
    if (clinched.length) add(58, 'hot', (clinched.length === 1 ? shortName(clinched[0].team.name) + ' has' : clinched.map(r => shortName(r.team.name)).join(', ') + ' have') + ' clinched a playoff spot.', '#/now/standings');
    if (out2.length) add(40, 'cold', (out2.length === 1 ? shortName(out2[0].team.name) + ' is' : out2.map(r => shortName(r.team.name)).join(', ') + ' are') + ' mathematically out.', '#/now/standings');
    const bubble = race.rows.filter(r => !r.clinched && !r.eliminated && !r.inField && r.gamesBack <= 1);
    if (bubble.length && race.weeksLeft > 0) {
      add(48, 'plain', plural(bubble.length, 'team') + ' within a game of the last playoff spot with ' + plural(race.weeksLeft, 'week') + ' left: ' + bubble.map(r => shortName(r.team.name)).join(', ') + '.', '#/now/standings');
    }
  }

  // 6. Legacy stakes.
  const prev = L.latestComplete;
  if (prev && prev.champion && prev.champion.fid) {
    const champ = teams.find(t => t.fid === prev.champion.fid);
    if (champ) {
      const pos = S.table.indexOf(champ) + 1;
      const c = L.career(champ.fid);
      add(pos <= 2 || pos > S.numPlayoffTeams ? 56 : 44, pos > S.numPlayoffTeams ? 'cold' : 'plain',
        'Defending champion ' + shortName(champ.name) + ' is ' + rec(champ.reg.w, champ.reg.l, champ.reg.t) + ', ' + ordinal(pos) + ' in the standings' +
        (c.titles >= 2 ? ', chasing title number ' + (c.titles + 1) + '.' : '.'), link(champ));
    }
  }
  S.table.slice(0, 2).forEach((t, i) => {
    if (!t.fid || n < 6) return;
    const c = L.career(t.fid);
    if (c.titles === 0 && c.seasonsCompleted >= 3) {
      add(54, 'hot', shortName(t.name) + ' holds the ' + (i + 1) + ' seed. ' + plural(c.seasonsCompleted, 'season') + ', ' +
        (c.runnerUps ? plural(c.runnerUps, 'lost final') : 'no finals') + ', no ring.', link(t));
    }
  });

  // 7. Schedule luck (all-play).
  if (n >= 6) {
    const byLuck = [...teams].sort((a, b) => b.luck - a.luck);
    const lucky = byLuck[0], unlucky = byLuck[byLuck.length - 1];
    const others = (S.teams.size - 1) || 1;
    const apRec = t => rec(t.allPlay.w, t.allPlay.l, t.allPlay.t);
    if (lucky.luck >= 1.5) add(36 + lucky.luck * 4, 'plain', shortName(lucky.name) + ' is ' + rec(lucky.reg.w, lucky.reg.l, lucky.reg.t) + ' but only ' + apRec(lucky) + ' against the whole league each week. The schedule has been worth ' + lucky.luck.toFixed(1) + ' wins.', '#/now/standings');
    if (unlucky.luck <= -1.5) add(36 - unlucky.luck * 4, 'plain', shortName(unlucky.name) + ' is ' + rec(unlucky.reg.w, unlucky.reg.l, unlucky.reg.t) + ' despite going ' + apRec(unlucky) + ' against the field. The schedule has cost ' + Math.abs(unlucky.luck).toFixed(1) + ' wins.', '#/now/standings');
  }

  return out.sort((a, b) => b.weight - a.weight);
}

/** Storylines when no season is in progress: the state of the league. */
export function archiveStorylines(L) {
  const out = [];
  const S = L.latestComplete;
  if (!S) return out;
  const fr = L.franchises;
  const add = (tone, text, href) => out.push({ tone, text, href: href || null });

  if (S.champion) {
    const c = S.champion.fid && L.career(S.champion.fid);
    const backToBack = c && c.titleYears.includes(S.year - 1);
    add('gold', shortName(S.champion.name) + ' won the ' + S.year + ' title' + (S.finalScore && S.runnerUp ? ', beating ' + shortName(S.runnerUp.name) + ' ' + pts(S.finalScore.champ) + '–' + pts(S.finalScore.runner) : '') + '.' +
      (c && c.titles > 1 ? ' That is ' + plural(c.titles, 'championship') + (backToBack ? ', and two in a row.' : '.') : ''), '#/season/' + S.year);
  }
  const byTitles = [...fr].sort((a, b) => b.titles - a.titles || b.winPct - a.winPct);
  if (byTitles[0] && byTitles[0].titles >= 2) {
    const d = byTitles[0], others = fr.reduce((n, c) => n + c.titles, 0) - d.titles;
    add('plain', shortName(d.teamName) + ' owns ' + d.titles + ' of the ' + (others + d.titles) + ' titles won by current franchises, with a ' + (d.winPct * 100).toFixed(1) + '% win rate.', '#/franchise/' + d.fid);
  }
  const ringless = fr.filter(c => c.titles === 0).sort((a, b) => b.runnerUps - a.runnerUps || b.seasonsCompleted - a.seasonsCompleted);
  if (ringless[0]) {
    const c = ringless[0];
    add('cold', shortName(c.teamName) + ' is still waiting: ' + plural(c.seasonsCompleted, 'season') + ', ' + plural(c.runnerUps, 'lost final') + ', no ring. ' +
      (ringless.length > 1 ? plural(ringless.length, 'franchise') + ' have never won it.' : ''), '#/records/droughts');
  }
  const newMarks = L.scores.slice(0, 10).filter(s => s.year === S.year).length + L.margins.slice(0, 10).filter(m => m.year === S.year).length;
  if (newMarks) add('hot', 'The ' + S.year + ' season put ' + plural(newMarks, 'entry') .replace('entrys', 'entries') + ' into the all-time top 10 for scores and blowouts.', '#/records');
  return out;
}

/** One completed week, with each award placed in history. */
export function weekRecap(L, S, week) {
  const aw = weekAwards(S, week);
  if (!aw) return [];
  const out = [];
  const rankNote = p => { const r = scoreRank(L, p); return r <= 25 ? ' That is the ' + (r === 1 ? 'highest' : ordinal(r) + '-highest') + ' score on record.' : ''; };
  out.push({ label: 'High score', value: pts(aw.high.me.pts), text: shortName(aw.high.me.name) + '.' + (aw.high.g.counts ? rankNote(aw.high.me.pts) : '') });
  out.push({ label: 'Low score', value: pts(aw.low.me.pts), text: shortName(aw.low.me.name) + '.' });
  if (aw.blowout) out.push({ label: 'Biggest win', value: '+' + pts(aw.blowout.margin), text: shortName(aw.blowout.w.name) + ' over ' + shortName(aw.blowout.l.name) + '.' });
  if (aw.nailbiter && aw.nailbiter !== aw.blowout) out.push({ label: 'Closest game', value: pts(aw.nailbiter.margin), text: shortName(aw.nailbiter.w.name) + ' edged ' + shortName(aw.nailbiter.l.name) + '.' });
  if (aw.badBeat) out.push({ label: 'Bad beat', value: pts(aw.badBeat.me.pts), text: shortName(aw.badBeat.me.name) + ' had the ' + ordinal(aw.badBeat.rank) + '-best score of the week and lost.' });
  if (aw.luckyWin) out.push({ label: 'Got away with it', value: pts(aw.luckyWin.me.pts), text: shortName(aw.luckyWin.me.name) + ' won with the ' + ordinal(aw.luckyWin.rank) + '-best score of ' + aw.games.length * 2 + '.' });
  return out;
}

// ── The weekly recap ─────────────────────────────────────────
// A finished week becomes a list of weighted facts (a clinch, a snapped streak,
// a record-book score, a swing in playoff odds). The heaviest facts make the
// headline and the lead; each game card gets the heaviest facts about itself.

const poss = name => name + (/s$/i.test(name) ? '’' : '’s');
const listOf = xs => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
const COUNT_WORD = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const nth = (r, word) => (r === 1 ? word : ordinal(r) + '-' + word);
const UPSET_GAP = 3;      // wins between the teams going in
const ODDS_SWING = 0.15;  // a move in playoff odds worth a sentence
const GROUPED = {
  bye: { head: n => listOf(n) + (n.length > 1 ? ' lock up byes' : ' locks up a bye'), text: n => listOf(n) + ' clinched ' + (n.length > 1 ? 'first-round byes.' : 'a first-round bye.') },
  clinch: {
    head: n => (n.length > 2 ? COUNT_WORD[n.length] + ' teams clinch playoff spots' : listOf(n) + (n.length > 1 ? ' clinch playoff spots' : ' clinches a playoff spot')),
    text: n => listOf(n) + ' clinched ' + (n.length > 1 ? 'playoff spots.' : 'a playoff spot.'),
  },
  elim: {
    head: n => (n.length > 2 ? COUNT_WORD[n.length] + ' teams are eliminated' : listOf(n) + (n.length > 1 ? ' are eliminated' : ' is eliminated')),
    text: n => listOf(n) + (n.length > 1 ? ' were' : ' was') + ' eliminated from the playoff race.',
  },
};

const factCache = new WeakMap();

/** Every notable thing about one week's finished games, heaviest first. */
function weekFacts(L, S, week) {
  let memo = factCache.get(S);
  if (!memo) factCache.set(S, memo = new Map());
  const memoKey = week + '|' + L.scores.length; // an era-filtered league ranks scores differently
  if (memo.has(memoKey)) return memo.get(memoKey);

  const all = S.games.filter(g => g.week === week);
  const games = all.filter(g => g.played && g.kind !== 'consolation');
  const full = all.length > 0 && all.every(g => g.played);
  const facts = [];
  const add = (w, g, head, text, extra) => facts.push({ w, game: g ? g.id : null, head, text, ...extra });
  const gameOf = key => games.find(g => g.a.key === key || g.b.key === key) || null;
  const out = { week, full, games, facts, movers: [], impact: new Map(), reg: week < S.poStart };

  let raceWas = null, raceNow = null;
  if (out.reg && games.length) {
    raceWas = playoffRace(S, { through: week - 1 });
    raceNow = playoffRace(S, { through: week });
    const lastWeek = raceNow.left.length === 0;
    const hasOdds = week >= FORECAST_FROM_WEEK, forecast = hasOdds && !lastWeek;
    // The latest week is told with the very numbers in the odds table beside it
    // (today's rosters on both sides of the week). Older weeks are replayed
    // from the scores alone, since nobody recorded who was hurt back then.
    const board = hasOdds ? oddsBoard(S) : null, latest = !!board && board.sinceWeek === week;
    const ob = !hasOdds ? null : latest ? { byKey: new Map(board.rows.map(r => [r.key, r.was])) } : playoffOdds(S, { through: week - 1 });
    const oa = !hasOdds ? null : latest ? board : playoffOdds(S, { through: week });
    // Every team's playoff odds on either side of the week, for the score cards.
    if (hasOdds) raceNow.rows.forEach(r => {
      const was = ob.byKey.get(r.key), is = oa.byKey.get(r.key);
      out.impact.set(r.key, { from: oddsText(was.playoffs, was.clinched || was.eliminated), to: oddsText(is.playoffs, is.clinched || is.eliminated),
        wasIn: was.clinched, wasOut: was.eliminated, isIn: is.clinched, isOut: is.eliminated });
    });

    raceNow.rows.forEach(r => {
      const b = raceWas.byKey.get(r.key), g = gameOf(r.key), n = shortName(r.team.name);
      if (!g) return;
      const record = rec(r.w, r.l, r.t);
      let settled = true;
      if (r.clinchedBye && !b.clinchedBye) add(100, g, GROUPED.bye.head([n]), GROUPED.bye.text([n]), { group: 'bye', name: n });
      else if (r.clinched && !b.clinched) add(92, g, GROUPED.clinch.head([n]), GROUPED.clinch.text([n]), { group: 'clinch', name: n });
      else if (r.eliminated && !b.eliminated) add(84, g, GROUPED.elim.head([n]), GROUPED.elim.text([n]), { group: 'elim', name: n });
      else settled = false;
      if (lastWeek) return;
      if (week >= 3 && r.pos === 1 && b.pos !== 1) add(62, g, n + ' takes over first place', n + ' moved into first place at ' + record + '.');
      if (week >= 4 && !settled && r.inField && !b.inField) add(58, g, n + ' climbs into the playoff field', n + ' moved into the top ' + raceNow.spots + ' at ' + record + '.');
      if (week >= 4 && !settled && !r.inField && b.inField) add(56, g, n + ' falls out of the playoff field', n + ' dropped out of the top ' + raceNow.spots + ' at ' + record + '.');
      if (!forecast) return;
      const was = ob.byKey.get(r.key), is = oa.byKey.get(r.key), d = is.playoffs - was.playoffs;
      const from = oddsText(was.playoffs, was.clinched || was.eliminated), to = oddsText(is.playoffs, is.clinched || is.eliminated);
      if (Math.abs(d) >= 0.05) out.movers.push({ team: r.team, name: n, from, to, delta: d, was: was.playoffs, now: is.playoffs });
      if (!settled && Math.abs(d) >= ODDS_SWING) {
        add(30 + Math.abs(d) * 100, g, poss(n) + ' playoff odds ' + (d > 0 ? 'jump' : 'sink') + ' to ' + to,
          poss(n) + ' playoff odds ' + (d > 0 ? 'rose' : 'fell') + ' from ' + from + ' to ' + to + '.', { odds: true });
      }
    });
    out.movers.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  }

  const aw = full ? weekAwards(S, week) : null;
  const seasonBest = Math.max(0, ...S.games.filter(g => g.counts && g.week < week).flatMap(g => [g.a.pts, g.b.pts]));
  games.forEach(g => {
    const an = shortName(g.a.name), bn = shortName(g.b.name);
    if (g.tie) { add(50, g, an + ' and ' + bn + ' tie', an + ' and ' + bn + ' tied at ' + pts(g.a.pts) + '.'); return; }
    const W = g.winner === g.a.key ? g.a : g.b, Z = W === g.a ? g.b : g.a;
    const wn = shortName(W.name), zn = shortName(Z.name);
    const m = Math.round((W.pts - Z.pts) * 100) / 100;
    const score = pts(W.pts) + '–' + pts(Z.pts);

    if (g.kind === 'playoff') {
      const c = W.fid && L.career(W.fid);
      const titles = c ? c.titleYears.filter(y => y < S.year).length + 1 : 0;
      const count = titles > 1 ? ' That is title number ' + titles + '.' : titles === 1 ? ' It is the franchise’s first.' : '';
      if (g.round === 'F') add(200, g, wn + ' wins the ' + S.year + ' title', wn + ' beat ' + zn + ' ' + score + ' to win the ' + S.year + ' championship.' + count, { note: wn + ' is the ' + S.year + ' champion.' + count });
      else if (g.round === 'SF') add(150, g, wn + ' reaches the final', wn + ' beat ' + zn + ' ' + score + ' to reach the championship game.', { note: wn + ' is going to the championship game.', hg: 'SF', name: wn });
      else add(120, g, wn + ' advances', wn + ' beat ' + zn + ' ' + score + ' in round one and moves on to the semifinals.', { note: wn + ' moves on to the semifinals.', hg: 'R1', name: wn });
    }

    // The score and the margin against the record book.
    const sr = scoreRank(L, W.pts), mr = marginRank(L, m);
    if (sr <= 10) add(sr === 1 ? 99 : 82 - sr, g, wn + ' hangs ' + pts(W.pts) + ' on ' + zn, poss(wn) + ' ' + pts(W.pts) + ' is the ' + nth(sr, 'highest') + ' score in league history.');
    else if (week >= 3 && W.pts > seasonBest) add(57, g, wn + ' posts the season’s high score', poss(wn) + ' ' + pts(W.pts) + ' is the highest score of the season so far.');
    else if (aw && aw.high.me.key === W.key) add(31, g, wn + ' tops the week with ' + pts(W.pts), wn + ' had the high score of the week, ' + pts(W.pts) + '.');
    if (mr <= 10) add(mr === 1 ? 97 : 76 - mr, g, wn + ' routs ' + zn + ' by ' + pts(m), wn + ' beat ' + zn + ' by ' + pts(m) + ', the ' + nth(mr, 'biggest') + ' blowout on record.', { note: 'The ' + nth(mr, 'biggest') + ' blowout on record.' });
    else if (m >= 40) add(46 + m / 10, g, wn + ' routs ' + zn + ' by ' + pts(m), wn + ' beat ' + zn + ' by ' + pts(m) + '.', { note: 'A ' + pts(m) + '-point rout.' });
    else if (m <= CLOSE_MARGIN) add(48 + (CLOSE_MARGIN - m) * 4, g, wn + ' survives ' + zn + ' by ' + pts(m), wn + ' survived ' + zn + ' by ' + pts(m) + '.', { note: 'Decided by ' + pts(m) + '.' });
    // A quiet week still had a biggest win and a closest game.
    else if (aw && aw.blowout && aw.blowout.g === g) add(30.5, g, null, wn + ' had the biggest win of the week, ' + pts(m) + ' over ' + zn + '.', { note: 'The biggest win of the week.' });
    else if (aw && aw.nailbiter && aw.nailbiter.g === g) add(30.2, g, null, 'The closest game of the week: ' + wn + ' over ' + zn + ' by ' + pts(m) + '.', { note: 'The closest game of the week.' });
    if (aw && aw.badBeat && aw.badBeat.g === g) add(47, g, zn + ' loses with the week’s ' + nth(aw.badBeat.rank, 'best') + ' score', zn + ' had the ' + nth(aw.badBeat.rank, 'highest') + ' score of the week and lost.');
    if (aw && aw.luckyWin && aw.luckyWin.g === g) add(43, g, null, wn + ' won with the ' + nth(aw.luckyWin.rank, 'highest') + ' score of ' + aw.games.length * 2 + '.');

    if (g.kind === 'reg' && raceWas) {
      // Streaks, read from the standings on either side of this week.
      const bw = raceWas.byKey.get(W.key), bz = raceWas.byKey.get(Z.key);
      const wb = trailing(bw.form), zb = trailing(bz.form);
      const wa = trailing(raceNow.byKey.get(W.key).form), za = trailing(raceNow.byKey.get(Z.key).form);
      if (zb.res === 'W' && zb.len >= 4) add(60 + zb.len * 2, g, wn + ' ends ' + poss(zn) + ' ' + zb.len + '-game win streak', wn + ' ended ' + poss(zn) + ' ' + zb.len + '-game win streak.', { sc: score });
      if (wb.res === 'L' && wb.len >= 3) add(52 + wb.len * 2, g, wn + ' snaps a ' + wb.len + '-game skid', wn + ' snapped a ' + wb.len + '-game losing streak.', { sc: score });
      if (wa.res === 'W' && wa.len >= 3) add(38 + wa.len * 4, g, wn + ' makes it ' + wa.len + ' straight', wn + ' has won ' + wa.len + ' straight.');
      if (za.res === 'L' && za.len >= 3) add(36 + za.len * 4, g, poss(zn) + ' skid hits ' + za.len, zn + ' has lost ' + za.len + ' in a row.');
      if (week >= 5 && bz.now - bw.now >= UPSET_GAP) {
        add(50 + (bz.now - bw.now) * 3, g, wn + ' upsets ' + zn, wn + ', ' + rec(bw.w, bw.l, bw.t) + ' going in, upset ' + zn + ' (' + rec(bz.w, bz.l, bz.t) + ').', { sc: score });
      }
    }

    // Where this leaves the all-time series.
    if (W.fid && Z.fid && g.counts) {
      const prior = series(L, W.fid, Z.fid).counted.filter(x => before(x, g));
      const pw = prior.filter(x => x.res === 'W').length, pl = prior.filter(x => x.res === 'L').length, pt = prior.length - pw - pl;
      let run = 0;
      for (let i = prior.length - 1; i >= 0 && prior[i].res === prior[prior.length - 1].res; i--) run++;
      const lastRes = prior.length ? prior[prior.length - 1].res : null;
      if (lastRes === 'L' && run >= 3) add(50 + run * 3, g, wn + ' finally beats ' + zn, wn + ' beat ' + zn + ' for the first time in ' + (run + 1) + ' tries.', { sc: score });
      else if (lastRes === 'W' && run >= 2) add(30 + run * 3, g, wn + ' beats ' + zn + ' again', wn + ' has beaten ' + zn + ' ' + (run + 1) + ' straight times.');
      const now = rec(Math.max(pw + 1, pl), Math.min(pw + 1, pl), pt);
      if (prior.length >= 4 && pw === pl) add(34, g, null, wn + ' takes the all-time series lead, ' + now + '.');
      else if (prior.length >= 4 && pw + 1 === pl) add(32, g, null, wn + ' levels the all-time series at ' + now + '.');
      else if (prior.length) add(8, g, null, pw + 1 === pl ? 'The all-time series is level at ' + now + '.' : (pw + 1 > pl ? wn : zn) + ' leads the all-time series ' + now + '.');
      else add(8, g, null, 'First meeting that counts between these two.');
    }
  });

  facts.sort((x, y) => y.w - x.w);
  memo.set(memoKey, out);
  return out;
}

/** What happened in one finished game, for its score card. */
export function resultNote(L, S, g) {
  if (!g.played || g.kind === 'consolation') return '';
  const ctx = weekFacts(L, S, g.week);
  // The card already shows both teams and the score, so some facts have a shorter form.
  // (The card's own "Impact" line carries the playoff odds, so they are left out here.)
  return ctx.facts.filter(f => f.game === g.id && !f.odds).slice(0, 2).map(f => f.note || f.text).join(' ');
}

/** What a finished regular-season game did to both teams' playoff odds. */
export function impactNote(L, S, g) {
  if (!g.played || g.kind !== 'reg') return '';
  const ctx = weekFacts(L, S, g.week);
  const line = side => {
    const x = ctx.impact.get(side.key), n = shortName(side.name);
    if (!x) return '';
    if (x.wasIn) return n + ' was already in.';
    if (x.wasOut) return n + ' was already out.';
    if (x.isIn) return n + ' is in (was ' + x.from + ').';
    if (x.isOut) return n + ' is out (was ' + x.from + ').';
    return x.from === x.to ? n + ' stayed at ' + x.to + '.' : n + ' went from ' + x.from + ' to ' + x.to + '.';
  };
  const W = g.tie || g.winner === g.a.key ? g.a : g.b, Z = W === g.a ? g.b : g.a;
  const xw = ctx.impact.get(W.key), xz = ctx.impact.get(Z.key);
  if (xw && xz && xw.wasOut && xz.wasOut) return 'Playoff odds: both teams were already out.';
  if (xw && xz && xw.wasIn && xz.wasIn) return 'Playoff odds: both teams were already in.';
  const text = [line(W), line(Z)].filter(Boolean).join(' ');
  return text ? 'Playoff odds: ' + text : '';
}

/** The story of one finished week: { headline, lead[], movers[], next }. */
export function weekStory(L, S, week) {
  const ctx = weekFacts(L, S, week);
  if (!ctx.full || !ctx.games.length) return null;

  // Several teams clinching (or going out) in the same week read as one item.
  const items = [], groups = new Map();
  ctx.facts.forEach(f => {
    if (!f.group) { items.push(f); return; }
    if (!groups.has(f.group)) groups.set(f.group, []);
    groups.get(f.group).push(f);
  });
  groups.forEach((fs, kind) => {
    const names = fs.map(f => f.name);
    items.push(fs.length === 1 ? fs[0] : { w: fs[0].w, game: null, head: GROUPED[kind].head(names), text: GROUPED[kind].text(names) });
  });
  items.sort((x, y) => y.w - x.w);

  const heads = [];
  items.forEach(f => { if (f.head && heads.length < 2 && !heads.some(h => h.game && h.game === f.game)) heads.push(f); });
  let headline = heads.map(h => h.head).join('; ');
  if (heads.length > 1 && heads[0].hg && heads[0].hg === heads[1].hg) headline = listOf(heads.map(h => h.name)) + (heads[0].hg === 'SF' ? ' reach the final' : ' advance');
  else if (headline.length > 64 && heads.length > 1) headline = heads[0].head;

  // The lead: the heaviest item about each game (so it covers the week, not
  // one result), skipping anything so minor it only belongs on the game's card.
  const lead = [], told = new Set();
  items.forEach(f => {
    if (lead.length >= 5 || f.w < 30 || (f.game && told.has(f.game))) return;
    if (f.game) told.add(f.game);
    lead.push(f.sc ? f.text.replace(/\.$/, ', ' + f.sc + '.') : f.text); // with the score, where the sentence can take one
  });
  if (!lead.length && items[0]) lead.push(items[0].text);

  return { week, headline: headline || 'Week ' + week + ' is final', lead, movers: ctx.movers.slice(0, 5), next: nextUp(S, week) };
}

const branch = (r, kind) => (r && r.ifWin && r.ifLose ? Math.abs(r.ifWin[kind] - r.ifLose[kind]) : 0);

/** What a team has riding on its next game: the playoffs, a bye, or nothing. */
const stakeKind = r => (branch(r, 'playoffs') >= 0.1 ? 'playoffs' : branch(r, 'bye') >= 0.1 ? 'bye' : null);

/** One team's side of a game still to be decided. Always says something:
 *  a fact where one exists ("a loss eliminates"), otherwise its odds either way. */
function stakeLine(odds, r, g) {
  const sg = r.games.find(x => x.id === g.id), n = shortName(r.team.name);
  if (r.eliminated) return n + ' is out of the playoff race.';
  if (r.clinchedBye) return n + ' has clinched a first-round bye.';
  if (!sg || !sg.ifWin) return '';
  // "Certain" claims only exist for the coming week, where every combination was checked.
  const next = g.week === odds.nextWeek, sureW = next ? r.sureIfWin : null, sureL = next ? r.sureIfLose : null;
  const pw = sg.ifWin.playoffs, pl = sg.ifLose.playoffs, bw = sg.ifWin.bye, bl = sg.ifLose.bye;
  const bye = () => (sureW && sureW.bye ? 'A win clinches a bye' : 'A bye is ' + oddsText(bw) + ' with a win') + (sureL && sureL.noBye ? '; a loss rules one out.' : ', ' + oddsText(bl) + ' with a loss.');
  if (r.clinched) return r.noBye ? n + ' is in the playoffs and can’t get a bye.' : n + ' is in the playoffs. ' + bye();
  if (sureW && sureW.clinch && sureL && sureL.out) return 'Win and ' + n + ' is in. Lose and it is out.';
  if (sureL && sureL.out) return 'A loss eliminates ' + n + (pw >= 0.995 ? '; a win all but puts it in.' : '. A win keeps it alive at ' + oddsText(pw) + '.');
  if (sureW && sureW.clinch) return 'A win clinches a playoff spot for ' + n + (pl <= 0.005 ? '; a loss all but ends its season.' : '. A loss leaves it at ' + oddsText(pl) + '.');
  if (pw <= 0.005 && pl <= 0.005) return n + ' is all but out: under 1% either way.';
  if (pl >= 0.995 || (Math.abs(pw - pl) < 0.05 && Math.abs(bw - bl) >= 0.1)) return n + ' is ' + (pl >= 0.995 ? 'all but in' : oddsText((pw + pl) / 2) + ' to make the playoffs either way') + '. ' + bye();
  return n + ' is ' + oddsText(pw) + ' to make the playoffs with a win, ' + oddsText(pl) + ' with a loss.';
}

const ROUND_STAKES = { R1: 'The winner goes to the semifinals. The loser’s season is over.', SF: 'The winner plays for the championship. The loser’s season is over.' };

/** What a game still to be decided means: for the playoff race, or in the bracket. */
export function stakesNote(S, g) {
  if (g.played) return '';
  if (g.kind === 'playoff') return g.round === 'F' ? 'For the ' + S.year + ' championship.' : ROUND_STAKES[g.round] || '';
  if (S.regDone || g.kind !== 'reg') return '';
  if (S.lastPlayedWeek < FORECAST_FROM_WEEK) return 'Too early to call: playoff odds open once Week ' + FORECAST_FROM_WEEK + ' is in the books.';
  const odds = playoffOdds(S);
  const ra = odds.byKey.get(g.a.key), rb = odds.byKey.get(g.b.key);
  if (ra.eliminated && rb.eliminated) return 'Both teams are out of the playoff race.';
  if (ra.clinchedBye && rb.clinchedBye) return 'Both teams have clinched a first-round bye.';
  return [stakeLine(odds, ra, g), stakeLine(odds, rb, g)].filter(Boolean).join(' ');
}

/** Before kickoff: says so when Yahoo's win chance is reading an unfinished lineup
 *  (a starting spot empty, or filled by a player on a bye or ruled out), which is
 *  when the forecast leaves Yahoo's number out and goes by the rosters alone. */
export function lineupNote(S, g) {
  if (g.played || g.underway || S.regDone || g.kind !== 'reg' || g.a.prob == null || g.b.prob == null) return '';
  if (S.lastPlayedWeek < FORECAST_FROM_WEEK) return '';
  const odds = playoffOdds(S);
  const rows = [odds.byKey.get(g.a.key), odds.byKey.get(g.b.key)];
  const mine = rows[0] && rows[0].games.find(x => x.id === g.id);
  if (!mine || mine.yahoo || g.week !== odds.nextWeek) return '';
  const unset = rows.filter(r => r && r.roster && r.roster.set === false).map(r => shortName(r.team.name));
  if (!unset.length) return '';
  return unset.join(' and ') + (unset.length > 1 ? ' have' : ' has') + ' not finished setting a Week ' + g.week + ' lineup, so Yahoo’s win chance above will move. Until then our odds go by the rosters alone.';
}

/** After a finished week: the game next week with the most riding on it. */
function nextUp(S, week) {
  if (S.regDone || week !== S.lastPlayedWeek || week < FORECAST_FROM_WEEK) return null;
  const odds = playoffOdds(S);
  if (odds.nextWeek == null) return null;
  const weigh = g => ['playoffs', 'bye'].map(kind => branch(odds.byKey.get(g.a.key), kind) + branch(odds.byKey.get(g.b.key), kind));
  const best = S.games.filter(g => g.kind === 'reg' && !g.played && g.week === odds.nextWeek)
    .map(g => { const [p, b] = weigh(g); return { g, v: p + b / 2 }; }).sort((x, y) => y.v - x.v)[0];
  if (!best || best.v < 0.2) return null;
  const lines = stakesNote(S, best.g);
  return lines ? { week: odds.nextWeek, game: best.g, text: 'Week ' + odds.nextWeek + ', ' + shortName(best.g.a.name) + ' vs. ' + shortName(best.g.b.name) + ', has the most riding on it. ' + lines } : null;
}

/** Notes for a franchise page. */
export function franchiseNotes(L, fid) {
  const c = L.career(fid);
  const out = [];
  if (!c) return out;
  const rows = L.franchises.filter(o => o.fid !== fid).map(o => ({ o, s: series(L, fid, o.fid) })).filter(x => x.s.g >= 5);
  const pct = s => (s.w + s.t / 2) / s.g;
  if (rows.length) {
    const best = [...rows].sort((a, b) => pct(b.s) - pct(a.s) || b.s.g - a.s.g)[0];
    const worst = [...rows].sort((a, b) => pct(a.s) - pct(b.s) || b.s.g - a.s.g)[0];
    if (pct(best.s) > 0.5) out.push({ label: 'Owns', text: shortName(best.o.teamName) + ', ' + rec(best.s.w, best.s.l, best.s.t) + ' all-time.', href: '#/versus/' + fid + '/' + best.o.fid });
    if (pct(worst.s) < 0.5) out.push({ label: 'Nemesis', text: shortName(worst.o.teamName) + ', ' + rec(worst.s.w, worst.s.l, worst.s.t) + ' all-time.', href: '#/versus/' + fid + '/' + worst.o.fid });
  }
  const done = c.seasons.filter(r => r.team.reg.g > 0 && (r.complete || r.team.result));
  if (done.length) {
    const score = r => (r.team.champion ? 100 : 0) + r.team.reg.w + r.team.reg.t / 2 + r.team.reg.pf / 10000;
    const best = [...done].sort((a, b) => score(b) - score(a))[0];
    const worst = [...done].sort((a, b) => (a.team.reg.w + a.team.reg.t / 2) - (b.team.reg.w + b.team.reg.t / 2) || a.team.reg.pf - b.team.reg.pf)[0];
    out.push({ label: 'Best season', text: best.year + ': ' + rec(best.team.reg.w, best.team.reg.l, best.team.reg.t) + (best.team.champion ? ', champion.' : best.team.madePlayoffs ? ', made the playoffs.' : '.'), href: '#/season/' + best.year });
    if (worst !== best) out.push({ label: 'Worst season', text: worst.year + ': ' + rec(worst.team.reg.w, worst.team.reg.l, worst.team.reg.t) + '.', href: '#/season/' + worst.year });
  }
  if (c.high) out.push({ label: 'Best game', text: pts(c.high.pts) + ' in Week ' + c.high.week + ', ' + c.high.year + ' (' + ordinal(scoreRank(L, c.high.pts)) + ' all-time).', href: '#/season/' + c.high.year });
  if (Math.abs(c.luck) >= 2) out.push({ label: 'Schedule luck', text: (c.luck > 0 ? 'Has ' + c.luck.toFixed(1) + ' more wins than its scoring earned.' : 'Has ' + Math.abs(c.luck).toFixed(1) + ' fewer wins than its scoring earned.'), href: '#/records/luck' });
  const closeG = c.close.w + c.close.l;
  if (closeG >= 8) out.push({ label: 'Close games', text: rec(c.close.w, c.close.l) + ' in games decided by ' + CLOSE_MARGIN + ' or fewer.', href: '#/records/close' });
  return out;
}

/** Notes for a head-to-head page (from A's side of `series`). */
export function versusNotes(L, s) {
  const an = nameOf(L, s.a), bn = nameOf(L, s.b);
  const out = [];
  if (!s.g) return ['These two have never played a game that counts.'];
  if (s.streak && s.streak.len >= 2 && s.streak.res !== 'T') out.push((s.streak.res === 'W' ? an : bn) + ' has won the last ' + s.streak.len + ' meetings.');
  if (s.last) out.push('Last meeting: Week ' + s.last.week + ', ' + s.last.year + '. ' + (s.last.res === 'T' ? 'A tie' : (s.last.res === 'W' ? an : bn) + ' won') + ', ' + pts(Math.max(s.last.me.pts, s.last.opp.pts)) + '–' + pts(Math.min(s.last.me.pts, s.last.opp.pts)) + '.');
  if (s.poW + s.poL) out.push('In the playoffs: ' + (s.poW === s.poL ? 'split ' + s.poW + '–' + s.poL : (s.poW > s.poL ? an : bn) + ' leads ' + Math.max(s.poW, s.poL) + '–' + Math.min(s.poW, s.poL)) + '.');
  else out.push('They have never met in the playoffs.');
  if (s.biggest.a) out.push(an + '’s biggest win: by ' + pts(s.biggest.a.margin) + ' in Week ' + s.biggest.a.week + ', ' + s.biggest.a.year + '.');
  if (s.biggest.b) out.push(bn + '’s biggest win: by ' + pts(s.biggest.b.margin) + ' in Week ' + s.biggest.b.week + ', ' + s.biggest.b.year + '.');
  const close = s.counted.filter(m => m.res !== 'T' && m.margin <= CLOSE_MARGIN).length;
  if (close >= 2) out.push(close + ' of their ' + s.g + ' games were decided by ' + CLOSE_MARGIN + ' points or fewer.');
  return out;
}

export { pts as fmtPts, rec as fmtRec, plural };
