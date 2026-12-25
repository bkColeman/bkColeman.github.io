window.CCCModules = window.CCCModules || {};
window.CCCModules['engine'] = (function () {
  const module = { exports: {} };
  const exports = module.exports;
  function require(name) { return window.CCCModules[String(name).replace(/^\.\//, '')]; }
'use strict';
// ============================================================================
// Church, Charter & Covenant — INTERACTIVE browser engine (numbers-2.2.1 /
// leaner-0.13). Adapted from the simulator engine by converting the game
// loop and every policy-calling function into generators: a human player's
// decisions are yielded to the UI driver as {kind, playerId, args, game}
// requests; a bot's decisions are answered synchronously by the same policy
// functions with the same arguments as in the simulator. Rules logic is
// otherwise identical (verified by a differential test against the
// simulator engine on all-bot games). Additions marked PRESENTATION-ONLY
// (game.log lines, game.winterReport snapshots, the endgame breakdown
// object) never influence rules or the RNG.
// The package documentation below is the simulator engine's own header.
//
// Package implemented:
//  1. Europe unchanged (Recruit/Fundraise/Invest/Voyage; 2 Europe actions
//     before first landing, 1 Europe + 2 America after; each action once).
//  2. America = FOUR actions: Build, Migrate, Govern, Mission. Trade/Endow
//     CUT. Money converts to Influence only indirectly, plus a one-time
//     endgame conversion at a poor rate (endgame.moneyPerInfluence).
//  3. Buildings: Farm, Church, University ONLY. Wharf CUT (cascade bends in
//     data.js: Quaker migratePlus, Dutch passageDiscount, Company farm bonus).
//  4. Settlements CUT. Presence model: residents are people tokens with an
//     owner (player id | null for unowned minorities | 'neutral') and a
//     faith. 1 of your people in a territory = presence; 2+ = you CLAIM it
//     (exclusive: rivals' own people may not enter; minority residents and
//     drafted dissenters may live there). Singles of different teams coexist
//     in an unclaimed territory; first to 2 claims it and rival singles
//     become minority residents under the claim. (Claim derivation as
//     originally written here — derived/sticky variants — is SUPERSEDED
//     by the V5 claim rule in the header above.) No
//     founding action or cost. Build = one building in a claimed territory.
//     Claiming scores influence.claim (once per territory per player, so
//     claim flicker cannot farm points) + firstClaimInRegion banked at
//     Winter if still claimed there.
//  5. Covenant is a player CHOICE (Establishment / Community / Toleration).
//     Threshold: 2+ claimed territories in region + tied-or-better claimed
//     plurality + Church in region + >= covenant.adherentFloor adherents in
//     region. Compact: 1 claimed, no plurality, no Church, lower floor,
//     covenants score extra. Two tokens. No voluntary change. Collapse:
//     lost plurality AND rival holds Largest Church, OR rival holds 3+
//     territories at Control 3, OR holder has no claimed territory left.
//  6. Govern raises Control (0-3) in your OWN claimed territories. Control 3
//     only in Establishment/Community regions; tax only for the
//     Establishment holder; Toleration caps Control at 2, no pressure.
//     First-Control race points REMOVED; endgame Influence from Control
//     levels held (endgame.control2Each / control3Each, capped).
//  7. Toleration: holder's religion earns NO Influence in that region (no
//     majority points there — holder excluded from that region's ranking;
//     churches built there score 0; adherents there excluded from largest
//     denomination), BUT each non-kin dissenter the holder drafts and houses
//     in that region scores influence.tolerationShelter immediately, plus
//     existing harvest income / free drafting / endgame sheltered bonus.
//     Claim points and University points in the region still score
//     (territorial/educational, not religious — documented choice).
//  8. Otherwise as shipped: feeding (claim owner feeds all residents of a
//     claimed territory; staffed Farm feeds its territory; Starving Time
//     double first winter; in unclaimed territory each player feeds their
//     own people and unowned minorities starve), mixed ships (1 per full 8),
//     Exodus draft, Refuge, round-based eras, trigger + final round, R14
//     backstop, charters/churches/tableau/packet boat/Awakening as before.
// V5 (Ben rulings 2026-12-23):
//  - CLAIM RULE: a territory is claimed by a player with 2+ of their people
//    there, OR 1 of their people + one of THEIR buildings there. A lone
//    person with no building is presence only. Claim lapses when neither
//    condition holds (replaces V2-V4 sticky claims). Buildings carry an
//    owner (buildingOwner): all buildings in a territory belong to one
//    player; when a DIFFERENT holder takes the territory the previous
//    owner's buildings are RAZED (removed). On a lapse to unclaimed,
//    buildings persist inert and their owner may reclaim with 1 person.
//  - ATTRACTION DROPPED: university no longer makes drafting into its
//    region free. University keeps points / learned ministry / scholar.
//  - CONVERSION ROLES: Control >= 2 no longer converts in Winter
//    (rules.controlWinterConversion, default OFF). Conversion belongs to
//    staffed Churches/Universities (passive) and the Mission action.
//  - COMMUNITY PACKAGE (rules.communityPackage, default ON): holder's
//    claimed territories in a Community region generate HALF minority
//    pressure (floor, per territory, on the minority component only);
//    holder's staffed Churches there convert +1 extra each Winter;
//    endgame +1 per Church the holder has in the region (cap 3),
//    replacing the per-claimed-territory Community bonus.
//  - 2-PLAYER RULES: cfg.twoPlayer (if present) is deep-merged over the
//    base config for 2-player games only (runGame). Supports regionCount
//    (rules.regionCount), trigger, expedition minimum, seeding, draft.
// V4 (Ben direction 2026-12-23): Mission as a real growth engine.
//  - Recruit cap: Era 2+ Recruit yields at most actions.recruitCapEra2Plus
//    people per action (candidate 1; Era 1 unchanged; Puritan bonus counts
//    toward the cap). Optional flat Era2+ recruit cost for tuning.
//  - Mission reach: convert an eligible minority/dissenter/native in the
//    church territory OR any adjacent territory, across region borders,
//    regardless of who claims it. Eligible = faith != yours and not a
//    rival's own-faith adherent (no sheep-stealing core population).
//    rules.missionReachAdjacent=false restores V3 own-claim-only targets.
//  - Native seeding variant: rules.nativeSeedPerRegion inert native
//    residents in each in-play region's Refuge territory at setup.
//    Convertible like minority residents (Mission and winter conversion),
//    count toward no one's adherents until converted, self-feed while
//    their territory is unclaimed, fed by claim owner once claimed,
//    generate minority pressure under a claim, never expelled in a boil.
//    No towns/alliance/Purchase/Seize (Ben cut that subsystem).
// ============================================================================
const { RNG } = require('./rng');
const D = require('./data');

const ERAS = [null,
  { name: 'Migration', from: 1, to: 4 }, { name: 'Colonization', from: 5, to: 11 },
  { name: 'Awakening', from: 12, to: 14 }];
function eraOf(round) { return round <= 4 ? 1 : round <= 11 ? 2 : 3; }

function otherFaiths(game) {
  const playerFaiths = new Set(game.players.map(p => p.churchId));
  return D.MINORITY_FAITHS.filter(f => !playerFaiths.has(f));
}
function dissenterPoolFaiths(game) {
  const playerFaiths = new Set(game.players.map(p => p.churchId));
  const undrafted = D.CHURCHES.map(c => c.id).filter(f => !playerFaiths.has(f));
  return [...undrafted, ...otherFaiths(game)];
}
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
  const regionCount = (cfg.rules && cfg.rules.regionCount) || playerSpecs.length + 1;
  const game = {
    cfg, rng, seed, round: 1, finished: false, endRound: null,
    finalRoundActive: false, finalRoundPending: false,
    firstPlayerIdx: 0, log: [],
    regionsInPlay: D.REGION_ORDER.slice(0, regionCount),
    players: [], territories: {},
    exodus: {}, frontierPool: [],
    ledger: { initial: 0, created: 0, removed: 0 },
    stats: { boils: 0, covenantsSet: 0, covenantsFallen: 0, voyages: 0, starvations: 0, fizzles: 0,
             exilesProduced: 0, draftedPicks: 0, starvationsByPlayer: {}, revivalPlaced: 0, neutralFounded: 0,
             minoritiesLanded: 0, minoritiesStarved: 0, minoritiesConverted: 0,
             pressureGained: 0, exposedWinters: 0, minorityWinters: 0, boilsByEra: { 1: 0, 2: 0, 3: 0 },
             exposedPreConversion: 0, contestedMigrate: 0, contestedVoyage: 0,
             covenantsSetByPolicy: { establishment: 0, community: 0, toleration: 0 },
             covenantSetRounds: [], claimsEstablished: 0, claimLapses: 0,
             claimChanges: 0, buildingsRazed: 0,
             convChurch: 0, convUniversity: 0, convControl: 0,
             tolerationShelterPoints: 0, draftedIntoToleration: 0, peopleMoved: 0,
             tolerationProsperityPaid: 0, universitiesBuilt: 0, churchesBuilt: 0,
             tolerationWinters: 0, exilesInTolerationWinters: 0, holderDraftPicks: 0, holderNonKinPicks: 0,
             attritionDeaths: 0, uniBuilders: [], attractionDrafts: 0,
             boilResponses: { expel: 0, suppress: 0, standdown: 0 }, boilResponsesByPlayer: {},
             pressureRelieved: 0, draftRegionWinters: 0, draftContestedWinters: 0, draftPickerSlots: 0,
             migrateFlows: {}, migrateDistSum: 0, migrateMoves: 0,
             firstLanderPlayer: null, firstLandingRoundGame: null, firstLandingTaxPaid: 0, carolinasClaimRound: null,
             growth: { voyage: 0, packet: 0, missionConvert: 0, winterConvert: 0, draft: 0, recruit: 0, muster: 0,
                       nativeMissionConvert: 0, nativeWinterConvert: 0 },
             growthByEra: { 1: {}, 2: {}, 3: {} },
             mission: { attempts: 0, success: 0, converts: 0,
                        byEra: { 1: { attempts: 0, success: 0, converts: 0 }, 2: { attempts: 0, success: 0, converts: 0 }, 3: { attempts: 0, success: 0, converts: 0 } } },
             recruitByEra: { 1: { actions: 0, yield: 0 }, 2: { actions: 0, yield: 0 }, 3: { actions: 0, yield: 0 } },
             targetSnap: { 1: { rounds: 0, eligible: 0, reachable: 0, native: 0 },
                           2: { rounds: 0, eligible: 0, reachable: 0, native: 0 },
                           3: { rounds: 0, eligible: 0, reachable: 0, native: 0 } },
             firstLandingTerritory: {}, refugeFirstLandings: 0,
             capIntendedFull: 0, capTrimmedPeople: 0, capLandingFizzles: 0,
             maxVoyagePeople: 0, // numbers-2.2.1: largest single expedition sailed
             capBlockedMigrate: 0, capBlockedDraft: 0, capPacketWaits: 0, capMinoritySkipped: 0,
             farmYieldIncome: 0, harvestIncome: 0, farmHarvestsByTier: {}, farmsBuiltByTerritory: {},
             feedingPaid: 0, feedingSavedByFarms: 0,
             foundingBuilds: {}, provisionsBoughtCount: 0, provisionsSpent: 0,
             provisionsCovered: 0, fullShipFirstExpeditions: 0, // V14
             subscriptionSharesBought: 0, subscriptionPayoffs: 0, subscriptionSunkPlayers: 0, // V14 L4
             sharesBought: 0, shareBuybacks: 0, buyoutCompletions: 0, // V15 Company shares
             dividendRedirected: 0, dividendDestroyed: 0, dividendKeptSelf: 0,
             dividendWaived: 0, lab16Diversions: 0, // V16 waiver buy-back + turn-based instrumentation
             founderSharesBought: 0, founderLocks: 0, extSharesBought: 0, // V17 unified shares
             ladderPurses: 0, ladderFarms: 0, ladderPassages: 0,
             redirectedToLater: 0, redirectedToEarlierOrSame: 0, dividendDueTotal: 0,
             everClaimedTerr: {} },
    actionSpend: { 1: { europe: 0, america: 0, voyage: 0 }, 2: { europe: 0, america: 0, voyage: 0 }, 3: { europe: 0, america: 0, voyage: 0 } },
    actionUsage: { 1: {}, 2: {}, 3: {} },
    influenceByRound: [],
    labActions: {}, labSnap5: null, labSnapEra3: null, // LAB: per-player per-round action log + round-5 / era-3 snapshots
  };
  game.lockedRegion = game.regionsInPlay[game.regionsInPlay.length - 1];
  for (const rid of D.REGION_ORDER) game.exodus[rid] = [];
  for (const [tid, t] of Object.entries(D.TERRITORIES)) {
    game.territories[tid] = { id: tid, region: t.region, residents: [], buildings: [],
                              control: 0, pressure: 0, claim: null, buildingOwner: null };
  }
  playerSpecs.forEach((spec, i) => {
    const p = {
      id: i, botName: spec.bot, policy: spec.policy, churchId: spec.church, isHuman: !!spec.human,
      charter: null, money: cfg.start.money, influence: 0,
      home: cfg.start.homePeople, deck: D.buildDeck(spec.church, rng, cfg.investStructure || 'current'), row: [], tableau: [],
      capacityBonus: 0, hasLanded: false,
      starvingRound: null, firstVoyageDone: false, royalChurchCredit: false,
      covenants: {}, covenantsEverSet: [], firstRegionPending: new Set(),
      claimedEver: new Set(), regionsClaimed: new Set(), shelterPointsEarned: 0,
      pendingVoyages: [], firstVoyageRound: null, landingPeople: null, landingMoney: null,
      provisionsCover: 0, provisionsBought: false, foundingBuild: null, // V14 Prepared Crossing (inert unless cfg.preparedCrossing)
      subscriptionShares: 0, subscriptionLastRound: -1, subscriptionPaidOff: false, // V14 L4 Subscription
      // V15 Company shares (inert unless cfg.lab15.shares): this player's
      // venture has exactly 2 share slots — null = unissued, 'self' =
      // bought back / internalized, a player id = held by that player.
      // V17 (gated cfg.lab17.unified): THREE slots — the unified system.
      ventureShares: (cfg.lab17 && cfg.lab17.unified) ? [null, null, null] : [null, null], shareIncome: 0, sharesBoughtCount: 0,
      founderLastRound: -1, charterLocked: false, founderSharesAtSailing: null, // V17
      ladderRungs: { purse: false, farm: false, passage: false }, // V17
      shareSpent: 0, buybacksDone: 0, dividendPaidTotal: 0,
      lab16FirstTarget: null, lab16FirstLanding: null, // V16: first-expedition intent vs actual
    };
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
  const seedN = (cfg.rules && cfg.rules.nativeSeedPerRegion) || 0;
  if (seedN > 0) {
    for (const rid of game.regionsInPlay) {
      const refuge = D.REGION_TERRITORIES[rid].find(id => D.TERRITORIES[id].traits.includes('refuge'));
      for (let i = 0; i < seedN; i++) {
        game.territories[refuge].residents.push({ faith: 'native', owner: null, drafted: false, native: true });
        game.ledger.initial++;
      }
    }
  }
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
// V17 unified shares: founder shares are the 'self' slots of a player's
// own venture (only the founder can hold own shares before sailing, so
// at any pre-landing moment the self count IS the founder-share count).
function founderShareCount(p) { return p.ventureShares.filter(s => s === 'self').length; }
function lab17On(game) { return !!(game.cfg.lab17 && game.cfg.lab17.unified); }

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
  return c ? c.name.replace(/s$/, '') : (f === 'native' ? 'Native' : (f.charAt(0).toUpperCase() + f.slice(1)));
}
function logLine(game, msg) { game.log.push('R' + game.round + ': ' + msg); }
function flags(p) {
  const base = churchOf(p).flags;
  const o = game_ref && game_ref.cfg.churchFlags && game_ref.cfg.churchFlags[p.churchId];
  return o ? { ...base, ...o } : base;
}

// ------------------------------------------------------------- board reads
function ownedIn(t, pid) { return t.residents.filter(r => r.owner === pid).length; }
// V9: territory population cap (config rules.territoryCap; absent = no cap).
// Counts EVERY resident: owner's people, minorities, dissenters, sheltered
// exiles, seeded natives.
function territoryCap(game) { const c = game.cfg.rules && game.cfg.rules.territoryCap; return (c === null || c === undefined) ? Infinity : c; }
function roomIn(game, t) { return territoryCap(game) - t.residents.length; }
// V10: per-territory printed farm yields (config production.farmYieldByTerritory;
// absent entry = flat production.farmYield, the 0.10 behavior). Cash-crop
// territories (production.cashCropTerritories, when production.cashCropNoFeed
// is on) earn their yield but a farm there does NOT feed its territory free.
function farmYieldFor(game, t) {
  const m = game.cfg.production && game.cfg.production.farmYieldByTerritory;
  return (m && m[t.id] !== undefined) ? m[t.id] : game.cfg.production.farmYield;
}
function farmFeedsTerritory(game, t) {
  const prod = game.cfg.production || {};
  if (!prod.cashCropNoFeed) return true;
  return !(prod.cashCropTerritories || []).includes(t.id);
}
// V11: farm feed limit (config production.farmFeedLimit; absent = unlimited,
// the pre-V11 behavior). A staffed farm feeds at most this many residents of
// its territory free at Winter; the rest pay as normal. Cash-crop farms feed
// 0 regardless (farmFeedsTerritory false -> farmFed false at the call site).
function farmFeedLimit(game, p) {
  const L = game.cfg.production && game.cfg.production.farmFeedLimit;
  if (L === null || L === undefined) return Infinity;
  // Honed deck (numbers-2.2.0): Storehouse / Log Cabins tableau cards
  // raise the free-feed limit for THEIR owner's territories.
  let b = L;
  if (p) for (const c of p.tableau) if (c.effect.kind === 'feedBonus') b += c.effect.amount || 0;
  return b;
}
function minoritiesIn(t, ownerChurch) { return t.residents.filter(r => r.faith !== ownerChurch); }
function bumpGrowth(game, kind, n) {
  if (!n) return;
  game.stats.growth[kind] = (game.stats.growth[kind] || 0) + n;
  const e = game.stats.growthByEra[eraOf(game.round)];
  e[kind] = (e[kind] || 0) + n;
}
// Mission-eligible: not your faith, and not a rival player's own-faith
// adherent. Covers unowned minorities, natives, neutral residents,
// drafted non-kin, and minorities living under any claim.
function missionEligible(game, p, r) {
  if (r.faith === p.churchId) return false;
  if (typeof r.owner === 'number' && r.faith === game.players[r.owner].churchId) return false;
  return true;
}
function missionTargetsIn(game, p, t) {
  return t.residents.filter(r => missionEligible(game, p, r));
}
function claimedBy(game, pid) {
  return Object.values(game.territories).filter(t => t.claim === pid);
}
function claimedInRegion(game, pid, regionId) {
  return claimedBy(game, pid).filter(t => t.region === regionId);
}
function adherentsInRegion(game, regionId, faith) {
  let n = 0;
  for (const t of Object.values(game.territories)) {
    if (t.region !== regionId) continue;
    n += t.residents.filter(r => r.faith === faith).length;
  }
  return n;
}
function largestChurch(game, regionId) {
  let best = null, bestN = 0;
  for (const p of game.players) {
    const n = adherentsInRegion(game, regionId, p.churchId);
    if (n > bestN) { bestN = n; best = p.id; }
  }
  return best;
}
const STAFF_PRIORITY = ['farm', 'church', 'university'];
function staffed(game, t, building) {
  if (!t.buildings.includes(building)) return false;
  const present = STAFF_PRIORITY.filter(b => t.buildings.includes(b));
  const need = present.indexOf(building) + 1;
  return t.residents.length >= need;
}
function totalPeople(game) {
  let n = 0;
  for (const p of game.players) n += p.home;
  for (const t of Object.values(game.territories)) n += t.residents.length;
  for (const rid of Object.keys(game.exodus)) n += game.exodus[rid].length;
  n += game.frontierPool.length;
  return n;
}

// V5 CLAIM RULE (Ben ruling 2026-12-23): a player claims a territory with
// 2+ of their people there, OR 1 of their people + one of THEIR buildings
// there. A lone person with no building is presence only (no build/govern,
// no covenant plurality, rivals may enter). The claim lapses the moment
// neither condition holds. Buildings belong to one player (buildingOwner);
// when a DIFFERENT holder takes the territory, the previous owner's
// buildings are razed. On a lapse to unclaimed, buildings persist inert.
function claimCondition(game, t, pid) {
  const n = ownedIn(t, pid);
  if (n >= 2) return true;
  if (n === 1 && t.buildings.length > 0 && t.buildingOwner === pid) return true;
  return false;
}
// Claim maintenance: claim is derived from current board state. Called
// after EVERY resident change. Establishing a claim scores (once per
// territory per player); any claim change resets Control/pressure (new
// regime). Neutral village claim persists while >=1 neutral resident and
// no player meets the claim condition.
function refreshClaim(game, t) {
  let candidate = null, bestOwned = -1;
  for (const p of game.players) {
    if (!claimCondition(game, t, p.id)) continue;
    const n = ownedIn(t, p.id);
    if (n > bestOwned) { bestOwned = n; candidate = p.id; }
  }
  let next = candidate;
  if (next === null && t.residents.some(r => r.owner === 'neutral')) next = 'neutral';
  if (next === t.claim) return;
  const prev = t.claim;
  if (next !== null && t.buildings.length > 0 &&
      typeof t.buildingOwner === 'number' && t.buildingOwner !== next) {
    game.stats.buildingsRazed += t.buildings.length;
    logLine(game, 'The buildings at ' + D.TERRITORIES[t.id].name + ' were razed as the claim changed hands.');
    t.buildings = [];
    t.buildingOwner = null;
  }
  t.claim = next;
  t.control = 0; t.pressure = 0;
  if (typeof prev === 'number' && next !== prev) game.stats.claimLapses++;
  game.stats.claimChanges++;
  if (typeof next === 'number') {
    game.stats.claimsEstablished++;
    game.stats.everClaimedTerr[t.id] = true;
    if (t.region === 'carolinas' && game.stats.carolinasClaimRound === null) game.stats.carolinasClaimRound = game.round;
    const p = game.players[next];
    if (!p.claimedEver.has(t.id)) {
      p.claimedEver.add(t.id);
      p.influence += game.cfg.influence.claim;
      logLine(game, ptag(p) + ' claimed ' + D.TERRITORIES[t.id].name + '.');
    }
    if (!p.regionsClaimed.has(t.region)) {
      p.regionsClaimed.add(t.region);
      p.firstRegionPending.add(t.region);
    }
  }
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
  const raw = game.cfg.passage.baseCrossingCapacity + p.capacityBonus +
    p.tableau.reduce((n, c) => n + (c.effect.kind === 'capacity' ? c.effect.amount : 0), 0);
  // numbers-2.2.1: hard ship maximum (Ben, 2026-12-25) — no boat carries
  // more than passage.maxCrossingCapacity people, however the capacity
  // was raised (Invest upgrades, tableau cards). The packet boat does
  // not use this function and is unaffected.
  const max = game.cfg.passage.maxCrossingCapacity;
  return (max === null || max === undefined) ? raw : Math.min(raw, max);
}

// ------------------------------------------------------------------- costs
const costs = {
  recruitPerPerson(cfg, p) {
    let c = cfg.actions.recruitCostPerPerson + (flags(p).recruitCostly ? cfg.actions.dutchRecruitExtra : 0);
    if (p.charter === 'compact' && cfg.compact && cfg.compact.recruitDiscount) c -= cfg.compact.recruitDiscount;
    return Math.max(1, c - discountFor(p, 'recruit'));
  },
  passagePerPerson(cfg, p) {
    // Compact pays standard passage (Ben ruling 2026-11-22). Dutch shipping
    // bend: £1 less per person (cascade replacement for Endow/wharf bends).
    let c = cfg.passage.costPerPerson;
    if (flags(p).passageDiscount) c -= cfg.actions.dutchPassageDiscount || 0;
    c -= discountFor(p, 'passage'); // honed deck: Tidewater Factor (numbers-2.2.0)
    return Math.max(1, c);
  },
  passageTotal(cfg, p, n) {
    let free = 0;
    if (flags(p).freePassage) free += cfg.passage.separatistFreePassage;
    if (p.charter === 'company' && !p.firstVoyageDone && cfg.charters.companyFreeFirstPassage) free = n;
    const paying = Math.max(0, n - free);
    // V14 L2 (experiment, gated by cfg.preparedCrossing): Full-Ship
    // Passage — a FIRST expedition of fullShipMinPeople+ pays
    // fullShipRate per person instead of the standard rate. Confined to
    // the first expedition so it cannot become a charter tempo lever.
    // Church passage discounts (Dutch) still apply on top of the rate.
    const pc = cfg.preparedCrossing;
    // V14 L4 (experiment, gated): Subscription variant B (Chartered
    // Purse) — a completed Subscription cuts the FIRST expedition's
    // passage to subscription.passageRate (£2) per person. Checked
    // before Full-Ship; the two never stack in the tested arms.
    // V17 unified shares (gated cfg.lab17.unified): Share 3 of the
    // founder ladder — a founder holding all 3 own shares at his first
    // sailing pays £2/person for that expedition. Checked before the
    // V14 Subscription branch; the two never coexist in a tested arm.
    if (cfg.lab17 && cfg.lab17.unified && !p.firstVoyageDone && founderShareCount(p) >= 3) {
      let c = 2;
      if (flags(p).passageDiscount) c -= cfg.actions.dutchPassageDiscount || 0;
      return paying * Math.max(1, c);
    }
    const sub = pc && pc.subscription;
    if (sub && sub.variant === 'B' && !p.firstVoyageDone && p.subscriptionShares >= (sub.requiredShares || 4)) {
      let c = sub.passageRate != null ? sub.passageRate : 2;
      if (flags(p).passageDiscount) c -= cfg.actions.dutchPassageDiscount || 0;
      return paying * Math.max(1, c);
    }
    if (pc && pc.fullShipRate != null && !p.firstVoyageDone && n >= (pc.fullShipMinPeople || 5)) {
      let c = pc.fullShipRate;
      if (flags(p).passageDiscount) c -= cfg.actions.dutchPassageDiscount || 0;
      return paying * Math.max(1, c);
    }
    return paying * costs.passagePerPerson(cfg, p);
  },
  buildCost(cfg, p, building) {
    let c = { farm: cfg.buildings.farmCost, church: cfg.buildings.churchCost,
              university: cfg.buildings.universityCost }[building];
    if (building === 'church' && flags(p).cheapChurch) {
      c -= (cfg.buildings.churchDiscountByChurch || {})[p.churchId] || cfg.buildings.anglicanChurchDiscount;
    }
    if (building === 'university' && flags(p).universityDiscount) c -= cfg.buildings.catholicUniversityDiscount || 0;
    if (building === 'church' && p.royalChurchCredit) return 0;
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
  draftCost(cfg, p, faith, game, regionId) {
    // V5: attraction DROPPED (Ben ruling) — no university draft discount.
    if (flags(p).freeDraft) return 0; // Quaker bend candidate: sheltered free
    if (cfg.draft.tolerationHolderFree && Object.values(p.covenants).includes('toleration')) return 0;
    const kin = faith === p.churchId || flags(p).draftAllKin;
    const c = kin ? cfg.draft.kinCost : cfg.draft.nonKinCost;
    return Math.max(0, c - discountFor(p, 'draft'));
  },
};
let game_ref = null;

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
  logLine(game, ptag(p) + ' signed the ' + charterId.charAt(0).toUpperCase() + charterId.slice(1) + ' Charter.');
}

// ============================================================ PHASE 1: actions
const EUROPE_ACTIONS = ['recruit', 'fundraise', 'invest', 'voyage'];
const AMERICA_ACTIONS = ['build', 'mission', 'govern', 'migrate']; // Trade CUT
function actionAllotment(p, game) {
  const allot = p.hasLanded ? { europe: 1, america: 2 } : { europe: 2, america: 0 };
  // V15 (experiment, gated): Era-3 Europe shutdown — in Era 3 (rounds
  // 12–14) Europe actions are 0 for EVERYONE, landed or not. Voyage is a
  // Europe action, so no first voyages sail in Era 3; the last ships sail
  // in Era 2. America allotments are untouched; packet boat and Harvest
  // muster are not actions and continue.
  if (game && game.cfg.lab15 && game.cfg.lab15.era3Shutdown && eraOf(game.round) === 3) {
    allot.europe = 0;
  }
  return allot;
}
function snapshotTargets(game) {
  const snap = game.stats.targetSnap[eraOf(game.round)];
  snap.rounds++;
  // sender territories per player: claimed + staffed church/university
  // (Era 3 itinerancy: any claimed territory can send).
  const era3 = eraOf(game.round) === 3;
  const senders = game.players.map(p => claimedBy(game, p.id)
    .filter(t => era3 || staffed(game, t, 'church') || staffed(game, t, 'university')));
  for (const t of Object.values(game.territories)) {
    for (const r of t.residents) {
      let eligible = false, reachable = false;
      for (const p of game.players) {
        if (!missionEligible(game, p, r)) continue;
        eligible = true;
        if (senders[p.id].some(s => s.id === t.id || D.TERRITORIES[s.id].adj.includes(t.id))) reachable = true;
      }
      if (eligible) { snap.eligible++; if (r.native) snap.native++; }
      if (reachable) snap.reachable++;
    }
  }
}
function validatePlan(game, p, plan) {
  const allot = actionAllotment(p, game);
  const used = { europe: 0, america: 0 };
  const seen = new Set();
  const ordered = [];
  for (const intent of plan) {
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
    const la = (game.labActions[p.id] = game.labActions[p.id] || {});
    (la[game.round] = la[game.round] || []).push({ action: intent.action, continent });
    ordered.push(intent);
  }
  return ordered;
}
function executePlan(game, p, ordered) {
  for (const intent of ordered) {
    if (intent.action === 'voyage') { p.pendingVoyages.push(intent); continue; }
    if (!executeAction(game, p, intent)) game.stats.fizzles++;
  }
}
function* phaseActions(game) {
  snapshotTargets(game);
  // V16 (experiment, gated cfg.lab16.turnBased): UNIFIED TURNS — Ben's
  // ruling (2026-12-24) reversing his earlier true-simultaneity
  // requirement. Each player, in player order from the rotating First
  // Player, plans AND executes their whole turn against live state:
  // earlier players' actions (landings declared, shares bought,
  // claims built) are already on the table when later players decide.
  // Voyages still only register here and all ships sail together in
  // Phase 2; Harvest/Winter are unchanged.
  if (game.cfg.lab16 && game.cfg.lab16.turnBased) {
    for (const p of playerOrder(game)) {
      const plan = (yield* getPlan(game, p)) || [];
      executePlan(game, p, validatePlan(game, p, plan));
    }
    return;
  }
  const plans = new Map();
  for (const p of game.players) plans.set(p.id, (yield* getPlan(game, p)) || []);
  const validated = new Map();
  for (const p of game.players) validated.set(p.id, validatePlan(game, p, plans.get(p.id)));
  // Sequential resolution (Ben ruling, 2026-12-24): WITHIN a player's turn,
  // their actions resolve one at a time IN THE ORDER GIVEN, each action's
  // effects (money raised, people recruited, tableau discounts, capacity)
  // landing before the next action is validated against live state — so
  // Fundraise can pay for the Recruit/Invest/Build listed after it, and a
  // spend listed BEFORE the Fundraise cannot use money not yet raised.
  // Plans are still collected from every player before anyone resolves
  // (simultaneity across players), players resolve in player order, and a
  // Voyage intent only registers here — the ship sails in Phase 2.
  // Bot policies never interleave continents (Europe intents are always
  // listed before America intents), so for bot plans this single ordered
  // loop is identical to the old Europe-bucket-then-America-bucket loops.
  for (const p of playerOrder(game)) executePlan(game, p, validated.get(p.id));
}

function executeAction(game, p, intent) {
  const cfg = game.cfg;
  switch (intent.action) {
    case 'recruit': {
      const era = eraOf(game.round);
      const cap = era >= 2 && cfg.actions.recruitCapEra2Plus != null ? cfg.actions.recruitCapEra2Plus : 99;
      const want = Math.max(0, intent.count | 0);
      const per = era >= 2 && cfg.actions.recruitCostEra2Plus != null
        ? Math.max(1, cfg.actions.recruitCostEra2Plus - discountFor(p, 'recruit'))
        : costs.recruitPerPerson(cfg, p);
      const room = cfg.start.homeCapacity - p.home;
      let add = Math.min(want, cap, room, Math.floor(p.money / per));
      if (add <= 0) return false;
      p.money -= add * per;
      let total = add + ((flags(p).recruitBonus && cfg.actions.recruitBonusEnabled !== false) ? 1 : 0); // Puritans
      total = Math.min(total, cap, room);
      p.home += total; game.ledger.created += total;
      game.stats.recruitByEra[era].actions++;
      game.stats.recruitByEra[era].yield += total;
      bumpGrowth(game, 'recruit', total);
      return true;
    }
    case 'fundraise': {
      // LAB HOOK (charter-ready-start only, inert when unset): era-1-only fundraise base.
      const fb = (eraOf(game.round) === 1 && cfg.actions.fundraiseEra1Base != null)
        ? cfg.actions.fundraiseEra1Base : cfg.actions.fundraiseBase;
      let y = Math.round(fb * cfg.actions.fundraiseEraFactors[eraOf(game.round)]);
      if (flags(p).fundraiseLess) y -= cfg.actions.separatistFundraisePenalty;
      y += actionBonusFor(p, 'fundraise');
      p.money += Math.max(0, y);
      return true;
    }
    case 'invest': {
      // V15 (experiment, gated): Company shares — an Invest mode. Only
      // Company-charter ventures have shares (exactly 2). shareBuy: any
      // OTHER player buys one unissued share of a Company venture; the
      // price is paid to the bank (destroyed — the redirect, not the
      // sale, is the economy). shareBuyback: the Company player pays the
      // price to the current external holder and the slot becomes
      // 'self'. Holding both own slots = buy-out (see winterObligations).
      // V17 unified shares (gated cfg.lab17.unified): the share price
      // source falls back to the unified config when lab15 is absent.
      const shCfg = (cfg.lab15 && cfg.lab15.shares)
        || (cfg.lab17 && cfg.lab17.unified ? { price: cfg.lab17.unified.sharePrice || 4 } : null);
      // V17 FOUNDER SHARE — an Invest mode available only while
      // UNLANDED: buy one share in your OWN future company (£4, max 1
      // per round, founder-only). The slot becomes 'self'. Buying the
      // FIRST own share LOCKS your charter to Company (public). At the
      // first sailing the held shares pay the ladder (see
      // unifiedArrival + costs.passageTotal); after landing they are
      // dividend waivers like any self-held share.
      if (intent.mode === 'founderShare') {
        if (!(cfg.lab17 && cfg.lab17.unified)) return false;
        if (p.hasLanded || p.firstVoyageDone) return false;
        if (p.founderLastRound === game.round) return false;
        const slot = p.ventureShares.indexOf(null);
        if (slot < 0) return false;
        const price = (cfg.lab17.unified && cfg.lab17.unified.sharePrice) || 4;
        if (p.money < price) return false;
        p.money -= price;
        p.ventureShares[slot] = 'self';
        p.founderLastRound = game.round;
        p.sharesBoughtCount++; p.shareSpent += price;
        game.stats.sharesBought++;
        game.stats.founderSharesBought++;
        if (!p.charterLocked) { p.charterLocked = true; game.stats.founderLocks++; }
        logLine(game, ptag(p) + ' bought a founder share (' + founderShareCount(p) + ' of 3) in their own future company for £4' + (founderShareCount(p) === 1 ? ' — their charter is now LOCKED to Company.' : '.'));
        return true;
      }
      if (intent.mode === 'shareBuy') {
        if (!shCfg) return false;
        const q = game.players[intent.target | 0];
        if (!q || q.charter !== 'company') return false;
        // V16 waiver model (gated cfg.lab16.waiver): the Company player
        // may also buy one of his OWN unissued shares — the slot becomes
        // 'self' and that slice of the dividend is waived (see
        // distributeDividendWaiver). Without the waiver gate, buying
        // your own share is not a legal move (V15 behaviour).
        const selfBuy = q.id === p.id;
        // V17: self-purchase of an unissued own share is intrinsic to
        // the unified system (it becomes a waiver), no lab16 gate.
        if (selfBuy && !(cfg.lab16 && cfg.lab16.waiver) && !(cfg.lab17 && cfg.lab17.unified)) return false;
        const slot = q.ventureShares.indexOf(null);
        if (slot < 0) return false;
        const price = shCfg.price || 5;
        if (p.money < price) return false;
        p.money -= price;
        q.ventureShares[slot] = selfBuy ? 'self' : p.id;
        p.sharesBoughtCount++; p.shareSpent += price;
        game.stats.sharesBought++;
        if (!selfBuy) game.stats.extSharesBought++;
        logLine(game, selfBuy
          ? ptag(p) + ' bought one of their own company shares (£' + price + ') — that slice of the dividend is now waived.'
          : ptag(p) + ' bought a share in ' + ptag(q) + "'s company for £" + price + ' — a slice of its dividend now pays to them.');
        if (selfBuy && q.ventureShares.every(s => s === 'self')) game.stats.buyoutCompletions++;
        return true;
      }
      if (intent.mode === 'shareBuyback') {
        if (!shCfg || p.charter !== 'company') return false;
        const slot = p.ventureShares.findIndex(s => typeof s === 'number');
        if (slot < 0) return false;
        const price = shCfg.price || 5;
        if (p.money < price) return false;
        p.money -= price;
        game.players[p.ventureShares[slot]].money += price;
        p.ventureShares[slot] = 'self';
        p.buybacksDone++;
        logLine(game, ptag(p) + ' bought back a share of their own company for £' + price + ' — that dividend slice is waived again.');
        game.stats.shareBuybacks++;
        if (p.ventureShares.every(s => s === 'self')) game.stats.buyoutCompletions++;
        return true;
      }
      // V14 L4 (experiment, gated): Subscription share — an Invest mode
      // available only while UNLANDED (hasLanded is still false during
      // Phase 1 of the sailing round, so the final share + Voyage line
      // works under sequential resolution). £shareCost, max 1 per round,
      // capped at requiredShares. Shares pay out only at first landing
      // with a complete set; otherwise sunk.
      if (intent.mode === 'subscription') {
        const sub = cfg.preparedCrossing && cfg.preparedCrossing.subscription;
        if (!sub || p.hasLanded || p.firstVoyageDone) return false;
        if (p.subscriptionShares >= (sub.requiredShares || 4)) return false;
        if (p.subscriptionLastRound === game.round) return false;
        const cost = sub.shareCost || 4;
        if (p.money < cost) return false;
        p.money -= cost;
        p.subscriptionShares++;
        p.subscriptionLastRound = game.round;
        game.stats.subscriptionSharesBought++;
        return true;
      }
      if (intent.mode === 'capacity') {
        // numbers-2.2.1: the upgrade may not raise boat capacity above
        // the hard max — at the max the option is unavailable; below
        // it, the upgrade tops the boat up to the max and no further.
        const maxCap = cfg.passage.maxCrossingCapacity;
        const capped = maxCap !== null && maxCap !== undefined;
        if (capped && crossingCapacity(game, p) >= maxCap) return false;
        if (p.money < cfg.passage.capacityUpgradeCost) return false;
        p.money -= cfg.passage.capacityUpgradeCost;
        let inc = cfg.passage.capacityUpgradeSize;
        if (capped) inc = Math.min(inc, maxCap - crossingCapacity(game, p));
        p.capacityBonus += inc;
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
      return true;
    }
    case 'build': return execBuild(game, p, intent);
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
  if (t.claim !== p.id) return false; // build only where you claim
  if (!['farm', 'church', 'university'].includes(intent.building)) return false;
  if (t.buildings.includes(intent.building)) return false;
  if (intent.building === 'university') {
    if (eraOf(game.round) < 2) return false;
    if (!t.buildings.includes('church')) return false;
    if (t.residents.length < cfg.buildings.universityMinResidents) return false;
  }
  const cost = costs.buildCost(cfg, p, intent.building);
  if (p.money < cost) return false;
  p.money -= cost;
  if (intent.building === 'church' && p.royalChurchCredit) p.royalChurchCredit = false;
  t.buildings.push(intent.building);
  logLine(game, ptag(p) + ' built a ' + intent.building + ' at ' + D.TERRITORIES[intent.territory].name + '.');
  t.buildingOwner = p.id; // single-owner territories (razing enforces this)
  if (intent.building === 'church') {
    // Toleration: the holder's religion earns no Influence in that region.
    const cov = covenantOf(game, t.region);
    const ownToleration = cov && cov.policy === 'toleration' && cov.holder === p.id;
    if (!ownToleration) p.influence += cfg.influence.church;
  }
  if (intent.building === 'university') { p.influence += cfg.influence.university; game.stats.universitiesBuilt++; game.stats.uniBuilders.push({ charter: p.charter, church: p.churchId, toleration: Object.values(p.covenants).includes('toleration') }); }
  if (intent.building === 'church') game.stats.churchesBuilt++;
  if (intent.building === 'farm') game.stats.farmsBuiltByTerritory[t.id] = (game.stats.farmsBuiltByTerritory[t.id] || 0) + 1; // V10
  return true;
}

function execMission(game, p, intent) {
  const era = eraOf(game.round);
  game.stats.mission.attempts++;
  game.stats.mission.byEra[era].attempts++;
  const from = game.territories[intent.from];
  if (!from || from.claim !== p.id) return false;
  const era3 = era === 3;
  const canSend = staffed(game, from, 'church') || staffed(game, from, 'university') || era3;
  if (!canSend) return false;
  let strength = staffed(game, from, 'university') ? 2 : 1;
  if (flags(p).missionPlus) strength += 1; // Catholics
  for (const c of p.tableau) if (c.effect.kind === 'missionStrength') strength += c.effect.amount || 0; // honed deck: Itinerant Preacher (numbers-2.2.0)
  const tt = game.territories[intent.target];
  if (!tt) return false;
  if (intent.target !== intent.from && !D.TERRITORIES[intent.from].adj.includes(intent.target)) return false;
  const reach = !(game.cfg.rules && game.cfg.rules.missionReachAdjacent === false);
  if (!reach && tt.claim !== p.id) return false; // V3: own claim only
  const targets = missionTargetsIn(game, p, tt)
    .sort((a, b) => (b.native ? 1 : 0) - (a.native ? 1 : 0));
  if (!targets.length) return false;
  const n = Math.min(strength, targets.length);
  let natives = 0;
  for (let i = 0; i < n; i++) {
    if (targets[i].native) { natives++; delete targets[i].native; }
    targets[i].faith = p.churchId;
    // Ownership: converts become your people, UNLESS the territory is
    // claimed by a rival/neutral -- there they are your adherents living
    // under that claim (faith changes, ownership does not; exclusivity
    // preserved). In unclaimed territory a convert is your person and
    // two converts can establish a claim.
    if (tt.claim === null || tt.claim === p.id) targets[i].owner = p.id;
  }
  game.stats.minoritiesConverted += n;
  game.stats.mission.success++;
  game.stats.mission.converts += n;
  game.stats.mission.byEra[era].success++;
  game.stats.mission.byEra[era].converts += n;
  bumpGrowth(game, 'missionConvert', n);
  bumpGrowth(game, 'nativeMissionConvert', natives);
  refreshClaim(game, tt);
  return true;
}

function execGovern(game, p, intent) {
  const cfg = game.cfg;
  const t = game.territories[intent.territory];
  if (!t || t.claim !== p.id) return false; // govern your own claimed territory
  if (intent.mode && intent.mode !== 'raise') return false;
  const target = t.control + 1;
  if (target > controlCeiling(game, p, t.region)) return false;
  const cost = costs.governCost(cfg, p, t.region, target);
  if (p.money < cost) return false;
  p.money -= cost;
  t.control = target; // no first-Control race points (Ben ruling); Control pays at endgame
  return true;
}

function execMigrate(game, p, intent) {
  const maxPeople = flags(p).migratePlus ? 8 : 6;   // Quaker bend
  const maxDist = flags(p).migratePlus ? 3 : 2;
  let moved = 0;
  for (const mv of intent.moves || []) {
    if (moved >= maxPeople) break;
    const from = game.territories[mv.from], to = game.territories[mv.to];
    if (!from || !to || !regionUnlocked(game, to.region)) continue;
    if (distance(game, mv.from, mv.to) > maxDist) continue;
    const count = Math.min(mv.count | 0, maxPeople - moved);
    for (let i = 0; i < count; i++) {
      if (moveOnePerson(game, p, from, to)) { moved++; game.stats.peopleMoved++;
        const fk = mv.from + '>' + mv.to; game.stats.migrateFlows[fk] = (game.stats.migrateFlows[fk] || 0) + 1;
        game.stats.migrateDistSum += distance(game, mv.from, mv.to); game.stats.migrateMoves++; }
    }
  }
  return moved > 0;
}
function moveOnePerson(game, p, from, to) {
  if (roomIn(game, to) <= 0) { game.stats.capBlockedMigrate++; return false; } // V9 cap
  // Exclusivity: rivals' own people may not enter a claimed territory.
  if (to.claim !== null && to.claim !== p.id) { game.stats.contestedMigrate++; return false; }
  // Move your own people: own-faith first, then drafted, then others.
  let idx = from.residents.findIndex(r => r.owner === p.id && r.faith === p.churchId);
  if (idx < 0) idx = from.residents.findIndex(r => r.owner === p.id && r.drafted);
  if (idx < 0) idx = from.residents.findIndex(r => r.owner === p.id);
  if (idx < 0) return false;
  const [person] = from.residents.splice(idx, 1);
  to.residents.push(person);
  refreshClaim(game, from);
  refreshClaim(game, to);
  return true;
}

// ============================================================ PHASE 2: voyages
function* phaseVoyages(game) {
  // V16 tweak candidate (gated cfg.lab16.reverseVoyages): ships sail in
  // REVERSE turn order — the compensation if acting first in the round
  // proves to grab too much at the sailing step. Inert unless enabled.
  const order = (game.cfg.lab16 && game.cfg.lab16.reverseVoyages)
    ? [...playerOrder(game)].reverse() : playerOrder(game);
  for (const p of order) {
    const intents = p.pendingVoyages || [];
    p.pendingVoyages = [];
    if (!intents.length) continue;
    // V17: a founder who bought his first own share pre-landing has
    // LOCKED his charter to Company (public pre-commitment) — the
    // policy's voyage-time choice is overridden.
    if (!p.charter) {
      // V17: a charter-locked founder sails as Company — no decision to ask.
      const ch = p.charterLocked ? 'company' : (yield* decide(game, p, 'charter', {}));
      signCharter(game, p, ch);
    }
    for (const intent of intents) sailOnce(game, p, intent);
  }
}
function sailOnce(game, p, intent) {
  // V3 (Ben ruling): NO preparation-round rule. Tempo is emergent from
  // low starting resources + passage price + first-expedition variant
  // (passage.firstVoyageMinPeople / firstVoyageAttrition).
  let n = Math.min(intent.people | 0, crossingCapacity(game, p), p.home);
  if (n <= 0) { game.stats.fizzles++; logLine(game, ptag(p) + "'s ship stayed home \u2014 nobody could sail (no people at Home, or no crossing capacity)."); return; }
  let targetId = intent.target;
  let t = game.territories[targetId];
  const validTarget = (x) => x && regionUnlocked(game, x.region) && roomIn(game, x) > 0 &&
    (x.claim === p.id || (x.claim === null && D.TERRITORIES[x.id].traits.includes('landing')));
  if (t && roomIn(game, t) <= 0) game.stats.capIntendedFull++; // V9: intended landing full
  if (!validTarget(t)) {
    const region = t ? t.region : null;
    if (t && t.claim !== null && t.claim !== p.id) game.stats.contestedVoyage++;
    const alt = region ? D.REGION_TERRITORIES[region].find(id => validTarget(game.territories[id]) && game.territories[id].claim === null) : null;
    if (!alt) { logLine(game, ptag(p) + "'s ship stayed home \u2014 no legal landing place was open."); return; } // stay Home, nothing charged
    targetId = alt; t = game.territories[targetId];
  }
  const firstExpedition = !p.firstVoyageDone;
  // V7 Job B: early-passage premium (config firstLanding.earlyPremiumPerPerson,
  // applies to any first expedition sailing before beforeRound).
  const epp = game.cfg.firstLanding || null;
  const premiumPer = (epp && firstExpedition && game.round < (epp.beforeRound || 0)) ? (epp.earlyPremiumPerPerson || 0) : 0;
  const totalCost = (k) => costs.passageTotal(game.cfg, p, k) + premiumPer * k;
  if (p.money < totalCost(n)) {
    while (n > 0 && totalCost(n) > p.money) n--;
    if (n <= 0) { game.stats.fizzles++; logLine(game, ptag(p) + "'s ship stayed home \u2014 the passage could not be paid."); return; }
  }
  // V9 cap: a landing may not put more people into a territory than it can hold.
  const space = roomIn(game, t);
  if (space <= 0) { game.stats.fizzles++; game.stats.capLandingFizzles++; return; }
  if (n > space) {
    game.stats.capTrimmedPeople += n - space;
    n = space;
  }
  const minPeople = game.cfg.passage.firstVoyageMinPeople || 0;
  if (firstExpedition && n < minPeople) { game.stats.fizzles++; if (n < (intent.people | 0)) game.stats.capLandingFizzles++; logLine(game, ptag(p) + "'s first expedition stayed home \u2014 only " + n + " of the " + minPeople + " people needed could sail."); return; } // expedition too small to sail
  game.stats.maxVoyagePeople = Math.max(game.stats.maxVoyagePeople || 0, n); // numbers-2.2.1
  p.money -= totalCost(n);
  const pcCfg = game.cfg.preparedCrossing;
  if (firstExpedition && pcCfg && pcCfg.fullShipRate != null && n >= (pcCfg.fullShipMinPeople || 5)) {
    game.stats.fullShipFirstExpeditions++; // V14 L2 actually applied
  }
  p.home -= n;
  for (let i = 0; i < n; i++) t.residents.push({ faith: p.churchId, owner: p.id, drafted: false });
  if (firstExpedition && (game.cfg.passage.firstVoyageAttrition || 0) > 0) {
    // Disease at sea: deterministic loss on the first crossing.
    let lost = Math.min(game.cfg.passage.firstVoyageAttrition, n);
    while (lost > 0) {
      const idx = t.residents.findIndex(r => r.owner === p.id && r.faith === p.churchId);
      if (idx < 0) break;
      t.residents.splice(idx, 1); game.ledger.removed++; game.stats.attritionDeaths++; lost--;
    }
  }
  bumpGrowth(game, 'voyage', n);
  if (firstExpedition) {
    p.landingPeople = ownedIn(t, p.id); p.landingMoney = p.money;
    // V16 instrumentation (gated): first-expedition intent vs actual landing.
    if (game.cfg.lab16) {
      p.lab16FirstTarget = intent.target;
      p.lab16FirstLanding = targetId;
      if (targetId !== intent.target) game.stats.lab16Diversions++;
    }
    game.stats.firstLandingTerritory[targetId] = (game.stats.firstLandingTerritory[targetId] || 0) + 1;
    if (D.TERRITORIES[targetId].traits.includes('refuge')) game.stats.refugeFirstLandings++;
  }
  registerArrivals(game, p, n, t); // mixed ships
  refreshClaim(game, t);
  if (firstExpedition) preparedCrossingArrival(game, p, t, n); // V14 (gated, inert by default)
  if (firstExpedition && lab17On(game) && founderShareCount(p) >= 3) {
    p.ladderRungs.passage = true; // V17 Share-3 rung (rate applied in passageTotal)
    game.stats.ladderPassages++;
  }
  if (firstExpedition) unifiedArrival(game, p, t, n); // V17 (gated, inert unless lab17)
  p.hasLanded = true;
  if (p.starvingRound === null) p.starvingRound = game.round;
  if (p.firstVoyageRound === null) p.firstVoyageRound = game.round;
  if (firstExpedition && game.stats.firstLanderPlayer === null) {
    game.stats.firstLanderPlayer = p.id; game.stats.firstLandingRoundGame = game.round;
    // V7 Job B: one-time tax on the game's first landing before beforeRound.
    const tax = game.cfg.firstLanding || null;
    if (tax && tax.taxAmount > 0 && game.round < (tax.beforeRound || 0)) {
      const paid = Math.min(tax.taxAmount, p.money);
      p.money -= paid; game.stats.firstLandingTaxPaid += paid;
    }
  }
  logLine(game, ptag(p) + ' landed ' + n + ' people at ' + D.TERRITORIES[targetId].name + '.');
  p.firstVoyageDone = true;
  game.stats.voyages++;
}

// V14 Prepared Crossing arrival steps (experiment; every step gated by
// cfg.preparedCrossing and inert when the arm does not enable it):
//  L3 Provisions — the policy may prepay first-winter feeding at £1 per
//     2 expedition members (rounded up); sets p.provisionsCover = n,
//     consumed by feedTerritory/feedGroup in the first (starving) winter.
//  L1 Founding Build — the policy may immediately build ONE building at
//     normal cost in the landing territory (execBuild enforces claim,
//     cost, duplicates, and era/resident gates; arrivals staff it under
//     the normal staffing rule).
function preparedCrossingArrival(game, p, t, n) {
  const pc = game.cfg.preparedCrossing;
  if (!pc) return;
  // V14 L4 Subscription payoff (first landing only — this function runs
  // only on a first expedition). Incomplete sets are sunk.
  const sub = pc.subscription;
  if (sub && p.subscriptionShares > 0 && p.subscriptionShares < (sub.requiredShares || 4)) {
    game.stats.subscriptionSunkPlayers++;
  }
  if (sub && p.subscriptionShares >= (sub.requiredShares || 4) && !p.subscriptionPaidOff) {
    p.subscriptionPaidOff = true;
    game.stats.subscriptionPayoffs++;
    if (sub.variant === 'A') {
      // Founding Kit: free Farm AND free Church in the landing
      // territory (staffing derives from residents, so the arrivals
      // staff both), plus the expedition arrives provisioned —
      // first-winter feeding for the expedition covered (L3 cover).
      if (!t.buildings.includes('farm')) {
        t.buildings.push('farm');
        game.stats.foundingBuilds.farm = (game.stats.foundingBuilds.farm || 0) + 1;
        game.stats.farmsBuiltByTerritory[t.id] = (game.stats.farmsBuiltByTerritory[t.id] || 0) + 1;
      }
      if (!t.buildings.includes('church')) {
        t.buildings.push('church');
        game.stats.foundingBuilds.church = (game.stats.foundingBuilds.church || 0) + 1;
        game.stats.churchesBuilt++;
        const cov = covenantOf(game, t.region);
        const ownTol = cov && cov.policy === 'toleration' && cov.holder === p.id;
        if (!ownTol) p.influence += game.cfg.influence.church;
      }
      t.buildingOwner = p.id;
      p.provisionsCover = Math.max(p.provisionsCover, n);
      p.foundingBuild = 'subscription-kit';
    } else if (sub.variant === 'B') {
      // Chartered Purse: the passage discount was already applied in
      // costs.passageTotal; here the free Farm + landing purse land.
      if (!t.buildings.includes('farm')) {
        t.buildings.push('farm');
        game.stats.foundingBuilds.farm = (game.stats.foundingBuilds.farm || 0) + 1;
        game.stats.farmsBuiltByTerritory[t.id] = (game.stats.farmsBuiltByTerritory[t.id] || 0) + 1;
        t.buildingOwner = p.id;
      }
      p.money += (sub.landingPurse != null ? sub.landingPurse : 6);
      p.foundingBuild = 'subscription-farm';
    }
  }
  if (pc.provisions && p.policy && typeof p.policy.provisions === 'function') {
    const cost = Math.ceil(n / 2); // £1 per 2 expedition members, rounded up
    if (p.policy.provisions(game, p, { n, cost, territory: t.id }) && p.money >= cost) {
      p.money -= cost;
      p.provisionsCover = n;
      p.provisionsBought = true;
      game.stats.provisionsBoughtCount++;
      game.stats.provisionsSpent += cost;
    }
  }
  if (pc.foundingBuild && p.policy && typeof p.policy.foundingBuild === 'function') {
    const b = p.policy.foundingBuild(game, p, t);
    if (b && execBuild(game, p, { action: 'build', territory: t.id, building: b })) {
      p.foundingBuild = b;
      game.stats.foundingBuilds[b] = (game.stats.foundingBuilds[b] || 0) + 1;
    }
  }
}

// V17 unified shares (gated cfg.lab17.unified): the founder ladder,
// paid at the FIRST sailing on the founder shares held at that moment.
//   Share 1: +£6 landing purse.  Share 2: a free Farm in the landing
//   territory.  Share 3: passage £2/person (applied in
//   costs.passageTotal; the rung is marked in sailOnce).
// Partial sets pay partial ladders — nothing is sunk. After landing
// the same shares are dividend waivers (distributeDividendUnified).
function unifiedArrival(game, p, t, n) {
  if (!lab17On(game)) return;
  const fc = founderShareCount(p);
  p.founderSharesAtSailing = fc;
  if (fc >= 1) {
    p.money += 6;
    p.ladderRungs.purse = true;
    game.stats.ladderPurses++;
  }
  if (fc >= 2 && !t.buildings.includes('farm')) {
    t.buildings.push('farm');
    t.buildingOwner = p.id;
    game.stats.foundingBuilds.farm = (game.stats.foundingBuilds.farm || 0) + 1;
    game.stats.farmsBuiltByTerritory[t.id] = (game.stats.farmsBuiltByTerritory[t.id] || 0) + 1;
    p.ladderRungs.farm = true;
    game.stats.ladderFarms++;
    p.foundingBuild = 'unified-ladder-farm';
  }
  if (fc >= 1) logLine(game, ptag(p) + ' landed with ' + fc + ' founder share' + (fc > 1 ? 's' : '') + ' — the ladder pays: ' +
    ['+£6 purse', 'a free Farm here', 'passage at £2/person'].slice(0, fc).join(', ') + '.');
}

function registerArrivals(game, p, n, t) {
  const perFull = game.cfg.passage.minorityPerFull;
  if (perFull <= 0 || n <= 0) return;
  const total = (p.arrivalRemainder || 0) + n;
  const due = Math.floor(total / perFull);
  p.arrivalRemainder = total - due * perFull;
  if (due <= 0) return;
  const pool = dissenterPoolFaiths(game);
  let landedMinorities = 0; // PRESENTATION-ONLY counter for the log line
  for (let i = 0; i < due; i++) {
    if (roomIn(game, t) <= 0) { game.stats.capMinoritySkipped++; continue; } // V9 cap
    t.residents.push({ faith: game.rng.pick(pool), owner: null, drafted: false });
    game.ledger.created++;
    game.stats.minoritiesLanded++;
    landedMinorities++;
  }
  if (landedMinorities > 0) logLine(game, landedMinorities + ' minority settler' + (landedMinorities > 1 ? 's' : '') + ' came ashore with the crossing at ' + D.TERRITORIES[t.id].name + '.');
}

// ============================================================ PHASE 3: harvest
function phaseHarvest(game) {
  const cfg = game.cfg;
  for (const p of game.players) {
    if (p.home < cfg.start.homeCapacity) { p.home++; game.ledger.created++; bumpGrowth(game, 'muster', 1); } // muster
  }
  const moneyBefore = game.players.map(p => p.money); // V10 harvest-income accounting
  for (const t of Object.values(game.territories)) {
    if (typeof t.claim !== 'number') continue;
    const p = game.players[t.claim];
    if (staffed(game, t, 'farm')) {
      const y = farmYieldFor(game, t); // V10 printed yield (flat 0.10 fallback)
      game.stats.farmYieldIncome += y;
      game.stats.farmHarvestsByTier[y] = (game.stats.farmHarvestsByTier[y] || 0) + 1;
      p.money += y
        + (flags(p).farmBonus ? ((cfg.production.farmBonusByChurch || {})[p.churchId] || cfg.production.swedishFarmBonus || 0) : 0)
        + (p.charter === 'company' ? (cfg.production.companyFarmBonus || 0) : 0) // Company cascade: plantations
        + harvestBonusFor(p, 'farm');
    }
    if (staffed(game, t, 'church')) p.money += harvestBonusFor(p, 'church');
    p.money += harvestBonusFor(p, 'claimed'); // Merchant House
    if (flags(p).claimedHarvestBonus) p.money += cfg.production.quakerClaimedHarvestBonus || 0; // Quaker plain dealing
    const cov = covenantOf(game, t.region);
    if (cov && cov.policy === 'toleration' && cov.holder === p.id) {
      if (cfg.production.tolerationHarvestBonus) p.money += cfg.production.tolerationHarvestBonus;
      // Prosperity: sheltered dissenter residents pay at Harvest.
      const sheltered = t.residents.filter(r => r.drafted && r.faith !== p.churchId).length;
      const pay = sheltered * (cfg.production.tolerationShelterHarvestEach || 0);
      p.money += pay;
      game.stats.tolerationProsperityPaid += pay;
    }
    if (cov && cov.policy === 'establishment' && cov.holder === p.id) {
      p.money += t.control * Math.min(t.residents.length, cfg.production.taxResidentCap || 999);
    }
  }
  // Packet boat: 1 free settler each Harvest after landing, to your first
  // claimed territory (farm-fed preferred), else where your presence is
  // strongest. Feeds the mixed-ships rule like a Voyage.
  for (const p of game.players) {
    if (!p.hasLanded) continue;
    const mineAll = claimedBy(game, p.id);
    const mine = mineAll.filter(t => roomIn(game, t) > 0); // V9 cap
    let dest = mine.find(t => staffed(game, t, 'farm')) || mine[0] || null;
    let presenceCandidate = false;
    if (!dest) {
      let bestN = 0;
      for (const t of Object.values(game.territories)) {
        const n = ownedIn(t, p.id);
        if (n > bestN && t.claim === null) { presenceCandidate = true; if (roomIn(game, t) > 0) { bestN = n; dest = t; } }
      }
    }
    if (!dest) { if (mineAll.length || presenceCandidate) game.stats.capPacketWaits++; continue; } // waits at Home
    dest.residents.push({ faith: p.churchId, owner: p.id, drafted: false });
    game.ledger.created++;
    bumpGrowth(game, 'packet', 1);
    registerArrivals(game, p, 1, dest);
    refreshClaim(game, dest);
  }
  game.players.forEach((p, i) => { game.stats.harvestIncome += Math.max(0, p.money - moneyBefore[i]); }); // V10
}

// ============================================================ PHASE 4: winter
function* phaseWinter(game) {
  // PRESENTATION-ONLY: Winter report anchors — the UI slices this round's
  // log lines and diffs territory pressure across the pressure step.
  game.winterReport = { round: game.round, logStart: game.log.length, pressureBefore: {}, pressureAfter: {} };
  winterObligations(game);
  winterFeeding(game);
  for (const t of Object.values(game.territories)) if (typeof t.claim === 'number') game.winterReport.pressureBefore[t.id] = t.pressure;
  yield* winterPressure(game);
  for (const t of Object.values(game.territories)) if (typeof t.claim === 'number') game.winterReport.pressureAfter[t.id] = t.pressure;
  winterConversions(game);
  yield* winterExodusDraft(game);
  winterRevivalOrFounding(game);
  winterCollapse(game);
  winterBanking(game);
  if (game.round === 4 || game.round === 11) yield* eraBreak(game);
  // numbers-2.2.1: Winter declaration (V18 arm X1) — the third covenant
  // decision point, on the post-conversion state. Runs BEFORE the
  // logEnd anchor so its log lines fall inside the Winter report slice.
  if (game.cfg.lab18 && game.cfg.lab18.winterDeclare) yield* covenantDecisionPoints(game);
  game.winterReport.logEnd = game.log.length;
}

// V15: slice a Company player's PAID dividend into thirds — one slice
// per share slot plus the house slice. An externally-held share's slice
// is paid to its holder instead of being destroyed; a bought-back
// ('self') slice returns to the Company player; an unissued slot's
// slice and the house slice are destroyed as today. Remainder £1s
// (paid mod 3) go to external holders first, then self, then house —
// the base game's only rounding here is the floor in the due formula,
// so slices otherwise split as evenly as integers allow.
function distributeDividend(game, p, paid) {
  if (paid <= 0) return;
  const base = Math.floor(paid / 3);
  let rem = paid - 3 * base;
  const order = [];
  p.ventureShares.forEach((s, i) => { if (typeof s === 'number') order.push(i); });
  p.ventureShares.forEach((s, i) => { if (s === 'self') order.push(i); });
  p.ventureShares.forEach((s, i) => { if (s === null) order.push(i); });
  order.push(-1); // house slice last
  for (const i of order) {
    let slice = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem--;
    if (slice <= 0) continue;
    if (i === -1 || p.ventureShares[i] === null) { game.stats.dividendDestroyed += slice; continue; }
    if (p.ventureShares[i] === 'self') { p.money += slice; game.stats.dividendKeptSelf += slice; continue; }
    const holder = game.players[p.ventureShares[i]];
    holder.money += slice;
    holder.shareIncome += slice;
    game.stats.dividendRedirected += slice;
    const hl = holder.firstVoyageRound == null ? Infinity : holder.firstVoyageRound;
    const pl = p.firstVoyageRound == null ? Infinity : p.firstVoyageRound;
    if (hl > pl) game.stats.redirectedToLater += slice; else game.stats.redirectedToEarlierOrSame += slice;
  }
}

// V16 WAIVER buy-back (Ben's refinement, gated cfg.lab16.waiver):
// a share the Company player holds himself does not send its slice to
// the bank and does not return it either — that slice of the dividend
// is simply NOT DUE. Holding BOTH own shares means no dividend is due
// at all (the buy-out). Slice entitlements are computed on the full
// due exactly as in distributeDividend (thirds; remainder £1s to
// external holders, then self, then unissued, then house); the amount
// actually charged is the due minus the self slices (or zero at a
// full buy-out). Shortfall Influence penalties apply only to the
// amount actually owed. Destinations are paid their slices in the
// same order until the charged amount runs out.
function distributeDividendWaiver(game, p, due) {
  const base = Math.floor(due / 3);
  let rem = due - 3 * base;
  const order = [];
  p.ventureShares.forEach((s, i) => { if (typeof s === 'number') order.push(i); });
  p.ventureShares.forEach((s, i) => { if (s === 'self') order.push(i); });
  p.ventureShares.forEach((s, i) => { if (s === null) order.push(i); });
  order.push(-1); // house slice last
  const slices = order.map(i => { const s = base + (rem > 0 ? 1 : 0); if (rem > 0) rem--; return { i, s }; });
  const selfWaived = slices.filter(x => x.i >= 0 && p.ventureShares[x.i] === 'self')
    .reduce((a, x) => a + x.s, 0);
  const buyout = p.ventureShares.every(s => s === 'self');
  const owed = buyout ? 0 : Math.max(0, due - selfWaived);
  game.stats.dividendWaived += due - owed;
  const paid = Math.min(p.money, owed);
  p.money -= paid;
  if (paid < owed) p.influence = Math.max(0, p.influence - (owed - paid));
  p.dividendPaidTotal += paid;
  let left = paid;
  for (const { i, s } of slices) {
    if (left <= 0) break;
    if (i >= 0 && p.ventureShares[i] === 'self') continue; // waived — never charged, never paid
    const give = Math.min(s, left);
    if (give <= 0) continue;
    left -= give;
    if (i === -1 || p.ventureShares[i] === null) { game.stats.dividendDestroyed += give; continue; }
    const holder = game.players[p.ventureShares[i]];
    holder.money += give;
    holder.shareIncome += give;
    game.stats.dividendRedirected += give;
    const hl = holder.firstVoyageRound == null ? Infinity : holder.firstVoyageRound;
    const pl = p.firstVoyageRound == null ? Infinity : p.firstVoyageRound;
    if (hl > pl) game.stats.redirectedToLater += give; else game.stats.redirectedToEarlierOrSame += give;
  }
  return owed;
}

// V17 unified dividend (gated cfg.lab17.unified): the venture has
// EXACTLY 3 shares and the dividend splits into exactly 3 slices —
// one per share, no house slice. Slice £: base = floor(due/3), the
// remainder £1s go to external holders first, then self, then unheld
// (the V15/V16 ordering convention). A self-held slice is WAIVED
// (not due); an externally held slice is redirected to its holder;
// an unheld slice is destroyed to the bank as today. The amount
// actually owed is due − self slices (0 when the founder holds all
// 3 — the full buy-out); shortfall Influence penalties apply only
// to the amount owed. Destinations are paid in slice order until
// the charged amount runs out (V16 convention).
function distributeDividendUnified(game, p, due) {
  const base = Math.floor(due / 3);
  let rem = due - 3 * base;
  const order = [];
  p.ventureShares.forEach((s, i) => { if (typeof s === 'number') order.push(i); });
  p.ventureShares.forEach((s, i) => { if (s === 'self') order.push(i); });
  p.ventureShares.forEach((s, i) => { if (s === null) order.push(i); });
  const slices = order.map(i => { const s = base + (rem > 0 ? 1 : 0); if (rem > 0) rem--; return { i, s }; });
  const selfWaived = slices.filter(x => p.ventureShares[x.i] === 'self')
    .reduce((a, x) => a + x.s, 0);
  const buyout = p.ventureShares.every(s => s === 'self');
  const owed = buyout ? 0 : Math.max(0, due - selfWaived);
  game.stats.dividendWaived += due - owed;
  const paid = Math.min(p.money, owed);
  p.money -= paid;
  if (paid < owed) p.influence = Math.max(0, p.influence - (owed - paid));
  p.dividendPaidTotal += paid;
  let left = paid;
  for (const { i, s } of slices) {
    if (left <= 0) break;
    if (p.ventureShares[i] === 'self') continue; // waived — never charged, never paid
    const give = Math.min(s, left);
    if (give <= 0) continue;
    left -= give;
    if (p.ventureShares[i] === null) { game.stats.dividendDestroyed += give; continue; }
    const holder = game.players[p.ventureShares[i]];
    holder.money += give;
    holder.shareIncome += give;
    game.stats.dividendRedirected += give;
    const hl = holder.firstVoyageRound == null ? Infinity : holder.firstVoyageRound;
    const pl = p.firstVoyageRound == null ? Infinity : p.firstVoyageRound;
    if (hl > pl) game.stats.redirectedToLater += give; else game.stats.redirectedToEarlierOrSame += give;
  }
  return owed;
}

function winterObligations(game) {
  const cfg = game.cfg;
  for (const p of game.players) {
    if (!p.charter) continue;
    if (p.charter === 'company') {
      // SHIPPED FACT (verified in numbers-2.1.0): the Company dividend is
      // an OBLIGATION the Company player PAYS OUT each Winter —
      // max(min, £1 per full £10 of cash held) — and the money is
      // destroyed (paid to the bank). Shortfall costs Influence.
      const shCfg = (cfg.lab15 && cfg.lab15.shares)
        || (cfg.lab17 && cfg.lab17.unified ? { price: cfg.lab17.unified.sharePrice || 4 } : null);
      let due = Math.max(cfg.charters.companyDividendMin, Math.floor(p.money / 10) * cfg.charters.companyDividendPerFull10);
      game.stats.dividendDueTotal += due;
      if (cfg.lab17 && cfg.lab17.unified) {
        // V17: 3-share unified distribution (waivers + redirects).
        const wBefore = game.stats.dividendWaived, rBefore = game.stats.dividendRedirected;
        const owedAmt = distributeDividendUnified(game, p, due);
        const waivedAmt = game.stats.dividendWaived - wBefore, redirAmt = game.stats.dividendRedirected - rBefore;
        if (due > 0) logLine(game, ptag(p) + ' Company dividend: £' + due + ' due on cash held — £' + owedAmt + ' owed to the bank' +
          (waivedAmt > 0 ? ', £' + waivedAmt + ' waived by own shares' : '') +
          (redirAmt > 0 ? ', £' + redirAmt + ' paid out to shareholders' : '') + '.');
        continue;
      }
      if (shCfg && cfg.lab16 && cfg.lab16.waiver) {
        // V16 waiver model: self-held slices are not due (function
        // charges, penalizes and distributes). Full buy-out included.
        distributeDividendWaiver(game, p, due);
        continue;
      }
      // V15 buy-out (strong version): a Company player holding BOTH own
      // shares has fully internalized the venture — no dividend is due.
      if (shCfg && p.ventureShares.every(s => s === 'self')) due = 0;
      const paid = Math.min(p.money, due);
      p.money -= paid;
      if (paid < due) p.influence = Math.max(0, p.influence - (due - paid));
      p.dividendPaidTotal += paid;
      if (shCfg) distributeDividend(game, p, paid);
      else game.stats.dividendDestroyed += paid;
    } else if (p.charter === 'royal') {
      const mine = claimedBy(game, p.id);
      const totalControl = mine.reduce((n, t) => n + t.control, 0);
      const fine = Math.min(cfg.charters.royalFineCap != null ? cfg.charters.royalFineCap : 999, Math.max(0, mine.length - totalControl));
      const paid = Math.min(p.money, fine);
      p.money -= paid;
      if (paid < fine) p.influence = Math.max(0, p.influence - (fine - paid));
    } else if (p.charter === 'compact' && cfg.compact && cfg.compact.winterClaimedIncome) {
      p.money += Math.floor(cfg.compact.winterClaimedIncome * claimedBy(game, p.id).length / (cfg.compact.winterClaimedIncomeDivisor || 1));
    }
    if (flags(p).establishmentGuestFriction && cfg.winter.catholicEstablishmentExtraPerClaimed) {
      for (const t of claimedBy(game, p.id)) {
        const cov = covenantOf(game, t.region);
        if (cov && cov.policy === 'establishment' && cov.holder !== p.id) {
          p.money = Math.max(0, p.money - cfg.winter.catholicEstablishmentExtraPerClaimed);
        }
      }
    }
  }
}

function winterFeeding(game) {
  const cfg = game.cfg;
  // Claimed territories: the claim owner feeds ALL residents (farm feeds the
  // territory free, except in the owner's Starving Time). Unclaimed: each
  // player feeds their own people; unowned minorities starve. Neutral
  // villages feed themselves.
  for (const t of Object.values(game.territories)) {
    if (t.claim === 'neutral') continue;
    if (typeof t.claim === 'number') {
      const p = game.players[t.claim];
      // V10: a cash-crop farm earns but does not feed (tradeoff flavor).
      feedTerritory(game, p, t, t.residents.length, staffed(game, t, 'farm') && farmFeedsTerritory(game, t));
      refreshClaim(game, t);
    } else {
      // unowned minorities in unclaimed territory have no one to feed them
      const unowned = t.residents.filter(r => r.owner === null && !r.native); // natives feed themselves
      for (const r of unowned) {
        t.residents.splice(t.residents.indexOf(r), 1);
        game.ledger.removed++;
        game.stats.starvations++;
        game.stats.minoritiesStarved++;
      }
      for (const p of game.players) {
        const mine = t.residents.filter(r => r.owner === p.id);
        if (mine.length) feedGroup(game, p, t, mine, false);
      }
      refreshClaim(game, t);
    }
  }
  for (const p of game.players) if (p.starvingRound === game.round) p.starvingRound = -1;
}
// Feed a whole claimed territory's residents from the owner's purse.
function feedTerritory(game, p, t, count, farmFed) {
  const cfg = game.cfg;
  const starving = p.starvingRound === game.round;
  const rate = cfg.winter.feedingCostPerPerson * (starving ? cfg.winter.starvingTimeMultiplier : 1);
  let billable = count;
  // V11: a staffed farm feeds up to farmFeedLimit residents free (unlimited
  // when unconfigured); during Starving Time farms don't feed free at all.
  if (farmFed && !starving) {
    const freeFed = Math.min(farmFeedLimit(game, p), count);
    billable = count - freeFed;
    game.stats.feedingSavedByFarms += freeFed * rate;
  }
  // V14 L3: prepaid Provisions feed expedition members free in the first
  // winter (the starving round); cover is consumed as it is used.
  if (starving && p.provisionsCover > 0) {
    const covered = Math.min(p.provisionsCover, billable);
    billable -= covered;
    p.provisionsCover -= covered;
    game.stats.provisionsCovered += covered;
  }
  if (flags(p).feedingDiscount && billable > 0) billable = Math.max(0, billable - Math.floor(billable / 3)); // Swedish — V12 re-base: discount computed on the post-farm billable count, so it no longer stacks on top of the farm's free feed (V11 arm-D spike)
  const cost = billable * rate;
  if (p.money >= cost) { p.money -= cost; game.stats.feedingPaid += cost; return; }
  const affordable = Math.floor(p.money / rate);
  p.money -= affordable * rate;
  game.stats.feedingPaid += affordable * rate;
  let lost = billable - affordable;
  game.stats.starvations += lost;
  game.stats.starvationsByPlayer[p.id] = (game.stats.starvationsByPlayer[p.id] || 0) + lost;
  if (lost > 0) logLine(game, ptag(p) + ' lost ' + lost + ' people to hunger this Winter.');
  while (lost > 0 && t.residents.length) { // minorities first (engine default)
    let idx = t.residents.findIndex(r => r.faith !== p.churchId);
    if (idx < 0) idx = t.residents.length - 1;
    if (t.residents[idx].faith !== p.churchId) game.stats.minoritiesStarved++;
    t.residents.splice(idx, 1);
    game.ledger.removed++; lost--;
  }
}
// Feed one player's own people in an unclaimed territory.
function feedGroup(game, p, t, mine, farmFed) {
  const cfg = game.cfg;
  const starving = p.starvingRound === game.round;
  const rate = cfg.winter.feedingCostPerPerson * (starving ? cfg.winter.starvingTimeMultiplier : 1);
  let billable = mine.length;
  if (farmFed && !starving) {
    const freeFed = Math.min(farmFeedLimit(game, p), mine.length);
    billable = mine.length - freeFed;
    game.stats.feedingSavedByFarms += freeFed * rate;
  }
  // V14 L3: prepaid Provisions (first winter only), as in feedTerritory.
  if (starving && p.provisionsCover > 0) {
    const covered = Math.min(p.provisionsCover, billable);
    billable -= covered;
    p.provisionsCover -= covered;
    game.stats.provisionsCovered += covered;
  }
  if (flags(p).feedingDiscount && billable > 0) billable = Math.max(0, billable - Math.floor(billable / 3)); // Swedish — V12 re-base, as in feedTerritory
  const cost = billable * rate;
  if (p.money >= cost) { p.money -= cost; game.stats.feedingPaid += cost; return; }
  const affordable = Math.floor(p.money / rate);
  p.money -= affordable * rate;
  game.stats.feedingPaid += affordable * rate;
  let lost = billable - affordable;
  game.stats.starvations += lost;
  game.stats.starvationsByPlayer[p.id] = (game.stats.starvationsByPlayer[p.id] || 0) + lost;
  if (lost > 0) logLine(game, ptag(p) + ' lost ' + lost + ' people to hunger this Winter.');
  while (lost > 0) {
    const person = mine.pop();
    if (!person) break;
    t.residents.splice(t.residents.indexOf(person), 1);
    game.ledger.removed++; lost--;
  }
}

function winterConversions(game) {
  for (const t of Object.values(game.territories)) {
    if (typeof t.claim !== 'number') continue;
    const p = game.players[t.claim];
    if (t.control >= 1 && minoritiesIn(t, p.churchId).length >= 1) game.stats.exposedPreConversion++;
    const cov = covenantOf(game, t.region);
    const communityPkg = !(game.cfg.rules && game.cfg.rules.communityPackage === false);
    // V5 conversion roles: conversion belongs to Churches/Universities
    // (passive) and the Mission action. Control >= 2 conversion is REMOVED
    // unless rules.controlWinterConversion re-enables it (V4 behavior,
    // kept for the factorial). Sources attributed in order church,
    // university, control for measurement.
    let nChurch = 0, nUni = 0, nControl = 0;
    if (staffed(game, t, 'church')) {
      nChurch += 1 + ((flags(p).churchConvertsExtra || flags(p).catholicChurchConvertExtra) ? 1 : 0);
      // Community package: holder's Churches in the region convert +1 extra.
      if (communityPkg && cov && cov.policy === 'community' && cov.holder === p.id) nChurch += 1;
    }
    if (staffed(game, t, 'university')) nUni += 2 + (flags(p).universityConvertExtra ? 1 : 0);
    if (game.cfg.rules && game.cfg.rules.controlWinterConversion) {
      const controlThreshold = (cov && cov.policy === 'community' && cov.holder === p.id) ? ((game.cfg.rules && game.cfg.rules.communityConvertThreshold) || 1) : 2;
      if (t.control >= controlThreshold && t.control >= 1) nControl += 1;
    }
    const n = nChurch + nUni + nControl;
    let minorities = minoritiesIn(t, p.churchId);
    // V2: sheltered dissenters under your Toleration keep their faith --
    // winter conversion does not touch drafted non-kin in that region.
    if (cov && cov.policy === 'toleration' && cov.holder === p.id &&
        !(game.cfg.rules && game.cfg.rules.tolerationShelteredConvert)) {
      minorities = minorities.filter(r => !r.drafted);
    }
    const conv = Math.min(n, minorities.length);
    let natives = 0;
    for (let i = 0; i < conv; i++) {
      if (minorities[i].native) { natives++; delete minorities[i].native; }
      minorities[i].faith = p.churchId; minorities[i].owner = p.id;
    }
    game.stats.convChurch += Math.min(conv, nChurch);
    game.stats.convUniversity += Math.min(Math.max(0, conv - nChurch), nUni);
    game.stats.convControl += Math.min(Math.max(0, conv - nChurch - nUni), nControl);
    game.stats.minoritiesConverted += conv;
    if (conv > 0) logLine(game, conv + ' minority resident(s) at ' + D.TERRITORIES[t.id].name + ' converted to ' + churchOf(p).name + '.');
    bumpGrowth(game, 'winterConvert', conv);
    bumpGrowth(game, 'nativeWinterConvert', natives);
    if (conv) refreshClaim(game, t);
  }
}

function boilThreshold(game, p, regionId) {
  let th = 3;
  const cov = covenantOf(game, regionId);
  if (flags(p).boilAt4) th = 4;                                            // Anglicans
  if (cov && cov.policy === 'community' && cov.holder === p.id) th = 4;    // Community holder
  return Math.min(th, 4);
}
function* winterPressure(game) {
  const era = eraOf(game.round);
  for (const t of Object.values(game.territories)) {
    if (typeof t.claim !== 'number') continue;
    const cov = covenantOf(game, t.region);
    if (cov && cov.policy === 'toleration') { t.pressure = 0; continue; }
    const p = game.players[t.claim];
    if (minoritiesIn(t, p.churchId).length >= 1) {
      game.stats.minorityWinters++;
      if (t.control >= 1) game.stats.exposedWinters++;
    }
    if (t.control >= 1) {
      // V3 learned ministry: in a staffed-university territory, Control
      // itself generates no pressure (factor config; minority pressure and
      // establishment-guest pressure remain).
      const uniFactor = staffed(game, t, 'university')
        ? (game.cfg.rules && game.cfg.rules.universityControlPressureFactor != null ? game.cfg.rules.universityControlPressureFactor : 0) : 1;
      let minorityTerm = flags(p).shelterNoPressure ? 0 : minoritiesIn(t, p.churchId).length;
      // Community package: in the holder's Community region, minority
      // residents generate HALF pressure (floor per territory; applies to
      // the minority component only, before other modifiers).
      if (!(game.cfg.rules && game.cfg.rules.communityPackage === false) &&
          cov && cov.policy === 'community' && cov.holder === p.id) {
        minorityTerm = Math.floor(minorityTerm / 2);
      }
      let gain = minorityTerm
        + Math.floor((t.control - 1) * uniFactor);
      if (cov && cov.policy === 'establishment' && cov.holder !== p.id) gain += 1;
      if (cov && cov.policy === 'establishment' && cov.holder === p.id && game.cfg.rules && game.cfg.rules.establishmentHolderPressure) gain += game.cfg.rules.establishmentHolderPressure;
      if (flags(p).pressureExtra) gain += 1;                                        // Puritan friction
      if (flags(p).control3Pressure && t.control === 3 && !staffed(game, t, 'university')) gain += 1;                  // Anglican friction
      if (staffed(game, t, 'church')) gain -= 1;
      gain = Math.max(0, gain);
      if (era === 3 && t.control === 3) gain *= 2;                                  // New Lights
      t.pressure += gain;
      game.stats.pressureGained += gain;
    }
    const th = boilThreshold(game, p, t.region);
    let guard = 0;
    while (t.pressure >= th && guard++ < 10) {
      game.stats.boils++;
      game.stats.boilsByEra[era]++;
      const minorities = minoritiesIn(t, p.churchId).filter(r => !r.native); // natives are never expelled
      const era3 = era === 3;
      const canDepart = minorities.length > 0 || (era3 && t.residents.length > 0);
      let resp = 'standdown';
      if (canDepart || p.money >= game.cfg.actions.boilSuppressCost) {
        resp = yield* decide(game, p, 'boil', { territory: t.id, canDepart });
      }
      const effResp = (resp === 'expel' && canDepart) ? 'expel'
        : (resp === 'suppress' && p.money >= game.cfg.actions.boilSuppressCost) ? 'suppress' : 'standdown';
      game.stats.boilResponses[effResp]++;
      const bp = game.stats.boilResponsesByPlayer[p.id] = game.stats.boilResponsesByPlayer[p.id] || { expel: 0, suppress: 0, standdown: 0 };
      bp[effResp]++;
      game.stats.pressureRelieved += (effResp === 'expel') ? th : t.pressure;
      logLine(game, ptag(p) + "'s people at " + D.TERRITORIES[t.id].name + ' boiled over: ' +
        (resp === 'expel' && canDepart ? 'a dissenter departs into the Exodus.' : resp === 'suppress' && p.money >= game.cfg.actions.boilSuppressCost ? 'suppressed.' : 'stood down — Control falls.'));
      if (resp === 'expel' && canDepart) {
        const person = minorities.length ? minorities[0] : t.residents[0];
        t.residents.splice(t.residents.indexOf(person), 1);
        game.exodus[t.region].push(person.faith);
        game.stats.exilesProduced++;
        t.pressure -= th;
        refreshClaim(game, t);
        if (t.claim !== p.id) break; // claim lapsed in the boil
      } else if (resp === 'suppress' && p.money >= game.cfg.actions.boilSuppressCost) {
        p.money -= game.cfg.actions.boilSuppressCost;
        t.pressure = 0;
      } else {
        t.control = Math.max(0, t.control - 1); // Stand Down
        t.pressure = 0;
      }
      if (resp !== 'expel') break;
    }
  }
}

function draftEligible(game, p, regionId, pool) {
  // Variant (config): dissenters travel to the Toleration haven from anywhere.
  if (game.cfg.draft.tolerationDraftAnywhere && Object.values(p.covenants).includes('toleration')) return true;
  const inOrBeside = D.REGION_TERRITORIES[regionId].some(tid => {
    const spots = [tid, ...D.TERRITORIES[tid].adj];
    return spots.some(id => ownedIn(game.territories[id], p.id) > 0);
  });
  if (inOrBeside) return true;
  return pool.some(f => f === p.churchId); // kin may be reached by sea
}
// House a drafted person; returns the territory housed in, or null.
function placeDrafted(game, p, regionId, faith) {
  const mineAll = claimedBy(game, p.id);
  const mine = mineAll.filter(t => roomIn(game, t) > 0); // V9 cap
  if (!mine.length) { if (mineAll.length) game.stats.capBlockedDraft++; return null; }
  let dest = null;
  if (faith !== p.churchId) {
    // Toleration haven first: sheltering non-kin in your Toleration region
    // is what the policy pays for.
    for (const [rid, policy] of Object.entries(p.covenants)) {
      if (policy !== 'toleration') continue;
      dest = mine.find(t => t.region === rid) || null;
      if (dest) break;
    }
  }
  if (!dest && regionId) dest = mine.find(t => t.region === regionId) || null;
  if (!dest) dest = mine[0];
  dest.residents.push({ faith, owner: p.id, drafted: true });
  refreshClaim(game, dest);
  return dest;
}
function awardShelterPoint(game, p, destTerr, faith) {
  // V2 (Ben ruling): NO immediate Influence per sheltered dissenter.
  // Sheltering pays prosperity at Harvest (production.tolerationShelter-
  // HarvestEach per sheltered resident) + endgame sheltered bonus +
  // Toleration covenant scores extra. This only counts the draft.
  if (!destTerr || faith === p.churchId) return;
  const cov = covenantOf(game, destTerr.region);
  if (cov && cov.policy === 'toleration' && cov.holder === p.id) {
    game.stats.draftedIntoToleration++;
  }
}
function* winterExodusDraft(game) {
  const holders = game.players.filter(p => Object.values(p.covenants).includes('toleration'));
  if (holders.length) {
    game.stats.tolerationWinters += holders.length;
    game.stats.exilesInTolerationWinters += game.regionsInPlay.reduce((n, r) => n + game.exodus[r].length, 0)
      + (game.players.length === 2 ? game.frontierPool.length : 0);
  }
  for (const regionId of game.regionsInPlay) {
    let pool = game.exodus[regionId];
    if (!pool.length) continue;
    { const elig = game.players.filter(pp => draftEligible(game, pp, regionId, pool));
      game.stats.draftRegionWinters++;
      game.stats.draftPickerSlots += elig.length;
      if (elig.length >= 2) game.stats.draftContestedWinters++; }
    const refugeTerr = D.REGION_TERRITORIES[regionId].find(id => D.TERRITORIES[id].traits.includes('refuge'));
    const refugeClaim = game.territories[refugeTerr].claim;
    const refugeOwner = typeof refugeClaim === 'number' ? refugeClaim : null;
    let order = playerOrder(game).filter(p => draftEligible(game, p, regionId, pool));
    // Variant (config): Toleration holder picks first in every Exodus draft.
    if (game.cfg.draft.tolerationFirstPick) {
      order = [...order.filter(p => Object.values(p.covenants).includes('toleration')),
               ...order.filter(p => !Object.values(p.covenants).includes('toleration'))];
    }
    let firstTurn = true, progress = true;
    let guard = 0;
    while (pool.length && progress && guard++ < 50) {
      progress = false;
      for (const p of order) {
        if (!pool.length) break;
        const picks = (firstTurn && refugeOwner === p.id && game.cfg.draft.refugeDoublePick !== false) ? 2 : 1;
        for (let k = 0; k < picks && pool.length; k++) {
          const idx = yield* decide(game, p, 'draft', { pool: pool.slice(), regionId });
          if (idx === null || idx === undefined || !pool[idx]) break;
          const faith = pool[idx];
          const cost = costs.draftCost(game.cfg, p, faith, game, regionId);
          if (p.money < cost) break;
          const dest = placeDrafted(game, p, regionId, faith);
          if (!dest) break;
          p.money -= cost;
          pool.splice(idx, 1);
          game.stats.draftedPicks++; bumpGrowth(game, 'draft', 1);
          logLine(game, ptag(p) + ' sheltered a ' + faithName(faith) + ' exile from ' + D.REGION_NAMES[regionId] + '.');
          if (Object.values(p.covenants).includes('toleration')) {
            game.stats.holderDraftPicks++;
            if (faith !== p.churchId) game.stats.holderNonKinPicks++;
          }
          awardShelterPoint(game, p, dest, faith);
          progress = true;
        }
      }
      firstTurn = false;
    }
    game.exodus[regionId] = pool;
  }
  if (game.players.length === 2 && game.frontierPool.length) {
    let progress = true, guard = 0;
    while (game.frontierPool.length && progress && guard++ < 50) {
      progress = false;
      for (const p of playerOrder(game)) {
        if (!game.frontierPool.length) break;
        const idx = yield* decide(game, p, 'draft', { pool: game.frontierPool.slice(), regionId: null });
        if (idx === null || idx === undefined || !game.frontierPool[idx]) continue;
        const faith = game.frontierPool[idx];
        const cost = costs.draftCost(game.cfg, p, faith, game, null);
        if (p.money < cost) continue;
        const dest = placeDrafted(game, p, null, faith);
        if (!dest) continue;
        p.money -= cost;
        game.frontierPool.splice(idx, 1);
        game.stats.draftedPicks++; bumpGrowth(game, 'draft', 1);
        logLine(game, ptag(p) + ' sheltered a ' + faithName(faith) + ' exile from the Frontier pool.');
        awardShelterPoint(game, p, dest, faith);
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
      const withPresence = game.players.map(p => ({
        p, n: claimedInRegion(game, p.id, regionId).reduce((sum, t) => sum + t.control, 0),
        has: claimedInRegion(game, p.id, regionId).length > 0,
      })).filter(x => x.has);
      if (withPresence.length) {
        withPresence.sort((a, b) => a.n - b.n);
        const winner = withPresence[0].p;
        game.stats.revivalPlaced += pool.length;
        logLine(game, 'Revival Harvest: ' + pool.length + ' unclaimed exile(s) in ' + D.REGION_NAMES[regionId] + ' joined ' + ptag(winner) + '.');
        for (const faith of pool) placeDrafted(game, winner, regionId, faith);
        game.exodus[regionId] = [];
        for (const t of Object.values(game.territories)) {
          if (t.region === regionId && t.claim === 'neutral') {
            for (const r of t.residents) if (r.owner === 'neutral') r.owner = winner.id;
            refreshClaim(game, t);
          }
        }
        continue;
      }
    }
    if (!pool.length) continue;
    if (game.players.length === 2) {
      game.frontierPool.push(...pool);
      logLine(game, 'Unclaimed exiles in ' + D.REGION_NAMES[regionId] + ' wait in the Frontier pool.');
      game.exodus[regionId] = [];
      continue;
    }
    const refugeTerr = D.REGION_TERRITORIES[regionId].find(id => D.TERRITORIES[id].traits.includes('refuge'));
    const spots = [refugeTerr, ...D.REGION_TERRITORIES[regionId]];
    const spot = spots.find(id => game.territories[id].claim === null);
    if (spot) {
      const t = game.territories[spot];
      const room = Math.max(0, roomIn(game, t)); // V9 cap applies to founding too
      const placed = pool.slice(0, room);
      game.stats.neutralFounded += placed.length;
      logLine(game, 'Unclaimed exiles founded a frontier settlement at ' + D.TERRITORIES[spot].name + '.');
      for (const f of placed) t.residents.push({ faith: f, owner: 'neutral', drafted: false });
      refreshClaim(game, t);
      game.exodus[regionId] = pool.slice(placed.length);
    }
  }
  if (era3 && game.players.length === 2 && game.frontierPool.length) {
    const withPresence = game.players.map(p => ({
      p, n: claimedBy(game, p.id).reduce((sum, t) => sum + t.control, 0), has: claimedBy(game, p.id).length > 0,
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
    const holderClaimed = claimedInRegion(game, holder.id, regionId).length;
    const rivalMax = Math.max(0, ...game.players.filter(p => p.id !== holder.id)
      .map(p => claimedInRegion(game, p.id, regionId).length));
    const lostPlurality = holderClaimed < rivalMax;
    const lc = largestChurch(game, regionId);
    const rivalHasLC = lc !== null && lc !== holder.id &&
      adherentsInRegion(game, regionId, game.players[lc].churchId) > adherentsInRegion(game, regionId, holder.churchId);
    const rivalC3 = game.players.some(p => p.id !== holder.id &&
      claimedInRegion(game, p.id, regionId).filter(t => t.control === 3).length >= 3);
    if (holderClaimed === 0 || rivalC3 || (lostPlurality && rivalHasLC)) {
      logLine(game, 'The ' + cov.policy + ' covenant in ' + D.REGION_NAMES[regionId] + ' (' + ptag(holder) + ') has fallen.');
      delete holder.covenants[regionId];
      game.stats.covenantsFallen++;
    }
  }
}

function winterBanking(game) {
  for (const p of game.players) {
    for (const regionId of [...p.firstRegionPending]) {
      if (claimedInRegion(game, p.id, regionId).length > 0) {
        p.influence += game.cfg.influence.firstClaimInRegion;
      }
      p.firstRegionPending.delete(regionId);
    }
  }
}

function* eraBreak(game) {
  for (const regionId of game.regionsInPlay) {
    awardMajority(game, regionId);
    const cov = covenantOf(game, regionId);
    if (cov) continue;
    const counts = game.players.map(p => ({ p, n: claimedInRegion(game, p.id, regionId).length }));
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
  return claimedInRegion(game, p.id, regionId).reduce((n, t) => n + t.control, 0);
}
function awardMajority(game, regionId) {
  // Toleration holder earns no majority Influence in that region and is
  // excluded from its ranking (others rank among themselves).
  const cov = covenantOf(game, regionId);
  // V2: holder's religion earns nothing there, but their demographic
  // weight still BLOCKS: holder ranks, scores 0, and denies the point
  // to rivals when largest. (rules.tolerationMajorityBlocks=false
  // restores V1 exclusion.)
  const blocks = !(game.cfg.rules && game.cfg.rules.tolerationMajorityBlocks === false);
  const excluded = (cov && cov.policy === 'toleration' && !blocks) ? cov.holder : null;
  const holderId = (cov && cov.policy === 'toleration') ? cov.holder : null;
  const ranked = game.players.filter(p => p.id !== excluded)
    .map(p => ({ p, n: adherentsInRegion(game, regionId, p.churchId) }))
    .filter(x => x.n > 0).sort((a, b) => b.n - a.n);
  if (!ranked.length) return;
  const first = ranked.filter(x => x.n === ranked[0].n);
  for (const x of first) if (x.p.id !== holderId) x.p.influence += game.cfg.influence.majorityFirst;
  if (!game.finished && first.length && first[0].p.id !== holderId) logLine(game, 'Largest Church in ' + D.REGION_NAMES[regionId] + ': ' + first.map(x => ptag(x.p)).join(', ') + ' (+' + game.cfg.influence.majorityFirst + ' Influence).');
  if (first.length === 1) {
    const rest = ranked.filter(x => x.n < ranked[0].n);
    if (rest.length) {
      const secondN = rest[0].n;
      for (const x of rest.filter(y => y.n === secondN)) if (x.p.id !== holderId) x.p.influence += game.cfg.influence.majoritySecond;
    }
  }
}

// ------------------------------------------------------------ covenant logic
function covenantEligible(game, p, regionId, policy) {
  if (covenantOf(game, regionId)) return false;
  if (Object.keys(p.covenants).length >= 2) return false; // 2-token hard cap
  const cfg = game.cfg;
  // V3 candidate: Compact waivers are self-governance bends; they do not
  // apply when a Compact player wants an Establishment.
  const isCompact = p.charter === 'compact' &&
    !(cfg.compact && cfg.compact.waiversExcludeEstablishment && policy === 'establishment');
  const minClaimed = isCompact ? cfg.compact.minClaimed : cfg.covenant.minClaimed;
  const floor = isCompact ? cfg.compact.adherentFloor : cfg.covenant.adherentFloor;
  const mine = claimedInRegion(game, p.id, regionId);
  if (mine.length < minClaimed) return false;
  if (!(isCompact && cfg.compact.waivePlurality)) {
    const rivalMax = Math.max(0, ...game.players.filter(x => x.id !== p.id)
      .map(x => claimedInRegion(game, x.id, regionId).length));
    const tiedOk = cfg.rules && cfg.rules.covenantTiedOk;
    if (!(tiedOk ? mine.length >= rivalMax : mine.length > rivalMax)) return false;
  }
  if (!(isCompact && cfg.compact.waiveChurch)) {
    if (!mine.some(t => t.buildings.includes('church'))) return false;
  }
  if (adherentsInRegion(game, regionId, p.churchId) < floor) return false;
  return true;
}
function setCovenant(game, p, regionId, policy) {
  p.covenants[regionId] = policy;
  p.covenantsEverSet.push(policy);
  game.stats.covenantsSet++;
  game.stats.covenantsSetByPolicy[policy]++;
  game.stats.covenantSetRounds.push(game.round);
  logLine(game, ptag(p) + ' set a ' + policy + ' covenant in ' + D.REGION_NAMES[regionId] + '.');
  if (policy === 'toleration') {
    for (const t of Object.values(game.territories)) {
      if (t.region === regionId && t.control > 2) { t.control = 2; t.pressure = 0; }
    }
  }
}
function* covenantDecisionPoints(game) {
  for (const regionId of game.regionsInPlay) {
    if (covenantOf(game, regionId)) continue;
    for (const p of playerOrder(game)) {
      const policy = yield* decide(game, p, 'covenant', { regionId });
      if (policy && covenantEligible(game, p, regionId, policy)) {
        setCovenant(game, p, regionId, policy); break;
      }
    }
  }
}

// -------------------------------------------------------------- endgame
function endgameBreakdown(game, p) {
  const cfg = game.cfg;
  const mine = claimedBy(game, p.id);
  const parts = {};
  parts.university = mine.filter(t => t.buildings.includes('university')).length *
    (cfg.endgame.universityEach + (flags(p).universityEndgame ? cfg.endgame.anglicanUniversityExtra : 0));
  const compactExtra = (p.charter === 'compact' && cfg.compact && cfg.compact.covenantEndgameExtra) || 0;
  parts.covenants = 0;
  for (const policy of Object.values(p.covenants)) {
    // V2: Toleration covenant scores extra (Ben likes this).
    parts.covenants += cfg.endgame.covenantHeldEach + compactExtra +
      (policy === 'toleration' ? (cfg.endgame.tolerationCovenantExtra || 0) : 0);
  }
  let sheltered = 0;
  for (const t of mine) sheltered += t.residents.filter(r => r.drafted && r.faith !== p.churchId).length;
  parts.sheltered = Math.min(cfg.endgame.shelteredDissenterCap, sheltered) * cfg.endgame.shelteredDissenterEach;
  parts.community = 0; parts.tolerationSheltered = 0;
  for (const [regionId, policy] of Object.entries(p.covenants)) {
    if (policy === 'community') {
      // V5 Community package: +1 per Church the holder has in the region
      // (endgame.communityPerChurch, cap communityCap) when the package
      // is on; the V4 per-claimed-territory bonus otherwise.
      const communityPkg = !(cfg.rules && cfg.rules.communityPackage === false);
      const per = (communityPkg && cfg.endgame.communityPerChurch != null)
        ? mine.filter(t => t.region === regionId && t.buildings.includes('church')).length * cfg.endgame.communityPerChurch
        : mine.filter(t => t.region === regionId).length * cfg.endgame.communityPerClaimed;
      parts.community += Math.min(cfg.endgame.communityCap, per);
    } else if (policy === 'toleration') {
      let n = 0;
      for (const t of mine) {
        if (t.region === regionId) n += t.residents.filter(r => r.drafted && r.faith !== p.churchId).length;
      }
      parts.tolerationSheltered += Math.min(cfg.endgame.tolerationCap, n * cfg.endgame.tolerationPerShelteredInRegion);
    }
  }
  parts.swedish = flags(p).claimedEndgame
    ? Math.min(cfg.endgame.swedishCap, Math.max(0, mine.length - 3) * cfg.endgame.swedishPerClaimedAbove3) : 0;
  // Control held at end (Ben ruling: incentivize governing).
  let controlPts = 0;
  for (const t of mine) {
    if (t.control === 2) controlPts += cfg.endgame.control2Each;
    else if (t.control === 3) controlPts += cfg.endgame.control3Each;
  }
  parts.control = Math.min(cfg.endgame.controlCapTotal != null ? cfg.endgame.controlCapTotal : 99, controlPts);
  // One-time endowment of stranded wealth at a poor rate.
  parts.moneyConversion = Math.min(cfg.endgame.moneyConversionCap != null ? cfg.endgame.moneyConversionCap : 99,
    Math.floor(p.money / cfg.endgame.moneyPerInfluence));
  parts.total = Object.values(parts).reduce((a, b) => a + b, 0);
  return parts;
}
function largestDenominationPoints(game) {
  const totals = game.players.map(p => {
    let n = 0;
    for (const rid of game.regionsInPlay) {
      const cov = covenantOf(game, rid);
      if (cov && cov.policy === 'toleration' && cov.holder === p.id) continue; // religion earns nothing there
      n += adherentsInRegion(game, rid, p.churchId);
    }
    return { p, n };
  }).filter(x => x.n > 0).sort((a, b) => b.n - a.n);
  const out = new Map(game.players.map(p => [p.id, 0]));
  if (!totals.length) return out;
  for (const x of totals.filter(y => y.n === totals[0].n)) out.set(x.p.id, game.cfg.endgame.largestDenominationFirst);
  if (totals.filter(y => y.n === totals[0].n).length === 1) {
    const rest = totals.filter(y => y.n < totals[0].n);
    if (rest.length) for (const x of rest.filter(y => y.n === rest[0].n)) out.set(x.p.id, game.cfg.endgame.largestDenominationSecond);
  }
  return out;
}

// ------------------------------------------------------------- invariant kit
function checkInvariants(game) {
  const problems = [];
  const cfg = game.cfg;
  for (const p of game.players) {
    if (!Number.isFinite(p.money) || p.money < 0) problems.push(`p${p.id} money ${p.money}`);
    if (!Number.isFinite(p.influence) || p.influence < 0) problems.push(`p${p.id} influence ${p.influence}`);
    if (p.home < 0 || p.home > cfg.start.homeCapacity) problems.push(`p${p.id} home ${p.home}`);
    if (Object.keys(p.covenants).length > 2) problems.push(`p${p.id} covenant tokens >2`);
    // numbers-2.2.1: hard ship maximum — no player's boat capacity may
    // ever exceed passage.maxCrossingCapacity (voyage loads are min'd
    // against crossingCapacity in sailOnce, so this bounds every ship).
    const maxCap = cfg.passage.maxCrossingCapacity;
    if (maxCap !== null && maxCap !== undefined && crossingCapacity(game, p) > maxCap) {
      problems.push(`p${p.id} crossing capacity ${crossingCapacity(game, p)} over max ${maxCap}`);
    }
    if (p.tableau.length > cfg.start.tableauSlots) problems.push(`p${p.id} tableau overflow`);
  }
  for (const t of Object.values(game.territories)) {
    const condHolders = game.players.filter(p => claimCondition(game, t, p.id)).map(p => p.id);
    if (typeof t.claim === 'number') {
      if (!condHolders.includes(t.claim)) problems.push(`${t.id} claimed by p${t.claim} but claim condition unmet (owned ${ownedIn(t, t.claim)}, buildings ${t.buildings.length}, buildingOwner ${t.buildingOwner})`);
      if (condHolders.some(pid => pid !== t.claim)) problems.push(`${t.id} rival also meets claim condition under claim`);
    } else if (t.claim === 'neutral') {
      if (!t.residents.some(r => r.owner === 'neutral')) problems.push(`${t.id} neutral claim, no neutral residents`);
      if (condHolders.length) problems.push(`${t.id} neutral claim but a player meets the claim condition`);
    } else {
      if (condHolders.length) problems.push(`${t.id} unclaimed but a player meets the claim condition`);
      if (t.residents.some(r => r.owner === 'neutral')) problems.push(`${t.id} unclaimed with neutral residents`);
    }
    if (t.residents.length > territoryCap(game)) problems.push(`${t.id} residents ${t.residents.length} over cap ${territoryCap(game)}`);
    if (t.buildings.length === 0 && t.buildingOwner !== null) problems.push(`${t.id} buildingOwner set with no buildings`);
    if (t.buildings.length > 0 && typeof t.buildingOwner !== 'number') problems.push(`${t.id} buildings without a player owner`);
    if (t.control < 0 || t.control > 3) problems.push(`${t.id} control ${t.control}`);
    if (t.control > 0 && typeof t.claim !== 'number') problems.push(`${t.id} control ${t.control} without player claim`);
    if (t.pressure < 0 || !Number.isFinite(t.pressure)) problems.push(`${t.id} pressure ${t.pressure}`);
    if (typeof t.claim === 'number') {
      const cov = covenantOf(game, t.region);
      if (cov && cov.policy === 'toleration' && t.control > 2) problems.push(`${t.id} control ${t.control} under Toleration`);
    }
    for (const b of t.buildings) if (!['farm', 'church', 'university'].includes(b)) problems.push(`${t.id} bad building ${b}`);
    if (new Set(t.buildings).size !== t.buildings.length) problems.push(`${t.id} duplicate buildings`);
    if (t.buildings.includes('university') && !t.buildings.includes('church')) problems.push(`${t.id} university without church`);
  }
  const expected = game.ledger.initial + game.ledger.created - game.ledger.removed;
  const actual = totalPeople(game);
  if (actual !== expected) problems.push(`people not conserved: actual ${actual} expected ${expected}`);
  if (game.round > 14) problems.push(`round ${game.round} beyond 14`);
  return problems;
}

// ---------------------------------------------------------------- game loop
function deepMergeInto(dst, src) {
  for (const [k, v] of Object.entries(src)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) deepMergeInto(dst[k], v);
    else dst[k] = v;
  }
  return dst;
}
function* runInteractive({ cfg, seed, playerSpecs }) {
  // V5: 2-player rules live under cfg.twoPlayer and are deep-merged over
  // the base config for 2-player games only; all other counts use the
  // base config untouched (4p regression safety).
  let effCfg = cfg;
  if (playerSpecs.length === 2 && cfg.twoPlayer) {
    effCfg = deepMergeInto(JSON.parse(JSON.stringify(cfg)), cfg.twoPlayer);
  }
  const game = createGame({ cfg: effCfg, seed, playerSpecs });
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
    // LAB (charter-ready-start): end-of-round-5 snapshot per player.
    if (game.round === 5 && !game.labSnap5) {
      game.labSnap5 = game.players.map(p => {
        let farms = 0, churches = 0, unis = 0, america = 0;
        for (const t of Object.values(game.territories)) {
          if (t.claim !== p.id) continue;
          if (t.buildings.includes('farm')) farms++;
          if (t.buildings.includes('church')) churches++;
          if (t.buildings.includes('university')) unis++;
          america += ownedIn(t, p.id);
        }
        return { farms, churches, unis, money: p.money, home: p.home, america, totalPeople: p.home + america };
      });
    }
    // LAB (V15): snapshot at the Era-3 boundary (after Winter of round 11).
    if (game.round === 11 && !game.labSnapEra3) {
      game.labSnapEra3 = game.players.map(p => ({ landed: p.hasLanded, home: p.home, money: p.money }));
    }
    game.influenceByRound.push(game.players.map(p => p.influence));
    const anyoneAtTrigger = game.players.some(p => p.influence >= effCfg.influence.trackTrigger);
    if (game.round >= 14 || game.finalRoundActive) {
      game.finished = true; game.endRound = game.round;
    } else if (anyoneAtTrigger && !game.finalRoundPending) {
      game.finalRoundPending = true;
    }
    game.round++;
  }
  for (const regionId of game.regionsInPlay) awardMajority(game, regionId);
  const denomPts = largestDenominationPoints(game);
  const breakdown = {};
  const results = game.players.map(p => {
    const parts = endgameBreakdown(game, p);
    const endgame = parts.total + denomPts.get(p.id);
    // PRESENTATION-ONLY: breakdown.total includes denomination points so
    // the UI (and the differential test) can check it against `endgame`.
    breakdown[p.id] = { ...parts, largestDenomination: denomPts.get(p.id), total: endgame };
    return {
      player: p.id, bot: p.botName, church: p.churchId, charter: p.charter,
      trackInfluence: p.influence, endgame, total: p.influence + endgame,
      money: p.money, claimed: claimedBy(game, p.id).length,
      endgameParts: { ...parts, largestDenomination: denomPts.get(p.id) },
      covenantsHeld: { ...p.covenants }, covenantsEverSet: [...p.covenantsEverSet],
      shelterPointsEarned: p.shelterPointsEarned, firstVoyageRound: p.firstVoyageRound,
      landingPeople: p.landingPeople, landingMoney: p.landingMoney,
      foundingBuild: p.foundingBuild, provisionsBought: p.provisionsBought, // V14
      subscriptionShares: p.subscriptionShares, subscriptionPaidOff: p.subscriptionPaidOff, // V14 L4
      shareIncome: p.shareIncome, sharesBoughtCount: p.sharesBoughtCount, // V15
      founderSharesAtSailing: p.founderSharesAtSailing, charterLocked: p.charterLocked, // V17
      ladderRungs: { ...p.ladderRungs }, // V17
      shareSpent: p.shareSpent, buybacksDone: p.buybacksDone,
      dividendPaidTotal: p.dividendPaidTotal, ventureShares: [...p.ventureShares],
      homeAtEnd: p.home,
      tableauCount: p.tableau.length,
    };
  });
  results.sort((a, b) => b.total - a.total);
  return { seed, endRound: game.endRound, results, winner: results[0], stats: game.stats, violations: [], game, breakdown };
}

module.exports = {
  createGame, runInteractive, checkInvariants, eraOf, costs, covenantOf, controlCeiling,
  claimedBy, claimedInRegion, ownedIn, minoritiesIn, adherentsInRegion, largestChurch,
  staffed, regionUnlocked, playerOrder, distance, totalPeople, crossingCapacity,
  farmYieldFor, farmFeedsTerritory, farmFeedLimit,
  actionAllotment, covenantEligible, EUROPE_ACTIONS, AMERICA_ACTIONS,
  missionEligible, missionTargetsIn, claimCondition, boilThreshold,
  endgameBreakdown, largestDenominationPoints, founderShareCount,
};

  return module.exports;
})();
