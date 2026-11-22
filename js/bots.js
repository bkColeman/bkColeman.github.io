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

// Feeding-competence helpers (playtest fix): what the coming Winter will
// charge this player for the people currently in America, per territory.
// Camps always bill; settlements bill unless a staffed farm feeds them.
// (At plan time the Starving Time is never pending — it is set by a landing
// later in the round and priced into voyage planning separately.)
function territoryFoodBill(game, p, cfg, t) {
  const rate = cfg.winter.feedingCostPerPerson;
  const billFor = (count, farmFed) => {
    if (farmFed) return 0;
    let billable = count;
    if (p.churchId === 'swedish') billable -= Math.floor(count / 3); // every 3rd eats free
    return billable * rate;
  };
  if (t.camp && t.camp.owner === p.id) {
    return billFor(t.camp.people + (t.camp.guests ? t.camp.guests.length : 0), false);
  }
  const s = t.settlement;
  if (s && s.owner === p.id) return billFor(s.residents.length, E.staffed(game, s, 'farm'));
  return 0;
}
function foodBillByTerritory(game, p, cfg) {
  const out = {};
  for (const t of Object.values(game.territories)) {
    const b = territoryFoodBill(game, p, cfg, t);
    if (b > 0) out[t.id] = b;
  }
  return out;
}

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
      const markers = (p.foundedSettlement || (p.charter === 'compact' && cfg.compact && cfg.compact.markerAtSigning)) ? 3 : 2;
      const spots = mySpots(game, p);
      const settlements = spots.filter(s => s.settlement);
      const camps = spots.filter(s => s.camp);
      // ---- feeding competence (playtest fix) ------------------------------
      // Reserve the coming Winter's food bill (plus charter obligations)
      // before any optional spending: a bot should never end a round
      // planning to starve while a legal alternative exists. Obligations
      // are collected in the same Winter, before feeding.
      const billByTerr = foodBillByTerritory(game, p, cfg);
      let foodReserve = Object.values(billByTerr).reduce((a, b) => a + b, 0);
      // Harvest income lands BEFORE Winter feeding, and its yields are
      // deterministic — net it against the bill so the reserve reflects
      // what the treasury actually has to cover out of pocket.
      let harvestExpected = 0;
      for (const s of settlements) {
        if (E.staffed(game, s.settlement, 'farm')) harvestExpected += cfg.production.farmYield;
        if (E.staffed(game, s.settlement, 'wharf')) harvestExpected += cfg.production.wharfYield;
        const cov = E.covenantOf(game, s.region);
        if (cov && cov.policy === 'establishment' && cov.holder === p.id) {
          harvestExpected += s.settlement.control * s.settlement.residents.length; // Establishment tax
        }
      }
      for (const nv of Object.values(game.natives)) {
        if (nv.alliedTo === p.id) harvestExpected += cfg.production.nativeAllianceHarvestYield;
      }
      // The packet boat's settler arrives at Harvest and eats this Winter.
      if (p.hasLanded && spots.length) {
        const first = spots[0];
        if (first.camp || !E.staffed(game, first.settlement, 'farm')) foodReserve += cfg.winter.feedingCostPerPerson;
      }
      const effCharter = p.charter || P.charter;
      let royalFine = 0;
      if (effCharter === 'royal') {
        const totalControl = settlements.reduce((n, s) => n + s.settlement.control, 0);
        royalFine = Math.max(0, settlements.length - totalControl);
      }
      const floorNow = () => Math.max(0, foodReserve - harvestExpected) + royalFine +
        (effCharter === 'company'
          ? Math.max(cfg.charters.companyDividendMin, Math.floor(Math.max(0, money) / 10) * cfg.charters.companyDividendPerFull10)
          : 0);
      // If a crossing is likely this round, pre-reserve the arrivals' food
      // too (Starving Time rates on a first landing) so earlier steps in
      // this same plan cannot spend the food money.
      const expectingVoyage = game.round >= P.sailNotBefore && p.home >= P.sailAtHome && !camps.length;
      if (expectingVoyage) {
        const n = Math.min(p.home, E.crossingCapacity(game, p));
        foodReserve += n * cfg.winter.feedingCostPerPerson * (p.hasLanded ? 1 : cfg.winter.starvingTimeMultiplier);
      }
      const push = (intent, estCost = 0, opts = {}) => {
        if (intents.length >= markers) return false;
        if (estCost > 0 && !opts.essential && money - estCost < floorNow()) return false;
        // While the treasury cannot cover the coming Winter, markers go to
        // earning, not to free actions (missions, migrates) that leave the
        // bill unpaid — starving by choice is never the plan.
        if (estCost === 0 && !opts.essential && intent.action !== 'fundraise' && money < floorNow()) return false;
        intents.push(intent); money -= estCost;
        if (intent.action === 'govern' && intent.mode === 'raise') royalFine = Math.max(0, royalFine - 1);
        if (intent.action === 'build' && intent.kind === 'found') royalFine += 1;
        return true;
      };
      // Push, fundraising first if the reserve floor is the only obstacle.
      const pushFunded = (intent, estCost = 0, opts = {}) => {
        if (push(intent, estCost, opts)) return true;
        if (estCost > 0 && intents.length < markers) {
          push({ action: 'fundraise' }, -6);
          return push(intent, estCost, opts);
        }
        return false;
      };
      const canAfford = (c) => money >= c;
      // Escalating endowment: each Endow action buys one point; the price
      // climbs within the round. Track planned endows for shadow pricing.
      const endowBase = p.churchId === 'dutch' ? cfg.actions.dutchEndowRate : cfg.actions.endowRate;
      let endowsPlanned = 0;
      const nextEndowPrice = () => endowBase + cfg.actions.endowStep * endowsPlanned;
      // Earn first: if the treasury starts the round unable to cover the
      // coming Winter, spend markers fundraising until it can (or the
      // markers run out — Harvest income may still close the gap).
      let earnGuard = 0;
      while (money < floorNow() && intents.length < markers - (expectingVoyage ? 1 : 0) && earnGuard++ < 3) {
        intents.push({ action: 'fundraise' });
        money += Math.round(cfg.actions.fundraiseBase * cfg.actions.fundraiseEraFactors[E.eraOf(game.round)]);
      }

      // 1) Found settlements from ready camps. Feeding competence: never
      //    found a SECOND settlement while an existing one has no staffed
      //    farm — the farm comes first (step 3 builds it this same round).
      const anyUnfedSettlement = settlements.some(s => !E.staffed(game, s.settlement, 'farm'));
      for (const c of camps) {
        const total = c.camp.people + (c.camp.guests ? c.camp.guests.length : 0);
        if (total >= 2 && c.camp.arrivedRound !== game.round && canAfford(cfg.buildings.foundSettlementCost)) {
          if (settlements.length >= 1 && anyUnfedSettlement) continue;
          pushFunded({ action: 'build', kind: 'found', territory: c.terr }, cfg.buildings.foundSettlementCost);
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
          if (dest && !camps.length) {
            const sourceFed = E.staffed(game, s.settlement, 'farm');
            if (push({ action: 'migrate', moves: [{ from: s.terr, to: dest, count: 2 }] })) {
              // Plans resolve in order, so the camp exists when the Found
              // intent runs: found in the same round (sequenced plans).
              // Movers leaving a farm-fed settlement become billable at
              // the new camp — add their food to the reserve.
              if (sourceFed) foodReserve += 2 * cfg.winter.feedingCostPerPerson;
              push({ action: 'build', kind: 'found', territory: dest }, cfg.buildings.foundSettlementCost);
            }
            break;
          }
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
          if (b === 'farm') {
            // A farm deletes its settlement's food bill: it may spend into
            // the reserve, and the reserve shrinks by the bill it removes.
            if (canAfford(cost) && push({ action: 'build', kind: 'building', territory: s.terr, building: b }, cost, { essential: true })) {
              foodReserve -= (billByTerr[s.terr] || 0);
            }
          } else if (canAfford(cost + P.reserve)) {
            push({ action: 'build', kind: 'building', territory: s.terr, building: b }, cost);
          }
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
        // Influence. Each endow buys one point at the escalating price.
        if (!endowed && money > (P.endow ? 20 : 30) && game.round >= (P.endow ? 8 : 10)) {
          const price = nextEndowPrice();
          if (push({ action: 'trade', mode: 'endow', amount: price }, price)) { endowed = true; endowsPlanned++; }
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
      if (intents.length < markers && money > (P.endow ? 24 : 34) && game.round >= (P.endow ? 9 : 11)) {
        // A second point this round is allowed — at the escalated price.
        const price = nextEndowPrice();
        if (push({ action: 'trade', mode: 'endow', amount: price }, price)) endowsPlanned++;
      }
      // 8) Voyages last (committed in Phase 1, resolve in Phase 2; up to
      //    two sailings). Loads are capped by what the player can feed:
      //    passage + the existing reserve + the new arrivals' food must
      //    fit inside money + signing bonus. A second sailing goes to the
      //    same destination (reinforcing the landing) and only with
      //    another full load ready at Home.
      let homeShadow = p.home;
      let voyages = 0;
      let lastTarget = null;
      while (voyages < 2 && intents.length < markers) {
        if (game.round < P.sailNotBefore) break;
        if (homeShadow < P.sailAtHome) break;
        if (myCamps(game, p).length) break; // an unfounded camp blocks more sailings
        if (voyages === 1 && homeShadow < E.crossingCapacity(game, p)) break;
        let target = lastTarget;
        if (!target) { target = this._voyageTarget(game, p, P); if (!target) break; }
        const firstDone = voyages === 0 ? p.firstVoyageDone : true;
        const people = this._affordableLoad(game, p, P, money, homeShadow, foodReserve + royalFine, firstDone);
        if (people <= 0) break;
        intents.push({ action: 'voyage', target, people });
        money -= this._passageFor(game, p, P, people, firstDone);
        homeShadow -= people;
        if (voyages === 1) {
          foodReserve += people * cfg.winter.feedingCostPerPerson * (p.hasLanded ? 1 : cfg.winter.starvingTimeMultiplier);
        }
        lastTarget = target;
        voyages++;
      }
      return intents.slice(0, markers);
    },
    _signingBonus(game, p, P) {
      if (p.charter) return 0;
      const tier = game.round <= 3 ? 'tier1Rounds1to3' : game.round <= 7 ? 'tier2Rounds4to7' : 'tier3Rounds8plus';
      return P.charter === 'company' ? game.cfg.charters.bonusTiers[tier].company
        : P.charter === 'royal' ? game.cfg.charters.bonusTiers[tier].royal
        : P.charter === 'compact' && game.cfg.compact ? (game.cfg.compact.signingBonus || 0) : 0;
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
    _passageFor(game, p, P, n, firstVoyageDone) {
      // Passage as the engine will charge it once the charter is signed.
      const probe = { ...p, charter: p.charter || P.charter, firstVoyageDone: !!firstVoyageDone };
      return E.costs.passageTotal(game.cfg, probe, n);
    },
    _affordableLoad(game, p, P, money, home, reserve, firstVoyageDone) {
      // Largest load whose passage still leaves the Winter reserve covered
      // (existing bill + the new arrivals' own food, at Starving Time
      // rates on a first landing, plus the founding cost of a first camp).
      const cfg = game.cfg;
      const cap = Math.min(home, E.crossingCapacity(game, p));
      const bonus = this._signingBonus(game, p, P);
      const rate = cfg.winter.feedingCostPerPerson * (p.hasLanded ? 1 : cfg.winter.starvingTimeMultiplier);
      for (let n = cap; n >= 1; n--) {
        const passage = this._passageFor(game, p, P, n, firstVoyageDone);
        // Mixed ships: each full group of arrivals brings a minority
        // settler who pays no passage but still eats — reserve for them.
        const minorities = Math.floor(((p.arrivalRemainder || 0) + n) / cfg.passage.minorityPerFull);
        const need = passage + reserve + (n + minorities) * rate + (p.hasLanded ? 0 : cfg.buildings.foundSettlementCost);
        if (money + bonus >= need) return n;
      }
      return 0;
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
      const markers = (p.foundedSettlement || (p.charter === 'compact' && game.cfg.compact && game.cfg.compact.markerAtSigning)) ? 3 : 2;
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
