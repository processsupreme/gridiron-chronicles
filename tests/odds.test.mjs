// The forecast and the weekly recap, checked against every finished season.
// Run:  node tests/odds.test.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { buildLeague, playoffRace } from '../js/league.js';
import { playoffOdds, oddsBoard, oddsText, MODEL } from '../js/odds.js';
import { weekStory, resultNote, stakesNote, lineupNote } from '../js/insights.js';
import { rosterOutlook, availability, bestLineup, lineupSet } from '../js/rosters.js';

const require = createRequire(import.meta.url);
const { makeFixture } = require('../tools/make-fixture.js');
const data = JSON.parse(fs.readFileSync(new URL('../data/league_data.json', import.meta.url)));
const archive = data.seasons.filter(s => s.season <= 2025);

let failed = 0, passed = 0;
const ok = (label, cond, detail = '') => { if (cond) passed++; else { failed++; console.log('FAIL ' + label + ' ' + detail); } };

const L = buildLeague(archive);
const finished = L.seasons.filter(S => S.complete);

// ── 1. With no games left, the "odds" are the field the league actually seeded ──
finished.forEach(S => {
  const o = playoffOdds(S, { through: S.poStart - 1 });
  ok(S.year + ' final standings reproduce the playoff field', o.rows.every(r => r.playoffs === (r.team.madePlayoffs ? 1 : 0)));
  ok(S.year + ' final standings reproduce the byes', o.rows.every(r => r.bye === (r.team.bye ? 1 : 0)));
});

// ── 2. "Clinched" and "eliminated" have never been wrong, in any week of any season ──
finished.forEach(S => {
  for (let wk = 0; wk < S.poStart - 1; wk++) {
    const race = playoffRace(S, { through: wk });
    race.rows.forEach(r => {
      const tag = S.year + ' wk' + wk + ' ' + r.team.name + ': ';
      ok(tag + 'clinched means in', !r.clinched || r.team.madePlayoffs);
      ok(tag + 'eliminated means out', !r.eliminated || !r.team.madePlayoffs);
      ok(tag + 'clinched bye means bye', !r.clinchedBye || r.team.bye);
      ok(tag + 'no bye means no bye', !r.noBye || !r.team.bye);
    });
  }
});

// ── 2b. "A loss eliminates them" / "a win clinches" have never been wrong either ──
finished.forEach(S => {
  for (let wk = S.poStart - 4; wk < S.poStart - 1; wk++) {
    const race = playoffRace(S, { through: wk });
    race.rows.forEach(r => {
      const g = S.games.find(x => x.kind === 'reg' && x.week === wk + 1 && (x.a.key === r.key || x.b.key === r.key));
      if (!g || !r.sureIfWin || g.tie) return;
      const sure = g.winner === r.key ? r.sureIfWin : r.sureIfLose, tag = S.year + ' wk' + (wk + 1) + ' ' + r.team.name + ': ';
      ok(tag + 'a result that clinches really clinched', !sure.clinch || r.team.madePlayoffs);
      ok(tag + 'a result that eliminates really eliminated', !sure.out || !r.team.madePlayoffs);
      ok(tag + 'a result that clinches a bye really did', !sure.bye || r.team.bye);
    });
  }
});

// ── 3. Replay every week of every season: is the forecast honest? ──
{
  let n = 0, brier = 0, naive = 0, byeBrier = 0, byeNaive = 0;
  const buckets = Array.from({ length: 5 }, () => ({ n: 0, said: 0, hit: 0 }));
  finished.forEach(S => {
    for (let wk = 1; wk <= S.poStart - 2; wk++) {
      const o = playoffOdds(S, { through: wk });
      const sumIn = o.rows.reduce((a, r) => a + r.playoffs, 0), sumBye = o.rows.reduce((a, r) => a + r.bye, 0);
      ok(S.year + ' wk' + wk + ' playoff odds add up to the number of spots', Math.abs(sumIn - o.spots) < 0.05, 'sum ' + sumIn);
      ok(S.year + ' wk' + wk + ' bye odds add up to the number of byes', Math.abs(sumBye - o.byes) < 0.05, 'sum ' + sumBye);
      ok(S.year + ' wk' + wk + ' a win never hurts', o.rows.every(r => !r.ifWin || !r.ifLose || r.ifWin.playoffs >= r.ifLose.playoffs - 0.03));
      // Winning and losing the next game, weighted by how likely each is, must give back the headline number.
      ok(S.year + ' wk' + wk + ' the two branches add back up', o.rows.every(r => !r.ifWin || r.clinched || r.eliminated || Math.abs(r.winNext * r.ifWin.playoffs + (1 - r.winNext) * r.ifLose.playoffs - r.playoffs) < 0.03),
        o.rows.filter(r => r.ifWin).map(r => (r.winNext * r.ifWin.playoffs + (1 - r.winNext) * r.ifLose.playoffs - r.playoffs).toFixed(3)).join(' '));
      o.rows.forEach(r => {
        const y = r.team.madePlayoffs ? 1 : 0, yb = r.team.bye ? 1 : 0;
        n++; brier += (r.playoffs - y) ** 2; byeBrier += (r.bye - yb) ** 2;
        naive += ((r.pos <= o.spots ? 1 : 0) - y) ** 2; byeNaive += ((r.pos <= o.byes ? 1 : 0) - yb) ** 2;
        const b = buckets[Math.min(4, Math.floor(r.playoffs * 5))];
        b.n++; b.said += r.playoffs; b.hit += y;
      });
    }
  });
  brier /= n; naive /= n; byeBrier /= n; byeNaive /= n;
  // Brier score: 0 is perfect, 0.25 is a coin flip on a 50/50 question.
  ok('playoff forecast beats "today\'s standings hold"', brier < naive - 0.05, brier.toFixed(4) + ' vs ' + naive.toFixed(4));
  ok('playoff forecast beats a coin flip', brier < 0.19, brier.toFixed(4));
  ok('bye forecast beats "today\'s top two hold"', byeBrier < byeNaive - 0.03, byeBrier.toFixed(4) + ' vs ' + byeNaive.toFixed(4));
  buckets.forEach((b, i) => ok('calibration ' + i * 20 + '–' + (i * 20 + 20) + '%', b.n > 50 && Math.abs(b.said / b.n - b.hit / b.n) < 0.1,
    'said ' + (b.said / b.n).toFixed(3) + ' happened ' + (b.hit / b.n).toFixed(3)));
  console.log('   backtest: ' + n + ' team-weeks, Brier ' + brier.toFixed(4) + ' (standings-hold ' + naive.toFixed(4) + '), bye ' + byeBrier.toFixed(4) + ' (' + byeNaive.toFixed(4) + ')');
  console.log('   said → happened: ' + buckets.map(b => Math.round(b.said / b.n * 100) + '% → ' + Math.round(b.hit / b.n * 100) + '%').join(', '));
}

// ── 3b. The simulation agrees with counting every remaining combination outright ──
// With every game a coin flip, a team's odds must land between "in no matter
// how ties break" and "in if every tie breaks its way", counted exactly here
// by a separate piece of code that shares nothing with the simulation.
finished.forEach(S => {
  const through = S.poStart - 3; // two weeks, twelve games, 4,096 combinations
  const race = playoffRace(S, { through });
  const o = playoffOdds(S, { through, model: { ...MODEL, trustPower: 99 } });
  const keys = race.rows.map(r => r.key), base = race.rows.map(r => r.now), G = race.left.length;
  const outright = keys.map(() => 0), withTies = keys.map(() => 0);
  for (let mask = 0; mask < 2 ** G; mask++) {
    const w = [...base];
    race.left.forEach((g, k) => { w[keys.indexOf((mask >> k) & 1 ? g.a.key : g.b.key)]++; });
    w.forEach((mine, i) => {
      const ahead = w.filter(x => x > mine).length, level = w.filter(x => x === mine).length - 1;
      if (ahead + level < o.spots) outright[i]++;
      if (ahead < o.spots) withTies[i]++;
    });
  }
  ok(S.year + ' two weeks out: twelve games left', G === 12, 'G ' + G);
  keys.forEach((k, i) => {
    const p = o.byKey.get(k).playoffs, lo = outright[i] / 2 ** G, hi = withTies[i] / 2 ** G;
    ok(S.year + ' ' + race.rows[i].team.name + ': simulated odds sit inside the exact count', p >= lo - 0.025 && p <= hi + 0.025, p.toFixed(3) + ' not in [' + lo.toFixed(3) + ', ' + hi.toFixed(3) + ']');
  });
  o.rows.forEach(r => {
    const total = r.finishes.reduce((a, f) => a + f.p, 0), blended = r.finishes.reduce((a, f) => a + f.p * f.playoffs, 0);
    ok(S.year + ' ' + r.team.name + ': finishes cover every outcome', Math.abs(total - 1) < 1e-9 && r.games.length === r.left);
    ok(S.year + ' ' + r.team.name + ': finishes add back up to the headline number', r.clinched || r.eliminated || Math.abs(blended - r.playoffs) < 1e-9, blended + ' vs ' + r.playoffs);
  });
});

// ── 4. Same standings, same odds ──
{
  const a = playoffOdds(buildLeague(archive).season(2025), { through: 9 }), b = playoffOdds(buildLeague(archive).season(2025), { through: 9 });
  ok('deterministic', JSON.stringify(a.rows.map(r => [r.key, r.playoffs, r.bye])) === JSON.stringify(b.rows.map(r => [r.key, r.playoffs, r.bye])));
  ok('oddsText never rounds to a certainty', oddsText(0.9999) === '>99%' && oddsText(0.0001) === '<1%' && oddsText(1, true) === '100%' && oddsText(0.426) === '43%');
}

// ── 5. A live season: Yahoo's win probability drives this week's games ──
{
  const fx = makeFixture({ week: 12, phase: 'mid', source: { seasons: archive } });
  const live = fx.season.matchups.filter(m => m.week === 12);
  live[0].team1.win_prob = 0.97; live[0].team2.win_prob = 0.03;
  const S = buildLeague([...archive, fx.season]).season(2026);
  const board = oddsBoard(S);
  const g = S.games.find(x => x.week === 12 && x.a.key === live[0].team1.team_key);
  const underway = g.status === 'midevent' && (g.a.pts > 0 || g.b.pts > 0);
  const r = board.byKey.get(g.a.key);
  ok('live: board covers all 12 teams', board.rows.length === 12 && board.nextWeek === 12);
  ok('live: a game in progress uses Yahoo\'s number', !underway || Math.abs(r.winNext - 0.97) < 0.02, 'winNext ' + r.winNext);
  ok('live: movement is measured from before this week', board.sinceWeek === (underway ? 12 : 11) && board.rows.every(x => x.was));
  ok('live: every game still to be decided says what is riding on it', S.games.filter(x => x.kind === 'reg' && !x.played).every(x => { const t = stakesNote(S, x); return t.length > 20 && /[.]$/.test(t) && !/undefined|NaN|null/.test(t); }));
  ok('live: both outcomes of every tracked game have odds, however lopsided', board.rows.every(x => x.games.every(q => q.ifWin && q.ifLose && q.ifWin.playoffs >= q.ifLose.playoffs - 0.03)));
  // Yahoo's "100%" is rounded, so a live game is never a result, a clinch or an elimination.
  {
    const fx2 = makeFixture({ week: 12, phase: 'mid', source: { seasons: archive } });
    fx2.season.matchups.filter(x => x.week === 12).forEach(m => { m.team1.win_prob = 1; m.team2.win_prob = 0; });
    const S2 = buildLeague([...archive, fx2.season]).season(2026), before = buildLeague([...archive, makeFixture({ week: 12, phase: 'pre', source: { seasons: archive } }).season]).season(2026);
    const race = playoffRace(S2), was = playoffRace(before);
    ok('live: every game still counts as unplayed', race.left.length === 18 && race.rows.every(r => r.w + r.l + r.t === 11 && r.team.reg.g === 11));
    ok('live: a lead never clinches or eliminates anyone', race.rows.every(r => { const o = was.byKey.get(r.key); return r.clinched === o.clinched && r.eliminated === o.eliminated && r.clinchedBye === o.clinchedBye; }));
    ok('live: points on the board are in the tiebreak total', race.rows.every(r => { const g = S2.games.find(x => x.week === 12 && (x.a.key === r.key || x.b.key === r.key)); const me = g.a.key === r.key ? g.a : g.b; return Math.abs(r.pfNow - r.pf - me.pts) < 1e-9; }));
    ok('live: no team is shown as certain to win a game in progress', playoffOdds(S2).rows.every(r => r.games.every(g => g.p > 0 && g.p < 1)));
  }
  const done = buildLeague([...archive, makeFixture({ week: 16, phase: 'mid', source: { seasons: archive } }).season]).season(2026);
  ok('playoffs: bracket games say what the round means, nothing else does', done.games.every(x => { const t = stakesNote(done, x); return !x.played && x.kind === 'playoff' ? /championship|semifinals/.test(t) : t === ''; }));
  const early = buildLeague([...archive, makeFixture({ week: 2, phase: 'pre', source: { seasons: archive } }).season]).season(2026);
  ok('early season: says the odds are not open yet', early.games.filter(x => x.week === 2).every(x => /Too early/.test(stakesNote(early, x))));
}

// ── 5b. Rosters: the forecast rates the lineup a team can actually field ──
{
  const slots = [{ pos: 'QB', count: 1 }, { pos: 'RB', count: 2 }, { pos: 'WR', count: 2 }, { pos: 'TE', count: 1 }, { pos: 'W/R/T', count: 1 }, { pos: 'K', count: 1 }, { pos: 'DEF', count: 1 }];
  const pl = (name, pos, avg, extra = {}) => ({ key: name, name, pos, elig: [pos], nfl: 'KC', bye: null, status: '', note: '', slot: pos, pts: Array(11).fill(avg), ...extra });
  const squad = tag => [pl(tag + ' QB', 'QB', 20), pl(tag + ' RB1', 'RB', 15), pl(tag + ' RB2', 'RB', 12), pl(tag + ' RB3', 'RB', 9), pl(tag + ' WR1', 'WR', 14), pl(tag + ' WR2', 'WR', 11),
    pl(tag + ' WR3', 'WR', 6), pl(tag + ' TE', 'TE', 8), pl(tag + ' K', 'K', 8), pl(tag + ' DEF', 'DEF', 7)];

  ok('availability: healthy plays, bye and IR do not', availability(pl('a', 'RB', 10), 13, 12) === 1 && availability(pl('a', 'RB', 10, { bye: 13 }), 13, 12) === 0 && availability(pl('a', 'RB', 10, { status: 'IR' }), 14, 12) === 0);
  ok('availability: out now is not out forever, unless the note says so', availability(pl('a', 'RB', 10, { status: 'O' }), 12, 12) === 0 && availability(pl('a', 'RB', 10, { status: 'O' }), 14, 12) > 0.3 && availability(pl('a', 'RB', 10, { status: 'O', note: 'Knee - ACL' }), 14, 12) === 0);
  ok('availability: questionable mostly plays', availability(pl('a', 'RB', 10, { status: 'Q' }), 12, 12) > 0.6 && availability(pl('a', 'RB', 10, { status: 'Q' }), 12, 12) < 1);
  const best = bestLineup(squad('x'), slots, p => p.pts[0]);
  ok('lineup: fills every slot once, flex takes the best leftover back or receiver', best.picks.length === 9 && best.total === 20 + 15 + 12 + 14 + 11 + 8 + 9 + 8 + 7 && best.picks.find(x => x.slot === 'W/R/T').player.name === 'x RB3');

  const fx = makeFixture({ week: 12, phase: 'pre', source: { seasons: archive } });
  // Put a team on the playoff bubble first, so its injuries have something to change.
  const bubble = playoffOdds(buildLeague([...archive, fx.season]).season(2026)).rows.filter(r => r.playoffs > 0.25 && r.playoffs < 0.75)[0].key;
  const keys = [bubble, ...fx.season.standings.map(t => t.team_key).filter(k => k !== bubble)];
  const teams = keys.map(k => ({ team_key: k, players: squad(k) }));
  // One team loses its quarterback and both starting backs.
  teams[0].players.forEach(p => { if (/QB|RB1|RB2/.test(p.name)) p.status = 'O'; });
  const withR = { ...fx.season, rosters: { season: fx.season.season, league_key: fx.season.league_key, week: 12, start_week: 1, slots, teams } };
  const S = buildLeague([...archive, withR]).season(2026), plain = buildLeague([...archive, fx.season]).season(2026);
  const out = rosterOutlook(S), hurtTeam = out.byKey.get(keys[0]), fine = out.byKey.get(keys[1]);
  ok('outlook: nothing without rosters', rosterOutlook(plain) === null);
  ok('outlook: covers every remaining week for every team', out.weeks.join() === '12,13,14' && out.byKey.size === 12);
  ok('outlook: edges balance out across the league', out.weeks.every(w => Math.abs([...out.byKey.values()].reduce((a, o) => a + o.weeks.get(w).edge, 0)) < 1e-9));
  ok('outlook: injuries cost the depleted team and nobody else', hurtTeam.cost > 20 && fine.cost === 0 && hurtTeam.edge < -15 && fine.edge > 0, hurtTeam.cost + ' / ' + hurtTeam.edge);
  ok('outlook: lists who is hurt, starters first', hurtTeam.hurt.length === 3 && hurtTeam.hurt.every(h => h.starter && h.status === 'O') && fine.hurt.length === 0);
  ok('outlook: an out player is worth more a week later than this week', hurtTeam.weeks.get(13).lineup > hurtTeam.weeks.get(12).lineup);
  const a = playoffOdds(S).byKey.get(keys[0]), b = playoffOdds(plain).byKey.get(keys[0]);
  ok('forecast: the depleted team is less likely to win its games', a.games.every((g, i) => g.p < b.games[i].p - 0.03), a.games.map(g => g.p.toFixed(2)) + ' vs ' + b.games.map(g => g.p.toFixed(2)));
  ok('forecast: and less likely to make the playoffs', a.playoffs < b.playoffs && a.roster === hurtTeam && b.roster === null, a.playoffs + ' vs ' + b.playoffs);
  ok('forecast: past weeks are replayed without today\'s rosters', playoffOdds(S, { through: 9 }).rows.every(r => r.roster === null));
}

// ── 5c. A week closed on Monday night, before Yahoo rolls the league over ──
// The feed marks the week's games final once every NFL game has ended, while
// Yahoo still calls it the current week. That must read exactly like Tuesday
// morning, when Yahoo has moved on to the next week and nothing else changed.
{
  const slots = [{ pos: 'QB', count: 1 }, { pos: 'RB', count: 2 }];
  const pl = (name, pos, avg, status = '') => ({ key: name, name, pos, elig: [pos], nfl: 'KC', bye: null, status, note: '', slot: pos, pts: Array(12).fill(avg) });
  const rolled = makeFixture({ week: 13, phase: 'pre', source: { seasons: archive } }).season;
  const teams = rolled.standings.map((t, i) => ({ team_key: t.team_key, players: [pl(i + ' QB', 'QB', 18 + i, i === 3 ? 'O' : ''), pl(i + ' QB2', 'QB', 9), pl(i + ' RB1', 'RB', 14), pl(i + ' RB2', 'RB', 10 + i, i === 5 ? 'Q' : '')] }));
  // The roster feed names Yahoo's current week: still 12 on Monday night, 13 on Tuesday.
  const rosters = week => ({ season: rolled.season, league_key: rolled.league_key, week, through: 12, start_week: 1, slots, teams });
  const build = (season, week) => buildLeague([...archive, { ...season, rosters: rosters(week) }]).season(2026);
  const tue = build(rolled, 13), mon = build({ ...rolled, current_week: 12 }, 12);
  ok('closed week: fixture has Yahoo odds for next week and none in progress', rolled.matchups.filter(m => m.week === 13).every(m => m.status === 'preevent' && m.team1.win_prob != null) && rolled.matchups.filter(m => m.week === 12).every(m => m.status === 'postevent'));
  ok('closed week: counts as played, nothing live', mon.lastPlayedWeek === 12 && !mon.liveNow && !mon.weekUnderway && mon.currentWeek === 12);
  const a = oddsBoard(mon), b = oddsBoard(tue);
  const same = (x, y) => x.playoffs === y.playoffs && x.bye === y.bye && x.clinched === y.clinched && x.eliminated === y.eliminated && JSON.stringify(x.games.map(g => [g.week, g.opp.key, g.p])) === JSON.stringify(y.games.map(g => [g.week, g.opp.key, g.p]));
  ok('closed week: the odds are the ones Tuesday morning will show', a.rows.length === 12 && a.rows.every(r => same(r, b.byKey.get(r.key)) && same(r.was, b.rows.find(x => x.key === r.key).was)), a.rows.map(r => r.playoffs.toFixed(3) + '/' + b.byKey.get(r.key).playoffs.toFixed(3)).join(' '));
  ok('closed week: arrows measure from the week just finished', a.sinceWeek === 12 && b.sinceWeek === 12 && a.nextWeek === 13 && a.rosterWeek === 13);
  ok('closed week: next week uses Yahoo\'s number as well as ours', a.rows.some(r => { const o = playoffOdds(mon, { market: false }).byKey.get(r.key); return Math.abs(o.games[0].p - r.games[0].p) > 0.005; }));
  const hurt = a.rows.find(r => r.key === teams[3].team_key).roster;
  const sunday = buildLeague([...archive, { ...makeFixture({ week: 12, phase: 'mid', source: { seasons: archive } }).season, rosters: rosters(12) }]).season(2026);
  ok('closed week: while the week is still being played, an "out" tag is about this week', rosterOutlook(sunday).byKey.get(teams[3].team_key).hurt[0].chance > 0.3);
  ok('closed week: an "out" tag is read as being about next week', hurt.hurt.length === 1 && hurt.hurt[0].chance === 0 && hurt.cost > 0, JSON.stringify(hurt.hurt));
  // The recap of the week just finished quotes the same before-and-after numbers as the odds table.
  const st = weekStory(buildLeague([...archive, { ...rolled, current_week: 12, rosters: rosters(12) }]), mon, 12);
  const movers = st.movers || [];
  ok('closed week: the recap\'s before-and-after odds are the odds table\'s', movers.length > 0 && movers.every(m => { const r = a.rows.find(x => x.key === m.team.key); return !!r && m.from === oddsText(r.was.playoffs, r.was.clinched || r.was.eliminated) && m.to === oddsText(r.playoffs, r.clinched || r.eliminated); }), JSON.stringify(movers.map(m => [m.team && m.team.name, m.from, m.to])));

  // Yahoo's pregame win chance reads the lineup as it stands. With a starting
  // spot empty (or a starter on a bye, or ruled out) it is rating a lineup
  // nobody will field, so the forecast leaves it out until both are set.
  const full = [pl('q', 'QB', 18), pl('r1', 'RB', 14), pl('r2', 'RB', 10)];
  ok('lineups: every spot filled is set', lineupSet(full, slots, 13, 13));
  ok('lineups: an empty starting spot is not', !lineupSet([full[0], full[1], { ...full[2], slot: 'BN' }], slots, 13, 13));
  ok('lineups: a starter on a bye is not', !lineupSet([full[0], full[1], { ...full[2], bye: 13 }], slots, 13, 13) && lineupSet([full[0], full[1], { ...full[2], bye: 12 }], slots, 13, 13));
  ok('lineups: a starter ruled out or on IR is not, a questionable one is', !lineupSet([{ ...full[0], status: 'O' }, full[1], full[2]], slots, 13, 13) && !lineupSet([{ ...full[0], status: 'IR' }, full[1], full[2]], slots, 13, 13) && lineupSet([{ ...full[0], status: 'Q' }, full[1], full[2]], slots, 13, 13));
  ok('lineups: a benched player covers nothing', !lineupSet([full[0], full[1], { ...full[2], slot: 'BN' }, { ...pl('r3', 'RB', 9), slot: 'BN' }], slots, 13, 13));
  const g13 = tue.games.filter(g => g.kind === 'reg' && g.week === 13), lazy = g13[0].a.key;
  const benched = { ...rosters(13), teams: teams.map(t => (t.team_key === lazy ? { ...t, players: t.players.map(p => (p.pos === 'RB' ? { ...p, slot: 'BN' } : p)) } : t)) };
  const half = buildLeague([...archive, { ...rolled, rosters: benched }]).season(2026);
  const hb = playoffOdds(half), plainHalf = playoffOdds(half, { market: false });
  const pOf = (o, g) => o.byKey.get(g.a.key).games.find(x => x.id === g.id);
  ok('lineups: every team in the fixture has one set, bar the one that benched its backs', [...rosterOutlook(tue).byKey.values()].every(o => o.set) && [...rosterOutlook(half).byKey].every(([k, o]) => o.set === (k !== lazy)));
  ok('lineups: the game with an unset lineup goes by rosters alone', pOf(hb, g13[0]).yahoo === false && pOf(hb, g13[0]).p === pOf(plainHalf, g13[0]).p, pOf(hb, g13[0]).p + ' vs ' + pOf(plainHalf, g13[0]).p);
  ok('lineups: the other games still count Yahoo\'s number', g13.slice(1).every(g => pOf(hb, g).yahoo === true && pOf(hb, g).p === pOf(b, g).p));
  ok('lineups: the card says which team is not set, and only on that game', /has not finished setting a Week 13 lineup/.test(lineupNote(half, g13[0])) && g13.slice(1).every(g => lineupNote(half, g) === '') && g13.every(g => lineupNote(tue, g) === ''), lineupNote(half, g13[0]));
  ok('lineups: with no rosters Yahoo\'s number is taken as it is', (() => { const bare = buildLeague([...archive, rolled]).season(2026); const o = playoffOdds(bare), q = playoffOdds(bare, { market: false }); return g13.every(g => pOf(o, g).yahoo === true) && g13.some(g => Math.abs(pOf(o, g).p - pOf(q, g).p) > 0.005) && g13.every(g => lineupNote(bare, g) === ''); })());
}

// ── 6. Every finished week of every season tells a clean story ──
finished.forEach(S => {
  const weeks = [...new Set(S.games.filter(g => g.played).map(g => g.week))];
  weeks.forEach(wk => {
    const st = weekStory(L, S, wk), tag = S.year + ' wk' + wk + ' recap: ';
    const lines = st ? [st.headline, ...st.lead, ...S.games.filter(g => g.week === wk).map(g => resultNote(L, S, g))].filter(Boolean) : [];
    ok(tag + 'has a headline and a lead', !!st && st.headline.length > 8 && st.lead.length >= 1 && st.lead.every(x => /[.]$/.test(x)), lines.join(' | '));
    ok(tag + 'no broken text', lines.every(x => !/undefined|NaN|null|\[object|\s{2}/.test(x)), lines.join(' | '));
    ok(tag + 'consolation games get no note', S.games.filter(g => g.week === wk && g.kind === 'consolation').every(g => resultNote(L, S, g) === ''));
  });
  const fin = weekStory(L, S, S.final.week);
  ok(S.year + ' title-game headline names the champion', fin.headline === S.champion.name.replace(/^(.{12,}?)\s*\(([A-Z]{2,6})\)\s*$/, '$2') + ' wins the ' + S.year + ' title', fin.headline);
});

console.log((failed ? 'FAILED ' : 'ok ') + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
