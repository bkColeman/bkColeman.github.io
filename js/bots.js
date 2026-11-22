window.CCCModules = window.CCCModules || {};
window.CCCModules['bots'] = (function () {
  const module = { exports: {} };
  const exports = module.exports;
  function require(name) { return window.CCCModules[String(name).replace(/^\.\//, '')]; }
'use strict';
// Bot policies for smoke testing. Bots only need to be competent enough to
// exercise the rules, not optimal. One parameterized heuristic skeleton with
// personality knobs, plus a pure Random floor bot.
// Policy interface used by the engine:
//   planActions(game, p) -> [intents]   (<= markers, voyage last if present)
//   chooseCharter(game, p) -> 'company'|'royal'|'compact'
//   chooseBoil(game, p, ctx) -> 'expel'|'suppress'|'standdown'
//   chooseDraft(game, p, poolFaiths, regionId) -> index | null
//   chooseCovenant(game, p, regionId) -> policy | null
//   chooseNativeFounding(game, p, terrId) -> 'purchase'|'seize'
const D = require('./data');
const E = require('./engine');

function mySpots(game, p) {
  const out = [];
  for (const t of Object.values(game.territories)) {
    if (t.settlement && t.settlement.owner === p.id) out.push({ terr: t.id, region: t.region, settlement: t.settlement });
    else if (t.camp && t.camp.owner === p.id) out.push({ terr: t.id, region: t.region, camp: t.camp });
  }
  return out;
}
const mySettlements = (game, p) => mySpots(game, p).filter(s => s.settlement);
const myCamps = (game, p) => mySpots(game, p).filter(s => s.camp);
function emptyLanding(game, regionId, avoidNative = true) {
  return D.REGION_TERRITORIES[regionId].filter(id => {
    const t = game.territories[id];
    return !t.settlement && !t.camp && D.TERRITORIES[id].traits.includes('landing') &&
      (!avoidNative || !D.TERRITORIES[id].traits.includes('native'));
  });
}
function minoritiesOf(p, s) { return s.residents.filter(r => r.faith !== p.churchId).length; }

function heuristic(P) {
  return {
    name: P.name,
    chooseCharter: () => P.charter,
    chooseCovenant: () => P.covenant,
    chooseNativeFounding(game, p) {
      if (p.money < 8 && P.seizeWhenPoor) return 'seize';
      return 'purchase';
    },
    chooseBoil(game, p, ctx) {
      if (P.boil === 'suppress' && ctx.canDepart && p.money >= 8) return 'suppress';
      if (ctx.canDepart) return 'expel';
      return p.money >= game.cfg.actions.boilSuppressCost + 3 ? 'suppress' : 'standdown';
    },
    chooseDraft(game, p, pool, regionId) {
      const cfg = game.cfg;
      let best = null;
      for (let i = 0; i < pool.length; i++) {
        const kin = pool[i] === p.churchId;
        const cost = E.costs.draftCost(cfg, p, pool[i]);
        if (p.money < cost + 1) continue;
        if (kin) return i; // kin first, always
        if (P.draftNonKin && best === null) best = i;
        // Stage-2 bot-competence fix (documented in BALANCE_REPORT): any bot
        // with a settlement in the region will house a non-kin exile when it
        // can keep a small reserve — a drafted person staffs and produces,
        // and stage 1 showed the draft funnel nearly inert without this.
        // (Reserve is 2, not 4: the draft runs after Winter feeding, when
        // purses are at their emptiest.)
        if (best === null && p.money - cost >= 2) {
          const hasLocal = regionId === null
            ? mySettlements(game, p).length > 0
            : mySettlements(game, p).some(s => s.region === regionId);
          if (hasLocal) best = i;
        }
      }
      return best;
    },
    planActions(game, p) {
      const cfg = game.cfg;
      const intents = [];
      let money = p.money;
      const markers = p.foundedSettlement ? 3 : 2;
      const spots = mySpots(game, p);
      const settlements = spots.filter(s => s.settlement);
      const camps = spots.filter(s => s.camp);
      const push = (intent, estCost = 0) => { if (intents.length < markers) { intents.push(intent); money -= estCost; } };
      const canAfford = (c) => money >= c;

      // 1) Found settlements from ready camps.
      for (const c of camps) {
        const total = c.camp.people + (c.camp.guests ? c.camp.guests.length : 0);
        if (total >= 2 && c.camp.arrivedRound !== game.round && canAfford(cfg.buildings.foundSettlementCost)) {
          push({ action: 'build', kind: 'found', territory: c.terr }, cfg.buildings.foundSettlementCost);
        }
      }
      // 2) Spread: migrate 2 residents from a big settlement to an empty
      //    neighbouring territory (the organic path to a second territory).
      if (P.spread) {
        for (const s of settlements) {
          if (s.settlement.residents.length < 4) continue;
          const dest = Object.keys(D.TERRITORIES).find(id => {
            const t = game.territories[id];
            return !t.settlement && !t.camp && t.region === s.region &&
              E.distance(game, s.terr, id) <= 2 && !D.TERRITORIES[id].traits.includes('native');
          });
          if (dest && !camps.length) { push({ action: 'migrate', moves: [{ from: s.terr, to: dest, count: 2 }] }); break; }
        }
      }
      // 3) Buildings. A settlement without a farm is a feeding liability, so
      //    farm comes first everywhere; then personality order.
      const buildOrder = ['farm', ...P.buildOrder.filter(b => b !== 'farm')];
      for (const b of buildOrder) {
        for (const s of settlements) {
          if (s.settlement.buildings.includes(b)) continue;
          if (b === 'university' && (!s.settlement.buildings.includes('church') || s.settlement.residents.length < cfg.buildings.universityMinResidents)) continue;
          const cost = E.costs.buildCost(cfg, p, b);
          if (canAfford(cost + P.reserve)) push({ action: 'build', kind: 'building', territory: s.terr, building: b }, cost);
          if (intents.length >= markers) break;
        }
        if (intents.length >= markers) break;
      }
      // 4) Govern (control personalities).
      if (P.govern) {
        // Mixed-ships competence fix (documented in MIXED_SHIPS_REPORT):
        // the skeleton never used Govern-suppress at all, leaving a whole
        // action mode — and a deliberate exile source — unexercised. A
        // control player sitting on a near-boiling minority settlement
        // pays the £3 to drive the dissenter out (pressure relief now,
        // an exile in the region's pool).
        for (const s of settlements) {
          if (s.settlement.pressure >= 2 && minoritiesOf(p, s.settlement) >= 1 &&
              canAfford(cfg.actions.governSuppressCost + 3)) {
            push({ action: 'govern', mode: 'suppress', territory: s.terr }, cfg.actions.governSuppressCost);
            break;
          }
        }
        for (const s of settlements) {
          const target = s.settlement.control + 1;
          if (target > E.controlCeiling(game, p, s.region)) continue;
          const cost = E.costs.governCost(cfg, p, s.region, target);
          if (canAfford(cost + P.reserve)) push({ action: 'govern', mode: 'raise', territory: s.terr }, cost);
          if (intents.length >= markers) break;
        }
      }
      // 5) Missions (missionary personalities; others mop up minorities).
      if (P.mission) {
        for (const s of settlements) {
          const hasSender = s.settlement.buildings.includes('church') || s.settlement.buildings.includes('university') || era3(game);
          if (!hasSender) continue;
          if (minoritiesOf(p, s.settlement) > 0) {
            push({ action: 'mission', from: s.terr, target: s.terr, targetType: 'residents' });
          } else {
            const nt = [s.terr, ...D.TERRITORIES[s.terr].adj].find(id => game.natives[id] && !game.natives[id].convertedTo);
            if (nt) push({ action: 'mission', from: s.terr, target: nt, targetType: 'native' });
          }
          if (intents.length >= markers) break;
        }
      }
      // 5b) Native trade (stage-2 bot-competence fix): the skeleton never
      //     traded with Native towns, so mission-flagged bots monopolised
      //     alliance Influence and converted adherents. Any bot with a
      //     settlement on/beside an unconverted Native town trades once.
      if (intents.length < markers) {
        for (const s of settlements) {
          const nt = [s.terr, ...D.TERRITORIES[s.terr].adj].find(id =>
            game.natives[id] && !game.natives[id].convertedTo &&
            (game.natives[id].alliedTo === null || game.natives[id].alliedTo === p.id));
          if (nt) { push({ action: 'trade', mode: 'native', territory: nt }, 0); break; }
        }
      }
      // 4b) Light Govern for everyone when rich: Control is where tax,
      //     pressure and covenant drama come from; a bot that never governs
      //     never exercises the core machine.
      //     Mixed-ships competence fix (documented in MIXED_SHIPS_REPORT):
      //     govern your MOST POPULOUS settlement first — tax (Control ×
      //     residents) and conversion-by-pressure are resident-scaled, so
      //     governing in map order wasted the step on arbitrary frontier
      //     camps while minority-laden towns sat at Control 0 and the
      //     dissent machine never engaged. Threshold cost+16 -> cost+4:
      //     at +16 the step fired only for the already-rich, so a core
      //     action sat nearly unused by five of six archetypes.
      if (intents.length < markers) {
        const byResidents = [...settlements].sort((a, b) => b.settlement.residents.length - a.settlement.residents.length);
        for (const s of byResidents) {
          if (s.settlement.control >= 2) continue;
          const target = s.settlement.control + 1;
          if (target > E.controlCeiling(game, p, s.region)) continue;
          const cost = E.costs.governCost(cfg, p, s.region, target);
          if (money > cost + 4) { push({ action: "govern", mode: "raise", territory: s.terr }, cost); break; }
        }
      }
      // 6) Europe actions while markers remain.
      let guard = 0;
      let endowed = false;
      while (intents.length < markers - (this._wantsVoyage(game, p, P) ? 1 : 0) && guard++ < 6) {
        const before = intents.length;
        // Stage-2 bot-competence fix: consider endowing BEFORE the fill loop
        // spends every marker on Recruit/Fundraise — stage 1's step order
        // meant hoarded money (e.g. establishment tax) almost never became
        // Influence. One endow intent per round; the engine caps the gain.
        if (!endowed && money > (P.endow ? 20 : 30) && game.round >= (P.endow ? 8 : 10)) {
          push({ action: 'trade', mode: 'endow', amount: money - 12 }, 6);
          endowed = true;
          if (intents.length === before) break;
          continue;
        }
        if (!p.hasLanded && p.home >= P.sailAtHome && money < this._fundsNeeded(game, p, P)) {
          push({ action: 'fundraise' }, -6); money += 6; // saving for the crossing
        } else if (p.home <= 2 && money > E.costs.recruitPerPerson(cfg, p) * 2 + (p.hasLanded ? 6 : 0)) {
          push({ action: 'recruit', count: 2 }, E.costs.recruitPerPerson(cfg, p) * 2);
        } else if (money < P.fundraiseBelow) {
          push({ action: 'fundraise' }, -6);
          money += 6;
        } else if (P.investBias > 0 && game.rng.next() < P.investBias && p.row.length && p.tableau.length < cfg.start.tableauSlots) {
          const idx = p.row.findIndex(c => c.cost <= money - P.reserve);
          if (idx >= 0) push({ action: 'invest', rowIndex: idx }, p.row[idx].cost);
          else push({ action: 'fundraise' }, -6), money += 6;
        } else if (p.home < cfg.start.homeCapacity - 1 && canAfford(E.costs.recruitPerPerson(cfg, p) * 2 + P.reserve)) {
          push({ action: 'recruit', count: 2 }, E.costs.recruitPerPerson(cfg, p) * 2);
        } else {
          push({ action: 'fundraise' }, -6); money += 6;
        }
        if (intents.length === before) break;
      }
      // 7) Endow spare money late (economist early, everyone eventually:
      //    hoarded money is worth nothing at the Charter Review).
      if (!endowed && intents.length < markers && money > (P.endow ? 24 : 34) && game.round >= (P.endow ? 9 : 11)) {
        push({ action: 'trade', mode: 'endow', amount: money - 14 });
      }
      // 8) Voyage last (committed in Phase 1, resolves in Phase 2).
      if (this._wantsVoyage(game, p, P) && intents.length < markers) {
        const target = this._voyageTarget(game, p, P);
        if (target) intents.push({ action: 'voyage', target, people: Math.min(p.home, E.crossingCapacity(game, p)) });
      }
      return intents.slice(0, markers);
    },
    _signingBonus(game, p, P) {
      if (p.charter) return 0;
      const tier = game.round <= 3 ? 'tier1Rounds1to3' : game.round <= 7 ? 'tier2Rounds4to7' : 'tier3Rounds8plus';
      return P.charter === 'company' ? game.cfg.charters.bonusTiers[tier].company
        : P.charter === 'royal' ? game.cfg.charters.bonusTiers[tier].royal : 0;
    },
    _fundsNeeded(game, p, P) {
      const n = Math.min(Math.max(p.home, P.sailAtHome), E.crossingCapacity(game, p));
      // Passage as it will be once the charter is signed in Phase 2.
      const probe = { ...p, charter: p.charter || P.charter, firstVoyageDone: p.firstVoyageDone };
      const cost = E.costs.passageTotal(game.cfg, probe, n);
      const starvingCost = p.hasLanded ? 0 :
        n * game.cfg.winter.feedingCostPerPerson * game.cfg.winter.starvingTimeMultiplier;
      return cost + starvingCost + (p.hasLanded ? 0 : game.cfg.buildings.foundSettlementCost) + P.sailBuffer;
    },
    _wantsVoyage(game, p, P) {
      if (game.round < P.sailNotBefore) return false;
      if (p.home < P.sailAtHome) return false;
      // Never sail into a camp you cannot found or feed: an unfounded camp
      // blocks further voyages entirely.
      if (myCamps(game, p).length) return false;
      return p.money + this._signingBonus(game, p, P) >= this._fundsNeeded(game, p, P);
    },
    _voyageTarget(game, p, P) {
      // Reinforce own settlement if already landed and spreading is done.
      const settlements = mySettlements(game, p);
      if (settlements.length >= 2 && p.home >= E.crossingCapacity(game, p)) {
        return settlements.sort((a, b) => b.settlement.residents.length - a.settlement.residents.length)[0].terr;
      }
      const regions = game.regionsInPlay.filter(r => E.regionUnlocked(game, r));
      regions.sort((a, b) => {
        const na = settlements.filter(s => s.region === a).length, nb = settlements.filter(s => s.region === b).length;
        return P.spread ? na - nb : nb - na;
      });
      for (const r of regions) {
        const spots = emptyLanding(game, r);
        if (spots.length) return game.rng.pick(spots);
      }
      return settlements.length ? settlements[0].terr : null;
    },
  };
}
function era3(game) { return E.eraOf(game.round) === 3; }

const PERSONALITIES = {
  rusher:     { name: 'rusher', charter: 'compact', covenant: 'establishment', sailAtHome: 3, sailNotBefore: 1, sailBuffer: 1, reserve: 0, fundraiseBelow: 6, investBias: 0.05, buildOrder: ['farm', 'wharf', 'church'], govern: false, mission: false, spread: true, draftNonKin: false, boil: 'expel', endow: false, seizeWhenPoor: true },
  builder:    { name: 'builder', charter: 'company', covenant: 'establishment', sailAtHome: 5, sailNotBefore: 3, sailBuffer: 4, reserve: 2, fundraiseBelow: 10, investBias: 0.6, buildOrder: ['farm', 'church', 'wharf', 'university'], govern: false, mission: true, spread: true, draftNonKin: false, boil: 'expel', endow: false, seizeWhenPoor: false },
  control:    { name: 'control', charter: 'royal', covenant: 'establishment', sailAtHome: 4, sailNotBefore: 2, sailBuffer: 3, reserve: 2, fundraiseBelow: 10, investBias: 0.15, buildOrder: ['church', 'farm', 'wharf'], govern: true, mission: false, spread: true, draftNonKin: false, boil: 'suppress', endow: false, seizeWhenPoor: true },
  toleration: { name: 'toleration', charter: 'compact', covenant: 'toleration', sailAtHome: 4, sailNotBefore: 2, sailBuffer: 3, reserve: 1, fundraiseBelow: 8, investBias: 0.2, buildOrder: ['farm', 'wharf', 'church'], govern: false, mission: false, spread: true, draftNonKin: true, boil: 'expel', endow: false, seizeWhenPoor: false },
  missionary: { name: 'missionary', charter: 'royal', covenant: 'community', sailAtHome: 4, sailNotBefore: 2, sailBuffer: 3, reserve: 2, fundraiseBelow: 10, investBias: 0.2, buildOrder: ['church', 'farm', 'university', 'wharf'], govern: false, mission: true, spread: true, draftNonKin: false, boil: 'expel', endow: false, seizeWhenPoor: false },
  economist:  { name: 'economist', charter: 'company', covenant: 'establishment', sailAtHome: 4, sailNotBefore: 2, sailBuffer: 4, reserve: 3, fundraiseBelow: 14, investBias: 0.45, buildOrder: ['wharf', 'farm', 'church'], govern: false, mission: false, spread: true, draftNonKin: false, boil: 'expel', endow: true, seizeWhenPoor: false },
};

function randomBot() {
  return {
    name: 'random',
    chooseCharter: (game) => game.rng.pick(['company', 'royal', 'compact']),
    chooseCovenant: (game) => game.rng.pick(['establishment', 'community', 'toleration', null]),
    chooseNativeFounding: (game) => game.rng.pick(['purchase', 'seize']),
    chooseBoil: (game, p, ctx) => game.rng.pick(ctx.canDepart ? ['expel', 'suppress', 'standdown'] : ['suppress', 'standdown']),
    chooseDraft: (game, p, pool) => (game.rng.next() < 0.5 && pool.length ? game.rng.int(pool.length) : null),
    planActions(game, p) {
      const markers = p.foundedSettlement ? 3 : 2;
      const intents = [];
      const spots = mySpots(game, p);
      const settlements = spots.filter(s => s.settlement);
      const camps = spots.filter(s => s.camp);
      for (let i = 0; i < markers; i++) {
        const roll = game.rng.next();
        if (roll < 0.18) intents.push({ action: 'recruit', count: 1 + game.rng.int(3) });
        else if (roll < 0.36) intents.push({ action: 'fundraise' });
        else if (roll < 0.44 && p.row.length) intents.push({ action: 'invest', rowIndex: game.rng.int(p.row.length) });
        else if (roll < 0.52 && camps.length) intents.push({ action: 'build', kind: 'found', territory: camps[0].terr });
        else if (roll < 0.62 && settlements.length) intents.push({ action: 'build', kind: 'building', territory: settlements[0].terr, building: game.rng.pick(['farm', 'wharf', 'church', 'university']) });
        else if (roll < 0.70 && settlements.length) intents.push({ action: 'govern', mode: 'raise', territory: settlements[0].terr });
        else if (roll < 0.78 && settlements.length) intents.push({ action: 'mission', from: settlements[0].terr, target: settlements[0].terr, targetType: 'residents' });
        else if (roll < 0.86) intents.push({ action: 'trade', mode: 'endow', amount: 3 + game.rng.int(6) });
        else if (p.home >= 2) {
          const regions = game.regionsInPlay.filter(r => E.regionUnlocked(game, r));
          const spots2 = regions.flatMap(r => emptyLanding(game, r, false));
          if (spots2.length) intents.push({ action: 'voyage', target: game.rng.pick(spots2), people: Math.min(p.home, 4) });
          else intents.push({ action: 'fundraise' });
        } else intents.push({ action: 'fundraise' });
      }
      return intents;
    },
  };
}

// Stage-2 harness affordance: build a heuristic bot from a named personality
// with field overrides (e.g. { charter: 'royal' }) so church×charter cells can
// be rotated independently of personality. Heuristic logic itself is unchanged.
function makeHeuristic(name, overrides) {
  return heuristic({ ...PERSONALITIES[name], ...(overrides || {}) });
}

const BOT_FACTORIES = {
  random: () => randomBot(),
  rusher: () => heuristic(PERSONALITIES.rusher),
  builder: () => heuristic(PERSONALITIES.builder),
  control: () => heuristic(PERSONALITIES.control),
  toleration: () => heuristic(PERSONALITIES.toleration),
  missionary: () => heuristic(PERSONALITIES.missionary),
  economist: () => heuristic(PERSONALITIES.economist),
};
module.exports = { BOT_FACTORIES, PERSONALITIES, makeHeuristic };

  return module.exports;
})();
