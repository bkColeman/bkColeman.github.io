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
function emptyLanding(game, regionId) {
  return D.REGION_TERRITORIES[regionId].filter(id => {
    const t = game.territories[id];
    return !t.settlement && !t.camp && D.TERRITORIES[id].traits.includes('landing');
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
      // Action split (simplification package): 2 Europe actions before
      // landing; 1 Europe + 2 America from the round after landing. Each
      // action at most once per round. push() enforces both.
      const allot = E.actionAllotment(p);
      const slotsLeft = { europe: allot.europe, america: allot.america };
      const usedActions = new Set();
      const continentOf = a => E.EUROPE_ACTIONS.includes(a) ? 'europe' : 'america';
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
          harvestExpected += s.settlement.control * Math.min(s.settlement.residents.length, cfg.production.taxResidentCap || 999); // Establishment tax
        }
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
        royalFine = Math.min(cfg.charters.royalFineCap != null ? cfg.charters.royalFineCap : 999, Math.max(0, settlements.length - totalControl));
      }
      const campReady = camps.some(c => (c.camp.people + (c.camp.guests ? c.camp.guests.length : 0)) >= 2 && c.camp.arrivedRound !== game.round);
      const americaEssentialReserve =
        (campReady ? cfg.buildings.foundSettlementCost : 0) +
        (settlements.some(x => !E.staffed(game, x.settlement, 'farm')) ? cfg.buildings.farmCost : 0);
      const floorNow = () => Math.max(0, foodReserve - harvestExpected) + royalFine + americaEssentialReserve +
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
        const continent = continentOf(intent.action);
        if (slotsLeft[continent] <= 0 || usedActions.has(intent.action)) return false;
        if (estCost > 0 && !opts.essential && money - estCost < floorNow()) return false;
        // While the treasury cannot cover the coming Winter, actions go to
        // earning, not to free actions (missions, migrates) that leave the
        // bill unpaid — starving by choice is never the plan.
        if (estCost === 0 && !opts.essential && intent.action !== 'fundraise' && money < floorNow()) return false;
        intents.push(intent); money -= estCost;
        slotsLeft[continent]--; usedActions.add(intent.action);
        if (intent.action === 'govern') royalFine = Math.max(0, royalFine - 1);
        if (intent.action === 'build' && intent.kind === 'found') royalFine += 1;
        return true;
      };
      const canAfford = (c) => money >= c;
      const fundraiseYield = () => {
        let y = Math.round(cfg.actions.fundraiseBase * cfg.actions.fundraiseEraFactors[E.eraOf(game.round)]);
        if (p.churchId === 'separatist') y -= cfg.actions.separatistFundraisePenalty;
        return Math.max(0, y);
      };
      const endowPrice = p.churchId === 'dutch' ? cfg.actions.dutchEndowRate : ((p.charter || P.charter) === 'company' && cfg.actions.companyEndowRate != null ? cfg.actions.companyEndowRate : cfg.actions.endowRate);

      // ---- Europe first (shadow money: Europe resolves before America) ---
      // Non-voyage Europe actions are planned before the Voyage so their
      // yield (money, recruits, capacity) counts toward the crossing.
      let homeShadow = p.home;
      const europeCandidates = () => {
        const cands = [];
        if (money < floorNow()) cands.push('fundraise');
        if (!p.hasLanded && p.home >= P.sailAtHome && money < this._fundsNeeded(game, p, P)) cands.push('fundraise');
        if (homeShadow <= 2 && money > E.costs.recruitPerPerson(cfg, p) * 2 + (p.hasLanded ? 6 : 0)) cands.push('recruit');
        if (money < P.fundraiseBelow * [0, 1, 0.75, 0.45][E.eraOf(game.round)]) cands.push('fundraise');
        if (P.investBias > 0 && game.rng.next() < P.investBias && p.row.length && p.tableau.length < cfg.start.tableauSlots) cands.push('invest');
        if (homeShadow < cfg.start.homeCapacity - 1 && canAfford(E.costs.recruitPerPerson(cfg, p) * 2 + P.reserve)) cands.push('recruit');
        cands.push('fundraise');
        return cands;
      };
      const doEuropeAction = (action) => {
        if (action === 'fundraise') {
          if (push({ action: 'fundraise' }, -fundraiseYield())) { money += 0; return true; }
          return false;
        }
        if (action === 'recruit') {
          const per = E.costs.recruitPerPerson(cfg, p);
          const count = Math.min(2, cfg.start.homeCapacity - homeShadow);
          if (count <= 0) return false;
          if (push({ action: 'recruit', count }, per * count)) {
            homeShadow += count + (p.churchId === 'puritan' ? 1 : 0);
            return true;
          }
          return false;
        }
        if (action === 'invest') {
          const idx = p.row.findIndex(c => c.cost <= money - P.reserve);
          if (idx < 0) return false;
          return push({ action: 'invest', rowIndex: idx }, p.row[idx].cost);
        }
        return false;
      };
      const wantsVoyage = this._wantsVoyage(game, p, P);
      // Reserve one Europe slot for the Voyage if a crossing is on.
      let europeGuard = 0;
      while (slotsLeft.europe > (wantsVoyage ? 1 : 0) && europeGuard++ < 4) {
        const before = intents.length;
        for (const cand of europeCandidates()) {
          if (usedActions.has(cand)) continue;
          if (doEuropeAction(cand)) break;
        }
        if (intents.length === before) break;
      }
      // The Voyage itself: load capped by what the player can feed
      // (passage + reserve + arrivals' food, Starving Time rates on a
      // first landing, plus the founding cost).
      if (wantsVoyage && slotsLeft.europe > 0) {
        const target = this._voyageTarget(game, p, P);
        if (target) {
          const people = this._affordableLoad(game, p, P, money, homeShadow, foodReserve + royalFine, p.firstVoyageDone);
          if (people > 0 && push({ action: 'voyage', target, people }, this._passageFor(game, p, P, people, p.firstVoyageDone), { essential: true })) {
            homeShadow -= people;
          }
        }
      }
      // Any Europe slot still free (voyage declined at load time) gets a
      // fallback Europe action rather than going to waste.
      europeGuard = 0;
      while (slotsLeft.europe > 0 && europeGuard++ < 4) {
        const before = intents.length;
        for (const cand of europeCandidates()) {
          if (usedActions.has(cand)) continue;
          if (doEuropeAction(cand)) break;
        }
        if (intents.length === before) break;
      }

      // ---- America (2 actions, sequenced) --------------------------------
      // 1) Found settlements from ready camps. Feeding competence: never
      //    found a SECOND settlement while an existing one has no staffed
      //    farm — the farm comes first.
      const anyUnfedSettlement = settlements.some(s => !E.staffed(game, s.settlement, 'farm'));
      for (const c of camps) {
        const total = c.camp.people + (c.camp.guests ? c.camp.guests.length : 0);
        if (total >= 2 && c.camp.arrivedRound !== game.round && canAfford(cfg.buildings.foundSettlementCost)) {
          if (settlements.length >= 1 && anyUnfedSettlement) continue;
          push({ action: 'build', kind: 'found', territory: c.terr }, cfg.buildings.foundSettlementCost, { essential: true });
        }
      }
      // 2) Spread: migrate 2 residents to an empty neighbouring territory
      //    and found there the same round (sequenced plans; uses both
      //    America actions).
      if (P.spread && slotsLeft.america >= 2 && !usedActions.has('build') && !anyUnfedSettlement) {
        for (const s of settlements) {
          if (s.settlement.residents.length < 4) continue;
          const dest = Object.keys(D.TERRITORIES).find(id => {
            const t = game.territories[id];
            return !t.settlement && !t.camp && t.region === s.region &&
              E.distance(game, s.terr, id) <= 2;
          });
          if (dest && !camps.length) {
            const sourceFed = E.staffed(game, s.settlement, 'farm');
            if (push({ action: 'migrate', moves: [{ from: s.terr, to: dest, count: 2 }] })) {
              if (sourceFed) foodReserve += 2 * cfg.winter.feedingCostPerPerson;
              push({ action: 'build', kind: 'found', territory: dest }, cfg.buildings.foundSettlementCost, { essential: true });
            }
            break;
          }
        }
      }
      // 3) Farm first everywhere (a settlement without one is a feeding
      //    liability; the farm deletes its food bill, so it may spend into
      //    the reserve).
      for (const s of settlements) {
        if (s.settlement.buildings.includes('farm')) continue;
        const cost = E.costs.buildCost(cfg, p, 'farm');
        if (canAfford(cost) && push({ action: 'build', kind: 'building', territory: s.terr, building: 'farm' }, cost, { essential: true })) {
          foodReserve -= (billByTerr[s.terr] || 0);
        }
        break; // Build is once per round now
      }
      // 4) Govern (control personalities) before optional buildings.
      if (P.govern) {
        for (const s of settlements) {
          const target = s.settlement.control + 1;
          if (target > E.controlCeiling(game, p, s.region)) continue;
          const cost = E.costs.governCost(cfg, p, s.region, target);
          if (canAfford(cost + P.reserve) && push({ action: 'govern', mode: 'raise', territory: s.terr }, cost)) break;
        }
      }
      // 5) Missions (missionary personalities): convert minorities at home
      //    or in an adjacent own settlement. No natives anymore — the
      //    missionary engine is conversion + adherent majorities.
      if (P.mission) {
        for (const s of settlements) {
          const hasSender = s.settlement.buildings.includes('church') || s.settlement.buildings.includes('university') || era3(game);
          if (!hasSender) continue;
          const targets = [s.terr, ...D.TERRITORIES[s.terr].adj]
            .map(id => ({ id, t: game.territories[id] }))
            .filter(x => x.t.settlement && x.t.settlement.owner === p.id && minoritiesOf(p, x.t.settlement) > 0)
            .sort((a, b) => minoritiesOf(p, b.t.settlement) - minoritiesOf(p, a.t.settlement));
          if (targets.length && push({ action: 'mission', from: s.terr, target: targets[0].id, targetType: 'residents' })) break;
        }
      }
      // 6) Remaining buildings in personality order (Build once/round).
      if (!usedActions.has('build')) {
        for (const b of P.buildOrder) {
          if (b === 'farm') continue;
          let done = false;
          for (const s of settlements) {
            if (s.settlement.buildings.includes(b)) continue;
            if (b === 'university' && (!s.settlement.buildings.includes('church') || s.settlement.residents.length < cfg.buildings.universityMinResidents)) continue;
            const cost = E.costs.buildCost(cfg, p, b);
            if (canAfford(cost + P.reserve) && push({ action: 'build', kind: 'building', territory: s.terr, building: b }, cost)) { done = true; break; }
          }
          if (done) break;
        }
      }
      // 7) Endow spare money (economist early, everyone eventually:
      //    hoarded money is worth nothing at the Charter Review). Trade is
      //    an America action and buys one point per round now.
      if (money > (P.endow ? 14 : 30) && game.round >= (P.endow ? 6 : 10)) {
        push({ action: 'trade', mode: 'endow', amount: endowPrice }, endowPrice);
      }
      // 7b) Light mission: anyone with a staffed Church/University and 2+
      //     minority residents converts rather than letting pressure build.
      if (slotsLeft.america > 0 && !usedActions.has('mission')) {
        for (const s of settlements) {
          const hasSender = s.settlement.buildings.includes('church') || s.settlement.buildings.includes('university') || era3(game);
          if (hasSender && minoritiesOf(p, s.settlement) >= 2) {
            push({ action: 'mission', from: s.terr, target: s.terr, targetType: 'residents' });
            break;
          }
        }
      }
      // 8) Light Govern for everyone when rich: Control is where tax,
      //    pressure and covenant drama come from. Govern the most populous
      //    settlement first (tax and conversion-by-pressure scale with
      //    residents).
      if (slotsLeft.america > 0 && !usedActions.has('govern')) {
        const byResidents = [...settlements].sort((a, b) => b.settlement.residents.length - a.settlement.residents.length);
        for (const s of byResidents) {
          if (s.settlement.control >= 2) continue;
          const target = s.settlement.control + 1;
          if (target > E.controlCeiling(game, p, s.region)) continue;
          const cost = E.costs.governCost(cfg, p, s.region, target);
          if (money > cost + 4) { push({ action: 'govern', mode: 'raise', territory: s.terr }, cost); break; }
        }
      }
      // 9) Late endow with any America slot still free.
      if (slotsLeft.america > 0 && money > (P.endow ? 18 : 34) && game.round >= (P.endow ? 7 : 11)) {
        push({ action: 'trade', mode: 'endow', amount: endowPrice }, endowPrice);
      }
      return intents;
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
      if (p.hasLanded && P.name !== 'rusher') {
        const residents = mySettlements(game, p).reduce((n, s) => n + s.settlement.residents.length, 0);
        if (residents >= 8 && p.home < E.crossingCapacity(game, p)) return false;
      }
      // Never sail into a camp you cannot found or feed: an unfounded camp
      // blocks further voyages entirely.
      if (myCamps(game, p).length) return false;
      return p.money + this._signingBonus(game, p, P) >= this._fundsNeeded(game, p, P);
    },
    _voyageTarget(game, p, P) {
      // Reinforce own settlement if already landed and spreading is done.
      const settlements = mySettlements(game, p);
      if (settlements.length >= 2 && p.home >= E.crossingCapacity(game, p)) {
        const fed = settlements.filter(s => E.staffed(game, s.settlement, 'farm'));
        const pool = fed.length ? fed : settlements;
        return pool.sort((a, b) => b.settlement.residents.length - a.settlement.residents.length)[0].terr;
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
  rusher:     { name: 'rusher', charter: 'compact', covenant: 'establishment', sailAtHome: 3, sailNotBefore: 1, sailBuffer: 1, reserve: 0, fundraiseBelow: 6, investBias: 0.05, buildOrder: ['farm', 'church', 'wharf'], govern: false, mission: false, spread: true, draftNonKin: false, boil: 'expel', endow: false },
  builder:    { name: 'builder', charter: 'company', covenant: 'establishment', sailAtHome: 3, sailNotBefore: 1, sailBuffer: 4, reserve: 2, fundraiseBelow: 10, investBias: 0.6, buildOrder: ['farm', 'church', 'wharf', 'university'], govern: false, mission: true, spread: true, draftNonKin: false, boil: 'expel', endow: false },
  control:    { name: 'control', charter: 'royal', covenant: 'establishment', sailAtHome: 3, sailNotBefore: 1, sailBuffer: 3, reserve: 2, fundraiseBelow: 10, investBias: 0.15, buildOrder: ['church', 'farm', 'wharf'], govern: true, mission: false, spread: true, draftNonKin: false, boil: 'suppress', endow: false },
  toleration: { name: 'toleration', charter: 'compact', covenant: 'toleration', sailAtHome: 3, sailNotBefore: 1, sailBuffer: 3, reserve: 1, fundraiseBelow: 8, investBias: 0.2, buildOrder: ['farm', 'church', 'wharf'], govern: false, mission: true, spread: true, draftNonKin: true, boil: 'expel', endow: true },
  missionary: { name: 'missionary', charter: 'royal', covenant: 'community', sailAtHome: 3, sailNotBefore: 1, sailBuffer: 3, reserve: 2, fundraiseBelow: 10, investBias: 0.2, buildOrder: ['church', 'farm', 'university', 'wharf'], govern: false, mission: true, spread: true, draftNonKin: false, boil: 'expel', endow: false },
  economist:  { name: 'economist', charter: 'company', covenant: 'establishment', sailAtHome: 3, sailNotBefore: 1, sailBuffer: 2, reserve: 1, fundraiseBelow: 12, investBias: 0.3, buildOrder: ['church', 'wharf', 'farm'], govern: true, mission: false, spread: true, draftNonKin: false, boil: 'expel', endow: true },
};

function randomBot() {
  return {
    name: 'random',
    chooseCharter: (game) => game.rng.pick(['company', 'royal', 'compact']),
    chooseCovenant: (game) => game.rng.pick(['establishment', 'community', 'toleration', null]),
    chooseBoil: (game, p, ctx) => game.rng.pick(ctx.canDepart ? ['expel', 'suppress', 'standdown'] : ['suppress', 'standdown']),
    chooseDraft: (game, p, pool) => (game.rng.next() < 0.5 && pool.length ? game.rng.int(pool.length) : null),
    planActions(game, p) {
      // Random floor: allotment-conforming, each action at most once.
      const allot = E.actionAllotment(p);
      const intents = [];
      const spots = mySpots(game, p);
      const settlements = spots.filter(s => s.settlement);
      const camps = spots.filter(s => s.camp);
      const europePool = [
        () => ({ action: 'recruit', count: 1 + game.rng.int(3) }),
        () => ({ action: 'fundraise' }),
        () => p.row.length ? { action: 'invest', rowIndex: game.rng.int(p.row.length) } : { action: 'fundraise' },
        () => {
          if (p.home < 2) return { action: 'fundraise' };
          const regions = game.regionsInPlay.filter(r => E.regionUnlocked(game, r));
          const spots2 = regions.flatMap(r => emptyLanding(game, r));
          return spots2.length
            ? { action: 'voyage', target: game.rng.pick(spots2), people: Math.min(p.home, 4) }
            : { action: 'fundraise' };
        },
      ];
      const americaPool = [
        () => camps.length ? { action: 'build', kind: 'found', territory: camps[0].terr }
          : settlements.length ? { action: 'build', kind: 'building', territory: settlements[0].terr, building: game.rng.pick(['farm', 'wharf', 'church', 'university']) }
          : { action: 'trade', mode: 'endow', amount: 4 },
        () => settlements.length ? { action: 'govern', mode: 'raise', territory: settlements[0].terr } : { action: 'trade', mode: 'endow', amount: 4 },
        () => settlements.length ? { action: 'mission', from: settlements[0].terr, target: settlements[0].terr, targetType: 'residents' } : { action: 'trade', mode: 'endow', amount: 4 },
        () => ({ action: 'trade', mode: 'endow', amount: 3 + game.rng.int(6) }),
        () => settlements.length ? { action: 'migrate', moves: [{ from: settlements[0].terr, to: D.TERRITORIES[settlements[0].terr].adj[0], count: 1 }] } : { action: 'trade', mode: 'endow', amount: 4 },
      ];
      const draw = (pool, n) => {
        const idx = game.rng.shuffle(pool.map((_, i) => i));
        const seen = new Set();
        for (const i of idx) {
          if (seen.size >= n) break;
          const intent = pool[i]();
          if (seen.has(intent.action)) continue;
          seen.add(intent.action);
          intents.push(intent);
        }
      };
      draw(europePool, allot.europe);
      draw(americaPool, allot.america);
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
