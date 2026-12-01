// Tests for the Yahoo client's parsing and the archive sync, using responses
// built in Yahoo's (odd) JSON shape. No network.  Run:  node tests/yahoo.test.js
'use strict';
const assert = require('assert');
const yahoo = require('../api/_yahoo');
const { makeFixture } = require('../tools/make-fixture');
const { toArchiveSeason } = require('../tools/sync-archive');

let n = 0;
const test = (name, fn) => Promise.resolve().then(fn).then(() => { n++; }, e => { console.log('FAIL ' + name + '\n  ' + e.message); process.exitCode = 1; });

// Yahoo collections: {"0": {...}, "1": {...}, "count": 2}
const coll = (items, key) => Object.assign({ count: items.length }, ...items.map((it, i) => ({ [i]: { [key]: it } })));
const teamMeta = (id, name, nick) => [
  { team_key: '999.l.1.t.' + id }, { team_id: String(id) }, { name }, [], { url: 'https://x' },
  { team_logos: [{ team_logo: { size: 'large', url: 'https://logo/' + id } }] }, [],
  { managers: [{ manager: { manager_id: '1', nickname: nick, guid: 'G' + id } }] },
];
const standTeam = (id, name, nick, rank, w, l, pf, pa) => [teamMeta(id, name, nick), { team_points: { coverage_type: 'season', total: String(pf) } },
  { team_standings: { rank: String(rank), playoff_seed: String(rank), outcome_totals: { wins: String(w), losses: String(l), ties: 0, percentage: '.5' }, streak: { type: 'win', value: '3' }, points_for: String(pf), points_against: String(pa) } }];
const boardTeam = (id, name, nick, pts, proj, prob) => [teamMeta(id, name, nick), { win_probability: prob, team_points: { coverage_type: 'week', week: '12', total: String(pts) }, team_projected_points: { coverage_type: 'week', week: '12', total: String(proj) } }];
const matchup = (week, status, a, b, extra = {}) => Object.assign({ week: String(week), week_start: '2026-11-24', week_end: '2026-11-30', status, is_playoffs: '0', is_consolation: '0', is_tied: 0,
  0: { teams: coll([a, b], 'team') } }, extra);

const leagueJson = { fantasy_content: { league: [
  { league_key: '999.l.1', league_id: '1', name: 'BKGFFL', num_teams: 2, current_week: '12', start_week: '1', end_week: '17', season: '2026', renewed: '' },
  { settings: [{ playoff_start_week: '15', num_playoff_teams: '6', uses_playoff: '1' }] },
  { standings: [{ teams: coll([standTeam(1, 'LVC', 'LVC', 1, 8, 3, 1300.5, 1100), standTeam(2, 'Team <b>Beef</b>', 'Bird', 2, 7, 4, 1250.25, 1150)], 'team') }] },
  { scoreboard: { week: '12', 0: { matchups: coll([matchup(12, 'midevent', boardTeam(1, 'LVC', 'LVC', 55.5, 120.1, 0.62), boardTeam(2, 'Team <b>Beef</b>', 'Bird', 40.25, 110, 0.38))], 'matchup') } } },
] } };

(async () => {
  await test('flat / list / find', () => {
    assert.deepStrictEqual(yahoo.flat([{ a: 1 }, [], [{ b: 2 }], { c: 3 }]), { a: 1, b: 2, c: 3 });
    assert.deepStrictEqual(yahoo.list({ 0: { team: 'x' }, 1: { team: 'y' }, count: 2 }, 'team'), ['x', 'y']);
    assert.deepStrictEqual(yahoo.list(null, 'team'), []);
    assert.strictEqual(yahoo.find({ a: [{ b: { c: 7 } }] }, 'c'), 7);
  });

  await test('standings', () => {
    const st = yahoo.parseStandings(leagueJson);
    assert.strictEqual(st.length, 2);
    assert.deepStrictEqual({ ...st[0], logo: null }, { team_key: '999.l.1.t.1', team_name: 'LVC', managers: ['LVC'], logo: null, rank: 1, playoff_seed: 1, clinched_playoffs: false, wins: 8, losses: 3, ties: 0, points_for: 1300.5, points_against: 1100, streak: { type: 'win', value: 3 } });
  });

  await test('scoreboard: live game has no winner yet', () => {
    const [m] = yahoo.parseScoreboard(leagueJson);
    assert.strictEqual(m.week, 12);
    assert.strictEqual(m.status, 'midevent');
    assert.strictEqual(m.winner_team_key, '');
    assert.strictEqual(m.team1.points, 55.5);
    assert.strictEqual(m.team1.projected, 120.1);
    assert.strictEqual(m.team1.win_prob, 0.62);
    assert.strictEqual(m.team2.team_name, 'Team <b>Beef</b>');
  });

  await test('finished and tied games', () => {
    const done = yahoo.parseMatchup(matchup(3, 'postevent', boardTeam(1, 'A', 'a', 100, 90, 1), boardTeam(2, 'B', 'b', 90, 95, 0), { winner_team_key: '999.l.1.t.1' }));
    assert.strictEqual(done.winner_team_key, '999.l.1.t.1');
    const tie = yahoo.parseMatchup(matchup(3, 'postevent', boardTeam(1, 'A', 'a', 100, 90, 1), boardTeam(2, 'B', 'b', 100, 95, 0), { is_tied: 1 }));
    assert.strictEqual(tie.winner_team_key, '');
    assert.strictEqual(tie.is_tied, true);
    const po = yahoo.parseMatchup(matchup(15, 'preevent', boardTeam(1, 'A', 'a', 0, 90, 0.5), boardTeam(2, 'B', 'b', 0, 95, 0.5), { is_playoffs: '1', is_consolation: '1' }));
    assert.ok(po.is_playoffs && po.is_consolation);
  });

  await test('each team\'s schedule de-duplicates into one game per pair per week', () => {
    const g = () => yahoo.parseMatchup(matchup(3, 'postevent', boardTeam(1, 'A', 'a', 100, 90, 1), boardTeam(2, 'B', 'b', 90, 95, 0), { winner_team_key: '999.l.1.t.1' }));
    const flipped = yahoo.parseMatchup(matchup(3, 'postevent', boardTeam(2, 'B', 'b', 90, 95, 0), boardTeam(1, 'A', 'a', 100, 90, 1), { winner_team_key: '999.l.1.t.1' }));
    assert.strictEqual(yahoo.dedupeMatchups([g(), flipped, g()]).length, 1);
  });

  await test('transactions: adds arrive as arrays, drops as objects', () => {
    const player = (name, td) => [[{ player_key: 'p' }, { name: { full: name } }, { editorial_team_abbr: 'CLE' }, { display_position: 'RB' }], { transaction_data: td }];
    const json = { fantasy_content: { league: [{}, { transactions: coll([[
      { transaction_key: 't1', type: 'add/drop', status: 'successful', timestamp: '1795000000' },
      { players: coll([
        player('Added Guy', [{ type: 'add', source_type: 'waivers', destination_type: 'team', destination_team_key: '999.l.1.t.1', destination_team_name: 'LVC' }]),
        player('Dropped Guy', { type: 'drop', source_type: 'team', source_team_key: '999.l.1.t.1', source_team_name: 'LVC', destination_type: 'waivers' }),
      ], 'player') },
    ]], 'transaction') }] } };
    const [tx] = yahoo.parseTransactions(json, {});
    assert.strictEqual(tx.type, 'add/drop');
    assert.deepStrictEqual(tx.moves.map(m => [m.player, m.action, m.from, m.to]), [['Added Guy', 'add', 'waivers', 'LVC'], ['Dropped Guy', 'drop', 'LVC', 'waivers']]);
    assert.deepStrictEqual(yahoo.parseTransactions({ nonsense: true }, {}), []);
  });

  await test('missing credentials are reported by name, never by value', () => {
    const { missing } = yahoo.readCreds({ YAHOO_CLIENT_ID: 'x' });
    assert.deepStrictEqual(missing, ['YAHOO_CLIENT_SECRET', 'YAHOO_REFRESH_TOKEN']);
  });

  await test('API handler answers 503 (not a crash) when unconfigured', async () => {
    const saved = { ...process.env };
    delete process.env.YAHOO_CLIENT_ID; delete process.env.YAHOO_CLIENT_SECRET; delete process.env.YAHOO_REFRESH_TOKEN;
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
    await require('../api/live')({ method: 'GET', url: '/api/live' }, res);
    Object.assign(process.env, saved);
    assert.strictEqual(res.statusCode, 503);
    assert.strictEqual(JSON.parse(res.body).error, 'not_configured');
    assert.strictEqual(res.headers['Cache-Control'], 'no-store');
  });

  await test('sync: a finished season is archived with its champion and survives a round trip', async () => {
    const { buildLeague } = await import('../js/league.js');
    const fs = require('fs'), path = require('path');
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'league_data.json'), 'utf8'));
    const archive = data.seasons.filter(s => s.season <= 2025);
    const fx = makeFixture({ week: 18, source: { seasons: archive } }).season;
    const eng = buildLeague([...archive, toArchiveSeason(fx, null)]).season(2026);
    const baked = toArchiveSeason(fx, eng);
    assert.strictEqual(baked.champion.team_name, 'LVC');
    assert.strictEqual(baked.matchups.filter(m => m.is_championship).length, 1);
    const again = buildLeague([...archive, JSON.parse(JSON.stringify(baked))]);
    assert.strictEqual(again.season(2026).complete, true);
    assert.strictEqual(again.career('lvc').titles, 6);
    assert.strictEqual(again.current, null);
  });

  await test('sync: a season in progress is archived without partial scores', async () => {
    const { buildLeague } = await import('../js/league.js');
    const fs = require('fs'), path = require('path');
    const archive = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'league_data.json'), 'utf8')).seasons.filter(s => s.season <= 2025);
    const fx = makeFixture({ week: 9, phase: 'mid', source: { seasons: archive } }).season;
    const baked = toArchiveSeason(fx, buildLeague([...archive, toArchiveSeason(fx, null)]).season(2026));
    assert.strictEqual(baked.champion, null);
    assert.ok(baked.matchups.filter(m => m.week === 9).every(m => m.team1.points === 0 && m.status === 'preevent'));
    const L = buildLeague([...archive, baked]);
    assert.strictEqual(L.current.year, 2026);
    assert.strictEqual(L.current.lastPlayedWeek, 8);
  });

  // ── Rosters: who is on each team, how healthy, and what each player scored ──
  const player = (id, name, pos, extra = [], slot = pos) => [
    [{ player_key: '999.p.' + id }, { player_id: String(id) }, { name: { full: name } }, { editorial_team_abbr: 'KC' }, { bye_weeks: { week: '10' } },
      { display_position: pos }, { eligible_positions: [{ position: pos }] }, [], ...extra],
    { selected_position: [{ coverage_type: 'week', week: '12' }, { position: slot }, { is_flex: 0 }] },
  ];
  const rosterJson = { fantasy_content: { league: [{ league_key: '999.l.1' }, { teams: coll([
    [teamMeta(1, 'LVC', 'LVC'), { roster: { coverage_type: 'week', week: '12', 0: { players: coll([
      player(1, 'Healthy Guy', 'QB'),
      player(2, 'Hurt <i>Guy</i>', 'WR', [{ status: 'O' }, { status_full: 'Out' }, { injury_note: 'Hamstring' }]),
      player(3, 'Stashed Guy', 'RB', [{ status: 'IR' }], 'IR'),
    ], 'player') } } }],
  ], 'team') }] } };
  await test('parses rosters with injury status, bye and slot', () => {
    const teams = yahoo.parseRosters(rosterJson);
    assert.strictEqual(teams.length, 1);
    assert.strictEqual(teams[0].team_key, '999.l.1.t.1');
    assert.deepStrictEqual(teams[0].players.map(p => [p.key, p.pos, p.status, p.note, p.slot, p.bye]),
      [['999.p.1', 'QB', '', '', 'QB', 10], ['999.p.2', 'WR', 'O', 'Hamstring', 'WR', 10], ['999.p.3', 'RB', 'IR', '', 'IR', 10]]);
    assert.deepStrictEqual(teams[0].players[1].elig, ['WR']);
  });
  await test('reads starting slots and leaves out the bench', () => {
    const settings = { fantasy_content: { league: [{ league_key: '999.l.1', current_week: '12' }, { settings: [{ roster_positions: [
      { roster_position: { position: 'QB', count: 1 } }, { roster_position: { position: 'RB', count: '2' } }, { roster_position: { position: 'W/R/T', count: 1 } },
      { roster_position: { position: 'BN', count: 6 } }, { roster_position: { position: 'IR', count: 1 } }] }] }] } };
    assert.deepStrictEqual(yahoo.parseRosterSlots(settings), [{ pos: 'QB', count: 1 }, { pos: 'RB', count: 2 }, { pos: 'W/R/T', count: 1 }]);
  });
  await test('reads a batch of weekly player points', () => {
    const json = { fantasy_content: { league: [{ league_key: '999.l.1' }, { players: coll([
      [[{ player_key: '999.p.1' }, { name: { full: 'A' } }], { player_stats: {}, player_points: { 0: { coverage_type: 'week', week: '11' }, total: '18.34' } }],
      [[{ player_key: '999.p.2' }, { name: { full: 'B' } }], { player_stats: {}, player_points: { 0: { coverage_type: 'week', week: '11' }, total: '0.00' } }],
    ], 'player') }] } };
    const pts = yahoo.parsePlayerPoints(json);
    assert.strictEqual(pts.get('999.p.1'), 18.34);
    assert.strictEqual(pts.get('999.p.2'), 0);
  });

  await test('parses one team\'s week: slot, points, and only the stats that happened', () => {
    const wk = (id, name, pos, slot, total, stats, extra = []) => [
      [{ player_key: '999.p.' + id }, { name: { full: name } }, { editorial_team_abbr: 'KC' }, { bye_weeks: { week: '10' } }, { display_position: pos }, ...extra],
      { selected_position: [{ coverage_type: 'week', week: '12' }, { position: slot }] },
      { player_stats: { 0: { coverage_type: 'week', week: '12' }, stats: stats.map(([stat_id, value]) => ({ stat: { stat_id: String(stat_id), value: String(value) } })) }, player_points: { 0: { coverage_type: 'week', week: '12' }, total: String(total) } },
    ];
    const json = { fantasy_content: { team: [teamMeta(7, 'LVC', 'LVC'), { roster: { coverage_type: 'week', week: '12', 0: { players: coll([
      wk(1, 'Quarter Back', 'QB', 'QB', '30.30', [[4, 345], [5, 2], [6, 0]]),
      wk(2, 'Bench <b>Guy</b>', 'WR', 'BN', '0.00', [[11, 0]], [{ status: 'O' }, { injury_note: 'Knee' }]),
    ], 'player') } } }] } };
    const t = yahoo.parseTeamWeek(json);
    assert.strictEqual(t.team_key, '999.l.1.t.7');
    assert.deepStrictEqual(t.players.map(p => [p.name, p.slot, p.points, p.status, p.stats]),
      [['Quarter Back', 'QB', 30.3, '', { 4: 345, 5: 2 }], ['Bench <b>Guy</b>', 'BN', 0, 'O', {}]]);
  });

  // ── NFL game status (ESPN's public scoreboard), joined to players by team ──
  await test('reads NFL games: final, in progress and still to come', () => {
    const { parseNflScoreboard } = require('../api/_nfl');
    const ev = (date, state, name, period, clock, home, hs, away, as) => ({ date, competitions: [{ status: { period, displayClock: clock, type: { state, name } },
      competitors: [{ homeAway: 'home', score: String(hs), team: { abbreviation: home } }, { homeAway: 'away', score: String(as), team: { abbreviation: away } }] }] });
    const games = parseNflScoreboard({ events: [
      ev('2026-11-29T18:00Z', 'post', 'STATUS_FINAL', 5, '0:00', 'HOU', 26, 'BAL', 23),
      ev('2026-12-01T01:15Z', 'in', 'STATUS_IN_PROGRESS', 3, '5:20', 'TB', 14, 'CAR', 24),
      ev('2026-12-04T01:15Z', 'pre', 'STATUS_SCHEDULED', 0, '0:00', 'ARI', 0, 'WSH', 0),
      { date: 'x', competitions: [{}] }, // a malformed entry is skipped, not fatal
    ] });
    assert.deepStrictEqual(games.HOU, { opp: 'BAL', home: true, state: 'post', detail: 'Final/OT', us: 26, them: 23, won: true, start: '2026-11-29T18:00Z' });
    assert.deepStrictEqual([games.BAL.won, games.BAL.home, games.BAL.us], [false, false, 23]);
    assert.deepStrictEqual([games.CAR.state, games.CAR.detail, games.CAR.us, games.CAR.them, games.CAR.won], ['in', '3rd 5:20', 24, 14, null]);
    assert.strictEqual(games.WAS.state, 'pre');          // ESPN says WSH, Yahoo says Was
    assert.strictEqual(games.WSH, undefined);
    assert.deepStrictEqual(parseNflScoreboard(null), {});
  });

  // ── Closing a week once its last NFL game has ended ──
  await test('a week is over only when every NFL game on the right scoreboard is final', () => {
    const { nflWeekIsFinal } = require('../api/_nfl');
    const ev = (name, completed) => ({ competitions: [{ status: { type: { name, completed, state: completed ? 'post' : 'in' } } }] });
    const board = (events, week = 12, year = 2026, type = 2) => ({ season: { year, type }, week: { number: week }, events });
    const done = [ev('STATUS_FINAL', true), ev('STATUS_FINAL', true)];
    assert.strictEqual(nflWeekIsFinal(board(done), 2026, 12), true);
    assert.strictEqual(nflWeekIsFinal(board([...done, ev('STATUS_IN_PROGRESS', false)]), 2026, 12), false);
    assert.strictEqual(nflWeekIsFinal(board([...done, ev('STATUS_SCHEDULED', false)]), 2026, 12), false);
    assert.strictEqual(nflWeekIsFinal(board([...done, ev('STATUS_POSTPONED', true)]), 2026, 12), false); // not played to a finish
    assert.strictEqual(nflWeekIsFinal(board([...done, { competitions: [{}] }]), 2026, 12), false);       // can't read it: not sure
    assert.strictEqual(nflWeekIsFinal(board(done, 13), 2026, 12), false);          // another week
    assert.strictEqual(nflWeekIsFinal(board(done, 12, 2025), 2026, 12), false);    // another season
    assert.strictEqual(nflWeekIsFinal(board(done, 12, 2026, 3), 2026, 12), false); // the NFL playoffs
    assert.strictEqual(nflWeekIsFinal(board([]), 2026, 12), false);
    assert.strictEqual(nflWeekIsFinal(null, 2026, 12), false);
  });

  await test('closes the week\'s games, and only the ones Yahoo agrees are decided', () => {
    const side = (n, points, win_prob) => ({ team_key: '999.l.1.t.' + n, points, win_prob });
    const game = (week, status, a, b) => ({ week, status, team1: a, team2: b, winner_team_key: '', is_tied: false });
    const season = { matchups: [
      game(12, 'midevent', side(1, 132.3, 1), side(2, 63.56, 0)),       // decided
      game(12, 'midevent', side(3, 107.32, 0), side(4, 113.84, 1)),     // decided, second team wins
      game(12, 'midevent', side(5, 100.1, 0.97), side(6, 99.9, 0.03)),  // Yahoo not finished counting
      game(12, 'midevent', side(7, 88, 0), side(8, 80, 1)),             // Yahoo disagrees about who is ahead
      game(12, 'midevent', side(9, 90.5, null), side(10, 90.5, null)),  // a tie
      game(12, 'midevent', side(11, 0, null), side(12, 0, null)),       // nobody has played
      game(12, 'midevent', side(13, 70, null), side(14, 60, null)),     // no win probability reported
      game(13, 'preevent', side(1, 0, 0.5), side(3, 0, 0.5)),           // next week
      game(11, 'postevent', side(1, 99, 1), side(4, 80, 0)),            // already final
    ] };
    season.matchups[8].winner_team_key = '999.l.1.t.1';
    assert.strictEqual(yahoo.closeWeek(season, 12), 4);
    assert.deepStrictEqual(season.matchups.map(m => [m.status, m.winner_team_key, m.is_tied]), [
      ['postevent', '999.l.1.t.1', false],
      ['postevent', '999.l.1.t.4', false],
      ['midevent', '', false],
      ['midevent', '', false],
      ['postevent', '', true],
      ['midevent', '', false],
      ['postevent', '999.l.1.t.13', false],
      ['preevent', '', false],
      ['postevent', '999.l.1.t.1', false],
    ]);
    assert.strictEqual(yahoo.closeWeek(season, 12), 0); // nothing left to close
  });

  console.log(process.exitCode ? 'FAILED' : 'ok ' + n + ' passed');
})();
