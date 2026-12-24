window.CCCModules = window.CCCModules || {};
window.CCCModules['bots'] = (function () {
  const module = { exports: {} };
  const exports = module.exports;
  function require(name) { return window.CCCModules[String(name).replace(/^\.\//, '')]; }
'use strict';
// Bot policies for the LEANER-AMERICA experiment. Same parameterized
// heuristic skeleton as shipped bots.js, adapted to the presence model:
//  - claim territories by getting 2+ of your people there (voyage loads,
//    migrate pairs); never migrate a claimed territory below 2 owned
//  - build/govern/mission only in claimed territories
//  - no Trade/Endow: spare money goes to buildings and late Govern
//    (endgame Control points); leftover converts at £5=1 automatically
//  - toleration personality drafts non-kin eagerly (sheltering Influence)
//  - economist archetype DIES with Trade; replaced by 'planter'
//    (Company money engine -> farms/churches/universities)
// V5: claim rule is 2+ people OR 1 person + own building (bot migration
// discipline unchanged: never migrate a claimed territory below 2 owned,
// which satisfies the claim under both branches). Bots buy crossing
// capacity when an expedition minimum exceeds base capacity (2p lever).
const D = require('./data');
const E = require('./engine');

const myClaimed = (game, p) => E.claimedBy(game, p.id);
function myPresence(game, p) {
  return Object.values(game.territories).filter(t => t.claim === null && E.ownedIn(t, p.id) > 0);
}
function unclaimedLanding(game, regionId) {
  return D.REGION_TERRITORIES[regionId].filter(id => {
    const t = game.territories[id];
    return t.claim === null && D.TERRITORIES[id].traits.includes('landing');
  });
}
const minoritiesOf = (p, t) => t.residents.filter(r => r.faith !== p.churchId).length;
// V4 mission reach: eligible targets in a territory (engine definition),
// minus sheltered drafted residents in your own Toleration region (bots
// don't convert away their prosperity income).
function missionTargets(game, p, t) {
  const cov = E.covenantOf(game, t.region);
  const ownTol = cov && cov.policy === 'toleration' && cov.holder === p.id;
  return E.missionTargetsIn(game, p, t).filter(r => !(ownTol && r.drafted));
}
function bestMission(game, p, claimed) {
  let best = null;
  for (const t of claimed) {
    const hasSender = E.staffed(game, t, 'church') || E.staffed(game, t, 'university') || E.eraOf(game.round) === 3;
    if (!hasSender) continue;
    for (const id of [t.id, ...D.TERRITORIES[t.id].adj]) {
      const x = game.territories[id];
      const n = missionTargets(game, p, x).length;
      if (!n) continue;
      // prefer own claim, then unclaimed (natives/frontier), then rival claim
      const rank = x.claim === p.id ? 0 : x.claim === null ? 1 : 2;
      const score = rank * 10 - n;
      if (!best || score < best.score) best = { from: t.id, target: x.id, n, score };
    }
  }
  return best;
}

// Feeding-competence: coming Winter's bill. Claimed territory: owner feeds
// all residents unless staffed farm. Unclaimed: own people only.
function foodBill(game, p, cfg) {
  const starving = p.starvingRound === game.round;
  const rate = cfg.winter.feedingCostPerPerson * (starving ? cfg.winter.starvingTimeMultiplier : 1);
  let bill = 0;
  for (const t of Object.values(game.territories)) {
    const swedishTrim = (count) => p.churchId === 'swedish' ? count - Math.floor(count / 3) : count;
    if (t.claim === p.id) {
      // V10: a cash-crop farm earns but does not feed — the bill stands.
      // V11: a feeding farm covers only farmFeedLimit residents; the rest bill.
      if (starving || !E.staffed(game, t, 'farm') || !E.farmFeedsTerritory(game, t)) bill += swedishTrim(t.residents.length) * rate;
      else bill += swedishTrim(Math.max(0, t.residents.length - E.farmFeedLimit(game))) * rate;
    } else if (t.claim === null) {
      const mine = E.ownedIn(t, p.id);
      if (mine) bill += swedishTrim(mine) * rate;
    }
  }
  return bill;
}

function heuristic(P) {
  return {
    name: P.name,
    chooseCharter: () => P.charter,
    chooseCovenant(game, p, regionId) {
      if (P.covenant === 'community' || P.covenant === 'toleration') return P.covenant;
      // V5 bot adaptation (documented, not a rule): Establishment-leaning
      // archetypes with a congregational regional profile — 2+ of their
      // Churches in the region — take Community when offered: its
      // church-conversion + endgame math fits that board. (A minority-
      // presence conjunct was tried first and never fired: church-heavy
      // bots convert their own minorities away.) Only the missionary
      // chose Community before, which capped the policy at ~0.3
      // sets/game regardless of its rules package.
      if (P.communityIfChurches && regionId) {
        const mine = E.claimedInRegion(game, p.id, regionId);
        const churches = mine.filter(t => t.buildings.includes('church')).length;
        if (churches >= P.communityIfChurches) return 'community';
      }
      // Compact archetypes set covenants early via the charter's waivers,
      // long before a 2-church profile exists; for them the trigger is
      // the charter itself (self-governing congregations) + any church.
      if (P.communityIfCompact && regionId && p.charter === 'compact') {
        const mine = E.claimedInRegion(game, p.id, regionId);
        if (mine.some(t => t.buildings.includes('church'))) return 'community';
      }
      return P.covenant;
    },
    chooseBoil(game, p, ctx) {
      if (P.boil === 'suppress' && ctx.canDepart && p.money >= 8) return 'suppress';
      if (ctx.canDepart) return 'expel';
      return p.money >= game.cfg.actions.boilSuppressCost + 3 ? 'suppress' : 'standdown';
    },
    chooseDraft(game, p, pool, regionId) {
      const cfg = game.cfg;
      const holdsToleration = Object.values(p.covenants).includes('toleration');
      let best = null;
      for (let i = 0; i < pool.length; i++) {
        const kin = pool[i] === p.churchId;
        const cost = E.costs.draftCost(cfg, p, pool[i], game, regionId);
        if (p.money < cost) continue;
        // Toleration holder: a sheltered non-kin dissenter is Influence now
        // plus endgame sheltered points — take non-kin before kin.
        if (holdsToleration && !kin && myClaimed(game, p).length) return i;
        if (kin) return i; // kin first, otherwise
        // Toleration build: non-kin dissenters are Influence (sheltering).
        if ((holdsToleration || P.draftNonKin) && best === null && myClaimed(game, p).length) best = i;
        if (best === null && p.money - cost >= 2) {
          const hasLocal = regionId === null
            ? myClaimed(game, p).length > 0
            : E.claimedInRegion(game, p.id, regionId).length > 0;
          if (hasLocal) best = i;
        }
      }
      return best;
    },
    // V14 Prepared Crossing hooks (experiment; the engine only calls
    // these when the arm enables the lever, and both re-check the flag).
    // Founding Build: build a Farm on arrival when the purse still
    // covers the first-winter bill (residents + packet settler, minus
    // any Provisions cover); church-first personalities (missionary)
    // take the Church when the Farm is already there or unaffordable
    // and the Church is not.
    foundingBuild(game, p, t) {
      const cfg = game.cfg;
      if (!cfg.preparedCrossing || !cfg.preparedCrossing.foundingBuild) return null;
      const cover = p.provisionsCover || 0;
      const reserve = Math.max(0, t.residents.length + 1 - cover) * cfg.winter.feedingCostPerPerson;
      const farmCost = E.costs.buildCost(cfg, p, 'farm');
      if (!t.buildings.includes('farm') && p.money - reserve >= farmCost) return 'farm';
      const churchCost = E.costs.buildCost(cfg, p, 'church');
      if (P.buildOrder[0] === 'church' && !t.buildings.includes('church') && p.money - reserve >= churchCost) return 'church';
      return null;
    },
    // Provisions: prepaid cover costs ceil(n/2) to insure n mouths at
    // £1 — buy whenever the purse keeps a £1 buffer after paying.
    provisions(game, p, ctx) {
      const pc = game.cfg.preparedCrossing;
      if (!pc || !pc.provisions) return false;
      return p.money >= ctx.cost + 1;
    },
    planActions(game, p) {
      const cfg = game.cfg;
      const intents = [];
      let money = p.money;
      const allot = E.actionAllotment(p, game);
      const slotsLeft = { europe: allot.europe, america: allot.america };
      const usedActions = new Set();
      const continentOf = a => E.EUROPE_ACTIONS.includes(a) ? 'europe' : 'america';
      const claimed = myClaimed(game, p);
      const presence = myPresence(game, p);
      // ---- feeding competence -------------------------------------------
      let foodReserve = foodBill(game, p, cfg);
      let harvestExpected = 0;
      for (const t of claimed) {
        if (E.staffed(game, t, 'farm')) {
          harvestExpected += E.farmYieldFor(game, t) + (p.charter === 'company' ? (cfg.production.companyFarmBonus || 0) : 0); // V10 printed yield
        }
        const cov = E.covenantOf(game, t.region);
        if (cov && cov.policy === 'establishment' && cov.holder === p.id) {
          harvestExpected += t.control * Math.min(t.residents.length, cfg.production.taxResidentCap || 999);
        }
        if (cov && cov.policy === 'toleration' && cov.holder === p.id) {
          harvestExpected += cfg.production.tolerationHarvestBonus || 0;
        }
      }
      if (p.hasLanded && claimed.length && !claimed.some(t => E.staffed(game, t, 'farm'))) {
        foodReserve += cfg.winter.feedingCostPerPerson; // packet settler eats
      }
      const effCharter = p.charter || P.charter;
      let royalFine = 0;
      if (effCharter === 'royal') {
        const totalControl = claimed.reduce((n, t) => n + t.control, 0);
        royalFine = Math.min(cfg.charters.royalFineCap != null ? cfg.charters.royalFineCap : 999, Math.max(0, claimed.length - totalControl));
      }
      const americaEssentialReserve =
        (claimed.some(t => !t.buildings.includes('farm')) ? cfg.buildings.farmCost : 0);
      const floorNow = () => Math.max(0, foodReserve - harvestExpected) + royalFine + americaEssentialReserve +
        (effCharter === 'company'
          ? Math.max(cfg.charters.companyDividendMin, Math.floor(Math.max(0, money) / 10) * cfg.charters.companyDividendPerFull10)
          : 0);
      const push = (intent, estCost = 0, opts = {}) => {
        const continent = continentOf(intent.action);
        if (slotsLeft[continent] <= 0 || usedActions.has(intent.action)) return false;
        if (estCost > 0 && !opts.essential && money - estCost < floorNow()) return false;
        if (estCost === 0 && !opts.essential && intent.action !== 'fundraise' && money < floorNow()) return false;
        intents.push(intent); money -= estCost;
        slotsLeft[continent]--; usedActions.add(intent.action);
        if (intent.action === 'govern') royalFine = Math.max(0, royalFine - 1);
        return true;
      };
      const canAfford = (c) => money >= c;
      const fundraiseYield = () => {
        let y = Math.round(cfg.actions.fundraiseBase * cfg.actions.fundraiseEraFactors[E.eraOf(game.round)]);
        if (p.churchId === 'separatist') y -= cfg.actions.separatistFundraisePenalty;
        return Math.max(0, y);
      };

      // ---- Europe first ---------------------------------------------------
      let homeShadow = p.home;
      const europeCandidates = () => {
        const cands = [];
        if (voyagePlan && voyagePlan.needsFundraise) cands.push('fundraise');
        if (money < floorNow()) cands.push('fundraise');
        if (!p.hasLanded && !voyagePlan && p.home >= this._minLoad(game, p, P)) cands.push('fundraise');
        if (homeShadow <= 2 && money > E.costs.recruitPerPerson(cfg, p) * 2 + (p.hasLanded ? 6 : 0)) cands.push('recruit');
        if (E.eraOf(game.round) >= 2 && homeShadow <= 3 && money > 10) cands.push('recruit'); // capped yield, still fills ships
        if (money < P.fundraiseBelow * [0, 1, 0.75, 0.45][E.eraOf(game.round)]) cands.push('fundraise');
        if (P.investBias > 0 && money >= 14 && game.rng.next() < P.investBias && p.row.length && p.tableau.length < cfg.start.tableauSlots) cands.push('invest');
        if (homeShadow < cfg.start.homeCapacity - 1 && canAfford(E.costs.recruitPerPerson(cfg, p) * 2 + P.reserve)) cands.push('recruit');
        cands.push('fundraise');
        return cands;
      };
      const doEuropeAction = (action) => {
        if (action === 'fundraise') return push({ action: 'fundraise' }, -fundraiseYield());
        if (action === 'recruit') {
          const era = E.eraOf(game.round);
          const cap = era >= 2 && cfg.actions.recruitCapEra2Plus != null ? cfg.actions.recruitCapEra2Plus : 99;
          const per = era >= 2 && cfg.actions.recruitCostEra2Plus != null ? cfg.actions.recruitCostEra2Plus : E.costs.recruitPerPerson(cfg, p);
          const count = Math.min(2, cap, cfg.start.homeCapacity - homeShadow);
          if (count <= 0) return false;
          if (push({ action: 'recruit', count }, per * count)) {
            homeShadow += Math.min(count + (p.churchId === 'puritan' ? 1 : 0), cap);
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
      const voyagePlan = this._voyagePlan(game, p, P, Math.max(0, foodReserve - harvestExpected) + royalFine);
      const wantsVoyage = !!voyagePlan;
      // V5: if the first-expedition minimum exceeds current crossing
      // capacity (2p lever: minimum 5 > capacity 4), buy capacity first
      // or no voyage can ever sail.
      let capacityBought = false;
      if (!p.hasLanded && (cfg.passage.firstVoyageMinPeople || 0) > E.crossingCapacity(game, p)
          && slotsLeft.europe > 0 && money >= cfg.passage.capacityUpgradeCost) {
        capacityBought = push({ action: 'invest', mode: 'capacity' }, cfg.passage.capacityUpgradeCost, { essential: true });
      }
      // V14 bot adaptation (experiment, gated): with Full-Ship Passage
      // on, a first expedition of fullShipMinPeople+ is cheaper per
      // head — buy the capacity upgrade before the first voyage when
      // the bigger ship is within reach (people nearly aboard and the
      // purse + signing bonus covers upgrade + full-ship passage), so
      // the discount is actually usable. _affordableLoad remains the
      // final arbiter of load size.
      const pcfg = cfg.preparedCrossing;
      if (!capacityBought && pcfg && pcfg.fullShipRate != null && !p.hasLanded
          && E.crossingCapacity(game, p) < (pcfg.fullShipMinPeople || 5)
          && p.home >= (pcfg.fullShipMinPeople || 5) - 1
          && slotsLeft.europe > 0 && money >= cfg.passage.capacityUpgradeCost) {
        const probeP = { ...p, charter: p.charter || P.charter, firstVoyageDone: false };
        const shipCost = E.costs.passageTotal(cfg, probeP, pcfg.fullShipMinPeople || 5);
        if (money + this._signingBonus(game, p, P) >= cfg.passage.capacityUpgradeCost + shipCost + P.sailBuffer) {
          push({ action: 'invest', mode: 'capacity' }, cfg.passage.capacityUpgradeCost, { essential: true });
        }
      }
      // V14 L4 bot adaptation (experiment, gated): builder/planter run
      // the Subscription line — buy one share per round while unlanded
      // (rounds 1..requiredShares) and HOLD the voyage until the share
      // bought this round completes the set (Ben's line: final share +
      // Voyage in the same round, sequential resolution). If a round
      // passes without completing (couldn't afford the share), the hold
      // lapses after round `requiredShares` and the bot sails naturally
      // with sunk shares. Other personalities never buy shares.
      const subCfg = pcfg && pcfg.subscription;
      const subActive = !!(subCfg && !p.hasLanded && (P.name === 'builder' || P.name === 'planter')
          && game.round <= (subCfg.requiredShares || 4) && p.subscriptionShares < (subCfg.requiredShares || 4));
      let subCompletes = false;
      if (subActive && slotsLeft.europe > 0 && money >= (subCfg.shareCost || 4)) {
        const bought = push({ action: 'invest', mode: 'subscription' }, subCfg.shareCost || 4, { essential: true });
        subCompletes = !!(bought && p.subscriptionShares + 1 >= (subCfg.requiredShares || 4));
      }
      const subHoldsVoyage = subActive && !subCompletes;
      // While holding for the Subscription, the companion Europe action
      // is Fundraise (the probe's line): the generic candidate loop
      // otherwise spends it on Recruit/cards and arrives at the sailing
      // round too poor to ship 4 — the bot then sizes the expedition
      // below the minimum and the ship fizzles (measured: natural
      // builder/planter landed R5+ in ~100% of games without this).
      if (subHoldsVoyage && slotsLeft.europe > 0) {
        push({ action: 'fundraise' }, -fundraiseYield());
      }
      // V17 bot adaptation (experiment, gated cfg.lab17.unified):
      // builder/planter run the FOUNDER line — the unified successor
      // of the Subscription line. Both personalities already prefer
      // the Company charter, so the charter lock costs them nothing.
      // Buy one founder share per round while unlanded (rounds 1..3)
      // and HOLD the voyage until the share bought this round
      // completes the set of 3 (final share + Voyage in the same
      // round, sequential resolution); the companion action while
      // holding is Fundraise, as in the V14 line. If a round passes
      // without completing, the hold lapses after round 3 and the bot
      // sails naturally with a partial ladder (partial sets pay
      // partial rungs — nothing is sunk under the unified system).
      const uCfg = cfg.lab17 && cfg.lab17.unified;
      const founderCount = p.ventureShares.filter(s => s === 'self').length;
      const founderActive = !!(uCfg && !p.hasLanded && (P.name === 'builder' || P.name === 'planter')
          && game.round <= 3 && founderCount < 3);
      let founderCompletes = false;
      if (founderActive && slotsLeft.europe > 0 && money >= (uCfg.sharePrice || 4)) {
        const bought = push({ action: 'invest', mode: 'founderShare' }, uCfg.sharePrice || 4, { essential: true });
        founderCompletes = !!(bought && founderCount + 1 >= 3);
      }
      const founderHoldsVoyage = founderActive && !founderCompletes;
      if (founderHoldsVoyage && slotsLeft.europe > 0) {
        push({ action: 'fundraise' }, -fundraiseYield());
      }
      // V15 bot adaptation (experiment, gated): Company shares. CRUDE
      // valuation only — the dividend is £1 per full £10 of the venture's
      // cash, so due ≈ floor(cash/10); a share's slice ≈ due/3; value =
      // slice × winters remaining. Buy when expected yield ≥ price; buy
      // back when the reclaimed slice (or, for the completing share, the
      // whole remaining due stream) is worth ≥ price. Human share
      // pricing is a table judgment this can only bound.
      // cfg.lab15.shareEager (probe-only) zeroes the threshold to
      // manufacture a market for the buy-out probe.
      // V17: the public share market also runs on the unified config
      // (price from cfg.lab17.unified) when lab15 is absent.
      const shCfg = (cfg.lab15 && cfg.lab15.shares)
        || (cfg.lab17 && cfg.lab17.unified ? { price: cfg.lab17.unified.sharePrice || 4 } : null);
      if (shCfg && slotsLeft.europe > (wantsVoyage ? 1 : 0)) {
        const price = shCfg.price || 5;
        const wintersLeft = Math.max(0, 14 - game.round + 1);
        const eager = !!cfg.lab15.shareEager;
        const dueEst = (cash) => Math.max(cfg.charters.companyDividendMin,
          Math.floor(Math.max(0, cash) / 10) * cfg.charters.companyDividendPerFull10);
        let acted = false;
        if (p.charter === 'company') {
          const ext = p.ventureShares.filter(s => typeof s === 'number').length;
          const self = p.ventureShares.filter(s => s === 'self').length;
          if (ext > 0) {
            const due = dueEst(money);
            // V17: completing share = the last self slot (2 of 3 held).
            const value = (self === p.ventureShares.length - 1) ? due * wintersLeft : (due / 3) * wintersLeft;
            if (eager || value >= price) acted = push({ action: 'invest', mode: 'shareBuyback' }, price);
          }
          // V16 (gated cfg.lab16.waiver): buying one of your OWN
          // unissued shares waives that slice of every future dividend
          // (and completing the pair waives the whole due) — valued
          // with the same crude stream estimate as a buy-back.
          // V17: the same self-purchase is intrinsic to the unified
          // system, no lab16 gate.
          if (!acted && ((cfg.lab16 && cfg.lab16.waiver) || (cfg.lab17 && cfg.lab17.unified)) && p.ventureShares.includes(null)) {
            const due = dueEst(money);
            const value = (self === p.ventureShares.length - 1) ? due * wintersLeft : (due / 3) * wintersLeft;
            if (eager || value >= price) acted = push({ action: 'invest', mode: 'shareBuy', target: p.id }, price);
          }
        }
        if (!acted) {
          let best = null, bestYield = 0;
          for (const q of game.players) {
            if (q.id === p.id || q.charter !== 'company') continue;
            if (!q.ventureShares.includes(null)) continue;
            const y = (dueEst(q.money) / 3) * wintersLeft;
            if (y > bestYield) { bestYield = y; best = q; }
          }
          if (best && (eager || bestYield >= price)) {
            push({ action: 'invest', mode: 'shareBuy', target: best.id }, price);
          }
        }
      }
      let europeGuard = 0;
      while (slotsLeft.europe > (wantsVoyage ? 1 : 0) && europeGuard++ < 4) {
        const before = intents.length;
        for (const cand of europeCandidates()) {
          if (usedActions.has(cand)) continue;
          if (doEuropeAction(cand)) break;
        }
        if (intents.length === before) break;
      }
      if (wantsVoyage && !subHoldsVoyage && !founderHoldsVoyage && slotsLeft.europe > 0) {
        const target = this._voyageTarget(game, p, P);
        if (target) {
          const people = this._affordableLoad(game, p, P, money, homeShadow,
            Math.max(0, foodReserve - harvestExpected) + royalFine + P.sailBuffer);
          if (people > 0 && push({ action: 'voyage', target, people }, this._passageFor(game, p, P, people), { essential: true })) {
            homeShadow -= people;
          }
        }
      }
      europeGuard = 0;
      while (slotsLeft.europe > 0 && europeGuard++ < 4) {
        const before = intents.length;
        for (const cand of europeCandidates()) {
          if (usedActions.has(cand)) continue;
          if (doEuropeAction(cand)) break;
        }
        if (intents.length === before) break;
      }

      // ---- America ---------------------------------------------------------
      const anyUnfedClaimed = claimed.some(t => !E.staffed(game, t, 'farm'));
      // 1) Spread-claim: migrate 2 from a claimed territory that keeps its
      //    claim (owned >= 4) into an unclaimed territory, claiming it; build
      //    a farm there the same round if slots/money allow (sequenced).
      if (P.spread && slotsLeft.america >= 1 && !usedActions.has('migrate') && !anyUnfedClaimed) {
        outer:
        for (const src of [...claimed].sort((a, b) => E.ownedIn(b, p.id) - E.ownedIn(a, p.id))) {
          if (E.ownedIn(src, p.id) < 4) continue;
          const dests = Object.values(game.territories)
            .filter(t => t.claim === null && E.regionUnlocked(game, t.region) && E.distance(game, src.id, t.id) <= 2)
            .sort((a, b) => {
              const score = (t) => (E.claimedInRegion(game, p.id, t.region).length < 2 ? 0 : 2)
                + (D.TERRITORIES[t.id].traits.includes('refuge') ? 0 : 1);
              return score(a) - score(b);
            });
          for (const dest of dests) {
            if (push({ action: 'migrate', moves: [{ from: src.id, to: dest.id, count: 2 }] })) {
              if (E.staffed(game, src, 'farm')) foodReserve += 2 * cfg.winter.feedingCostPerPerson;
              const farmCost = E.costs.buildCost(cfg, p, 'farm');
              if (!dest.buildings.includes('farm') && canAfford(farmCost)) {
                push({ action: 'build', kind: 'building', territory: dest.id, building: 'farm' }, farmCost, { essential: true });
              }
              break outer;
            }
          }
        }
      }
      // 2) Claim completion: one more person into a presence territory.
      if (slotsLeft.america > 0 && !usedActions.has('migrate') && presence.length) {
        for (const dest of presence) {
          const src = claimed.find(t => E.ownedIn(t, p.id) >= 3 && E.distance(game, t.id, dest.id) <= 2);
          if (src && push({ action: 'migrate', moves: [{ from: src.id, to: dest.id, count: 1 }] })) break;
        }
      }
      // 3) Farm first in claimed territories lacking one (essential).
      // V10: with printed yields, farm the best land first.
      if (!usedActions.has('build')) {
        const farmOrder = (cfg.production && cfg.production.farmYieldByTerritory)
          ? [...claimed].sort((a, b) => E.farmYieldFor(game, b) - E.farmYieldFor(game, a)) : claimed;
        for (const t of farmOrder) {
          if (t.buildings.includes('farm')) continue;
          const cost = E.costs.buildCost(cfg, p, 'farm');
          if (canAfford(cost) && push({ action: 'build', kind: 'building', territory: t.id, building: 'farm' }, cost, { essential: true })) {
            // farm deletes this territory's food bill (unless Starving Time)
            // V11: only up to farmFeedLimit residents' worth of bill.
            if (p.starvingRound !== game.round) {
              let billable = t.residents.length;
              if (p.churchId === 'swedish') billable -= Math.floor(billable / 3);
              const saved = Math.min(E.farmFeedLimit(game), billable);
              foodReserve = Math.max(0, foodReserve - saved * cfg.winter.feedingCostPerPerson);
            }
          }
          break;
        }
      }
      // 4) Govern (control personalities) before optional buildings.
      if (P.govern) this._tryGovern(game, p, P, claimed, push, canAfford, () => money, 99);
      // 5) Missions (missionary personalities).
      if (P.mission) this._tryMission(game, p, claimed, push);
      // 6) Remaining buildings in personality order.
      if (!usedActions.has('build')) {
        for (const b of P.buildOrder) {
          if (b === 'farm') continue;
          let done = false;
          for (const t of claimed) {
            if (t.buildings.includes(b)) continue;
            if (b === 'university' && (E.eraOf(game.round) < 2 || !t.buildings.includes('church') || t.residents.length < cfg.buildings.universityMinResidents)) continue;
            const cost = E.costs.buildCost(cfg, p, b);
            if (canAfford(cost + P.reserve + (b === 'university' ? 2 : 0)) && push({ action: 'build', kind: 'building', territory: t.id, building: b }, cost)) { done = true; break; }
          }
          if (done) break;
        }
      }
      // 7) Light mission: V4 reach + recruit cap make conversion the cheap
      //    growth path Era 2+; anyone converts a reachable target then.
      if (slotsLeft.america > 0 && !usedActions.has('mission')) {
        const bm = bestMission(game, p, claimed);
        const need = E.eraOf(game.round) >= 2 ? 1 : 2;
        if (bm && bm.n >= need) push({ action: 'mission', from: bm.from, target: bm.target });
      }
      // 8) Light Govern when rich; in Era 3 govern for endgame Control points.
      if (slotsLeft.america > 0 && !usedActions.has('govern')) {
        const era3 = E.eraOf(game.round) === 3;
        this._tryGovern(game, p, P, claimed, push, canAfford, () => money, era3 ? 99 : 2);
      }
      // 9) Reinforce: move people from the largest claimed territory to a
      //    claimed territory that is thin (staffing / claim safety).
      if (slotsLeft.america > 0 && !usedActions.has('migrate') && claimed.length >= 2) {
        const byOwned = [...claimed].sort((a, b) => E.ownedIn(b, p.id) - E.ownedIn(a, p.id));
        const src = byOwned[0], dst = byOwned[byOwned.length - 1];
        if (src !== dst && E.ownedIn(src, p.id) >= 5 && E.ownedIn(dst, p.id) <= 2 &&
            E.distance(game, src.id, dst.id) <= 2) {
          push({ action: 'migrate', moves: [{ from: src.id, to: dst.id, count: 2 }] });
        }
      }
      return intents;
    },
    _tryGovern(game, p, P, claimed, push, canAfford, moneyNow, maxLevel) {
      const byResidents = [...claimed].sort((a, b) => b.residents.length - a.residents.length);
      for (const t of byResidents) {
        const target = t.control + 1;
        if (target > Math.min(maxLevel, E.controlCeiling(game, p, t.region))) continue;
        const cost = E.costs.governCost(game.cfg, p, t.region, target);
        if (canAfford(cost + P.reserve) && moneyNow() > cost + 2) {
          if (push({ action: 'govern', mode: 'raise', territory: t.id }, cost)) return true;
        }
      }
      return false;
    },
    _tryMission(game, p, claimed, push) {
      const bm = bestMission(game, p, claimed);
      if (bm) return push({ action: 'mission', from: bm.from, target: bm.target });
      return false;
    },
    _signingBonus(game, p, P) {
      if (p.charter) return 0;
      const tier = game.round <= 3 ? 'tier1Rounds1to3' : game.round <= 7 ? 'tier2Rounds4to7' : 'tier3Rounds8plus';
      return P.charter === 'company' ? game.cfg.charters.bonusTiers[tier].company
        : P.charter === 'royal' ? game.cfg.charters.bonusTiers[tier].royal : 0;
    },
    _passageFor(game, p, P, n) {
      const probe = { ...p, charter: p.charter || P.charter, firstVoyageDone: p.firstVoyageDone };
      return E.costs.passageTotal(game.cfg, probe, n);
    },
    _minLoad(game, p, P) {
      if (!p.hasLanded) return Math.max(game.cfg.passage.firstVoyageMinPeople || 0, P.sailLoad || 3);
      return P.sailLoad || 3;
    },
    // Largest load whose passage + first-winter feeding + reserve fits in
    // moneyAvail + signing bonus. Feeding counts landed residents incl.
    // packet-boat settler and first-crossing attrition.
    _affordableLoad(game, p, P, moneyAvail, home, reserve) {
      const cfg = game.cfg;
      const cap = Math.min(home, E.crossingCapacity(game, p));
      const bonus = this._signingBonus(game, p, P);
      const rate = cfg.winter.feedingCostPerPerson *
        (p.hasLanded ? 1 : cfg.winter.starvingTimeMultiplier);
      for (let n = cap; n >= 1; n--) {
        const passage = this._passageFor(game, p, P, n);
        const minorities = Math.floor(((p.arrivalRemainder || 0) + n) / cfg.passage.minorityPerFull);
        const landed = p.hasLanded ? n : Math.max(0, n - (cfg.passage.firstVoyageAttrition || 0)) + 1;
        const need = passage + reserve + (landed + minorities) * rate;
        if (moneyAvail + bonus >= need) return n;
      }
      return 0;
    },
    _voyagePlan(game, p, P, reserve) {
      if (game.round < P.sailNotBefore) return null;
      const minLoad = this._minLoad(game, p, P);
      if (p.home < minLoad) return null;
      if (p.hasLanded && P.name !== 'rusher') {
        const residents = myClaimed(game, p).reduce((n, t) => n + t.residents.length, 0);
        if (residents >= 8 && p.home < E.crossingCapacity(game, p)) return null;
      }
      const res = reserve + P.sailBuffer;
      if (this._affordableLoad(game, p, P, p.money, p.home, res) >= minLoad)
        return { needsFundraise: false };
      const fy = Math.max(0, Math.round(game.cfg.actions.fundraiseBase *
        game.cfg.actions.fundraiseEraFactors[E.eraOf(game.round)]) -
        (p.churchId === 'separatist' ? game.cfg.actions.separatistFundraisePenalty : 0));
      if (this._affordableLoad(game, p, P, p.money + fy, p.home, res) >= minLoad)
        return { needsFundraise: true };
      return null;
    },
    _voyageTarget(game, p, P) {
      const claimed = myClaimed(game, p);
      if (claimed.length >= 3 && p.home >= E.crossingCapacity(game, p)) {
        const fed = claimed.filter(t => E.staffed(game, t, 'farm'));
        const pool = fed.length ? fed : claimed;
        return [...pool].sort((a, b) => b.residents.length - a.residents.length)[0].id;
      }
      const regions = game.regionsInPlay.filter(r => E.regionUnlocked(game, r));
      regions.sort((a, b) => {
        const na = E.claimedInRegion(game, p.id, a).length, nb = E.claimedInRegion(game, p.id, b).length;
        return P.spread ? na - nb : nb - na;
      });
      // V16 bot adaptation (gated cfg.lab16.turnBased): under unified
      // turns a declared voyage is PUBLIC — earlier players' ships are
      // already on the table (pendingVoyages) when this player plans,
      // so a landing spot another player has declared for this round
      // is treated as spoken-for. Without this, turn-based bots would
      // collide on targets MORE than simultaneous bots (who at least
      // planned independently), which would mismeasure the model.
      const spokenFor = (game.cfg.lab16 && game.cfg.lab16.turnBased && !game.cfg.lab16.hideDeclarations)
        ? new Set(game.players.filter(q => q.id !== p.id)
            .flatMap(q => (q.pendingVoyages || []).map(v => v.target)))
        : null;
      for (const r of regions) {
        let spots = unclaimedLanding(game, r);
        if (spokenFor) spots = spots.filter(id => !spokenFor.has(id));
        if (spots.length) {
          // prefer Refuge, then presence territories (claim completion)
          const refuge = spots.find(id => D.TERRITORIES[id].traits.includes('refuge'));
          const presenceSpot = spots.find(id => E.ownedIn(game.territories[id], p.id) > 0);
          if (presenceSpot) return presenceSpot;
          // V10 bot adaptation (not a rule): when printed farm yields are
          // configured, bots can SEE the number on the board and price it —
          // land on the best farm land in the region (Refuge breaks ties).
          if (game.cfg.production && game.cfg.production.farmYieldByTerritory) {
            const bestYield = Math.max(...spots.map(id => E.farmYieldFor(game, game.territories[id])));
            const best = spots.filter(id => E.farmYieldFor(game, game.territories[id]) === bestYield);
            return best.includes(refuge) ? refuge : game.rng.pick(best);
          }
          return refuge || game.rng.pick(spots);
        }
      }
      return claimed.length ? claimed[0].id : null;
    },
  };
}

const PERSONALITIES = {
  rusher:     { name: 'rusher', charter: 'compact', covenant: 'establishment', communityIfCompact: true, sailLoad: 2, sailNotBefore: 1, sailBuffer: 1, reserve: 0, fundraiseBelow: 6, investBias: 0.05, buildOrder: ['farm', 'church'], govern: false, mission: false, spread: true, draftNonKin: false, boil: 'expel' },
  builder:    { name: 'builder', charter: 'company', covenant: 'establishment', communityIfChurches: 3, sailLoad: 3, sailNotBefore: 1, sailBuffer: 1, reserve: 1, fundraiseBelow: 8, investBias: 0.35, buildOrder: ['farm', 'university', 'church'], govern: false, mission: true, spread: true, draftNonKin: false, boil: 'expel' },
  control:    { name: 'control', charter: 'royal', covenant: 'establishment', sailLoad: 3, sailNotBefore: 1, sailBuffer: 1, reserve: 0, fundraiseBelow: 8, investBias: 0.15, buildOrder: ['farm', 'church'], govern: true, mission: false, spread: true, draftNonKin: false, boil: 'suppress' },
  toleration: { name: 'toleration', charter: 'compact', covenant: 'toleration', sailLoad: 3, sailNotBefore: 1, sailBuffer: 1, reserve: 0, fundraiseBelow: 7, investBias: 0.2, buildOrder: ['farm', 'church', 'university'], govern: false, mission: true, spread: true, draftNonKin: true, boil: 'expel' },
  missionary: { name: 'missionary', charter: 'royal', covenant: 'community', sailLoad: 3, sailNotBefore: 1, sailBuffer: 1, reserve: 1, fundraiseBelow: 8, investBias: 0.2, buildOrder: ['church', 'farm', 'university'], govern: false, mission: true, spread: true, draftNonKin: false, boil: 'expel' },
  planter:    { name: 'planter', charter: 'company', covenant: 'establishment', communityIfChurches: 1, sailLoad: 3, sailNotBefore: 1, sailBuffer: 1, reserve: 0, fundraiseBelow: 8, investBias: 0.1, buildOrder: ['farm', 'university', 'church'], govern: false, mission: false, spread: true, draftNonKin: false, boil: 'expel' },
};

function randomBot() {
  return {
    name: 'random',
    chooseCharter: (game) => game.rng.pick(['company', 'royal', 'compact']),
    chooseCovenant: (game) => game.rng.pick(['establishment', 'community', 'toleration', null]),
    chooseBoil: (game, p, ctx) => game.rng.pick(ctx.canDepart ? ['expel', 'suppress', 'standdown'] : ['suppress', 'standdown']),
    chooseDraft: (game, p, pool) => (game.rng.next() < 0.5 && pool.length ? game.rng.int(pool.length) : null),
    planActions(game, p) {
      const allot = E.actionAllotment(p, game);
      const intents = [];
      const claimed = myClaimed(game, p);
      const europePool = [
        () => ({ action: 'recruit', count: 1 + game.rng.int(3) }),
        () => ({ action: 'fundraise' }),
        () => (!p.hasLanded && (game.cfg.passage.firstVoyageMinPeople || 0) > E.crossingCapacity(game, p))
          ? { action: 'invest', mode: 'capacity' }
          : p.row.length ? { action: 'invest', rowIndex: game.rng.int(p.row.length) } : { action: 'fundraise' },
        () => {
          if (p.home < Math.max(2, !p.hasLanded ? (game.cfg.passage.firstVoyageMinPeople || 0) : 0)) return { action: 'fundraise' };
          const regions = game.regionsInPlay.filter(r => E.regionUnlocked(game, r));
          const spots = regions.flatMap(r => unclaimedLanding(game, r));
          return spots.length
            ? { action: 'voyage', target: game.rng.pick(spots), people: Math.min(p.home, 4) }
            : { action: 'fundraise' };
        },
      ];
      const americaPool = [
        () => claimed.length
          ? { action: 'build', kind: 'building', territory: claimed[0].id, building: game.rng.pick(['farm', 'church', 'university']) }
          : { action: 'migrate', moves: [] },
        () => claimed.length ? { action: 'govern', mode: 'raise', territory: claimed[0].id } : { action: 'migrate', moves: [] },
        () => claimed.length ? { action: 'mission', from: claimed[0].id, target: claimed[0].id } : { action: 'migrate', moves: [] },
        () => claimed.length && D.TERRITORIES[claimed[0].id].adj.length
          ? { action: 'migrate', moves: [{ from: claimed[0].id, to: D.TERRITORIES[claimed[0].id].adj[0], count: 1 }] }
          : { action: 'migrate', moves: [] },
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
  planter: () => heuristic(PERSONALITIES.planter),
};
module.exports = { BOT_FACTORIES, PERSONALITIES, makeHeuristic };

  return module.exports;
})();
