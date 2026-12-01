// GET /api/live          → the current season: standings, every matchup, recent transactions
// GET /api/live?scope=now → standings + this week's scoreboard only (what the app polls)
// GET /api/live?scope=rosters → every roster with injury statuses and each player's weekly points
// GET /api/live?scope=matchup&week=12&teams=1,7 → both lineups of one game, player by player
//
// Vercel serverless function. Reads Yahoo credentials from environment
// variables (see api/_yahoo.js) and is cached at the edge, so twelve phones
// refreshing on a Sunday cost one Yahoo request per cache window, not twelve.

'use strict';

const yahoo = require('./_yahoo');
const nfl = require('./_nfl');

function cacheHeader(season) {
  // max-age=0: browsers always ask; the edge (s-maxage) is what absorbs the load.
  if (season.is_finished) return 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400';
  const live = season.matchups.some(m => m.week === season.current_week && m.status === 'midevent');
  return live
    ? 'public, max-age=0, s-maxage=30, stale-while-revalidate=120'
    : 'public, max-age=0, s-maxage=120, stale-while-revalidate=600';
}

// Yahoo keeps a week "in progress" until Tuesday morning. From the week's last
// day on, ask the NFL scoreboard whether every game has ended, and if so close
// the week here. If that can't be confirmed, nothing changes and Yahoo decides.
async function closeFinishedWeek(season) {
  const week = season.current_week;
  const open = season.matchups.filter(m => m.week === week && m.status === 'midevent');
  if (!open.length) return;
  const lastDay = Date.parse(String(open[0].week_end || '') + 'T00:00:00Z');
  if (!(Date.now() >= lastDay)) return;
  if (await nfl.fetchWeekFinal(season.season, week)) yahoo.closeWeek(season, week);
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
  }

  const { creds, missing } = yahoo.readCreds();
  if (missing.length) {
    res.statusCode = 503;
    res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ ok: false, error: 'not_configured', missing }));
  }

  const url = new URL(req.url, 'http://localhost');
  const scope = url.searchParams.get('scope');
  const full = scope !== 'now';

  try {
    const token = await yahoo.getAccessToken(creds);
    const leagueKey = await yahoo.discoverLeagueKey(token, process.env.YAHOO_LEAGUE_KEY);
    if (scope === 'matchup') {
      const week = parseInt(url.searchParams.get('week'), 10);
      const teams = String(url.searchParams.get('teams') || '').split(',').map(x => parseInt(x, 10));
      if (!(week >= 1 && week <= 25) || teams.length !== 2 || !teams.every(t => t >= 1 && t <= 40)) {
        res.statusCode = 400;
        res.setHeader('Cache-Control', 'no-store');
        return res.end(JSON.stringify({ ok: false, error: 'bad_request' }));
      }
      // The NFL feed is fetched alongside and is allowed to fail: lineups never wait on it.
      const [lineups, games] = await Promise.all([yahoo.fetchLineups(token, leagueKey, week, teams), nfl.fetchNflWeek(week)]);
      lineups.nfl = games;
      res.statusCode = 200;
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      return res.end(JSON.stringify({ ok: true, fetched_at: new Date().toISOString(), lineups }));
    }
    if (scope === 'rosters') {
      // About ninety Yahoo calls when cold, so the edge holds on to it: injury
      // designations move a few times a day, not a few times a minute.
      const rosters = await yahoo.fetchRosters(token, leagueKey, { weekOver: nfl.fetchWeekFinal });
      res.statusCode = 200;
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=600, stale-while-revalidate=3600');
      return res.end(JSON.stringify({ ok: true, fetched_at: new Date().toISOString(), rosters }));
    }
    const snapshot = await yahoo.fetchSeason(token, leagueKey, { full, transactions: full });
    await closeFinishedWeek(snapshot.season);
    res.statusCode = 200;
    res.setHeader('Cache-Control', cacheHeader(snapshot.season));
    return res.end(JSON.stringify({ ok: true, fetched_at: new Date().toISOString(), ...snapshot }));
  } catch (err) {
    // Never echo upstream bodies or anything credential-shaped back to the client.
    res.statusCode = err.code === 'auth' ? 503 : 502;
    res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ ok: false, error: err.code === 'auth' ? 'yahoo_auth_failed' : 'yahoo_unavailable' }));
  }
};
