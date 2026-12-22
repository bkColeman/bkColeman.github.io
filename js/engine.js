window.CCCModules = window.CCCModules || {};
window.CCCModules['engine'] = (function () {
  const module = { exports: {} };
  const exports = module.exports;
  function require(name) { return window.CCCModules[String(name).replace(/^\.\//, '')]; }
'use strict';
// ============================================================================
// Church, Charter & Covenant — INTERACTIVE browser engine.
// Adapted from the headless simulator engine (spec v2.1) by converting the
// game loop and every policy-calling function into generators: a human
// player's decisions are yielded to the UI driver as {kind, playerId, args,
// game} requests; a bot's decisions are answered synchronously by the same
// policy functions with the same arguments as in the simulator. Rules logic
// is otherwise identical (verified by a differential test against the
// simulator engine on all-bot games). Additions marked PRESENTATION-ONLY
// (game.log lines, endgameBreakdown) never influence rules or the RNG.
// All game numbers come from config/numbers.json (loaded as CCC_NUMBERS).
// ============================================================================
const { RNG } = require('./rng');
const D = require('./data');

const ERAS = [null,
  { name: 'Migration', from: 1, to: 4 }, { name: 'Colonization', from: 5, to: 11 },
  { name: 'Awakening', from: 12, to: 14 }];
function eraOf(round) { return round <= 4 ? 1 : round <= 11 ? 2 : 3; }

// ---------------------------------------------------------------- utilities
function otherFaiths(game) {
  const playerFaiths = new Set(game.players.map(p => p.churchId));
  return D.MINORITY_FAITHS.filter(f => !playerFaiths.has(f));
}
// The dissenter pool (spec §9): faiths nobody at the table plays — the
// undrafted churches plus the never-playable faiths. Mixed-ship minorities
// are drawn from here, so a landed minority is never any player's kin.
function dissenterPoolFaiths(game) {
  const playerFaiths = new Set(game.players.map(p => p.churchId));
  const undrafted = D.CHURCHES.map(c => c.id).filter(f => !playerFaiths.has(f));
  return [...undrafted, ...otherFaiths(game)];
}
// BFS distance over printed adjacency (borders + sea/river lanes), spec §5.
function distance(game, a, b) {
  if (a === b) return 0;
  const seen = new Set([a]); let frontier = [a];
  for (let d = 1; d <= 6; d++) {
    const next = [];
    for (const t of frontier) for (const n of D.TERRITORIES[t].adj) {
      if (n === b) return d;
      if (!seen.has(n)) { seen.add(n); next.push(n); }
    }
    frontier = next;
  }
  return Infinity;
}

// ------------------------------------------------------------- construction
function createGame({ cfg, seed, playerSpecs }) {
  const rng = new RNG(seed);
  const game = {
    cfg, rng, seed, round: 1, finished: false, endRound: null,
    finalRoundActive: false, finalRoundPending: false,
    firstPlayerIdx: 0, log: [],
    regionsInPlay: D.REGION_ORDER.slice(0, playerSpecs.length + 1),
    players: [], territories: {},
    exodus: {}, frontierPool: [],
    ledger: { initial: 0, created: 0, removed: 0 },
    stats: { boils: 0, covenantsSet: 0, covenantsFallen: 0, voyages: 0, starvations: 0, fizzles: 0,
             exilesProduced: 0, draftedPicks: 0, starvationsByPlayer: {}, revivalPlaced: 0, neutralFounded: 0,
             minoritiesLanded: 0, minoritiesStarved: 0, minoritiesConverted: 0,
             pressureGained: 0, exposedWinters: 0, minorityWinters: 0, boilsByEra: { 1: 0, 2: 0, 3: 0 },
             exposedPreConversion: 0, contestedMigrate: 0, contestedVoyage: 0 }, // exile-flow + contested-claim instrumentation
    // Stage-2 instrumentation (measurement only; no rule reads these):
    // actionSpend[era] counts markers spent by continent; influenceByRound
    // records every player's track Influence after each Winter.
    actionSpend: { 1: { europe: 0, america: 0, voyage: 0 }, 2: { europe: 0, america: 0, voyage: 0 }, 3: { europe: 0, america: 0, voyage: 0 } },
    actionUsage: { 1: {}, 2: {}, 3: {} }, // per-action-name counts by era (measurement only)
    influenceByRound: [],
  };
  game.lockedRegion = game.regionsInPlay[game.regionsInPlay.length - 1]; // v2.1: last region locked until round 5
  for (const rid of D.REGION_ORDER) game.exodus[rid] = [];
  for (const [tid, t] of Object.entries(D.TERRITORIES)) {
    game.territories[tid] = { id: tid, region: t.region, settlement: null, camp: null };
  }
  // Church draft: distinct churches, assigned in the order given by the
  // caller (runner shuffles); policies are the bot objects.
  playerSpecs.forEach((spec, i) => {
    const p = {
      id: i, botName: spec.bot, policy: spec.policy, churchId: spec.church, isHuman: !!spec.human,
      charter: null, money: cfg.start.money, influence: 0,
      home: cfg.start.homePeople, deck: D.buildDeck(spec.church, rng), row: [], tableau: [],
      capacityBonus: 0, foundedSettlement: false, hasLanded: false,
      starvingRound: null, firstVoyageDone: false, royalChurchCredit: false,
      covenants: {}, controlFirsts: {}, firstRegionPending: new Set(),
      endowedThisRound: 0, pendingVoyages: [], firstVoyageRound: null, // stage-2 instrumentation
    };
    // Market pool: 7 DISTINCT cards dealt face-up at setup, never refills
    // (Ben, Dec 2026: no duplicate Invest cards in a pool). Buying a card
    // leaves an empty slot.
    const seenCardIds = new Set();
    for (const card of p.deck) {
      if (p.row.length >= cfg.start.marketPoolSize) break;
      if (seenCardIds.has(card.id)) continue;
      seenCardIds.add(card.id);
      p.row.push(card);
    }
    game.players.push(p);
    game.ledger.initial += p.home;
  });
  return game;
}
function regionUnlocked(game, regionId) {
  return game.regionsInPlay.includes(regionId) &&
    (regionId !== game.lockedRegion || game.round >= 5);
}
function playerOrder(game) {
  const n = game.players.length, out = [];
  for (let i = 0; i < n; i++) out.push(game.players[(game.firstPlayerIdx + i) % n]);
  return out;
}
function churchOf(p) { return D.CHURCH_BY_ID[p.churchId]; }

// ------------------------------------------- interactive decision kit
// decide()/getPlan() are the ONLY places policies are consulted now. For a
// bot they call the policy exactly as the simulator engine did. For a human
// they yield the decision request; the driver resumes the generator with
// the human's answer.
function* decide(game, p, kind, args) {
  if (p.isHuman) {
    const ans = yield { kind, playerId: p.id, args, game };
    return ans;
  }
  switch (kind) {
    case 'charter': return p.policy.chooseCharter(game, p);
    case 'boil': return p.policy.chooseBoil(game, p, args);
    case 'draft': return p.policy.chooseDraft(game, p, args.pool, args.regionId);
    case 'covenant': return p.policy.chooseCovenant(game, p, args.regionId);
    default: throw new Error('unknown decision kind ' + kind);
  }
}
function* getPlan(game, p) {
  if (p.isHuman) {
    const ans = yield { kind: 'plan', playerId: p.id, args: {}, game };
    return ans || [];
  }
  return p.policy.planActions(game, p);
}
// PRESENTATION-ONLY: log helpers (game.log is never read by the rules).
function ptag(p) { return 'P' + (p.id + 1) + ' ' + churchOf(p).name; }
function faithName(f) {
  const c = D.CHURCH_BY_ID[f];
  return c ? c.name.replace(/s$/, '') : (f.charAt(0).toUpperCase() + f.slice(1));
}
function logLine(game, msg) { game.log.push('R' + game.round + ': ' + msg); }
function flags(p) {
  // cfg.churchFlags may override a church's flags (candidate-bend A/Bs in
  // the lab; shipped numbers carry no overrides).
  const base = churchOf(p).flags;
  const o = game_ref && game_ref.cfg.churchFlags && game_ref.cfg.churchFlags[p.churchId];
  return o ? { ...base, ...o } : base;
}

// ------------------------------------------------------------- board reads
function settlementsOf(game, pid) {
  return Object.values(game.territories).filter(t => t.settlement && t.settlement.owner === pid)
    .map(t => t.settlement);
}
function allSettlements(game) {
  return Object.values(game.territories).filter(t => t.settlement).map(t => ({ ...t.settlement, territory: t.id, region: t.region }));
}
function minoritiesIn(s, ownerChurch) { return s.residents.filter(r => r.faith !== ownerChurch); }
function adherentsInRegion(game, regionId, faith) {
  let n = 0;
  for (const t of Object.values(game.territories)) {
    if (t.region !== regionId || !t.settlement) continue;
    n += t.settlement.residents.filter(r => r.faith === faith).length;
  }
  return n;
}
function largestChurch(game, regionId) {
  // Returns player id with most adherents of their own faith, or null.
  let best = null, bestN = 0;
  for (const p of game.players) {
    const n = adherentsInRegion(game, regionId, p.churchId);
    if (n > bestN) { bestN = n; best = p.id; }
  }
  return best;
}
// Staffing (v2.1: roles purely by building staffed; one token type).
// Priority order decides which buildings count as staffed when residents are
// scarce: farm (food) > church > wharf > university.
const STAFF_PRIORITY = ['farm', 'church', 'wharf', 'university'];
function staffed(game, s, building) {
  if (!s.buildings.includes(building)) return false;
  const present = STAFF_PRIORITY.filter(b => s.buildings.includes(b));
  const need = present.indexOf(building) + 1;
  return s.residents.length >= need;
}
function totalPeople(game) {
  let n = 0;
  for (const p of game.players) n += p.home;
  for (const t of Object.values(game.territories)) {
    if (t.camp) n += t.camp.people + (t.camp.guests ? t.camp.guests.length : 0);
    if (t.settlement) n += t.settlement.residents.length;
  }
  for (const rid of Object.keys(game.exodus)) n += game.exodus[rid].length;
  n += game.frontierPool.length;
  return n;
}

// ---------------------------------------------------------- tableau effects
function cardSum(p, kind, key, val) {
  let n = 0;
  for (const c of p.tableau) {
    const e = c.effect;
    if (e.kind === kind && e[key] === val) n += e.amount || 0;
  }
  return n;
}
const discountFor = (p, target) => cardSum(p, 'discount', 'target', target);
const actionBonusFor = (p, action) => cardSum(p, 'actionBonus', 'action', action);
const harvestBonusFor = (p, building) => cardSum(p, 'harvestBonus', 'building', building);
function crossingCapacity(game, p) {
  return game.cfg.passage.baseCrossingCapacity + p.capacityBonus +
    p.tableau.reduce((n, c) => n + (c.effect.kind === 'capacity' ? c.effect.amount : 0), 0);
}

// ------------------------------------------------------------------- costs
const costs = {
  recruitPerPerson(cfg, p) {
    let c = cfg.actions.recruitCostPerPerson + (flags(p).recruitCostly ? cfg.actions.dutchRecruitExtra : 0);
    if (p.charter === 'compact' && cfg.compact && cfg.compact.recruitDiscount) c -= cfg.compact.recruitDiscount; // Compact candidate lever (config)
    return Math.max(1, c - discountFor(p, 'recruit'));
  },
  passagePerPerson(cfg, p) {
    // Compact pays standard passage like everyone else (Ben ruling
    // 2026-11-22: the Compact does not touch passage at all — its identity
    // is no bonus and no obligations).
    return cfg.passage.costPerPerson;
  },
  passageTotal(cfg, p, n) {
    let free = 0;
    if (p.charter === 'compact' && cfg.compact && cfg.compact.freePassage) free = n; // DIAGNOSTIC ONLY (pre-ruling behavior; never a ship candidate — Ben ruled passage out)
    if (flags(p).freePassage) free += cfg.passage.separatistFreePassage; // Separatists: +2 free passage
    if (p.charter === 'company' && !p.firstVoyageDone) free = n;          // Company: first Voyage free
    const paying = Math.max(0, n - free);
    return paying * costs.passagePerPerson(cfg, p);
  },
  buildCost(cfg, p, building) {
    let c = { farm: cfg.buildings.farmCost, wharf: cfg.buildings.wharfCost,
              church: cfg.buildings.churchCost, university: cfg.buildings.universityCost }[building];
    if (building === 'church' && flags(p).cheapChurch) c -= cfg.buildings.anglicanChurchDiscount;
    if (building === 'university' && flags(p).universityDiscount) c -= cfg.buildings.catholicUniversityDiscount || 0; // Catholic bend candidate: Jesuit colleges
    if (building === 'church' && p.royalChurchCredit) return 0; // v2.1: Royal free Church (action still spent)
    return Math.max(0, c - discountFor(p, 'build'));
  },
  governCost(cfg, p, regionId, targetLevel) {
    let c = cfg.govern.costToLevel[targetLevel];
    if (targetLevel === 2) {
      const cov = covenantOf(game_ref, regionId);
      if (!cov || cov.policy === 'toleration') c *= cfg.govern.noCovenantOrTolerationLevel2Multiplier;
    }
    if (p.charter === 'royal' && cfg.charters.royalGovernDiscount) c -= cfg.charters.royalGovernDiscount;
    return Math.max(0, c - discountFor(p, 'govern'));
  },
  draftCost(cfg, p, faith) {
    if (flags(p).freeDraft) return 0; // Quaker bend candidate: dissenters are sheltered free
    if (cfg.draft.tolerationHolderFree && Object.values(p.covenants).includes('toleration')) return 0;
    if (p.charter === 'compact' && cfg.compact && cfg.compact.draftFree) return 0; // Compact candidate lever (config): dissenters make their own way to you
    const kin = faith === p.churchId || flags(p).draftAllKin;
    let c = kin ? cfg.draft.kinCost : cfg.draft.nonKinCost;
    return Math.max(0, c - discountFor(p, 'draft'));
  },
};
let game_ref = null; // set during runGame so costs.governCost can read covenants

function covenantOf(game, regionId) {
  for (const p of game.players) {
    if (p.covenants[regionId]) return { holder: p.id, policy: p.covenants[regionId] };
  }
  return null;
}
function controlCeiling(game, p, regionId) {
  const cov = covenantOf(game, regionId);
  let cap = (cov && (cov.policy === 'establishment' || cov.policy === 'community')) ? 3 : 2;
  if (flags(p).controlCap2) cap = Math.min(cap, 2); // Quakers
  if (flags(p).establishmentGuestFriction && cov && cov.policy === 'establishment' && cov.holder !== p.id) {
    cap = Math.min(cap, 1); // Catholics inside another faith's Establishment
  }
  return cap;
}

// -------------------------------------------------------------- charter sign
function signCharter(game, p, charterId) {
  const cfg = game.cfg;
  p.charter = charterId;
  const tier = game.round <= 3 ? 'tier1Rounds1to3' : game.round <= 7 ? 'tier2Rounds4to7' : 'tier3Rounds8plus';
  if (charterId === 'company') p.money += cfg.charters.bonusTiers[tier].company;
  if (charterId === 'royal') { p.money += cfg.charters.bonusTiers[tier].royal; p.royalChurchCredit = true; }
  if (charterId === 'compact' && cfg.compact && cfg.compact.signingBonus) p.money += cfg.compact.signingBonus; // candidate lever (config-driven; 0 = spec §4: no bonus, no obligations)
  logLine(game, ptag(p) + ' signed the ' + charterId.charAt(0).toUpperCase() + charterId.slice(1) + ' Charter.');
}

// ============================================================ PHASE 1: actions
// Simultaneous selection: every bot plans from the same round-start state;
// intents then resolve in player order (v2.1: four phases; Voyage intents are
// only committed here and resolve in Phase 2).
const EUROPE_ACTIONS = ['recruit', 'fundraise', 'invest', 'voyage'];
const AMERICA_ACTIONS = ['build', 'trade', 'mission', 'govern', 'migrate'];
// Action allotment (simplification package): before first landing, 2 Europe
// actions and no America actions; from the round after first landing,
// 1 Europe + 2 America, permanently. Each action at most once per round
// (no doubling). Europe actions touch only the player's own state (money,
// Home, personal market pool), so Europe resolution is truly simultaneous:
// the order players' Europe intents resolve in cannot change any outcome
// (proven by test/simultaneity.js). America intents resolve in player
// order (rotating First Player) for contested claims, each player's own
// America intents in their planned sequence (Migrate->Build same round).
function actionAllotment(p) {
  return p.hasLanded ? { europe: 1, america: 2 } : { europe: 2, america: 0 };
}
function* phaseActions(game) {
  const plans = new Map();
  for (const p of game.players) {
    p.endowedThisRound = 0;
    plans.set(p.id, (yield* getPlan(game, p)) || []);
  }
  // Validate each plan against the allotment + once-per-round, splitting
  // into Europe and America intents (planned order preserved within each).
  const validated = new Map();
  for (const p of game.players) {
    const allot = actionAllotment(p);
    const used = { europe: 0, america: 0 };
    const seen = new Set();
    const eu = [], am = [];
    for (const intent of plans.get(p.id)) {
      const continent = EUROPE_ACTIONS.includes(intent.action) ? 'europe'
        : AMERICA_ACTIONS.includes(intent.action) ? 'america' : null;
      if (!continent || seen.has(intent.action) || used[continent] >= allot[continent]) {
        game.stats.fizzles++;
        continue;
      }
      seen.add(intent.action);
      used[continent]++;
      const bucket = game.actionSpend[eraOf(game.round)];
      if (bucket) bucket[intent.action === 'voyage' ? 'voyage' : continent]++;
      const usage = game.actionUsage[eraOf(game.round)];
      usage[intent.action] = (usage[intent.action] || 0) + 1;
      (continent === 'europe' ? eu : am).push(intent);
    }
    validated.set(p.id, { eu, am });
  }
  // Europe: simultaneous. `game.europeOrder` exists only so the
  // simultaneity test can permute resolution order; outcomes must not move.
  let europePlayers = playerOrder(game);
  if (game.cfg.europePermuteSeed != null) {
    // Test hook (simultaneity proof): resolve Europe intents in a shuffled
    // player order, using a side RNG so the game RNG stream is untouched.
    const side = new RNG(game.cfg.europePermuteSeed * 100003 + game.round * 97 + game.seed);
    europePlayers = side.shuffle([...europePlayers]);
  } else if (game.europeOrder) {
    europePlayers = game.europeOrder.map(id => game.players[id]);
  }
  for (const p of europePlayers) {
    for (const intent of validated.get(p.id).eu) {
      if (intent.action === 'voyage') { p.pendingVoyages.push(intent); continue; }
      if (!executeAction(game, p, intent)) game.stats.fizzles++;
    }
  }
  // America: player order for contested claims; own intents sequenced.
  for (const p of playerOrder(game)) {
    for (const intent of validated.get(p.id).am) {
      if (!executeAction(game, p, intent)) game.stats.fizzles++;
    }
  }
}

function executeAction(game, p, intent) {
  const cfg = game.cfg; // each action at most once per round (no doubling)
  switch (intent.action) {
    case 'recruit': {
      const want = Math.max(0, intent.count | 0);
      const per = costs.recruitPerPerson(cfg, p);
      const room = cfg.start.homeCapacity - p.home;
      let add = Math.min(want, room);
      const paidPeople = Math.min(add, Math.floor(p.money / per));
      add = paidPeople;
      if (add <= 0) return false;
      p.money -= add * per;
      let total = add + (flags(p).recruitBonus ? 1 : 0); // Puritans: +1 person per Recruit
      total = Math.min(total, room);
      p.home += total; game.ledger.created += total;
      return true;
    }
    case 'fundraise': {
      let y = Math.round(cfg.actions.fundraiseBase * cfg.actions.fundraiseEraFactors[eraOf(game.round)]);
      if (flags(p).fundraiseLess) y -= cfg.actions.separatistFundraisePenalty;
      y += actionBonusFor(p, 'fundraise');
      p.money += Math.max(0, y);
      return true;
    }
    case 'invest': {
      if (intent.mode === 'capacity') {
        if (p.money < cfg.passage.capacityUpgradeCost) return false;
        p.money -= cfg.passage.capacityUpgradeCost;
        p.capacityBonus += cfg.passage.capacityUpgradeSize;
        return true;
      }
      const card = p.row[intent.rowIndex | 0];
      if (!card || p.tableau.length >= cfg.start.tableauSlots) return false;
      let c = card.cost - discountFor(p, 'invest') - (flags(p).investDiscount ? 2 : 0) - (p.charter === 'company' ? (cfg.charters.companyInvestDiscount || 0) : 0);
      c = Math.max(0, c);
      if (p.money < c) return false;
      p.money -= c;
      p.row.splice(intent.rowIndex | 0, 1);
      p.tableau.push(card);
      // No refill: the market pool only shrinks (playtest tweak).
      return true;
    }
    case 'build': return execBuild(game, p, intent);
    case 'trade': return execTrade(game, p, intent);
    case 'mission': return execMission(game, p, intent);
    case 'govern': return execGovern(game, p, intent);
    case 'migrate': return execMigrate(game, p, intent);
    default: return false;
  }
}

function execBuild(game, p, intent) {
  const cfg = game.cfg;
  const t = game.territories[intent.territory];
  if (!t || !regionUnlocked(game, t.region)) return false;
  if (intent.kind === 'found') {
    if (!t.camp || t.camp.owner !== p.id || t.settlement) return false;
    if (t.camp.arrivedRound === game.round) return false; // landed people are inactive this round (v2.1)
    const campTotal = t.camp.people + (t.camp.guests ? t.camp.guests.length : 0);
    if (campTotal < 2) return false; // founding needs 2+ of your people standing (spec §3)
    const cost = Math.max(0, cfg.buildings.foundSettlementCost - discountFor(p, 'build'));
    if (p.money < cost) return false;
    p.money -= cost;
    const residents = [];
    for (let i = 0; i < t.camp.people; i++) residents.push({ faith: p.churchId, drafted: false });
    for (const f of (t.camp.guests || [])) residents.push({ faith: f, drafted: false });
    t.settlement = { owner: p.id, buildings: [], control: 0, pressure: 0, residents };
    t.settlement.territory = intent.territory;
    t.camp = null;
    p.influence += cfg.influence.settlement;
    // First settlement in this region: +1 banked at Winter if still held (§12).
    p.regionsSettled = p.regionsSettled || new Set();
    if (!p.regionsSettled.has(t.region)) {
      p.regionsSettled.add(t.region);
      p.firstRegionPending.add(t.region);
    }
    p.foundedSettlement = true;
    logLine(game, ptag(p) + ' founded a settlement at ' + D.TERRITORIES[intent.territory].name + '.');
    return true;
  }
  // construct one building in your settlement (spec §3 Build)
  const s = t.settlement;
  if (!s || s.owner !== p.id || s.buildings.includes(intent.building)) return false;
  if (intent.building === 'university') {
    if (eraOf(game.round) < 2) return false;                       // Colonization era
    if (!s.buildings.includes('church')) return false;             // requires Church in same settlement
    if (s.residents.length < cfg.buildings.universityMinResidents) return false;
  }
  const cost = costs.buildCost(cfg, p, intent.building);
  if (p.money < cost) return false;
  p.money -= cost;
  if (intent.building === 'church' && p.royalChurchCredit) p.royalChurchCredit = false;
  s.buildings.push(intent.building);
  logLine(game, ptag(p) + ' built a ' + intent.building + ' at ' + D.TERRITORIES[intent.territory].name + '.');
  if (intent.building === 'church') p.influence += cfg.influence.church;
  if (intent.building === 'university') p.influence += cfg.influence.university;
  return true;
}

function execTrade(game, p, intent, second) {
  // Trade is Endow only (de-modalized; Native Trade died with the natives).
  // Each Endow action buys exactly ONE Influence point. With Trade taken at
  // most once per round, the old escalating schedule (£4, £6, £8...) can no
  // longer climb within a round — the price is simply the base rate
  // (Dutch Reformed £3). The schedule code stays so the price formula has
  // one home if the action economy ever changes again.
  const cfg = game.cfg;
  if (intent.mode !== 'endow') return false;
  const base = flags(p).endowBetter ? cfg.actions.dutchEndowRate : (p.charter === 'company' && cfg.actions.companyEndowRate != null ? cfg.actions.companyEndowRate : cfg.actions.endowRate);
  const cost = base + cfg.actions.endowStep * p.endowedThisRound;
  if ((intent.amount || 0) < cost || p.money < cost) return false;
  p.money -= cost; p.influence += 1; p.endowedThisRound += 1;
  return true;
}

function playerPresenceNear(game, pid, terrId) {
  // A settlement/camp on the territory itself or an adjacent territory.
  const spots = [terrId, ...D.TERRITORIES[terrId].adj];
  return spots.some(id => {
    const t = game.territories[id];
    return (t.settlement && t.settlement.owner === pid) || (t.camp && t.camp.owner === pid);
  });
}

function missionStrength(game, p, fromTerr) {
  const s = game.territories[fromTerr].settlement;
  let base = 1, isScholar = false;
  if (s && staffed(game, s, 'university')) { base = 2; isScholar = true; }
  return { base, isScholar };
}
function execMission(game, p, intent, second) {
  // Convert-only (natives cut): convert minority residents in your own
  // settlement, local range (own settlement or adjacent territory). A
  // staffed Church sends strength 1; a staffed University (scholar)
  // strength 2; Era 3 Itinerancy lets any settlement send.
  const from = game.territories[intent.from];
  if (!from || !from.settlement || from.settlement.owner !== p.id) return false;
  const s = from.settlement;
  const era3 = eraOf(game.round) === 3;
  const canSend = staffed(game, s, 'church') || staffed(game, s, 'university') || era3;
  if (!canSend) return false;
  let strength = missionStrength(game, p, intent.from).base;
  if (flags(p).missionPlus) strength += 1; // Catholic bend candidate: missions convert +1
  const targetId = intent.target;
  const tt = game.territories[targetId];
  if (!tt) return false;
  if (targetId !== intent.from && !D.TERRITORIES[intent.from].adj.includes(targetId)) return false; // local range only
  if (!tt.settlement || tt.settlement.owner !== p.id) return false;
  const minorities = minoritiesIn(tt.settlement, p.churchId);
  if (!minorities.length) return false;
  const n = Math.min(strength, minorities.length);
  for (let i = 0; i < n; i++) minorities[i].faith = p.churchId;
  game.stats.minoritiesConverted += n;
  return true;
}

function execGovern(game, p, intent) {
  const cfg = game.cfg;
  const t = game.territories[intent.territory];
  if (!t || !t.settlement || t.settlement.owner !== p.id) return false;
  const s = t.settlement;
  // Raise Control only (de-modalized; the boil-over Suppress choice remains).
  if (intent.mode && intent.mode !== 'raise') return false;
  const target = s.control + 1;
  if (target > controlCeiling(game, p, t.region)) return false;
  const cost = costs.governCost(cfg, p, t.region, target);
  if (p.money < cost) return false;
  p.money -= cost;
  s.control = target;
  const key2 = t.region + ':c2', key3 = t.region + ':c3';
  if (target === 2 && !p.controlFirsts[key2]) { p.controlFirsts[key2] = true; p.influence += cfg.influence.firstControl2InRegion; }
  if (target === 3 && !p.controlFirsts[key3]) { p.controlFirsts[key3] = true; p.influence += cfg.influence.firstControl3InRegion; }
  return true;
}

function execMigrate(game, p, intent) {
  // Move up to 6 of your people, each at most 2 territories (v2.1 delta).
  let moved = 0;
  for (const mv of intent.moves || []) {
    if (moved >= 6) break;
    const from = game.territories[mv.from], to = game.territories[mv.to];
    if (!from || !to || !regionUnlocked(game, to.region)) continue;
    if (distance(game, mv.from, mv.to) > 2) continue;
    const count = Math.min(mv.count | 0, 6 - moved);
    for (let i = 0; i < count; i++) {
      if (moveOnePerson(game, p, from, to)) moved++;
    }
  }
  return moved > 0;
}
function moveOnePerson(game, p, from, to) {
  // Validate the destination FIRST so a person is never lost in transit.
  const destOk = (to.settlement && to.settlement.owner === p.id) ||
    (to.camp && to.camp.owner === p.id) || (!to.settlement && !to.camp);
  if (!destOk) { game.stats.contestedMigrate++; return false; } // order decided a contested claim
  // Source: your camp (own-faith people) or your settlement (any resident you shelter).
  let person = null;
  if (from.camp && from.camp.owner === p.id && from.camp.arrivedRound !== game.round &&
      (from.camp.people > 0 || (from.camp.guests && from.camp.guests.length))) {
    if (from.camp.people > 0) { from.camp.people--; person = { faith: p.churchId, drafted: false }; }
    else person = { faith: from.camp.guests.pop(), drafted: false };
    if (from.camp.people === 0 && !(from.camp.guests && from.camp.guests.length)) from.camp = null;
  } else if (from.settlement && from.settlement.owner === p.id && from.settlement.residents.length > 0) {
    person = from.settlement.residents.pop();
  } else return false;
  if (to.settlement && to.settlement.owner === p.id) {
    to.settlement.residents.push(person);
  } else if (to.camp && to.camp.owner === p.id) {
    if (person.faith === p.churchId) to.camp.people++;
    else (to.camp.guests = to.camp.guests || []).push(person.faith);
  } else if (!to.settlement && !to.camp) {
    to.camp = { owner: p.id, people: 0, guests: [], arrivedRound: 0 };
    if (person.faith === p.churchId) to.camp.people = 1;
    else to.camp.guests.push(person.faith);
  } else return false;
  return true;
}

// ============================================================ PHASE 2: voyages
// Committed in Phase 1; resolve in player order (v2.1). Ships arrive the same
// round; landed people are inactive until next round. No ship pieces:
// crossing capacity is a per-player number.
function* phaseVoyages(game) {
  for (const p of playerOrder(game)) {
    const intents = p.pendingVoyages || [];
    p.pendingVoyages = [];
    if (!intents.length) continue;
    if (!p.charter) {
      const ch = yield* decide(game, p, 'charter', {});
      signCharter(game, p, ch);
    }
    // One Voyage action per round at most (no doubling); it is the player's
    // Europe action, so post-landing a crossing is the whole Europe turn.
    for (const intent of intents) sailOnce(game, p, intent);
  }
}
function sailOnce(game, p, intent) {
  let n = Math.min(intent.people | 0, crossingCapacity(game, p), p.home);
  if (n <= 0) { game.stats.fizzles++; return; }
  // Validate the landing BEFORE charging passage (v2.1: if the target was
  // taken earlier this Voyage phase, land elsewhere in the region or the
  // people simply stay Home and no passage is paid).
  let targetId = intent.target;
  let t = game.territories[targetId];
  const taken = t && ((t.settlement && t.settlement.owner !== p.id) || (t.camp && t.camp.owner !== p.id));
  if (!t || !regionUnlocked(game, t.region) || taken ||
      (!t.settlement && !t.camp && !D.TERRITORIES[targetId].traits.includes('landing'))) {
    const region = t ? t.region : null;
    if (taken) game.stats.contestedVoyage++; // order decided a contested landing
    const alt = region ? D.REGION_TERRITORIES[region].find(id => {
      const x = game.territories[id];
      return !x.settlement && !x.camp && D.TERRITORIES[id].traits.includes('landing');
    }) : null;
    if (!alt) return; // stay Home, nothing charged
    targetId = alt; t = game.territories[targetId];
  }
  if (p.money < costs.passageTotal(game.cfg, p, n)) { // shrink load to what's affordable
    while (n > 0 && costs.passageTotal(game.cfg, p, n) > p.money) n--;
    if (n <= 0) { game.stats.fizzles++; return; }
  }
  p.money -= costs.passageTotal(game.cfg, p, n);
  p.home -= n;
  if (t.settlement && t.settlement.owner === p.id) {
    for (let i = 0; i < n; i++) t.settlement.residents.push({ faith: p.churchId, drafted: false });
  } else if (t.camp && t.camp.owner === p.id) {
    t.camp.people += n; t.camp.arrivedRound = game.round;
  } else {
    t.camp = { owner: p.id, people: n, guests: [], arrivedRound: game.round };
  }
  // MIXED SHIPS: minority-faith settlers come ashore with the crossing —
  // see registerArrivals() for the shared rule (Voyages and the packet
  // boat both feed it).
  registerArrivals(game, p, n, t);
  p.hasLanded = true;
  if (p.starvingRound === null) p.starvingRound = game.round; // first Winter after landing is the Starving Time
  if (p.firstVoyageRound === null) p.firstVoyageRound = game.round; // instrumentation
  p.firstVoyageDone = true;
  logLine(game, ptag(p) + ' landed ' + n + ' people at ' + D.TERRITORIES[targetId].name + '.');
  game.stats.voyages++;
}

// MIXED SHIPS (dissenter creation): for every full `passage.minorityPerFull`
// people a player brings to America — by Voyage or by packet boat — one
// minority-faith settler comes ashore at the same destination, drawn from
// the dissenter pool. Minorities are additional people (no passage charged,
// no crossing capacity consumed) and from here on are ordinary resident
// minorities under the existing rules: they work, eat, generate pressure,
// can be converted, and are who a boil-over expels. The per-player remainder
// carries between arrivals (on a physical board: a cube on a 0..N-1 track).
// Minorities are CREATED here, so the people ledger is credited.
function placeMinority(game, t, faith) {
  if (t.settlement) t.settlement.residents.push({ faith, drafted: false });
  else if (t.camp) (t.camp.guests = t.camp.guests || []).push(faith);
}
function registerArrivals(game, p, n, t) {
  const perFull = game.cfg.passage.minorityPerFull;
  if (perFull <= 0 || n <= 0) return;
  const total = (p.arrivalRemainder || 0) + n;
  const due = Math.floor(total / perFull);
  p.arrivalRemainder = total - due * perFull;
  if (due <= 0) return;
  const pool = dissenterPoolFaiths(game);
  for (let i = 0; i < due; i++) {
    placeMinority(game, t, game.rng.pick(pool));
    game.ledger.created++;
    game.stats.minoritiesLanded++;
  }
  logLine(game, due + ' minority settler' + (due > 1 ? 's' : '') + ' came ashore with the crossing at ' + D.TERRITORIES[t.id].name + '.');
}

// ============================================================ PHASE 3: harvest
function phaseHarvest(game) {
  const cfg = game.cfg;
  for (const p of game.players) {
    if (p.home < cfg.start.homeCapacity) { p.home++; game.ledger.created++; } // muster (spec §4)
    if (p.charter === 'compact' && cfg.compact && cfg.compact.musterExtra) { // Compact candidate lever (config): the cause draws volunteers
      const extra = Math.min(cfg.compact.musterExtra, cfg.start.homeCapacity - p.home);
      p.home += extra; game.ledger.created += extra;
    }
  }
  for (const t of Object.values(game.territories)) {
    const s = t.settlement;
    if (!s || s.owner === 'neutral') continue;
    const p = game.players[s.owner];
    if (staffed(game, s, 'farm')) {
      p.money += cfg.production.farmYield + (flags(p).farmBonus ? cfg.production.swedishFarmBonus : 0) + harvestBonusFor(p, 'farm');
    }
    if (staffed(game, s, 'wharf')) {
      let y = cfg.production.wharfYield + (flags(p).wharfBonus ? cfg.production.dutchWharfBonus : 0) + harvestBonusFor(p, 'wharf');
      if (flags(p).wharfTradeBonus) y += cfg.production.quakerWharfTradeBonus || 0; // Quaker bend candidate
      if (p.charter === 'company') y += cfg.production.companyWharfBonus || 0;
      if (flags(p).soleWharfBonus) {
        const others = allSettlements(game).some(x => x.region === t.region && x.owner !== p.id && x.owner !== 'neutral' &&
          x.buildings.includes('wharf') && staffed(game, x, 'wharf'));
        if (!others) y += cfg.production.quakerSoleWharfBonus;
      }
      p.money += y;
    }
    const cov = covenantOf(game, t.region);
    if (cov && cov.policy === 'toleration' && cov.holder === p.id && cfg.production.tolerationHarvestBonus) {
      p.money += cfg.production.tolerationHarvestBonus; // toleration trade-haven income (numbers lever)
    }
    if (cov && cov.policy === 'establishment' && cov.holder === p.id) {
      p.money += s.control * Math.min(s.residents.length, cfg.production.taxResidentCap || 999); // establishment tax
    }
  }
  // Packet boat (v2.1 form): after landing, 1 free settler each Harvest.
  // The packet is an arrival in America, so it feeds the mixed-ships rule
  // (registerArrivals) exactly like a Voyage landing.
  for (const p of game.players) {
    if (!p.hasLanded) continue;
    const mine = settlementsOf(game, p.id);
    if (mine.length) {
      const terrObj = Object.values(game.territories).find(t => t.settlement === mine[0]);
      mine[0].residents.push({ faith: p.churchId, drafted: false });
      game.ledger.created++;
      if (terrObj) registerArrivals(game, p, 1, terrObj);
    } else {
      const campT = Object.values(game.territories).find(t => t.camp && t.camp.owner === p.id);
      if (campT) { campT.camp.people++; game.ledger.created++; registerArrivals(game, p, 1, campT); }
    }
  }
}

// ============================================================ PHASE 4: winter
function* phaseWinter(game) {
  // PRESENTATION-ONLY: Winter report anchors — the UI slices this round's
  // log lines and diffs settlement pressure across the pressure step.
  game.winterReport = { round: game.round, logStart: game.log.length, pressureBefore: {}, pressureAfter: {} };
  for (const t of Object.values(game.territories)) if (t.settlement && t.settlement.owner !== 'neutral') game.winterReport.pressureBefore[t.id] = t.settlement.pressure;
  winterObligations(game);
  winterFeeding(game);
  yield* winterPressure(game);
  for (const t of Object.values(game.territories)) if (t.settlement && t.settlement.owner !== 'neutral') game.winterReport.pressureAfter[t.id] = t.settlement.pressure;
  winterConversions(game);
  yield* winterExodusDraft(game);
  winterRevivalOrFounding(game);
  winterCollapse(game);
  winterBanking(game);
  winterAbandonment(game);
  if (game.round === 4 || game.round === 11) yield* eraBreak(game); // breaks before rounds 5 and 12
  game.winterReport.logEnd = game.log.length;
}

function winterObligations(game) {
  const cfg = game.cfg;
  for (const p of game.players) {
    if (!p.charter) continue;
    if (p.charter === 'company') {
      const due = Math.max(cfg.charters.companyDividendMin, Math.floor(p.money / 10) * cfg.charters.companyDividendPerFull10);
      const paid = Math.min(p.money, due);
      p.money -= paid;
      if (paid < due) p.influence = Math.max(0, p.influence - (due - paid)); // unpaid dividend costs Influence (spec §4)
      if (paid < due) logLine(game, ptag(p) + ' could not pay the full Company dividend and lost Influence.');
    } else if (p.charter === 'royal') {
      const mine = settlementsOf(game, p.id);
      const totalControl = mine.reduce((n, s) => n + s.control, 0);
      const fine = Math.min(cfg.charters.royalFineCap != null ? cfg.charters.royalFineCap : 999, Math.max(0, mine.length - totalControl)); // Crown fine
      const paid = Math.min(p.money, fine);
      p.money -= paid;
      if (paid < fine) p.influence = Math.max(0, p.influence - (fine - paid)); // AMBIGUITY: spec silent; mirrored from Company
      if (paid < fine) logLine(game, ptag(p) + ' could not pay the full Crown fine and lost Influence.');
    } else if (p.charter === 'compact' && cfg.compact && (cfg.compact.winterCovenantIncome || cfg.compact.winterSettlementIncome)) {
      p.money += (cfg.compact.winterCovenantIncome || 0) * Object.keys(p.covenants).length
        + (cfg.compact.winterSettlementIncome || 0) * settlementsOf(game, p.id).length; // Compact candidate levers (config): self-governing colonies fund themselves
    }
    if (flags(p).establishmentGuestFriction) {
      // Catholics inside another faith's Establishment pay extra each Winter.
      for (const s of settlementsOf(game, p.id)) {
        const terr = Object.values(game.territories).find(t => t.settlement === s);
        const cov = covenantOf(game, terr.region);
        if (cov && cov.policy === 'establishment' && cov.holder !== p.id) {
          p.money = Math.max(0, p.money - cfg.winter.catholicEstablishmentExtraPerSettlement);
        }
      }
    }
  }
}

function winterFeeding(game) {
  const cfg = game.cfg;
  for (const p of game.players) {
    const starving = p.starvingRound === game.round;
    const starvBefore = game.stats.starvations;
    const rate = cfg.winter.feedingCostPerPerson * (starving ? cfg.winter.starvingTimeMultiplier : 1);
    const feedGroup = (count, farmFed) => {
      if (count <= 0) return 0; // returns number of people lost
      let billable = count;
      if (farmFed && !starving) billable = 0;
      if (flags(p).feedingDiscount && billable > 0) billable -= Math.floor(count / 3); // Swedish: every 3rd eats free
      const cost = billable * rate;
      if (p.money >= cost) { p.money -= cost; return 0; }
      const affordable = Math.floor(p.money / rate);
      p.money -= affordable * rate;
      const lost = billable - affordable;
      game.stats.starvations += lost;
      game.stats.starvationsByPlayer[p.id] = (game.stats.starvationsByPlayer[p.id] || 0) + lost;
      return lost;
    };
    for (const t of Object.values(game.territories)) {
      if (t.camp && t.camp.owner === p.id) {
        const total = t.camp.people + (t.camp.guests ? t.camp.guests.length : 0);
        let lost = feedGroup(total, false);
        while (lost > 0) { // lose guests (minorities) first, then own people
          if (t.camp.guests && t.camp.guests.length) { t.camp.guests.pop(); game.stats.minoritiesStarved++; }
          else t.camp.people--;
          game.ledger.removed++; lost--;
        }
        if (t.camp.people === 0 && !(t.camp.guests && t.camp.guests.length)) t.camp = null;
      }
      const s = t.settlement;
      if (s && s.owner === p.id) {
        const farmFed = staffed(game, s, 'farm');
        let lost = feedGroup(s.residents.length, farmFed);
        while (lost > 0) { // owner's choice: minorities go first (engine default policy)
          let idx = s.residents.findIndex(r => r.faith !== p.churchId);
          if (idx < 0) idx = s.residents.length - 1;
          if (idx < 0) break;
          if (s.residents[idx].faith !== p.churchId) game.stats.minoritiesStarved++;
          s.residents.splice(idx, 1);
          game.ledger.removed++; lost--;
        }
      }
    }
    if (game.stats.starvations > starvBefore) logLine(game, ptag(p) + ' lost ' + (game.stats.starvations - starvBefore) + ' people to hunger this Winter.');
    if (starving) p.starvingRound = -1; // Starving Time happens once
  }
}

function winterConversions(game) {
  for (const t of Object.values(game.territories)) {
    const s = t.settlement;
    if (!s || s.owner === 'neutral') continue;
    const p = game.players[s.owner];
    if (s.control >= 1 && minoritiesIn(s, p.churchId).length >= 1) game.stats.exposedPreConversion++;
    let n = 0;
    if (staffed(game, s, 'church')) n += 1 + ((flags(p).churchConvertsExtra || flags(p).catholicChurchConvertExtra) ? 1 : 0); // Puritan churches convert +1 extra (Catholic candidate likewise)
    if (staffed(game, s, 'university')) n += 2 + (flags(p).universityConvertExtra ? 1 : 0); // University converts up to 2 (Catholic candidate: 3)
    const cov = covenantOf(game, t.region);
    const controlThreshold = (cov && cov.policy === 'community' && cov.holder === p.id) ? ((game.cfg.rules && game.cfg.rules.communityConvertThreshold) || 1) : 2;
    if (s.control >= controlThreshold && s.control >= 1) n += 1;                     // conversion by pressure (spec §8)
    const minorities = minoritiesIn(s, p.churchId);
    const conv = Math.min(n, minorities.length);
    for (let i = 0; i < conv; i++) minorities[i].faith = p.churchId;
    game.stats.minoritiesConverted += conv;
    if (conv > 0) logLine(game, conv + ' minority resident(s) at ' + D.TERRITORIES[t.id].name + ' converted to ' + churchOf(p).name + '.');
  }
}

function boilThreshold(game, p, regionId) {
  let th = 3;
  const cov = covenantOf(game, regionId);
  if (flags(p).boilAt4) th = 4;                                            // Anglicans
  if (cov && cov.policy === 'community' && cov.holder === p.id) th = 4;    // Community holder
  if (p.charter === 'compact' && game.cfg.compact && game.cfg.compact.boilAt4) th = 4; // Compact bend candidate (config-driven; see config/NOTES.md numbers-1.3.2 search)
  return Math.min(th, 4);                                                  // thresholds never stack (v2.1)
}
function* winterPressure(game) {
  const era = eraOf(game.round);
  for (const t of Object.values(game.territories)) {
    const s = t.settlement;
    if (!s || s.owner === 'neutral') continue;
    const cov = covenantOf(game, t.region);
    if (cov && cov.policy === 'toleration') { s.pressure = 0; continue; }  // no pressure tracked under Toleration
    const p = game.players[s.owner];
    if (minoritiesIn(s, p.churchId).length >= 1) {
      game.stats.minorityWinters++;
      if (s.control >= 1) game.stats.exposedWinters++;
    }
    if (s.control >= 1) {
      let gain = (flags(p).shelterNoPressure ? 0 : minoritiesIn(s, p.churchId).length) + (s.control - 1); // Quaker bend candidate: sheltered minorities generate no pressure
      if (cov && cov.policy === 'establishment' && cov.holder !== p.id) gain += 1; // other faiths under an Establishment
      if (cov && cov.policy === 'establishment' && cov.holder === p.id && game.cfg.rules && game.cfg.rules.establishmentHolderPressure) gain += game.cfg.rules.establishmentHolderPressure; // state church breeds dissent at home too (numbers lever)
      if (flags(p).pressureExtra) gain += 1;                                        // Puritan friction
      if (flags(p).control3Pressure && s.control === 3) gain += 1;                  // Anglican friction
      if (staffed(game, s, 'church')) gain -= 1;
      if (p.charter === 'compact' && game.cfg.compact && game.cfg.compact.minusPressure) gain -= 1; // 1.3.0 Compact bend (config-driven)
      gain = Math.max(0, gain);
      if (era === 3 && s.control === 3) gain *= 2;                                  // New Lights
      s.pressure += gain;
      game.stats.pressureGained += gain;
    }
    // boil-overs
    const th = boilThreshold(game, p, t.region);
    let guard = 0;
    while (s.pressure >= th && guard++ < 10) {
      game.stats.boils++;
      game.stats.boilsByEra[era]++;
      const minorities = minoritiesIn(s, p.churchId);
      const era3 = era === 3;
      const canDepart = minorities.length > 0 || (era3 && s.residents.length > 0);
      let resp = 'standdown';
      if (canDepart || p.money >= game.cfg.actions.boilSuppressCost) {
        resp = yield* decide(game, p, 'boil', { territory: t.id, settlement: s, canDepart });
      }
      if (resp === 'expel' && canDepart) {
        const person = minorities.length ? minorities[0] : s.residents[0];
        s.residents.splice(s.residents.indexOf(person), 1);
        game.exodus[t.region].push(person.faith); // departs into the region's Exodus (spec §8)
        game.stats.exilesProduced++;
        s.pressure -= th;
      } else if (resp === 'suppress' && p.money >= game.cfg.actions.boilSuppressCost) {
        p.money -= game.cfg.actions.boilSuppressCost;
        s.pressure = 0;
      } else {
        s.control = Math.max(0, s.control - 1); // Stand Down
        s.pressure = 0;
      }
      logLine(game, ptag(p) + "'s settlement at " + D.TERRITORIES[t.id].name + ' boiled over: ' +
        (resp === 'expel' ? 'a dissenter departs into the Exodus.' : resp === 'suppress' ? 'suppressed.' : 'stood down — Control falls.'));
      if (resp !== 'expel') break;
    }
  }
}

function draftEligible(game, p, regionId, pool) {
  if (p.charter === 'compact' && game.cfg.compact && game.cfg.compact.draftAnywhere) return true; // Compact candidate lever (config): dissenters travel to the self-governing colony
  const inOrBeside = D.REGION_TERRITORIES[regionId].some(tid => {
    const spots = [tid, ...D.TERRITORIES[tid].adj];
    return spots.some(id => {
      const t = game.territories[id];
      return (t.settlement && t.settlement.owner === p.id) || (t.camp && t.camp.owner === p.id);
    });
  });
  if (inOrBeside) return true;
  return pool.some(f => f === p.churchId); // kin may be reached by sea (spec §9)
}
function placeDrafted(game, p, regionId, faith) {
  const mine = settlementsOf(game, p.id);
  if (!mine.length) return false;
  const regionOf = s => Object.values(game.territories).find(t => t.settlement === s).region;
  // Housing choice (the spec prices the draft pick but does not dictate
  // which of your settlements houses the person): a player holding a
  // Toleration covenant shelters a non-kin exile in that region when they
  // have a settlement there — that is what the policy's endgame pays for,
  // and what a human Toleration player would do. Otherwise the person is
  // housed in your settlement in the region they were expelled from.
  if (faith !== p.churchId) {
    for (const [rid, policy] of Object.entries(p.covenants)) {
      if (policy !== 'toleration') continue;
      const haven = mine.find(s => regionOf(s) === rid);
      if (haven) { haven.residents.push({ faith, drafted: true }); return true; }
    }
  }
  const inRegion = mine.find(s => regionOf(s) === regionId);
  const target = inRegion || mine[0];
  target.residents.push({ faith, drafted: true });
  return true;
}
function* winterExodusDraft(game) {
  for (const regionId of game.regionsInPlay) {
    let pool = game.exodus[regionId];
    if (!pool.length) continue;
    const refugeTerr = D.REGION_TERRITORIES[regionId].find(id => D.TERRITORIES[id].traits.includes('refuge'));
    const refugeOwner = game.territories[refugeTerr].settlement ? game.territories[refugeTerr].settlement.owner : null;
    const order = playerOrder(game).filter(p => draftEligible(game, p, regionId, pool));
    let firstTurn = true, progress = true;
    let guard = 0;
    while (pool.length && progress && guard++ < 50) {
      progress = false;
      for (const p of order) {
        if (!pool.length) break;
        const picks = (firstTurn && refugeOwner === p.id) ? 2 : 1; // Refuge owner: first pick + one extra
        for (let k = 0; k < picks && pool.length; k++) {
          const idx = yield* decide(game, p, 'draft', { pool: pool.slice(), regionId });
          if (idx === null || idx === undefined || !pool[idx]) break;
          const faith = pool[idx];
          const cost = costs.draftCost(game.cfg, p, faith);
          if (p.money < cost) break;
          if (!placeDrafted(game, p, regionId, faith)) break;
          p.money -= cost;
          pool.splice(idx, 1);
          game.stats.draftedPicks++;
          logLine(game, ptag(p) + ' sheltered a ' + faithName(faith) + ' exile from ' + D.REGION_NAMES[regionId] + '.');
          progress = true;
        }
      }
      firstTurn = false;
    }
    game.exodus[regionId] = pool;
  }
  // 2-player Frontier pool draft (v2 §9): either player may draft at standard cost.
  if (game.players.length === 2 && game.frontierPool.length) {
    let progress = true, guard = 0;
    while (game.frontierPool.length && progress && guard++ < 50) {
      progress = false;
      for (const p of playerOrder(game)) {
        if (!game.frontierPool.length) break;
        const idx = yield* decide(game, p, 'draft', { pool: game.frontierPool.slice(), regionId: null });
        if (idx === null || idx === undefined || !game.frontierPool[idx]) continue;
        const faith = game.frontierPool[idx];
        const cost = costs.draftCost(game.cfg, p, faith);
        if (p.money < cost || !settlementsOf(game, p.id).length) continue;
        if (!placeDrafted(game, p, null, faith)) continue;
        p.money -= cost;
        game.frontierPool.splice(idx, 1);
        game.stats.draftedPicks++;
        logLine(game, ptag(p) + ' sheltered a ' + faithName(faith) + ' exile from the Frontier pool.');
        progress = true;
      }
    }
  }
}

function winterRevivalOrFounding(game) {
  const era3 = eraOf(game.round) === 3;
  for (const regionId of game.regionsInPlay) {
    const pool = game.exodus[regionId];
    if (era3) {
      // Revival Harvest: unclaimed exiles + neutral frontier settlements join
      // the lowest-Control player holding a settlement in the region, free.
      const candidates = game.players.filter(p => settlementsOf(game, p.id).some(s =>
        Object.values(game.territories).some(t => t.settlement === s && t.region === regionId)));
      const withPresence = game.players.map(p => ({
        p, n: settlementsOf(game, p.id).filter(s => {
          const t = Object.values(game.territories).find(x => x.settlement === s);
          return t.region === regionId;
        }).reduce((sum, s) => sum + s.control, 0),
        has: settlementsOf(game, p.id).some(s => Object.values(game.territories).find(x => x.settlement === s).region === regionId),
      })).filter(x => x.has);
      void candidates;
      if (withPresence.length) {
        withPresence.sort((a, b) => a.n - b.n);
        const winner = withPresence[0].p;
        game.stats.revivalPlaced += pool.length;
        logLine(game, 'Revival Harvest: ' + pool.length + ' unclaimed exile(s) in ' + D.REGION_NAMES[regionId] + ' joined ' + ptag(winner) + '.');
        for (const faith of pool) placeDrafted(game, winner, regionId, faith);
        game.exodus[regionId] = [];
        for (const t of Object.values(game.territories)) {
          if (t.region === regionId && t.settlement && t.settlement.owner === 'neutral') {
            t.settlement.owner = winner.id;
          }
        }
        continue;
      }
    }
    if (!pool.length) continue;
    if (game.players.length === 2) {
      // 2-player: unclaimed exiles wait in the face-up Frontier pool (spec §9).
      game.frontierPool.push(...pool);
      logLine(game, 'Unclaimed exiles in ' + D.REGION_NAMES[regionId] + ' wait in the Frontier pool.');
      game.exodus[regionId] = [];
      continue;
    }
    // Unclaimed exiles found a neutral frontier settlement (Refuge first).
    const refugeTerr = D.REGION_TERRITORIES[regionId].find(id => D.TERRITORIES[id].traits.includes('refuge'));
    const spots = [refugeTerr, ...D.REGION_TERRITORIES[regionId]];
    const spot = spots.find(id => { const t = game.territories[id]; return !t.settlement && !t.camp; });
    if (spot) {
      game.stats.neutralFounded += pool.length;
      logLine(game, 'Unclaimed exiles founded a frontier settlement at ' + D.TERRITORIES[spot].name + '.');
      game.territories[spot].settlement = {
        owner: 'neutral', buildings: [], control: 0, pressure: 0,
        residents: pool.map(f => ({ faith: f, drafted: false })),
      };
      game.exodus[regionId] = [];
    }
    // else: exiles remain in the pool for next Winter (people conserved).
  }
  // 2-player Revival Harvest draws from the Frontier pool (v2.1 delta).
  if (era3 && game.players.length === 2 && game.frontierPool.length) {
    const withPresence = game.players.map(p => ({
      p, n: settlementsOf(game, p.id).reduce((sum, s) => sum + s.control, 0), has: settlementsOf(game, p.id).length > 0,
    })).filter(x => x.has);
    if (withPresence.length) {
      withPresence.sort((a, b) => a.n - b.n);
      const winner = withPresence[0].p;
      for (const faith of game.frontierPool) placeDrafted(game, winner, null, faith);
      game.frontierPool = [];
    }
  }
}

function winterCollapse(game) {
  for (const regionId of game.regionsInPlay) {
    const cov = covenantOf(game, regionId);
    if (!cov) continue;
    const holder = game.players[cov.holder];
    const holderSettlements = settlementsOf(game, holder.id).filter(s =>
      Object.values(game.territories).find(t => t.settlement === s).region === regionId).length;
    const rivalMax = Math.max(0, ...game.players.filter(p => p.id !== holder.id).map(p =>
      settlementsOf(game, p.id).filter(s => Object.values(game.territories).find(t => t.settlement === s).region === regionId).length));
    const lostPlurality = holderSettlements < rivalMax;
    const lc = largestChurch(game, regionId);
    const rivalHasLC = lc !== null && lc !== holder.id &&
      adherentsInRegion(game, regionId, game.players[lc].churchId) > adherentsInRegion(game, regionId, holder.churchId);
    // Spec: a rival holding 3+ territories at Control 3 breaks the covenant
    // (the engine previously collapsed on ANY single rival Control-3
    // settlement — covenant churn was ~4.4 falls/game as a result).
    const rivalC3 = game.players.some(p => p.id !== holder.id &&
      settlementsOf(game, p.id).filter(s => s.control === 3 &&
        Object.values(game.territories).find(t => t.settlement === s).region === regionId).length >= 3);
    if (holder.charter === 'compact' && game.cfg.compact && game.cfg.compact.neverCollapse) continue; // Compact candidate lever (config)
    if (holderSettlements === 0 || rivalC3 || (!(game.cfg.rules && game.cfg.rules.collapseNoPlurality) && lostPlurality && rivalHasLC)) {
      logLine(game, 'The ' + cov.policy + ' covenant in ' + D.REGION_NAMES[regionId] + ' (' + ptag(holder) + ') has fallen.');
      delete holder.covenants[regionId];
      game.stats.covenantsFallen++;
    }
  }
}

function winterBanking(game) {
  for (const p of game.players) {
    for (const regionId of [...p.firstRegionPending]) {
      const still = settlementsOf(game, p.id).some(s =>
        Object.values(game.territories).find(t => t.settlement === s).region === regionId);
      if (still) p.influence += game.cfg.influence.firstSettlementInRegion;
      p.firstRegionPending.delete(regionId);
      (p.bankedRegions = p.bankedRegions || new Set()).add(regionId);
    }
  }
}

function winterAbandonment(game) {
  for (const t of Object.values(game.territories)) {
    if (t.settlement && t.settlement.residents.length === 0) t.settlement = null; // abandoned (spec §5)
    if (t.camp && t.camp.people === 0 && !(t.camp.guests && t.camp.guests.length)) t.camp = null;
  }
}

// Era-break: majority scoring 4/2 + tiebreak covenant setting (spec §8).
function* eraBreak(game) {
  for (const regionId of game.regionsInPlay) {
    awardMajority(game, regionId, true);
    const cov = covenantOf(game, regionId);
    if (cov) continue;
    const counts = game.players.map(p => ({
      p, n: settlementsOf(game, p.id).filter(s =>
        Object.values(game.territories).find(t => t.settlement === s).region === regionId).length,
    }));
    const max = Math.max(...counts.map(c => c.n));
    if (max <= 0) continue;
    const tied = counts.filter(c => c.n === max);
    if (tied.length < 2) continue;
    tied.sort((a, b) =>
      adherentsInRegion(game, regionId, b.p.churchId) - adherentsInRegion(game, regionId, a.p.churchId) ||
      totalControlIn(game, b.p, regionId) - totalControlIn(game, a.p, regionId));
    const winner = tied[0].p;
    if (covenantEligible(game, winner, regionId)) {
      const policy = yield* decide(game, winner, 'covenant', { regionId });
      if (policy) setCovenant(game, winner, regionId, policy);
    }
  }
}
function totalControlIn(game, p, regionId) {
  return settlementsOf(game, p.id).filter(s =>
    Object.values(game.territories).find(t => t.settlement === s).region === regionId)
    .reduce((n, s) => n + s.control, 0);
}
function awardMajority(game, regionId, toTrack) {
  const ranked = game.players.map(p => ({ p, n: adherentsInRegion(game, regionId, p.churchId) }))
    .filter(x => x.n > 0).sort((a, b) => b.n - a.n);
  if (!ranked.length) return;
  const first = ranked.filter(x => x.n === ranked[0].n);
  for (const x of first) x.p.influence += game.cfg.influence.majorityFirst;
  if (!game.finished) logLine(game, 'Largest Church in ' + D.REGION_NAMES[regionId] + ': ' + first.map(x => ptag(x.p)).join(', ') + ' (+' + game.cfg.influence.majorityFirst + ' Influence).');
  if (first.length === 1) {
    const rest = ranked.filter(x => x.n < ranked[0].n);
    if (rest.length) {
      const secondN = rest[0].n;
      for (const x of rest.filter(y => y.n === secondN)) x.p.influence += game.cfg.influence.majoritySecond;
    }
  }
  void toTrack;
}

// ------------------------------------------------------------ covenant logic
function covenantEligible(game, p, regionId) {
  if (covenantOf(game, regionId)) return false;
  const tokenCap = (p.charter === 'compact' && game.cfg.compact && game.cfg.compact.threeCovenants) ? 3 : 2;
  if (Object.keys(p.covenants).length >= tokenCap) return false; // 2-token hard cap (spec §8; Compact candidate: 3 — config)
  const mine = settlementsOf(game, p.id).filter(s =>
    Object.values(game.territories).find(t => t.settlement === s).region === regionId);
  const cp = game.cfg.compact || {};
  const minSettle = p.charter === 'compact' ? (cp.minSettlements != null ? cp.minSettlements : 2) : 2;
  if (mine.length < minSettle) return false; // settlements in at least 2 territories (Compact may need fewer — config)
  const rivalMax = Math.max(0, ...game.players.filter(x => x.id !== p.id).map(x =>
    settlementsOf(game, x.id).filter(s => Object.values(game.territories).find(t => t.settlement === s).region === regionId).length));
  const tiedOk = game.cfg.rules && game.cfg.rules.covenantTiedOk;
  if (!(p.charter === 'compact' && cp.waivePlurality) && !(tiedOk ? mine.length >= rivalMax : mine.length > rivalMax)) return false; // strict plurality (Compact waives; tiedOk is a numbers lever)
  if (p.charter !== 'compact') {
    const hasChurch = mine.some(s => s.buildings.includes('church'));
    if (!hasChurch) return false;
  }
  return true;
}
function setCovenant(game, p, regionId, policy) {
  p.covenants[regionId] = policy;
  game.stats.covenantsSet++;
  logLine(game, ptag(p) + ' set a ' + policy + ' covenant in ' + D.REGION_NAMES[regionId] + '.');
  if (policy === 'toleration') {
    // Toleration caps Control at 2 for everyone in the region (spec §8).
    for (const t of Object.values(game.territories)) {
      if (t.region === regionId && t.settlement && t.settlement.control > 2) {
        t.settlement.control = 2; t.settlement.pressure = 0;
      }
    }
  }
}
function* covenantDecisionPoints(game) {
  for (const regionId of game.regionsInPlay) {
    if (covenantOf(game, regionId)) continue;
    for (const p of playerOrder(game)) {
      if (covenantEligible(game, p, regionId)) {
        const policy = yield* decide(game, p, 'covenant', { regionId });
        if (policy) { setCovenant(game, p, regionId, policy); break; }
      }
    }
  }
}

// -------------------------------------------------------------- endgame
function endgamePoints(game, p) {
  const cfg = game.cfg;
  let pts = 0;
  const mySettlements = settlementsOf(game, p.id);
  pts += mySettlements.filter(s => s.buildings.includes('university')).length *
    (cfg.endgame.universityEach + (flags(p).universityEndgame ? cfg.endgame.anglicanUniversityExtra : 0));
  pts += Object.keys(p.covenants).length * (cfg.endgame.covenantHeldEach + ((p.charter === 'compact' && cfg.compact && cfg.compact.covenantEndgameExtra) || 0));
  let sheltered = 0;
  for (const s of mySettlements) sheltered += s.residents.filter(r => r.drafted && r.faith !== p.churchId).length;
  pts += Math.min(cfg.endgame.shelteredDissenterCap, sheltered) * cfg.endgame.shelteredDissenterEach;
  for (const [regionId, policy] of Object.entries(p.covenants)) {
    if (policy === 'community') {
      const n = mySettlements.filter(s => Object.values(game.territories).find(t => t.settlement === s).region === regionId).length;
      pts += Math.min(cfg.endgame.communityCap, n * cfg.endgame.communityPerSettlement);
    } else if (policy === 'toleration') {
      let n = 0;
      for (const s of mySettlements) {
        const t = Object.values(game.territories).find(x => x.settlement === s);
        if (t.region === regionId) n += s.residents.filter(r => r.drafted && r.faith !== p.churchId).length;
      }
      pts += Math.min(cfg.endgame.tolerationCap, n * cfg.endgame.tolerationPerShelteredInRegion);
    }
  }
  if (flags(p).settlementEndgame) {
    pts += Math.min(cfg.endgame.swedishCap, Math.max(0, mySettlements.length - 3) * cfg.endgame.swedishPerSettlementAbove3);
  }
  return pts;
}
function largestDenominationPoints(game) {
  const totals = game.players.map(p => ({
    p, n: game.regionsInPlay.reduce((sum, rid) => sum + adherentsInRegion(game, rid, p.churchId), 0),
  })).filter(x => x.n > 0).sort((a, b) => b.n - a.n);
  const out = new Map(game.players.map(p => [p.id, 0]));
  if (!totals.length) return out;
  for (const x of totals.filter(y => y.n === totals[0].n)) out.set(x.p.id, game.cfg.endgame.largestDenominationFirst);
  if (totals.filter(y => y.n === totals[0].n).length === 1) {
    const rest = totals.filter(y => y.n < totals[0].n);
    if (rest.length) for (const x of rest.filter(y => y.n === rest[0].n)) out.set(x.p.id, game.cfg.endgame.largestDenominationSecond);
  }
  return out;
}

// PRESENTATION-ONLY: per-component endgame breakdown for the final scoring
// screen. Mirrors endgamePoints() + largestDenominationPoints() exactly;
// the differential test asserts breakdown.total === endgame + denomination
// for every player of every test game.
function endgameBreakdown(game, p, denominationPts) {
  const cfg = game.cfg;
  const mySettlements = settlementsOf(game, p.id);
  const b = { universities: 0, covenantsHeld: 0, sheltered: 0,
              community: 0, toleration: 0, swedish: 0, denomination: denominationPts || 0 };
  b.universities = mySettlements.filter(s => s.buildings.includes('university')).length *
    (cfg.endgame.universityEach + (flags(p).universityEndgame ? cfg.endgame.anglicanUniversityExtra : 0));
  b.covenantsHeld = Object.keys(p.covenants).length * (cfg.endgame.covenantHeldEach + ((p.charter === 'compact' && cfg.compact && cfg.compact.covenantEndgameExtra) || 0));
  let sheltered = 0;
  for (const s of mySettlements) sheltered += s.residents.filter(r => r.drafted && r.faith !== p.churchId).length;
  b.sheltered = Math.min(cfg.endgame.shelteredDissenterCap, sheltered) * cfg.endgame.shelteredDissenterEach;
  for (const [regionId, policy] of Object.entries(p.covenants)) {
    if (policy === 'community') {
      const n = mySettlements.filter(s => Object.values(game.territories).find(t => t.settlement === s).region === regionId).length;
      b.community += Math.min(cfg.endgame.communityCap, n * cfg.endgame.communityPerSettlement);
    } else if (policy === 'toleration') {
      let n = 0;
      for (const s of mySettlements) {
        const t = Object.values(game.territories).find(x => x.settlement === s);
        if (t.region === regionId) n += s.residents.filter(r => r.drafted && r.faith !== p.churchId).length;
      }
      b.toleration += Math.min(cfg.endgame.tolerationCap, n * cfg.endgame.tolerationPerShelteredInRegion);
    }
  }
  if (flags(p).settlementEndgame) {
    b.swedish = Math.min(cfg.endgame.swedishCap, Math.max(0, mySettlements.length - 3) * cfg.endgame.swedishPerSettlementAbove3);
  }
  b.total = b.universities + b.covenantsHeld + b.sheltered +
            b.community + b.toleration + b.swedish + b.denomination;
  return b;
}

// ------------------------------------------------------------- invariant kit
function checkInvariants(game) {
  const problems = [];
  const cfg = game.cfg;
  for (const p of game.players) {
    if (!Number.isFinite(p.money) || p.money < 0) problems.push(`p${p.id} money ${p.money}`);
    if (!Number.isFinite(p.influence) || p.influence < 0) problems.push(`p${p.id} influence ${p.influence}`);
    if (p.home < 0 || p.home > cfg.start.homeCapacity) problems.push(`p${p.id} home ${p.home}`);
    const tokenCap = (p.charter === 'compact' && cfg.compact && cfg.compact.threeCovenants) ? 3 : 2;
    if (Object.keys(p.covenants).length > tokenCap) problems.push(`p${p.id} covenant tokens >${tokenCap}`);
    if (p.tableau.length > cfg.start.tableauSlots) problems.push(`p${p.id} tableau overflow`);
  }
  for (const t of Object.values(game.territories)) {
    if (t.settlement && t.camp) problems.push(`${t.id} has both settlement and camp`);
    const s = t.settlement;
    if (s) {
      if (s.control < 0 || s.control > 3) problems.push(`${t.id} control ${s.control}`);
      if (s.pressure < 0 || !Number.isFinite(s.pressure)) problems.push(`${t.id} pressure ${s.pressure}`);
      if (s.owner !== 'neutral') {
        const cov = covenantOf(game, t.region);
        if (cov && cov.policy === 'toleration' && s.control > 2) problems.push(`${t.id} control ${s.control} under Toleration`);
      }
    }
    if (t.camp && (t.camp.people < 0)) problems.push(`${t.id} camp people negative`);
  }
  const expected = game.ledger.initial + game.ledger.created - game.ledger.removed;
  const actual = totalPeople(game);
  if (actual !== expected) problems.push(`people not conserved: actual ${actual} expected ${expected}`);
  if (game.round > 14) problems.push(`round ${game.round} beyond 14`);
  return problems;
}

// ---------------------------------------------------------------- game loop
function* runInteractive({ cfg, seed, playerSpecs }) {
  const game = createGame({ cfg, seed, playerSpecs });
  game_ref = game;
  while (!game.finished) {
    game.firstPlayerIdx = (game.round - 1) % game.players.length;
    game.finalRoundActive = game.finalRoundPending;
    yield* phaseActions(game);
    yield* covenantDecisionPoints(game);
    yield* phaseVoyages(game);
    yield* covenantDecisionPoints(game);
    phaseHarvest(game);
    yield* phaseWinter(game);
    game.influenceByRound.push(game.players.map(p => p.influence)); // instrumentation
    // End conditions (spec §1): 40 Influence triggers one final Awakening
    // Round; otherwise the game ends after round 14.
    const anyoneAt40 = game.players.some(p => p.influence >= cfg.influence.trackTrigger);
    if (game.round >= 14 || game.finalRoundActive) {
      game.finished = true; game.endRound = game.round;
    } else if (anyoneAt40 && !game.finalRoundPending) {
      game.finalRoundPending = true;
    }
    game.round++;
  }
  // Final majority scoring at game end (spec §8/§12), then Endgame points.
  for (const regionId of game.regionsInPlay) awardMajority(game, regionId, true);
  const denomPts = largestDenominationPoints(game);
  const breakdown = {};
  const results = game.players.map(p => {
    const endgame = endgamePoints(game, p) + denomPts.get(p.id);
    breakdown[p.id] = endgameBreakdown(game, p, denomPts.get(p.id));
    return {
      player: p.id, bot: p.botName, church: p.churchId, charter: p.charter,
      trackInfluence: p.influence, endgame, total: p.influence + endgame,
      money: p.money, settlements: settlementsOf(game, p.id).length,
    };
  });
  results.sort((a, b) => b.total - a.total);
  return { seed, endRound: game.endRound, results, winner: results[0], stats: game.stats, violations: [], game, breakdown };
}

module.exports = {
  createGame, runInteractive, checkInvariants, eraOf, costs, covenantOf, controlCeiling,
  settlementsOf, adherentsInRegion, largestChurch, staffed, regionUnlocked,
  playerOrder, distance, totalPeople, crossingCapacity, actionAllotment,
  EUROPE_ACTIONS, AMERICA_ACTIONS,
  covenantEligible, endgamePoints, endgameBreakdown, largestDenominationPoints,
  boilThreshold, minoritiesIn, missionStrength, playerPresenceNear,
};

  return module.exports;
})();
