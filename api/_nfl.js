// NFL game status for one week: who each team is playing, the score, and
// whether the game is yet to start, in progress (quarter and clock), or final.
//
// Yahoo's fantasy API has no notion of the NFL game a player is in, so this
// comes from ESPN's public scoreboard feed (no key, no account). It is an
// extra, never a dependency: if the feed is slow or changes shape, callers
// get null and the matchup page simply shows lineups without game status.
//
// Files starting with "_" are not exposed as Vercel routes.

'use strict';

const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
// Team abbreviations match Yahoo's (ignoring case) except these.
const ALIAS = { WSH: 'WAS' };
const QUARTER = ['', '1st', '2nd', '3rd', '4th'];

/** Scoreboard JSON → { BUF: { opp, home, state, detail, us, them, won, start }, … } keyed the way Yahoo abbreviates. */
function parseNflScoreboard(json) {
  const out = {};
  ((json && json.events) || []).forEach(ev => {
    const comp = ev && ev.competitions && ev.competitions[0];
    const status = comp && comp.status, type = status && status.type;
    if (!comp || !type || !Array.isArray(comp.competitors) || comp.competitors.length !== 2) return;
    const state = type.state === 'in' ? 'in' : type.state === 'post' ? 'post' : 'pre';
    const period = parseInt(status.period, 10) || 0;
    let detail = '';
    if (state === 'post') detail = period > 4 ? 'Final/OT' : 'Final';
    else if (state === 'in') {
      detail = type.name === 'STATUS_HALFTIME' ? 'Halftime'
        : type.name === 'STATUS_END_PERIOD' ? 'End of ' + (QUARTER[period] || 'OT')
        : (QUARTER[period] || 'OT') + ' ' + String(status.displayClock || '');
    }
    const abbr = c => { const a = String((c.team && c.team.abbreviation) || '').toUpperCase(); return ALIAS[a] || a; };
    comp.competitors.forEach((me, i) => {
      const opp = comp.competitors[1 - i];
      const us = parseInt(me.score, 10) || 0, them = parseInt(opp.score, 10) || 0;
      if (!abbr(me)) return;
      out[abbr(me)] = {
        opp: abbr(opp), home: me.homeAway === 'home', state, detail: detail.trim(),
        us, them, won: state === 'post' ? (us === them ? null : us > them) : null,
        start: String(ev.date || ''),
      };
    });
  });
  return out;
}

/** True only when the feed is for exactly this season and week and every game
 *  on it has been played to a finish. Anything unexpected (a postponed game, a
 *  missing field, the wrong week) is a "no": the caller then waits for Yahoo. */
function nflWeekIsFinal(json, season, week) {
  if (!json || !json.season || !json.week) return false;
  if (json.season.type !== 2 || json.season.year !== season || json.week.number !== week) return false;
  if (!Array.isArray(json.events) || !json.events.length) return false;
  return json.events.every(ev => {
    const comp = ev && ev.competitions && ev.competitions[0];
    const type = comp && comp.status && comp.status.type;
    return !!type && type.completed === true && type.name === 'STATUS_FINAL';
  });
}

/** The raw scoreboard for one regular-season week, or null if it can't be had quickly. */
async function fetchScoreboard(week) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const resp = await fetch(SCOREBOARD + '?seasontype=2&week=' + encodeURIComponent(week), { signal: ctl.signal, headers: { Accept: 'application/json' } });
    return resp.ok ? await resp.json() : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** One regular-season week of the current NFL season, or null if the feed can't be had quickly. */
async function fetchNflWeek(week) {
  const games = parseNflScoreboard(await fetchScoreboard(week));
  return Object.keys(games).length ? games : null;
}

// A week that has ended stays ended, so a warm function asks once.
const _final = new Set(); // "season|week"

/** Has every NFL game of this week ended? False whenever that can't be confirmed. */
async function fetchWeekFinal(season, week) {
  const id = season + '|' + week;
  if (_final.has(id)) return true;
  // One more try if the feed didn't answer: a blip here would leave the week
  // open on this request and closed on the next.
  const json = (await fetchScoreboard(week)) || (await fetchScoreboard(week));
  if (!nflWeekIsFinal(json, season, week)) return false;
  _final.add(id);
  return true;
}

module.exports = { fetchNflWeek, fetchWeekFinal, parseNflScoreboard, nflWeekIsFinal };
