'use strict';
/* Church, Charter & Covenant — playtest UI (numbers-2.2.0 / leaner-0.12).
   Plain DOM, no framework. Drives the interactive engine generator:
   every yield is a human decision; this file renders it and feeds the
   answer back. Bots are answered inside the engine by their policies.
   Rules model: presence/claims (no settlements or camps). A territory is
   CLAIMED by a player with 2+ of their people there, or 1 of their
   people + one of their buildings there; a lone person is presence only.
   Playtest-6: UNIFIED TURNS — Phase 1 runs one player at a time in seat
   order from the rotating First Player, each player taking all their
   actions against the live board; the unified Company share system
   (founder shares, the landing ladder, dividend waivers/redirects, the
   public market); Era 3 closes Europe (0 Europe actions); the honed
   hybrid Invest deck (Granary / Tidewater Factor / Storehouse core). */
const M = window.CCCModules;
const E = M['engine'], D = M['data'], BOTS = M['bots'], RNG = M['rng'].RNG;
const CFG = M['numbers'];

const YEARS = { 1: 1620, 2: 1621, 3: 1622, 4: 1623, 5: 1625, 6: 1635, 7: 1645, 8: 1655, 9: 1665, 10: 1675, 11: 1690, 12: 1710, 13: 1730, 14: 1750 };
const SEAT_COLORS = ['#7a3b2e', '#2e5a7a', '#3f7a2e', '#7a2e6d'];
const BUILDINGS = ['farm', 'church', 'university'];
const ACTION_LABELS = { recruit: 'Recruit', fundraise: 'Fundraise', invest: 'Invest', voyage: 'Voyage', build: 'Build', mission: 'Mission', govern: 'Govern', migrate: 'Migrate' };
const CHURCH_BLURBS = {
  anglican: 'Churches £2 less; boil-over at 4 pressure; each University +1 extra endgame; friction: Control-3 territories gain +1 pressure each Winter unless a University is staffed there.',
  puritan: 'Churches £2 less and convert 1 extra minority each Winter; friction: Control-3 territories gain +1 pressure each Winter unless a University is staffed there.',
  separatist: '1 person crosses free on each Voyage; draft any faith at kin prices; Fundraise yields £3 less.',
  quaker: 'Migrate moves up to 8 people, each up to 3 territories; sheltering exiles is free; minority residents in your claimed territories generate no dissent pressure; your Control caps at 2.',
  catholic: 'Missions convert +1, Churches convert +1 extra each Winter, Universities £4 less; friction: inside another faith\'s Establishment region your Control caps at 1.',
  dutch: 'Invest cards cost £2 less.',
  swedish: 'Feeding discount: at Winter, a third of the mouths still billable after farm feeding eat free; claimed territories above 3 also score at game end.',
};
const _T = CFG.charters.bonusTiers;
const CHARTER_BLURBS = {
  company: `Signing bonus by tier: £${_T.tier1Rounds1to3.company} (rounds 1–3), £${_T.tier2Rounds4to7.company} (rounds 4–7), £${_T.tier3Rounds8plus.company} (rounds 8+). Each Winter pay a dividend of £${CFG.charters.companyDividendPerFull10} per full £10 you hold; an unpaid dividend costs Influence. No free passage and no Invest discount. A Company venture has 3 shares (see Company shares): before you sail you may buy your own founder shares — the first one locks your charter to Company — and after any Company sails, its unheld shares are buyable by anyone; each share another player holds pays them 1/3 of your dividend, and each share you hold yourself waives 1/3 of it.`,
  royal: `Signing bonus by tier: £${_T.tier1Rounds1to3.royal} (rounds 1–3), £${_T.tier2Rounds4to7.royal} (rounds 4–7), £${_T.tier3Rounds8plus.royal} (rounds 8+), plus one free Church and Govern £${CFG.charters.royalGovernDiscount} less. Each Winter pay a Crown fine of claimed territories − total Control (max £${CFG.charters.royalFineCap}); an unpaid fine costs Influence.`,
  compact: `No signing bonus and no obligations. You may set a covenant with just ${CFG.compact.minClaimed} claimed territory in a region (no plurality, no Church needed, ${CFG.compact.adherentFloor}+ adherents), gain +£${CFG.compact.winterClaimedIncome} each Winter per ${CFG.compact.winterClaimedIncomeDivisor} claimed territories, and your covenants score the standard amount at game end.`,
};
const SHARE_PRICE = (CFG.lab17 && CFG.lab17.unified && CFG.lab17.unified.sharePrice) || 4;
const CORE_CARD_IDS = ['h-granary', 'h-tidewater-factor', 'h-storehouse'];
const POLICY_BLURBS = {
  establishment: 'Establishment — Tax: at Harvest each of your claimed territories in the region pays Control × residents (max 1 resident counted). Control may reach 3. Other faiths\' claimed territories here gain +1 pressure each Winter.',
  community: 'Congregational Community — No tax. Control may reach 3; you boil over at 4. Minority residents in your claimed territories here generate half pressure (rounded down), and your staffed Churches here convert 1 extra each Winter. Endgame +1 per Church you hold in the region (max 3).',
  toleration: 'Toleration — No tax, no dissent pressure, no boil-overs; Control caps at 2 for everyone. Your religion earns no Influence in this region (no majority points, Churches built here score 0, adherents here don\'t count toward largest denomination). At Harvest each of your claimed territories here pays £5 + £2 per dissenter you shelter living there. You draft exiles free, from any region, and pick first. This covenant scores +1 extra at game end.',
};
const POLICY_NAMES = { establishment: 'Establishment', community: 'Congregational Community', toleration: 'Toleration' };
const BOT_NAMES = Object.keys(BOTS.PERSONALITIES).concat(['random']);
// What each phase is, what you decide, and why it matters.
const PHASE_GUIDES = {
  plan: '<b>Phase 1 — Actions.</b> Players take <b>turns</b>: one player at a time, in seat order from the round\'s First Player (the marker rotates each round), takes <b>all</b> their actions against the live board — earlier players\' moves are already in place when your turn comes. Before you land in America you have <b>2 Europe actions</b>; from the round after landing, <b>1 Europe + 2 America actions</b> every round; in the Awakening (Era 3) <b>Europe is closed</b> — no Europe actions for anyone. Each action at most once per round. <i>Your</i> actions resolve one at a time <b>in the order you take them, each taking effect immediately</b> — Fundraise and the money can pay for your next action this same round; Migrate then Build claims and builds in a territory you reach this same round. Ships committed on your turn still sail together in Phase 2. There is no founding action: 2+ of your people in a territory <b>claim</b> it (or 1 person + one of your buildings).',
  charter: '<b>Phase 2 — Voyages.</b> Committed ships sail in player order and land the same round. The only decision here is signing your first charter.',
  boil: '<b>Phase 4 — Winter.</b> Obligations and feeding are automatic; then dissent pressure boils over and you choose the response. After Winter, read the Winter report below the board: who ate, who starved, who converted, and whose covenant fell.',
  draft: '<b>Phase 4 — Winter.</b> This Winter\'s exiles are drafted in turn, to be housed in a territory you claim. Sheltering your own faith (kin) grows your denomination; sheltering dissenters pays a Toleration holder at Harvest and game end.',
  covenant: '<b>Covenant decision.</b> Covenants are set between phases the moment a player qualifies — including at the end of Winter, after conversions. They are never changed voluntarily — but they can fall in Winter if the holder loses the region.',
  end: '<b>Charter Review, 1750.</b> Track Influence plus endgame points decide it. A tie is a shared victory.',
};

// ------------------------------------------------------------------ session
let S = null;
function freshSession() {
  return {
    gen: null, game: null, req: null, result: null, seats: [],
    logSeen: 0, logLines: [], focus: 0, plan: null, gateFor: -1,
    autoplay: false, autoPolicy: null, phaseLabel: 'Setup', winterReport: null,
  };
}
function el(id) { return document.getElementById(id); }
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
function churchName(id) { const c = D.CHURCH_BY_ID[id]; return c ? c.name : id; }
function faithLabel(f) {
  if (f === 'native') return 'Native';
  const c = D.CHURCH_BY_ID[f];
  return c ? c.name.replace(/s$/, '') : (f.charAt(0).toUpperCase() + f.slice(1));
}
function hasFlag(p, f) { return !!D.CHURCH_BY_ID[p.churchId].flags[f]; }
function ptag(p) { return 'P' + (p.id + 1) + ' ' + churchName(p.churchId); }
function allotmentOf(p, game) { return E.actionAllotment(p, game || S.game); }
function actionsSummary(p, game) {
  const a = allotmentOf(p, game);
  if (a.europe === 0) return a.america ? 'Europe closed (Awakening) — America actions only' : 'Europe closed (Awakening) — no actions (never landed)';
  return a.america ? '1 Europe + 2 America actions' : '2 Europe actions (not yet landed)';
}
function nowStamp() { return new Date().toLocaleTimeString('en-GB'); } // HH:MM:SS, local time
// First-expedition minimum for THIS game: the engine deep-merges
// cfg.twoPlayer over the base config in 2-player games, and game.cfg is
// the effective config — read the minimum from it, not the raw CFG.
function firstVoyageMin(game) { return game.cfg.passage.firstVoyageMinPeople || 0; }

// A little added noise so the sim bots stay rational but beatable.
function addNoise(policy, rng) {
  const w = { name: policy.name };
  w.chooseCharter = (g, p) => rng.next() < 0.10 ? rng.pick(['company', 'royal', 'compact']) : policy.chooseCharter(g, p);
  w.chooseCovenant = (g, p, r) => rng.next() < 0.10 ? rng.pick(['establishment', 'community', 'toleration', null]) : policy.chooseCovenant(g, p, r);
  w.chooseBoil = (g, p, ctx) => {
    if (rng.next() < 0.12) return rng.pick(ctx.canDepart ? ['expel', 'suppress', 'standdown'] : ['suppress', 'standdown']);
    return policy.chooseBoil(g, p, ctx);
  };
  w.chooseDraft = (g, p, pool, r) => (rng.next() < 0.12 && pool.length) ? rng.int(pool.length) : policy.chooseDraft(g, p, pool, r);
  w.planActions = (g, p) => {
    const plan = policy.planActions(g, p);
    if (plan.length && rng.next() < 0.15) {
      // Noise must respect the allotment + once-per-round rules: swap one
      // intent for an unused action on the same continent, or drop it.
      const used = new Set(plan.map(it => it.action));
      const idxs = plan.map((it, i) => i).filter(i => plan[i].action !== 'voyage');
      if (idxs.length) {
        const i = idxs[rng.int(idxs.length)];
        const pool = (E.EUROPE_ACTIONS.includes(plan[i].action) ? E.EUROPE_ACTIONS : E.AMERICA_ACTIONS)
          .filter(a => a !== 'voyage' && !used.has(a));
        if (pool.length) {
          const a = rng.pick(pool);
          plan[i] = a === 'recruit' ? { action: 'recruit', count: 2 } : { action: a };
        } else plan.splice(i, 1);
      }
    }
    return plan;
  };
  return w;
}

// ------------------------------------------------------------------ driver
function drive(answer) {
  let step = S.gen.next(answer);
  while (true) {
    if (step.value && step.value.game) S.game = step.value.game;
    if (S.result && S.result.game) S.game = S.result.game;
    drainLog();
    if (step.done) {
      S.result = step.value; S.game = step.value.game; S.req = null; S.plan = null;
      S.phaseLabel = 'Game over — Charter Review, ' + YEARS[S.result.endRound];
      renderAll();
      return;
    }
    S.req = step.value;
    S.focus = S.req.playerId;
    const pl = { plan: 'Phase 1: Actions — ' + ptag(S.req.game.players[S.req.playerId]) + "'s turn", charter: 'Phase 2: Voyages — signing a charter', boil: 'Phase 4: Winter — boil-over', draft: 'Phase 4: Winter — the Exodus draft', covenant: 'Covenant decision' }[S.req.kind];
    if (pl) S.phaseLabel = pl;
    if (S.autoplay) { step = S.gen.next(autoAnswer(S.req)); continue; }
    // Covenant gate (Playtest-5 fix): the engine asks EVERY player about
    // EVERY region at a covenant decision point — bot policies answer
    // invisibly and the engine only applies an answer that passes
    // covenantEligible. A human must only be PROMPTED when they could
    // actually set a covenant in that region (eligible for at least one
    // policy, per the engine's own check); otherwise answer "no" silently,
    // which is exactly what an ineligible answer does in the engine.
    if (S.req.kind === 'covenant') {
      const cg = S.req.game, cp = cg.players[S.req.playerId], crid = S.req.args.regionId;
      const canSet = ['establishment', 'community', 'toleration']
        .some(pol => E.covenantEligible(cg, cp, crid, pol));
      if (!canSet) { step = S.gen.next(null); continue; }
    }
    // Hot-seat gate: turns are public now (Playtest-6), but on a shared
    // device each human still takes their own turn — pass it over.
    const humanCount = S.seats.filter(s => s.type === 'human').length;
    S.gateFor = (S.req.kind === 'plan' && humanCount > 1) ? S.req.playerId : -1;
    renderAll();
    return;
  }
}
function drainLog() {
  if (!S.game) return;
  const log = S.game.log || [];
  while (S.logSeen < log.length) S.logLines.push('[' + nowStamp() + '] ' + log[S.logSeen++]);
}
function autoAnswer(req) {
  const game = req.game, p = game.players[req.playerId], pol = S.autoPolicy;
  switch (req.kind) {
    case 'plan': return pol.planActions(game, p);
    case 'charter': return pol.chooseCharter(game, p);
    case 'boil': return pol.chooseBoil(game, p, req.args);
    case 'draft': return pol.chooseDraft(game, p, req.args.pool, req.args.regionId);
    case 'covenant': return pol.chooseCovenant(game, p, req.args.regionId);
    default: return null;
  }
}
function answerDecision(ans) { S.gateFor = -1; drive(ans); }
function openGate() { S.gateFor = -1; renderAll(); }

// ------------------------------------------------------------------ setup
function renderSetup() {
  S = freshSession();
  el('banner').textContent = 'Set up a game to begin.';
  el('standings').innerHTML = '';
  el('app').innerHTML = `
  <div class="panel setup">
    <h2>New game</h2>
    <p class="small">2–4 players, any mix of people (hot-seat) and bots. Churches are drafted at setup;
    each player signs a charter when their first ship sails. Numbers: ${esc(CFG.version)}.</p>
    <div class="row" style="display:flex;gap:8px;align-items:center;margin:8px 0;">
      <label>Players:
        <select id="pcount" onchange="renderSeatRows()">
          <option>2</option><option selected>3</option><option>4</option>
        </select>
      </label>
      <label>Seed (optional): <input type="text" id="seed" size="8" placeholder="random"></label>
    </div>
    <div id="seats"></div>
    <div id="setuperr" class="err"></div>
    <p><button class="primary" onclick="startGame()">Start game</button></p>
  </div>
  <details class="help"><summary>How a round works</summary>
    <p>Each round: <b>Phase 1 — Actions</b>, taken in <b>turns</b>: one player at a time, in seat order from the
    round's First Player (rotating each round), takes all their actions against the live board. Before landing: <b>2 Europe actions</b>
    — Recruit, Fundraise, Invest, Voyage. From the round after you land: <b>1 Europe + 2 America actions</b>
    — Build, Mission, Govern, Migrate. In the Awakening (Era 3, rounds 12–14) <b>Europe is closed</b>: no Europe
    actions for anyone. Each action at most once per round; no doubling. Your actions
    resolve <b>in the order you choose them, each taking effect at once</b> — Fundraise first and the money can pay for
    your next action — so Migrate then Build claims and builds in a territory reached the same round.
    You start with <b>£${CFG.start.money} and ${CFG.start.homePeople} people</b> at Home.
    There is no founding action: a territory is <b>claimed</b> by 2+ of your people there, or by 1 of your people
    plus one of your buildings there; a lone person is presence only. Your <b>first expedition</b> must land at
    least ${CFG.passage.firstVoyageMinPeople} people (${CFG.twoPlayer.passage.firstVoyageMinPeople} in a 2-player game) or the ship stays home. <b>Phase 2 — Voyages</b> (committed ships sail in player order and
    land the same round). <b>Phase 3 — Harvest</b> (farms, establishment tax, toleration prosperity, a settler musters at Home,
    the packet boat brings a settler once you have landed). <b>Phase 4 — Winter</b> (charter obligations — Company
    dividends are split by share ownership — feeding,
    dissent pressure and boil-overs, conversions, the Exodus draft, covenant collapse checks — followed by a
    Winter report). First to ${CFG.influence.trackTrigger} Influence triggers one final round; otherwise the game
    ends after round 14 (1750). Highest total after endgame points wins; a tie is a shared victory.</p>
  </details>
  ${referenceHTML()}`;
  renderSeatRows();
}
function renderSeatRows() {
  const n = +el('pcount').value;
  let html = '';
  for (let i = 0; i < n; i++) {
    html += `<div class="seatrow"><b>Seat ${i + 1}</b>
      <select id="stype${i}" onchange="renderSeatRows()">
        <option value="human" ${i === 0 ? 'selected' : ''}>Human</option>
        <option value="bot" ${i > 0 ? 'selected' : ''}>Bot</option>
      </select>
      <span id="seatbot${i}"></span><span id="seatchurch${i}"></span></div>`;
  }
  el('seats').innerHTML = html;
  for (let i = 0; i < n; i++) {
    const type = el('stype' + i).value;
    if (type === 'bot') {
      el('seatbot' + i).innerHTML = `<select id="sbot${i}">` +
        BOT_NAMES.map(b => `<option value="${b}" ${b === ['builder', 'control', 'missionary', 'toleration'][i % 4] ? 'selected' : ''}>${b} bot</option>`).join('') + `</select>`;
      el('seatchurch' + i).innerHTML = `<span class="small">church: auto</span>`;
    } else {
      el('seatbot' + i).innerHTML = '';
      el('seatchurch' + i).innerHTML = `<select id="schurch${i}">` +
        D.CHURCHES.map((c, k) => `<option value="${c.id}" ${k === i ? 'selected' : ''}>${c.name}</option>`).join('') + `</select>`;
    }
  }
}
function startGame() {
  const n = +el('pcount').value;
  const seedText = el('seed').value.trim();
  const seed = seedText === '' ? (Date.now() % 90000) + 10 : (parseInt(seedText, 10) || 42);
  const seats = [];
  const usedChurches = new Set();
  for (let i = 0; i < n; i++) {
    const type = el('stype' + i).value;
    if (type === 'human') {
      const church = el('schurch' + i).value;
      if (usedChurches.has(church)) { el('setuperr').textContent = 'Two human seats picked the same church — churches must be distinct.'; return; }
      usedChurches.add(church);
      seats.push({ type, church });
    } else {
      seats.push({ type, bot: el('sbot' + i).value });
    }
  }
  beginGame(seats, seed, false);
}
function beginGame(seats, seed, autoplay) {
  const rng = new RNG(seed * 31 + 7);
  const taken = new Set(seats.filter(s => s.type === 'human').map(s => s.church));
  const remaining = rng.shuffle(D.CHURCHES.map(c => c.id).filter(id => !taken.has(id)));
  const specs = seats.map((s, i) => {
    if (s.type === 'human') return { bot: 'human', policy: null, church: s.church, human: true };
    const policy = addNoise(BOTS.BOT_FACTORIES[s.bot](), new RNG(seed + 1000 + i * 17));
    return { bot: s.bot, policy, church: remaining.shift(), human: false };
  });
  S = freshSession();
  S.seats = seats; S.autoplay = autoplay;
  S.autoPolicy = BOTS.makeHeuristic('builder');
  S.gen = E.runInteractive({ cfg: CFG, seed, playerSpecs: specs });
  S.phaseLabel = 'Round 1 — Phase 1: Actions';
  drive(undefined);
}

// ------------------------------------------------- scoring & economy reference
// Generated from numbers.json + data.js so it cannot drift from the engine.
function referenceHTML() {
  const I = CFG.influence, G = CFG.endgame, B = CFG.buildings, A = CFG.actions, P = CFG.passage;
  const rows = [
    ['Your actions', `Phase 1 runs in <b>turns</b>: one player at a time, in seat order from the round's First Player (rotating), takes all their actions against the live board — earlier players' moves are already in place. Before landing: <b>2 Europe actions</b> per round. From the round after landing: <b>1 Europe + 2 America actions</b>. In Era 3 (the Awakening, rounds 12–14) <b>Europe is closed</b>: 0 Europe actions for everyone, landed or not — the last ships sail in Era 2. Each action at most once per round. Europe: Recruit, Fundraise, Invest, Voyage. America: Build, Mission, Govern, Migrate. Your own actions resolve one at a time in the order you take them, each taking effect immediately (money raised can be spent on a later action the same round; money cannot be spent before it is raised). A committed Voyage sails in Phase 2.`],
    ['Claiming territory', `A territory is <b>claimed</b> by the player with 2+ of their people there, OR 1 of their people + one of <i>their</i> buildings there. A lone person is <b>presence</b> only — no building, governing, or covenant plurality, and rivals may still enter. The claim lapses the moment neither condition holds. If a different player takes a territory, the previous owner's buildings there are <b>razed</b>; on a lapse to unclaimed, buildings persist inert and their owner may reclaim with 1 person. Claiming scores +${I.claim} Influence (once per territory per player). <b>Territory cap:</b> no territory may hold more than ${CFG.rules.territoryCap} residents in total (everyone counts — your people, minorities, dissenters, sheltered exiles, the seeded native). Ships, migrations, and the Exodus draft cannot add people to a full territory; a Voyage aimed at a full territory diverts to another Landing in its region or stays home, and the packet boat reroutes to a claimed territory with room, or waits at Home.`],
    ['Influence (on the track)', `Claim a territory +${I.claim} · first claim in a region +${I.firstClaimInRegion} more (banked at Winter if still claimed there) · Church +${I.church} · University +${I.university} · Largest Church in a region at an era break / game end +${I.majorityFirst}. Reaching ${I.trackTrigger} triggers one final round. (A Toleration holder's religion earns no Influence in that region.)`],
    ['Endgame points', `Largest denomination overall +${G.largestDenominationFirst} / +${G.largestDenominationSecond} · each covenant held +${G.covenantHeldEach} (Toleration +${G.tolerationCovenantExtra} more) · each sheltered dissenter +${G.shelteredDissenterEach} (max ${G.shelteredDissenterCap}) · Community: +${G.communityPerChurch} per Church you hold in the region (max ${G.communityCap}) · Toleration: +${G.tolerationPerShelteredInRegion} per dissenter sheltered in the region (max ${G.tolerationCap}) · Control held: each territory at Control 2 +${G.control2Each}, at Control 3 +${G.control3Each} · each University +${G.universityEach} (Anglicans +${G.anglicanUniversityExtra} more) · Swedish: +${G.swedishPerClaimedAbove3} per claimed territory above 3 (max ${G.swedishCap}) · leftover money converts at £${G.moneyPerInfluence} = 1 Influence (max +${G.moneyConversionCap}).`],
    ['Buildings', `Build in a territory <b>you claim</b>; one of each per territory; all buildings in a territory belong to its claim holder. Farm £${B.farmCost} — pays its territory's <b>printed yield</b> at Harvest (see Farm yields) and, when staffed, feeds up to ${CFG.production.farmFeedLimit} residents of its territory free at Winter (except in your first Winter in America; a cash-crop farm feeds nobody). Church £${B.churchCost} — when staffed, −1 pressure and converts 1 minority resident each Winter, and its territory may send Missions (church discount by church: Anglicans £${(B.churchDiscountByChurch || {}).anglican || B.anglicanChurchDiscount} less; a Royal charter's first Church is free). University £${B.universityCost} — needs a Church in the territory, ${B.universityMinResidents}+ residents, and the Colonization era; when staffed, converts up to 2 minorities each Winter and its Missions convert 2 (Catholics: Universities £${B.catholicUniversityDiscount} less). Staffing: buildings in order farm → church → university each need one more resident than the last (farm ≥1 resident, church ≥2 if a farm is present, etc.).`],
    ['Farm yields', `A staffed Farm pays its territory's printed yield at Harvest: ` +
      D.REGION_ORDER.map(rid => D.REGION_TERRITORIES[rid].map(tid => `${esc(D.TERRITORIES[tid].name)} £${(CFG.production.farmYieldByTerritory || {})[tid] ?? CFG.production.farmYield}` + ((CFG.production.cashCropTerritories || []).includes(tid) ? '*' : '')).join(' · ')).join(' &nbsp;|&nbsp; ') +
      `. <b>*Cash crop</b> (${(CFG.production.cashCropTerritories || []).map(tid => esc(D.TERRITORIES[tid].name)).join(', ')}): the farm earns its £5 but feeds <b>nobody</b> — tobacco and rice don't feed people. The grain £5s (Lancaster, Shenandoah) feed normally.`],
    ['Europe actions', `Recruit: Era 1 £${A.recruitCostPerPerson}/person to Home (capacity ${CFG.start.homeCapacity}); from Era 2, at most ${A.recruitCapEra2Plus} person at £${A.recruitCostEra2Plus}. Fundraise +£${A.fundraiseBase} in Era 1, decaying to ⅔ then ⅓ in later eras (Separatists £${A.separatistFundraisePenalty} less). Invest: buy a card from your pool of ${CFG.start.marketPoolSize} distinct cards (dealt face-up at setup; the Granary, Tidewater Factor and Storehouse core cards are always in the pool; bought cards leave an empty slot and the pool never refills; tableau limit ${CFG.start.tableauSlots}), or +${P.capacityUpgradeSize} crossing capacity for £${P.capacityUpgradeCost} (boats max out at ${P.maxCrossingCapacity} people), or buy a <b>share</b> (below). Voyage: once per round, £${P.costPerPerson}/person, up to your crossing capacity (base ${P.baseCrossingCapacity}, hard max ${P.maxCrossingCapacity} — no ship carries more); target your own claimed territory or an unclaimed Landing territory in an unlocked region; your <b>first expedition</b> must land at least ${P.firstVoyageMinPeople} people (${CFG.twoPlayer.passage.firstVoyageMinPeople} in a 2-player game) or it fizzles. Mixed ships: every full ${P.minorityPerFull} people you bring across (packet boat included), a minority-faith settler comes ashore with them.`],
    ['Company shares', `Only <b>Company</b> ventures have shares — exactly <b>3</b> per venture, bought with the Invest action at £${SHARE_PRICE} each. <b>Founder shares:</b> while you are still in Europe, buy shares in your OWN future company (at most 1 per round). The first one <b>locks your charter to Company</b> — no choosing at sailing. At your first sailing, founder shares pay a ladder: 1 share +£6 landing purse · 2 shares a free Farm where you land · 3 shares passage at £2/person for that expedition. After landing, each founder share <b>waives 1/3</b> of your Company dividend (hold all 3 and no dividend is due). <b>The public market:</b> once a Company has sailed, its unheld shares can be bought by anyone (including its founder); a share held by another player pays <b>them</b> 1/3 of the dividend each Winter instead of the bank. A Company player may also <b>buy back</b> a share someone else holds (£${SHARE_PRICE} to the holder) to waive that slice again. Royal and Compact ventures have no shares.`],
    ['America actions', `Build (above). Mission: from your claimed territory with a staffed Church or University (in the Awakening, any claimed territory), convert eligible residents there or in an adjacent territory (sea lanes count; across region borders is fine) — strength 1, or 2 with a staffed University, +1 for Catholics. Eligible = not your faith and not a rival's own-faith adherent; natives and minorities qualify. A convert under your claim or in unclaimed territory becomes your person; under a rival/neutral claim only their faith changes. Govern: raise Control in your own claimed territory (to 1: £${CFG.govern.costToLevel['1']}, to 2: £${CFG.govern.costToLevel['2']} — ×${CFG.govern.noCovenantOrTolerationLevel2Multiplier} where the region has no covenant or a Toleration covenant — to 3: £${CFG.govern.costToLevel['3']}; Royal £${CFG.charters.royalGovernDiscount} less). Control caps at 2 unless an Establishment or Community covenant governs the region (then 3); Quakers cap at 2; Catholics cap at 1 inside another faith's Establishment. Migrate: move up to 6 of your own people (Quakers 8), each at most 2 territories (Quakers 3); the destination must not be claimed by a rival or neutral — people may pass through anything.`],
    ['Winter', `Feeding: the claim owner feeds <b>all</b> residents of a claimed territory at £${CFG.winter.feedingCostPerPerson}/person (a staffed Farm feeds the first ${CFG.production.farmFeedLimit} residents free — a cash-crop farm feeds none — except during your first Winter in America, your Starving winter, when farms don't feed free; the rate multiplier is ×${CFG.winter.starvingTimeMultiplier}). Swedish Lutherans: after farm feeding, a third of the remaining billable mouths eat free. In unclaimed territory you feed your own people; unowned minorities starve; natives feed themselves while their territory is unclaimed. Unpaid food costs people — minorities first. Pressure: a claimed territory at Control ≥1 gains pressure from its minority residents and Control each Winter, −1 with a staffed Church; at the boil-over threshold (3, or 4 for Anglicans / Community holders) you choose: Expel (free), Suppress (£${A.boilSuppressCost}), or Stand Down (Control −1). Toleration regions have no pressure and no boil-overs. Sheltering a drafted exile costs £${CFG.draft.kinCost} kin / £${CFG.draft.nonKinCost} non-kin (free for a Toleration holder). A seeded Native resident waits at each region's Refuge.`],
    ['Charters', `Company — ${esc(CHARTER_BLURBS.company)} Royal — ${esc(CHARTER_BLURBS.royal)} Compact — ${esc(CHARTER_BLURBS.compact)}`],
    ['Covenants', `Set one when you hold ${CFG.covenant.minClaimed}+ claimed territories in a region with the claimed plurality (ties count), a Church in the region, and ${CFG.covenant.adherentFloor}+ adherents of your faith there — Compact waives the plurality and the Church and needs only ${CFG.compact.minClaimed} claimed territory and ${CFG.compact.adherentFloor}+ adherents. Choose Establishment, Congregational Community, or Toleration; at most 2 covenants per player. Never changed voluntarily; falls in Winter if you hold no claimed territory there, a rival holds 3+ territories at Control 3, or you lose the plurality to a rival holding the Largest Church. <b>Covenants are also declared at Winter, after conversions</b> — a covenant your Winter conversions complete is offered before anyone can answer it next round.`],
  ];
  return `<details class="help"><summary>How to score / what things do</summary>` +
    rows.map(([k, v]) => `<p><b>${k}.</b> ${v}</p>`).join('') + `</details>`;
}
// ------------------------------------------------------------------ rendering
function renderAll() {
  const game = S.game;
  if (!game) return;
  if (game.winterReport && game.winterReport.logEnd) S.winterReport = game.winterReport;
  // banner + standings
  const era = E.eraOf(game.round);
  const eraName = era === 1 ? 'Migration' : era === 2 ? 'Colonization' : 'Awakening';
  let banner = `Round ${Math.min(game.round, 14)} of 14 — ${YEARS[Math.min(game.round, 14)]} · Era: ${eraName} · ${esc(S.phaseLabel)}`;
  if (game.finalRoundActive) banner += ' · <b>FINAL AWAKENING ROUND</b>';
  else if (game.finalRoundPending) banner += ' · Influence trigger reached — one final round after this one';
  el('banner').innerHTML = banner;
  el('standings').innerHTML = game.players.map(p => {
    const mine = E.claimedBy(game, p.id).length;
    return `<span class="standing-chip"><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span><b>${esc(ptag(p))}</b>` +
      `${p.id === game.firstPlayerIdx ? ' · <b>First Player</b>' : ''}${p.charterLocked && !p.charter ? ' · <b>charter locked: Company</b>' : ''}` +
      ` · Influence ${p.influence}/${CFG.influence.trackTrigger} · £${p.money} · ${mine} territor${mine === 1 ? 'y' : 'ies'} claimed</span>`;
  }).join('') + (S.req && S.req.kind === 'plan' && !S.result
    ? `<div class="small" style="margin-top:4px;">Turn order this round: ${E.playerOrder(game).map(q => q.id === S.req.playerId ? `<b>${esc(ptag(q))} (now)</b>` : esc(ptag(q))).join(' → ')}</div>` : '');
  // main
  let html = '';
  const guide = S.result ? PHASE_GUIDES.end : (S.req ? PHASE_GUIDES[S.req.kind] : '');
  if (guide) html += `<div class="phaseguide">${guide}</div>`;
  if (S.result) html += endHTML();
  else if (S.req) html += decisionHTML();
  html += winterReportHTML(game);
  html += `<h2>The map</h2>${mapHTML(game)}`;
  html += `<h2>The board</h2><div class="board">${game.regionsInPlay.map(rid => regionHTML(game, rid)).join('')}</div>`;
  if (game.frontierPool.length) {
    html += `<div class="panel"><b>Frontier pool</b> (unclaimed exiles, 2-player): ${game.frontierPool.map(f => faithChip(f)).join(' ')}</div>`;
  }
  html += `<h2>Players</h2><div class="players">${game.players.map(p => playerHTML(game, p)).join('')}</div>`;
  html += referenceHTML();
  html += `<h2>Game log</h2><div id="log">${S.logLines.map(l => `<div>${esc(l)}</div>`).join('')}</div>`;
  el('app').innerHTML = html;
  const logEl = el('log');
  if (logEl) logEl.scrollTop = logEl.scrollHeight;
}
function faithChip(f, kinFor) {
  return `<span class="faithchip${kinFor === f ? ' kin' : ''}">${esc(faithLabel(f))}</span>`;
}
function faithCounts(residents) {
  const counts = {};
  for (const r of residents) counts[r.faith] = (counts[r.faith] || 0) + 1;
  return Object.entries(counts).map(([f, n]) => `${n} ${esc(faithLabel(f))}`).join(', ');
}
// Residents as chips, grouped by faith: the claim holder's own faith
// plain, other faiths marked (minority), natives as a 'Native' chip, and
// drafted non-kin counted as sheltered. ownerFaith null (neutral claim or
// unclaimed presence) marks nothing as minority.
function residentChips(residents, ownerFaith) {
  const counts = {}, sheltered = {};
  for (const r of residents) {
    counts[r.faith] = (counts[r.faith] || 0) + 1;
    if (r.drafted && ownerFaith && r.faith !== ownerFaith) sheltered[r.faith] = (sheltered[r.faith] || 0) + 1;
  }
  return Object.entries(counts).map(([f, n]) => {
    const minority = ownerFaith && f !== ownerFaith;
    const extra = sheltered[f] ? `, ${sheltered[f]} sheltered` : '';
    return `<span class="faithchip${minority ? ' min' : ''}">${n} ${esc(faithLabel(f))}${minority ? ` (minority${extra})` : ''}</span>`;
  }).join(' ');
}
function stripRound(l) { return l.replace(/^R\d+: /, ''); }
function winterReportHTML(game) {
  const wr = S.winterReport;
  if (!wr) return '';
  const lines = (game.log || []).slice(wr.logStart, wr.logEnd || undefined);
  let h = `<div class="panel winterreport"><h3 style="margin-top:0;">Winter report — round ${wr.round} (${YEARS[wr.round] || ''})</h3>`;
  const per = game.players.map(p => {
    const tag = ptag(p);
    let starved = 0, sheltered = 0;
    for (const l of lines) {
      if (l.includes(tag + ' lost ') && l.includes('to hunger')) starved += parseInt((l.match(/lost (\d+)/) || [])[1] || 0, 10);
      if (l.includes(tag + ' sheltered ')) sheltered++;
    }
    return `<span><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span><b>${esc(tag)}</b>: ${starved ? `<span class="pressure">${starved} starved</span>` : 'everyone fed'}${sheltered ? ` · sheltered ${sheltered} exile${sheltered > 1 ? 's' : ''}` : ''}</span>`;
  });
  h += `<div class="kv">${per.join('')}</div>`;
  const prows = Object.keys(wr.pressureAfter || {}).filter(tid => (wr.pressureBefore[tid] || 0) !== wr.pressureAfter[tid]).map(tid => {
    const t = game.territories[tid];
    const owner = typeof t.claim === 'number' ? ptag(game.players[t.claim]) : 'neutral claim';
    return `<div class="small">${esc(D.TERRITORIES[tid].name)} (${esc(owner)}): pressure ${wr.pressureBefore[tid] || 0} → ${wr.pressureAfter[tid]}</div>`;
  });
  if (prows.length) h += `<div style="margin-top:6px;"><b>Pressure changes</b>${prows.join('')}</div>`;
  const sections = [
    ['Dividends & shares', lines.filter(l => l.includes('dividend') || l.includes('share'))],
    ['Boil-overs', lines.filter(l => l.includes('boiled over:'))],
    ['Conversions', lines.filter(l => l.includes('converted to'))],
    ['Covenants fallen', lines.filter(l => l.includes('has fallen'))],
    ['Sheltered exiles', lines.filter(l => l.includes('sheltered'))],
    ['Exiles & the frontier', lines.filter(l => l.includes('Revival Harvest') || l.includes('frontier settlement') || l.includes('Frontier pool'))],
    ['Claims & razing', lines.filter(l => l.includes('claimed') || l.includes('razed'))],
  ];
  for (const [title, ls] of sections) {
    if (ls.length) h += `<div style="margin-top:6px;"><b>${title}</b>${ls.map(l => `<div class="small">${esc(stripRound(l))}</div>`).join('')}</div>`;
  }
  h += `<details style="margin-top:6px;"><summary class="small">Everything that happened this Winter</summary>${lines.length ? lines.map(l => `<div class="small">${esc(stripRound(l))}</div>`).join('') : '<div class="small">A quiet winter.</div>'}</details>`;
  return h + `</div>`;
}
function regionHTML(game, rid) {
  const cov = E.covenantOf(game, rid);
  const lc = E.largestChurch(game, rid);
  const unlocked = E.regionUnlocked(game, rid);
  const pool = game.exodus[rid] || [];
  let meta = '';
  if (!unlocked) meta += `<div><b>Opens Round 5</b> — this region is locked until the Colonization era.</div>`;
  meta += `<div>Covenant: ${cov ? `<b>${esc(cov.policy)}</b> — held by ${esc(ptag(game.players[cov.holder]))}` : 'none set'}</div>`;
  meta += `<div>Largest Church: ${lc !== null && lc !== undefined ? esc(churchName(game.players[lc].churchId)) + ' (' + E.adherentsInRegion(game, rid, game.players[lc].churchId) + ' adherents)' : '—'}</div>`;
  meta += `<div>Exodus pool: ${pool.length ? pool.map(f => faithChip(f)).join(' ') : '—'}</div>`;
  return `<div class="region${unlocked ? '' : ' locked'}"><h3>${esc(D.REGION_NAMES[rid])}</h3><div class="meta">${meta}</div>` +
    D.REGION_TERRITORIES[rid].map(tid => terrHTML(game, tid)).join('') + `</div>`;
}
function pressureMeter(game, t, owner, region) {
  const th = E.boilThreshold(game, owner, region);
  const pct = Math.max(0, Math.min(100, Math.round(100 * t.pressure / th)));
  return `<span class="pmeter" title="Dissent pressure — boils over at ${th}"><span class="pfill" style="width:${pct}%"></span></span> Pressure ${t.pressure}/${th}`;
}
function buildingLine(game, t) {
  if (!t.buildings.length) return 'no buildings';
  return BUILDINGS.filter(b => t.buildings.includes(b))
    .map(b => `${b}${E.staffed(game, t, b) ? ' ●' : ' ○'}`).join(' · ');
}
function terrHTML(game, tid) {
  const t = game.territories[tid], dt = D.TERRITORIES[tid];
  const tags = dt.traits.map(tr => {
    const label = { landing: 'Landing', refuge: 'Refuge', harbor: 'Harbor', river: 'River', fertile: 'Fertile', timber: 'Timber' }[tr] || tr;
    return `<span class="tag ${tr}">${label}</span>`;
  }).join('');
  let body = '';
  if (typeof t.claim === 'number') {
    const owner = game.players[t.claim];
    body += `<div><span class="owner" style="color:${SEAT_COLORS[t.claim]}">${esc(ptag(owner))}</span> — claimed · ${residentChips(t.residents, owner.churchId)}</div>`;
    body += `<div class="small">Buildings: ${buildingLine(game, t)} <span class="small">(● staffed, ○ unstaffed)</span></div>`;
    body += `<div class="small">Control <span class="pips">${'●'.repeat(t.control)}${'○'.repeat(3 - t.control)}</span> · ${pressureMeter(game, t, owner, t.region)}</div>`;
  } else if (t.claim === 'neutral') {
    body += `<div><span class="owner">Frontier settlement (neutral)</span> — ${residentChips(t.residents, null)}</div>`;
    if (t.buildings.length) body += `<div class="small">Buildings: ${buildingLine(game, t)}</div>`;
  } else if (t.residents.length) {
    const parts = [];
    for (const p of game.players) {
      const n = E.ownedIn(t, p.id);
      if (n) parts.push(`<span class="faithchip"><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span>${esc(ptag(p))} ×${n}</span>`);
    }
    const rest = t.residents.filter(r => typeof r.owner !== 'number' && r.owner !== 'neutral');
    if (rest.length) parts.push(residentChips(rest, null));
    body += `<div><span class="small"><b>Presence</b> (unclaimed):</span> ${parts.join(' ')}</div>`;
  } else {
    body += `<div class="small">Empty</div>`;
  }
  const fy = E.farmYieldFor(game, t);
  const cashCrop = !E.farmFeedsTerritory(game, t);
  return `<div class="terr"><span class="tname">${esc(dt.name)}</span> ${tags}<div class="small">Farm £${fy}${cashCrop ? ' — cash crop (earns, feeds nobody)' : ''} · max ${CFG.rules.territoryCap} people</div>${body}</div>`;
}
function cardText(c) {
  const e = c.effect;
  switch (e.kind) {
    case 'actionBonus': return `+${e.amount} on your ${e.action} action`;
    case 'discount': return e.target === 'passage' ? `£${e.amount} off passage, per person` : `£${e.amount} off ${e.target} costs`;
    case 'harvestBonus': return e.building === 'claimed' ? `+£${e.amount} per claimed territory at Harvest` : `+£${e.amount} per staffed ${e.building} at Harvest`;
    case 'capacity': return `+${e.amount} crossing capacity`;
    case 'missionStrength': return `your Missions convert +${e.amount} more resident`;
    case 'feedBonus': return `your staffed Farms each feed +${e.amount} more resident free at Winter`;
    default: return '';
  }
}
// The unified Company share system, as one panel block for a player:
// founder shares before sailing (with the ladder), the venture's 3
// share slots after a Company charter, and shares held in others'
// companies. ventureShares slots: 'self' | holder player id | null.
function shareHTML(game, p) {
  const vs = p.ventureShares || [];
  const self = vs.filter(s => s === 'self').length;
  const ext = vs.filter(s => typeof s === 'number').length;
  const unissued = vs.filter(s => s === null).length;
  let h = '';
  if (!p.charter && self > 0) {
    const rungs = ['+£6 landing purse', 'a free Farm where you land', 'passage at £2/person on the first expedition'];
    h += `<div class="kv"><span><b>Founder shares: ${self} of 3</b> — charter <b>locked to Company</b>. Ladder at your first sailing: ${rungs.slice(0, self).join(' · ') || '—'}${self < 3 ? ` <span class="small">(next share adds: ${rungs[self]})</span>` : ''}</span></div>`;
  }
  if (p.charter === 'company') {
    const holders = vs.map((s, i) => s === 'self' ? 'founder (waived)' : typeof s === 'number' ? `held by ${ptag(game.players[s])}` : 'unissued').join(' · ');
    h += `<div class="kv"><span><b>Company shares (3):</b> ${esc(holders)}</span>` +
      `<span>Dividend: ${self}/3 waived by your own shares${ext ? `, ${ext}/3 paid to shareholders` : ''}${unissued ? `, ${unissued}/3 to the bank` : ''}${self === 3 ? ' — <b>fully bought out: no dividend due</b>' : ''}</span></div>`;
    if (p.firstVoyageDone && p.founderSharesAtSailing != null) {
      const paid = [];
      if (p.ladderRungs && p.ladderRungs.purse) paid.push('+£6 purse');
      if (p.ladderRungs && p.ladderRungs.farm) paid.push('free Farm');
      if (p.ladderRungs && p.ladderRungs.passage) paid.push('passage £2/person');
      h += `<div class="small">Founder ladder at your first sailing (${p.founderSharesAtSailing} share${p.founderSharesAtSailing === 1 ? '' : 's'}): ${paid.length ? esc(paid.join(' · ')) : 'no rungs (sailed with 0 founder shares)'}.</div>`;
    }
  }
  const holds = [];
  for (const q of game.players) {
    if (q.id === p.id || q.charter !== 'company') continue;
    const n = (q.ventureShares || []).filter(s => s === p.id).length;
    if (n) holds.push(`${n} share${n > 1 ? 's' : ''} in ${ptag(q)}'s company`);
  }
  if (holds.length || p.shareIncome) {
    h += `<div class="kv"><span><b>Shares you hold:</b> ${holds.length ? esc(holds.join(' · ')) : 'none'}</span><span>Dividend income so far: £${p.shareIncome || 0}</span></div>`;
  }
  return h;
}
function playerHTML(game, p) {
  const seat = S.seats[p.id] || { type: p.isHuman ? 'human' : 'bot', bot: p.botName };
  const who = p.isHuman ? 'Human' : `Bot (${esc(seat.bot || p.botName)})`;
  const covs = Object.entries(p.covenants).map(([rid, pol]) => `${D.REGION_NAMES[rid]}: ${pol}`).join(' · ') || 'none';
  const focus = S.focus === p.id ? ' focus' : '';
  const emptySlots = Math.max(0, CFG.start.marketPoolSize - p.row.length);
  return `<div class="pcard${focus}">
    <h3><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span>${esc(ptag(p))} <span class="small">— ${who}</span></h3>
    <div class="small">${esc(CHURCH_BLURBS[p.churchId])}</div>
    <div class="kv"><span><b>£${p.money}</b></span><span>Influence <b>${p.influence}</b></span>
      <span>Home: ${p.home}/${CFG.start.homeCapacity} people</span><span>Crossing capacity: ${E.crossingCapacity(game, p)} (max ${CFG.passage.maxCrossingCapacity})</span>
      <span>${actionsSummary(p, game)}</span></div>
    <div class="kv"><span>Charter: ${p.charter ? `<b>${p.charter}</b>${p.royalChurchCredit ? ' (free Church still available)' : ''}` : p.charterLocked ? '<b>locked: Company</b> (founder shares) — signs when your first ship sails' : '<i>not signed yet</i>'}</span>
      <span>Covenants: ${esc(covs)}</span></div>
    ${shareHTML(game, p)}
    ${p.charter ? `<div class="small">${esc(CHARTER_BLURBS[p.charter])}</div>` : ''}
    <div><b>Market pool</b> (only ${esc(churchName(p.churchId))} may buy; bought cards leave an empty slot — the pool never refills):</div>
    <div class="marketrow">${p.row.map(c => `<span class="mcard"><span class="cname">${esc(c.name)}</span> — £${c.cost}${CORE_CARD_IDS.includes(c.id) ? ' <span class="small">(core)</span>' : ''}<br><span class="small">${esc(cardText(c))}</span></span>`).join('')}${'<span class="mcard empty">empty slot</span>'.repeat(emptySlots)}${p.row.length + emptySlots === 0 ? '<span class="small">pool exhausted</span>' : ''}</div>
    <div style="margin-top:6px;"><b>Tableau</b> (${p.tableau.length}/${CFG.start.tableauSlots}):</div>
    <div class="cardlist">${p.tableau.length ? p.tableau.map(c => `<span class="mcard"><span class="cname">${esc(c.name)}</span><br><span class="small">${esc(cardText(c))}</span></span>`).join('') : '<span class="small">no cards yet</span>'}</div>
  </div>`;
}

// ------------------------------------------------------------------ SVG map
// Risk-style board (map v7, site-src/map-gen-v7.py; territory set in
// site-src/map-set-merged.json): the merged layout (research/
// territory-layout-merged.md) — Hudson Valley + Delaware Valley
// merged into the Middle Colonies, 20 territories — drawn as organic
// Risk-style territories on a fully contiguous tiled landmass: every
// pair of land-adjacent territories shares a real border, there are no
// backdrop corridors or blank gaps between territories, and the
// frontier backdrop exists only at the outer edges (plus the Great
// Dismal Swamp). Borders are shared chains, warped and bowed
// organically and smoothed identically for both sides, so the tiling
// can never open gaps or overlaps. The coastline is a smoothed,
// recognisable eastern seaboard with stylised Great Lakes; the
// northern colonies are enlarged so every territory is big and
// readable. Adjacency audited four ways (cell graph, research-doc
// cross-check, polygon shared borders, tiling check): every land
// adjacency shares a border, no non-adjacent pair does, and the seven
// water adjacencies are dashed sea lanes (the Savannah River lane
// included). Display only.
// All four regions are in play at every player count, so no part of
// the board is ever cropped or not drawn at all.
const MAP_PATH = {"backcountry":"M141.1,737.5L113.7,734.9L103.6,737.9L99.1,743.7L96.4,766.0L108.1,793.0L108.0,799.0L105.1,853.4L96.1,868.3L99.4,874.0L118.6,878.2L139.3,877.3L160.2,872.5L175.2,871.9L190.8,868.8L200.0,868.9L211.8,873.7L222.9,882.4L236.3,882.3L237.3,884.3L234.8,901.6L237.2,908.8L240.0,911.4L243.4,913.1L263.5,909.8L281.2,914.8L284.8,886.4L292.6,868.5L293.7,853.0L286.0,825.1L288.2,806.7L284.9,797.5L292.2,787.9L292.5,784.8L284.6,775.8L286.7,766.3L271.8,763.6L255.8,767.3L225.9,762.8L223.0,761.7L212.3,749.8L197.1,748.0L175.7,746.4L157.2,754.7L143.3,754.0L140.4,751.4L139.5,747.6Z","boston":"M712.2,177.5L721.4,179.0L733.3,185.1L751.8,186.5L754.9,186.3L771.0,176.5L783.3,177.1L798.6,183.1L796.4,167.1L798.7,160.3L803.7,155.0L814.0,152.7L826.7,161.1L839.0,160.4L853.9,154.2L853.0,147.2L856.0,141.1L867.3,136.4L871.0,128.2L881.9,122.9L886.4,115.4L898.9,112.2L903.7,107.2L906.3,100.6L905.3,84.5L905.9,76.0L904.4,74.0L894.7,74.0L891.6,63.6L879.8,66.2L863.9,57.7L825.3,58.8L807.1,69.9L785.9,69.3L762.3,61.9L758.2,76.7L751.3,91.0L750.3,110.7L736.4,115.4L733.2,121.7L730.5,135.3L728.5,136.9L719.1,137.4L712.3,145.9Z","capefear":"M447.7,810.7L438.4,812.6L428.5,807.3L419.2,808.0L410.4,818.2L407.3,819.5L397.8,819.7L388.3,813.7L378.9,814.9L366.6,817.8L360.6,815.6L351.9,808.2L333.9,806.7L323.8,815.8L320.7,816.2L305.6,814.0L297.2,807.6L288.2,806.7L286.0,825.1L293.7,853.0L292.6,868.5L284.8,886.4L306.1,888.7L329.8,897.7L360.6,899.8L397.7,899.9L418.8,893.2L429.0,889.1L434.2,879.1L444.6,873.8L446.8,865.0L456.9,859.1L461.1,848.2L469.3,844.6L470.5,842.4L471.0,836.2L464.0,833.1L460.2,821.6L451.2,820.7Z","charleston":"M307.3,948.7L319.3,950.1L337.7,945.2L364.4,946.5L379.4,958.7L395.9,954.2L402.1,945.3L404.0,933.1L403.4,924.0L405.0,921.1L412.3,917.8L413.3,907.6L418.8,893.2L397.7,899.9L360.6,899.8L329.8,897.7L306.1,888.7L284.8,886.4L281.2,914.8L282.0,921.0L275.4,929.2L280.0,936.0L276.7,944.6L289.4,942.9L297.9,949.6Z","ctriver":"M590.8,335.1L601.0,336.7L607.6,332.7L608.8,315.4L597.4,291.6L599.4,277.9L604.1,272.1L624.0,267.6L636.2,267.8L657.2,277.0L678.5,276.3L671.7,255.2L674.3,239.2L680.1,230.5L686.4,230.2L692.8,226.2L699.6,208.7L698.2,195.4L701.6,192.2L708.2,192.9L711.4,191.3L713.5,188.1L712.2,177.5L712.3,145.9L719.1,137.4L728.5,136.9L730.5,135.3L733.2,121.7L736.4,115.4L750.3,110.7L751.3,91.0L758.2,76.7L762.3,61.9L744.4,59.1L723.8,52.5L705.8,51.2L689.3,52.8L682.8,56.6L680.8,59.8L676.3,78.5L666.6,83.3L665.4,98.1L660.7,107.3L651.0,110.8L634.0,110.2L632.0,111.5L629.0,128.5L621.2,135.9L595.9,133.7L596.6,167.1L593.0,178.8L582.9,196.2L581.6,229.6L581.7,244.8L593.5,262.6L595.1,298.7L590.1,320.0Z","easternshore":"M546.0,636.4L533.4,634.2L522.0,643.1L518.9,643.6L506.1,641.1L504.5,682.9L500.6,687.0L494.4,688.4L490.7,693.9L488.1,712.8L492.5,793.9L496.1,813.3L498.6,816.3L502.5,816.9L521.6,808.9L523.6,800.5L533.7,794.9L534.0,775.0L537.7,769.2L546.1,766.7L545.9,750.4L547.6,743.8L549.8,741.3L558.0,738.5L559.0,736.3L557.4,722.7L558.7,715.8L563.1,710.4L569.4,709.8L573.7,706.9L578.2,685.7L579.7,683.9L588.5,681.8L593.1,676.0L594.7,662.8L593.9,640.6L590.0,633.8L582.7,631.8Z","ebenezer":"M276.7,944.6L280.0,936.0L275.4,929.2L282.0,921.0L281.2,914.8L263.5,909.8L243.4,913.1L240.0,911.4L237.2,908.8L234.8,901.6L237.3,884.3L236.3,882.3L222.9,882.4L211.8,873.7L200.0,868.9L190.8,868.8L175.2,871.9L174.2,881.2L167.1,892.7L165.7,901.8L171.5,918.5L166.4,930.2L179.2,931.1L198.2,927.5L207.2,930.4L221.0,942.5L248.3,946.6L264.6,942.0Z","hudsonvalley":"M367.9,56.1L364.9,83.9L363.2,93.5L360.9,95.8L348.0,95.4L344.2,107.2L346.6,122.8L342.3,134.4L354.6,137.1L356.3,139.7L355.5,149.2L367.3,153.0L388.7,149.1L400.5,152.9L412.6,154.5L414.1,157.1L413.3,166.3L455.9,169.8L471.1,168.2L487.1,163.9L489.4,164.2L490.4,173.2L493.7,174.9L510.5,174.7L523.4,170.1L524.7,171.7L522.8,178.1L515.5,182.4L513.2,188.1L515.5,218.4L514.4,233.8L516.1,235.5L522.1,235.7L524.4,238.3L527.4,252.1L529.4,303.2L526.2,342.6L532.1,340.9L544.9,345.4L555.4,333.0L558.4,332.0L571.2,337.8L577.0,336.0L590.8,335.1L590.1,320.0L595.1,298.7L593.5,262.6L581.7,244.8L581.6,229.6L582.9,196.2L593.0,178.8L596.6,167.1L595.9,133.7L586.4,132.8L572.5,138.9L568.6,137.1L566.7,132.8L567.1,128.2L571.4,121.1L574.9,119.5L585.8,123.7L598.1,120.8L604.9,98.9L618.1,92.9L626.2,75.0L626.1,61.8L624.2,54.5L621.4,52.3L612.6,51.1L611.7,42.3L605.8,38.4L592.4,36.7L571.2,38.8L503.8,58.4L473.8,64.3L421.9,65.7Z","jamestown":"M286.1,752.4L294.9,755.1L307.7,750.0L322.7,751.0L325.6,752.0L333.6,763.4L336.6,764.0L351.8,765.2L364.3,758.2L376.3,760.5L375.0,731.6L379.2,719.3L378.3,706.3L379.6,704.3L384.9,702.7L386.3,699.7L383.6,679.2L384.1,663.8L390.5,651.9L391.7,639.7L376.4,640.0L358.3,633.0L313.1,628.6L287.2,637.6L266.0,634.2L245.8,624.8L237.3,663.6L236.7,724.1L239.5,740.1L245.9,748.6L255.6,752.0Z","lancaster":"M413.8,513.2L427.5,512.7L432.6,495.3L429.3,473.3L435.0,454.6L433.5,453.0L413.8,455.6L400.5,447.9L399.4,443.7L402.9,429.7L398.5,411.4L377.7,408.4L351.4,401.4L280.4,390.9L264.5,390.7L257.4,392.3L253.2,398.2L250.1,414.0L248.2,464.8L243.1,494.3L249.0,496.8L259.2,491.8L262.3,492.7L270.2,502.4L280.1,499.8L283.1,500.5L297.9,504.9L314.1,499.9L341.2,503.6L352.2,515.4L355.3,515.7L383.0,517.6L398.5,510.7Z","longisland":"M591.9,364.3L586.2,382.4L586.8,391.4L592.3,409.6L591.2,418.6L699.5,416.5L777.2,422.3L850.3,423.8L854.1,420.7L855.2,414.7L865.2,409.1L865.9,406.6L865.6,389.2L864.1,387.2L855.7,385.3L854.1,375.8L849.9,371.9L682.3,360.1Z","maryland":"M413.8,513.2L398.5,510.7L383.0,517.6L355.3,515.7L352.2,515.4L341.2,503.6L314.1,499.9L297.9,504.9L283.1,500.5L280.8,509.2L276.3,513.5L269.7,514.8L256.4,512.7L254.5,516.8L254.2,528.1L240.5,540.5L234.1,579.6L236.5,586.2L240.9,590.2L249.0,593.8L251.6,600.3L252.4,607.3L245.8,624.8L266.0,634.2L287.2,637.6L313.1,628.6L358.3,633.0L376.4,640.0L391.7,639.7L388.1,620.8L389.1,611.6L392.6,602.7L404.1,589.1L412.1,547.2L409.1,527.8Z","newamsterdam":"M591.2,418.6L592.3,409.6L586.8,391.4L586.2,382.4L591.9,364.3L583.9,362.1L580.6,359.4L575.5,345.4L577.0,336.0L571.2,337.8L558.4,332.0L555.4,333.0L544.9,345.4L532.1,340.9L526.2,342.6L513.4,340.8L506.5,342.4L501.0,347.4L499.0,354.4L498.6,370.2L508.0,397.5L507.0,428.2L501.0,443.0L512.8,440.5L525.3,442.6L533.6,441.5L532.5,458.2L534.0,461.7L537.4,463.6L541.2,463.3L550.0,455.6L565.1,453.3L586.3,451.7L607.7,460.2L631.7,455.8L637.9,440.5L636.8,432.8L634.3,429.6L623.4,426.9L604.8,433.7L594.4,433.6L588.5,429.1Z","newhaven":"M590.8,335.1L590.1,348.7L592.8,351.6L606.6,353.9L615.6,351.7L630.7,343.3L645.9,343.8L662.0,347.1L663.9,345.8L664.7,340.1L666.7,337.8L679.8,337.0L684.5,331.6L686.7,315.1L685.6,306.1L678.6,288.3L678.5,276.3L657.2,277.0L636.2,267.8L624.0,267.6L604.1,272.1L599.4,277.9L597.4,291.6L608.8,315.4L607.6,332.7L601.0,336.7Z","norfolk":"M375.0,731.6L376.3,760.5L376.0,769.6L371.5,788.0L372.2,797.0L378.9,814.9L388.3,813.7L397.8,819.7L407.3,819.5L410.4,818.2L419.2,808.0L428.5,807.3L438.4,812.6L447.7,810.7L445.8,785.5L447.6,782.6L453.8,781.2L455.7,776.7L452.2,756.9L452.0,744.8L454.2,733.1L452.6,728.6L447.6,728.8L429.0,722.9L399.1,725.3Z","philadelphia":"M506.1,641.1L518.9,643.6L522.0,643.1L533.4,634.2L546.0,636.4L551.4,596.8L548.4,590.8L540.3,588.7L541.5,569.4L539.6,562.9L530.5,561.7L529.3,559.4L530.0,539.7L527.9,538.4L513.1,541.6L509.4,541.3L506.6,538.8L505.8,524.7L512.6,503.8L514.8,501.0L521.6,498.5L525.4,498.8L528.2,501.3L525.7,519.3L525.9,521.3L528.0,521.6L541.2,517.5L553.3,515.8L587.8,514.9L591.6,507.0L605.1,501.8L608.4,484.6L610.5,481.7L616.6,478.7L622.5,478.3L626.4,475.3L631.7,455.8L607.7,460.2L586.3,451.7L565.1,453.3L550.0,455.6L541.2,463.3L537.4,463.6L534.0,461.7L532.5,458.2L533.6,441.5L525.3,442.6L512.8,440.5L501.0,443.0L491.4,445.0L488.4,443.2L487.1,440.0L486.1,405.9L495.3,381.8L492.1,365.4L486.1,361.1L472.5,360.2L454.7,361.8L431.3,375.0L419.0,375.0L402.7,372.3L401.3,373.9L402.6,381.3L399.1,396.3L398.5,411.4L402.9,429.7L399.4,443.7L400.5,447.9L413.8,455.6L433.5,453.0L435.0,454.6L429.3,473.3L432.6,495.3L427.5,512.7L417.5,538.6L417.5,549.8L419.5,553.0L428.0,554.7L422.2,575.7L415.1,624.1L414.9,646.5L417.3,653.8L420.8,655.6L424.6,655.3L466.8,644.8Z","plymouth":"M853.9,154.2L839.0,160.4L826.7,161.1L814.0,152.7L803.7,155.0L798.7,160.3L796.4,167.1L798.6,183.1L801.6,199.0L793.5,223.6L795.5,239.3L819.9,239.8L843.7,232.7L856.8,232.3L860.9,221.8L871.4,216.4L875.8,205.6L885.6,199.7L886.6,193.9L890.1,188.6L896.2,186.7L903.0,182.0L907.2,173.3L907.4,162.3L905.0,159.3L896.1,158.5L894.0,150.5L891.2,148.5L874.6,147.8Z","providence":"M798.6,183.1L783.3,177.1L771.0,176.5L754.9,186.3L751.8,186.5L733.3,185.1L721.4,179.0L712.2,177.5L713.5,188.1L711.4,191.3L708.2,192.9L701.6,192.2L698.2,195.4L699.6,208.7L692.8,226.2L686.4,230.2L680.1,230.5L674.3,239.2L671.7,255.2L678.5,276.3L693.6,278.2L709.3,272.6L733.5,274.7L739.4,276.5L749.0,285.4L755.4,281.7L758.3,270.2L763.9,269.5L768.9,265.8L771.0,257.4L779.8,248.1L782.1,239.0L785.3,237.2L795.5,239.3L793.5,223.6L801.6,199.0Z","savannah":"M179.2,931.1L180.3,946.7L168.8,960.1L168.3,963.1L166.7,975.2L170.1,985.0L168.6,993.9L178.3,995.6L180.2,998.2L179.2,1011.1L206.0,1014.6L220.9,1018.0L246.0,1014.7L256.5,1018.2L260.5,1017.9L262.9,1009.8L265.5,1007.3L268.5,1005.1L277.4,1004.9L278.9,998.7L291.0,983.0L299.1,982.0L305.4,978.0L309.2,967.6L307.3,948.7L297.9,949.6L289.4,942.9L276.7,944.6L264.6,942.0L248.3,946.6L221.0,942.5L207.2,930.4L198.2,927.5Z","shenandoah":"M141.1,737.5L139.5,747.6L140.4,751.4L143.3,754.0L157.2,754.7L175.7,746.4L197.1,748.0L212.3,749.8L223.0,761.7L225.9,762.8L255.8,767.3L271.8,763.6L286.7,766.3L286.1,752.4L255.6,752.0L245.9,748.6L239.5,740.1L236.7,724.1L237.3,663.6L245.8,624.8L252.4,607.3L251.6,600.3L249.0,593.8L240.9,590.2L236.5,586.2L234.1,579.6L240.5,540.5L254.2,528.1L254.5,516.8L256.4,512.7L269.7,514.8L276.3,513.5L280.8,509.2L283.1,500.5L280.1,499.8L270.2,502.4L262.3,492.7L259.2,491.8L249.0,496.8L243.1,494.3L238.6,504.9L209.4,505.3L205.2,507.5L196.9,553.3L191.2,568.6L186.2,572.9L180.3,573.7L178.6,575.7L175.2,613.2L163.5,643.1L147.3,644.4L143.8,645.7L139.4,651.6L136.5,667.9L135.6,698.2Z"};
const MAP_LABEL = {"backcountry":[185.7,786.0,["Backcountry"]],"boston":[819.8,95.9,["Boston"]],"capefear":[364.4,838.0,["Cape Fear"]],"charleston":[345.2,901.6,["Charleston"]],"ctriver":[657.3,150.8,["Connecticut","River"]],"easternshore":[532.2,706.7,["Eastern","Shore"]],"ebenezer":[219.0,887.8,["Ebenezer"]],"hudsonvalley":[548.0,211.4,["Hudson","Valley"]],"jamestown":[308.5,662.5,["Jamestown"]],"lancaster":[323.1,436.5,["Lancaster"]],"longisland":[730.2,382.8,["Long Island"]],"maryland":[316.6,550.2,["Maryland"]],"newamsterdam":[543.1,367.9,["New","Amsterdam"]],"newhaven":[625.2,293.5,["New Haven"]],"norfolk":[411.5,756.9,["Norfolk"]],"philadelphia":[478.5,477.1,["Philadelphia"]],"plymouth":[837.9,179.1,["Plymouth"]],"providence":[732.1,221.2,["Providence"]],"savannah":[229.4,958.0,["Savannah"]],"shenandoah":[199.8,623.2,["Shenandoah","Valley"]]};
const MAP_TOKEN = {"backcountry":[185.7,812.3,6],"boston":[814.8,121.9,6],"capefear":[363.6,864.3,5],"charleston":[342.8,920.2,5],"ctriver":[649.3,177.1,4],"easternshore":[533.8,736.0,4],"ebenezer":[216.0,909.4,4],"hudsonvalley":[547.4,244.9,5],"jamestown":[307.4,693.4,5],"lancaster":[320.0,461.6,6],"longisland":[730.3,403.4,8],"maryland":[311.0,578.3,5],"newamsterdam":[539.5,400.4,5],"newhaven":[626.5,319.4,5],"norfolk":[413.0,784.6,5],"philadelphia":[473.8,501.9,5],"plymouth":[835.8,203.7,5],"providence":[731.8,247.6,5],"savannah":[225.4,981.6,5],"shenandoah":[197.4,654.2,4]};
const MAP_REGION_LABEL = {"newengland":[735,31],"middlecolonies":[158,335],"chesapeake":[803,661],"carolinas":[472,966]};
const MAP_SEA_LANES = [{"d":"M755,287L799,330L822,368","regions":["newengland","middlecolonies"]},{"d":"M643,352L667,364","regions":["newengland","middlecolonies"]},{"d":"M404,580L446,620L491,651","regions":["chesapeake","chesapeake"]},{"d":"M380,715L435,700L488,695","regions":["chesapeake","chesapeake"]},{"d":"M392,650L415,690L428,722","regions":["chesapeake","chesapeake"]},{"d":"M449,763L493,760","regions":["chesapeake","chesapeake"]},{"d":"M288,900L300,940L295,975","regions":["carolinas","carolinas"]}];
const MAP_BACKDROP = "M238.6,504.9L209.4,505.3L205.2,507.5L196.9,553.3L191.2,568.6L186.2,572.9L180.3,573.7L178.6,575.7L175.2,613.2L163.5,643.1L147.3,644.4L143.8,645.7L139.4,651.6L136.5,667.9L135.6,698.2L141.1,737.5L113.7,734.9L103.6,737.9L99.1,743.7L96.4,766.0L108.1,793.0L108.0,799.0L105.1,853.4L96.1,868.3L99.4,874.0L118.6,878.2L139.3,877.3L160.2,872.5L175.2,871.9L174.2,881.2L167.1,892.7L165.7,901.8L171.5,918.5L166.4,930.2L167.2,942.8L157.1,953.5L155.1,965.6L162.7,976.2L159.7,986.9L160.2,992.0L168.6,993.9L167.6,1006.9L169.5,1009.5L179.2,1011.1L206.0,1014.6L203.9,1026.4L199.2,1029.8L139.3,1025.0L76.0,1026.7L72.5,1021.8L73.6,1015.5L77.6,1010.9L86.1,1008.2L88.9,1003.4L89.2,997.8L84.8,994.9L70.1,995.9L64.6,997.8L61.7,1002.9L57.8,1023.4L53.8,1027.5L18.6,1030.1L14.5,1027.5L45.8,866.0L49.7,814.6L49.6,697.4L53.3,635.0L61.7,576.1L84.3,467.2L89.4,424.9L87.3,370.4L72.2,250.9L68.0,196.6L70.2,154.2L79.7,67.6L82.9,21.7L85.7,13.6L89.2,10.6L97.3,8.5L173.1,2.6L212.6,1.7L255.1,4.4L365.1,20.0L418.5,24.5L483.7,23.8L576.1,14.2L624.1,12.2L678.0,14.5L788.6,24.8L830.9,26.2L882.3,22.8L981.8,8.6L984.5,10.9L981.3,41.9L973.2,94.9L970.5,99.5L933.1,105.3L930.6,104.1L929.4,95.6L918.3,92.8L917.1,84.3L905.3,84.5L905.9,76.0L904.4,74.0L894.7,74.0L891.6,63.6L879.8,66.2L863.9,57.7L825.3,58.8L807.1,69.9L785.9,69.3L762.3,61.9L744.4,59.1L723.8,52.5L705.8,51.2L689.3,52.8L682.8,56.6L680.8,59.8L676.3,78.5L666.6,83.3L665.4,98.1L660.7,107.3L651.0,110.8L634.0,110.2L632.0,111.5L629.0,128.5L621.2,135.9L595.9,133.7L598.1,120.8L604.9,98.9L618.1,92.9L626.2,75.0L626.1,61.8L624.2,54.5L621.4,52.3L612.6,51.1L611.7,42.3L605.8,38.4L592.4,36.7L571.2,38.8L503.8,58.4L473.8,64.3L421.9,65.7L367.9,56.1L369.0,46.9L366.6,40.8L348.4,33.1L321.5,29.1L292.7,36.9L273.4,30.5L269.4,32.1L269.0,53.2L277.0,56.7L278.4,59.6L276.1,67.2L279.2,73.1L294.9,79.4L315.8,82.9L334.5,81.2L349.7,82.0L348.0,95.4L344.2,107.2L346.6,122.8L342.3,134.4L341.5,143.9L343.2,146.5L355.5,149.2L367.3,153.0L388.7,149.1L400.5,152.9L399.7,162.1L401.2,164.7L413.3,166.3L455.9,169.8L471.1,168.2L487.1,163.9L489.4,164.2L490.4,173.2L493.7,174.9L510.5,174.7L523.4,170.1L524.7,171.7L522.8,178.1L515.5,182.4L513.2,188.1L515.5,218.4L514.4,233.8L516.1,235.5L522.1,235.7L524.4,238.3L527.4,252.1L529.4,303.2L526.2,342.6L513.4,340.8L506.5,342.4L501.0,347.4L499.0,354.4L498.6,370.2L508.0,397.5L507.0,428.2L501.0,443.0L491.4,445.0L488.4,443.2L487.1,440.0L486.1,405.9L495.3,381.8L492.1,365.4L486.1,361.1L472.5,360.2L454.7,361.8L431.3,375.0L419.0,375.0L402.7,372.3L401.3,373.9L402.6,381.3L399.1,396.3L398.5,411.4L377.7,408.4L351.4,401.4L280.4,390.9L264.5,390.7L257.4,392.3L253.2,398.2L250.1,414.0L248.2,464.8L243.1,494.3ZM149.1,145.7L152.2,153.3L154.2,154.6L170.4,151.5L203.8,151.5L222.6,159.4L228.1,155.7L231.2,147.8L237.1,147.6L242.5,144.0L245.3,134.0L244.4,120.2L241.9,118.0L235.9,116.8L234.2,114.7L234.2,108.8L229.9,103.8L207.3,110.0L174.6,110.2L156.4,107.4L141.3,107.0L144.5,80.9L180.3,73.5L206.1,75.5L208.4,74.6L211.4,66.3L213.8,64.2L223.5,63.5L226.2,61.8L229.9,52.6L229.7,42.4L226.4,36.2L218.1,33.6L216.9,24.9L214.7,22.2L204.8,18.7L189.3,17.1L160.0,30.5L142.0,32.0L125.7,31.1L121.9,36.0L117.9,56.2L118.9,62.9L111.7,72.4L112.9,76.3L126.9,82.5L130.1,82.1L126.9,108.2L123.9,134.0L124.5,143.2L119.2,149.0L118.1,152.7L120.3,160.4L125.4,159.9L132.1,155.0L135.7,151.5L136.9,145.7ZM284.9,797.5L292.2,787.9L292.5,784.8L284.6,775.8L286.7,766.3L286.1,752.4L294.9,755.1L307.7,750.0L322.7,751.0L325.6,752.0L333.6,763.4L336.6,764.0L351.8,765.2L364.3,758.2L376.3,760.5L376.0,769.6L371.5,788.0L372.2,797.0L378.9,814.9L366.6,817.8L360.6,815.6L351.9,808.2L333.9,806.7L323.8,815.8L320.7,816.2L305.6,814.0L297.2,807.6L288.2,806.7ZM399.1,725.3L429.0,722.9L447.6,728.8L452.6,728.6L454.2,733.1L452.0,744.8L452.2,756.9L455.7,776.7L453.8,781.2L447.6,782.6L445.8,785.5L447.7,810.7L451.2,820.7L460.2,821.6L464.0,833.1L471.0,836.2L470.5,842.4L469.3,844.6L461.1,848.2L456.9,859.1L446.8,865.0L444.6,873.8L434.2,879.1L429.0,889.1L418.8,893.2L413.3,907.6L412.3,917.8L405.0,921.1L403.4,924.0L404.0,933.1L402.1,945.3L395.9,954.2L379.4,958.7L364.4,946.5L337.7,945.2L319.3,950.1L307.3,948.7L309.2,967.6L305.4,978.0L299.1,982.0L291.0,983.0L278.9,998.7L277.4,1004.9L268.5,1005.1L265.5,1007.3L262.9,1009.8L260.5,1017.9L256.5,1018.2L246.0,1014.7L220.9,1018.0L206.0,1014.6L179.2,1011.1L180.2,998.2L178.3,995.6L168.6,993.9L170.1,985.0L166.7,975.2L168.3,963.1L168.8,960.1L180.3,946.7L179.2,931.1L166.4,930.2L171.5,918.5L165.7,901.8L167.1,892.7L174.2,881.2L175.2,871.9L160.2,872.5L139.3,877.3L118.6,878.2L99.4,874.0L96.1,868.3L105.1,853.4L108.0,799.0L108.1,793.0L96.4,766.0L99.1,743.7L103.6,737.9L113.7,734.9L141.1,737.5L135.6,698.2L136.5,667.9L139.4,651.6L143.8,645.7L147.3,644.4L163.5,643.1L175.2,613.2L178.6,575.7L180.3,573.7L186.2,572.9L191.2,568.6L196.9,553.3L205.2,507.5L209.4,505.3L238.6,504.9L243.1,494.3L248.2,464.8L250.1,414.0L253.2,398.2L257.4,392.3L264.5,390.7L280.4,390.9L351.4,401.4L377.7,408.4L398.5,411.4L399.1,396.3L402.6,381.3L401.3,373.9L402.7,372.3L419.0,375.0L431.3,375.0L454.7,361.8L472.5,360.2L486.1,361.1L492.1,365.4L495.3,381.8L486.1,405.9L487.1,440.0L488.4,443.2L491.4,445.0L501.0,443.0L507.0,428.2L508.0,397.5L498.6,370.2L499.0,354.4L501.0,347.4L506.5,342.4L513.4,340.8L526.2,342.6L529.4,303.2L527.4,252.1L524.4,238.3L522.1,235.7L516.1,235.5L514.4,233.8L515.5,218.4L513.2,188.1L515.5,182.4L522.8,178.1L524.7,171.7L523.4,170.1L510.5,174.7L493.7,174.9L490.4,173.2L489.4,164.2L487.1,163.9L471.1,168.2L455.9,169.8L413.3,166.3L414.1,157.1L412.6,154.5L400.5,152.9L388.7,149.1L367.3,153.0L355.5,149.2L356.3,139.7L354.6,137.1L342.3,134.4L346.6,122.8L344.2,107.2L348.0,95.4L360.9,95.8L363.2,93.5L364.9,83.9L367.9,56.1L421.9,65.7L473.8,64.3L503.8,58.4L571.2,38.8L592.4,36.7L605.8,38.4L611.7,42.3L612.6,51.1L621.4,52.3L624.2,54.5L626.1,61.8L626.2,75.0L618.1,92.9L604.9,98.9L598.1,120.8L585.8,123.7L574.9,119.5L571.4,121.1L567.1,128.2L566.7,132.8L568.6,137.1L572.5,138.9L586.4,132.8L595.9,133.7L621.2,135.9L629.0,128.5L632.0,111.5L634.0,110.2L651.0,110.8L660.7,107.3L665.4,98.1L666.6,83.3L676.3,78.5L680.8,59.8L682.8,56.6L689.3,52.8L705.8,51.2L723.8,52.5L744.4,59.1L762.3,61.9L785.9,69.3L807.1,69.9L825.3,58.8L863.9,57.7L879.8,66.2L891.6,63.6L894.7,74.0L904.4,74.0L905.9,76.0L905.3,84.5L906.3,100.6L903.7,107.2L898.9,112.2L886.4,115.4L881.9,122.9L871.0,128.2L867.3,136.4L856.0,141.1L853.0,147.2L853.9,154.2L874.6,147.8L891.2,148.5L894.0,150.5L896.1,158.5L905.0,159.3L907.4,162.3L907.2,173.3L903.0,182.0L896.2,186.7L890.1,188.6L886.6,193.9L885.6,199.7L875.8,205.6L871.4,216.4L860.9,221.8L856.8,232.3L843.7,232.7L819.9,239.8L795.5,239.3L785.3,237.2L782.1,239.0L779.8,248.1L771.0,257.4L768.9,265.8L763.9,269.5L758.3,270.2L755.4,281.7L749.0,285.4L739.4,276.5L733.5,274.7L709.3,272.6L693.6,278.2L678.5,276.3L678.6,288.3L685.6,306.1L686.7,315.1L684.5,331.6L679.8,337.0L666.7,337.8L664.7,340.1L663.9,345.8L662.0,347.1L645.9,343.8L630.7,343.3L615.6,351.7L606.6,353.9L592.8,351.6L590.1,348.7L590.8,335.1L577.0,336.0L575.5,345.4L580.6,359.4L583.9,362.1L591.9,364.3L682.3,360.1L849.9,371.9L854.1,375.8L855.7,385.3L864.1,387.2L865.6,389.2L865.9,406.6L865.2,409.1L855.2,414.7L854.1,420.7L850.3,423.8L777.2,422.3L699.5,416.5L591.2,418.6L588.5,429.1L594.4,433.6L604.8,433.7L623.4,426.9L634.3,429.6L636.8,432.8L637.9,440.5L631.7,455.8L626.4,475.3L622.5,478.3L616.6,478.7L610.5,481.7L608.4,484.6L605.1,501.8L591.6,507.0L587.8,514.9L553.3,515.8L541.2,517.5L528.0,521.6L525.9,521.3L525.7,519.3L528.2,501.3L525.4,498.8L521.6,498.5L514.8,501.0L512.6,503.8L505.8,524.7L506.6,538.8L509.4,541.3L513.1,541.6L527.9,538.4L530.0,539.7L529.3,559.4L530.5,561.7L539.6,562.9L541.5,569.4L540.3,588.7L548.4,590.8L551.4,596.8L546.0,636.4L582.7,631.8L590.0,633.8L593.9,640.6L594.7,662.8L593.1,676.0L588.5,681.8L579.7,683.9L578.2,685.7L573.7,706.9L569.4,709.8L563.1,710.4L558.7,715.8L557.4,722.7L559.0,736.3L558.0,738.5L549.8,741.3L547.6,743.8L545.9,750.4L546.1,766.7L537.7,769.2L534.0,775.0L533.7,794.9L523.6,800.5L521.6,808.9L502.5,816.9L498.6,816.3L496.1,813.3L492.5,793.9L488.1,712.8L490.7,693.9L494.4,688.4L500.6,687.0L504.5,682.9L506.1,641.1L466.8,644.8L424.6,655.3L420.8,655.6L417.3,653.8L414.9,646.5L415.1,624.1L422.2,575.7L428.0,554.7L419.5,553.0L417.5,549.8L417.5,538.6L427.5,512.7L413.8,513.2L409.1,527.8L412.1,547.2L404.1,589.1L392.6,602.7L389.1,611.6L388.1,620.8L391.7,639.7L390.5,651.9L384.1,663.8L383.6,679.2L386.3,699.7L384.9,702.7L379.6,704.3L378.3,706.3L379.2,719.3L375.0,731.6ZM372.2,797.0L371.5,788.0L376.0,769.6L376.3,760.5L364.3,758.2L351.8,765.2L336.6,764.0L333.6,763.4L325.6,752.0L322.7,751.0L307.7,750.0L294.9,755.1L286.1,752.4L286.7,766.3L284.6,775.8L292.5,784.8L292.2,787.9L284.9,797.5L288.2,806.7L297.2,807.6L305.6,814.0L320.7,816.2L323.8,815.8L333.9,806.7L351.9,808.2L360.6,815.6L366.6,817.8L378.9,814.9ZM955.0,40.0L1000.0,60.0L996.0,125.0L950.0,115.0L938.0,75.0Z";
const MAP_COAST = "";
const MAP_BORDERS = [{"d":"M762.3,61.9L758.2,76.7L751.3,91.0L750.3,110.7L736.4,115.4L733.2,121.7L730.5,135.3L728.5,136.9L719.1,137.4L712.3,145.9L712.2,177.5","regions":["newengland","newengland"],"thick":false},{"d":"M595.9,133.7L596.6,167.1L593.0,178.8L582.9,196.2L581.6,229.6L581.7,244.8L593.5,262.6L595.1,298.7L590.1,320.0L590.8,335.1","regions":["newengland","middlecolonies"],"thick":true},{"d":"M853.9,154.2L839.0,160.4L826.7,161.1L814.0,152.7L803.7,155.0L798.7,160.3L796.4,167.1L798.6,183.1","regions":["newengland","newengland"],"thick":false},{"d":"M712.2,177.5L721.4,179.0L733.3,185.1L751.8,186.5L754.9,186.3L771.0,176.5L783.3,177.1L798.6,183.1","regions":["newengland","newengland"],"thick":false},{"d":"M712.2,177.5L713.5,188.1L711.4,191.3L708.2,192.9L701.6,192.2L698.2,195.4L699.6,208.7L692.8,226.2L686.4,230.2L680.1,230.5L674.3,239.2L671.7,255.2L678.5,276.3","regions":["newengland","newengland"],"thick":false},{"d":"M798.6,183.1L801.6,199.0L793.5,223.6L795.5,239.3","regions":["newengland","newengland"],"thick":false},{"d":"M678.5,276.3L657.2,277.0L636.2,267.8L624.0,267.6L604.1,272.1L599.4,277.9L597.4,291.6L608.8,315.4L607.6,332.7L601.0,336.7L590.8,335.1","regions":["newengland","newengland"],"thick":false},{"d":"M526.2,342.6L532.1,340.9L544.9,345.4L555.4,333.0L558.4,332.0L571.2,337.8L577.0,336.0","regions":["middlecolonies","middlecolonies"],"thick":false},{"d":"M591.9,364.3L586.2,382.4L586.8,391.4L592.3,409.6L591.2,418.6","regions":["middlecolonies","middlecolonies"],"thick":false},{"d":"M398.5,411.4L402.9,429.7L399.4,443.7L400.5,447.9L413.8,455.6L433.5,453.0L435.0,454.6L429.3,473.3L432.6,495.3L427.5,512.7","regions":["middlecolonies","middlecolonies"],"thick":false},{"d":"M501.0,443.0L512.8,440.5L525.3,442.6L533.6,441.5L532.5,458.2L534.0,461.7L537.4,463.6L541.2,463.3L550.0,455.6L565.1,453.3L586.3,451.7L607.7,460.2L631.7,455.8","regions":["middlecolonies","middlecolonies"],"thick":false},{"d":"M243.1,494.3L249.0,496.8L259.2,491.8L262.3,492.7L270.2,502.4L280.1,499.8L283.1,500.5","regions":["middlecolonies","chesapeake"],"thick":true},{"d":"M283.1,500.5L297.9,504.9L314.1,499.9L341.2,503.6L352.2,515.4L355.3,515.7L383.0,517.6L398.5,510.7L413.8,513.2","regions":["middlecolonies","chesapeake"],"thick":true},{"d":"M283.1,500.5L280.8,509.2L276.3,513.5L269.7,514.8L256.4,512.7L254.5,516.8L254.2,528.1L240.5,540.5L234.1,579.6L236.5,586.2L240.9,590.2L249.0,593.8L251.6,600.3L252.4,607.3L245.8,624.8","regions":["chesapeake","chesapeake"],"thick":false},{"d":"M245.8,624.8L266.0,634.2L287.2,637.6L313.1,628.6L358.3,633.0L376.4,640.0L391.7,639.7","regions":["chesapeake","chesapeake"],"thick":false},{"d":"M245.8,624.8L237.3,663.6L236.7,724.1L239.5,740.1L245.9,748.6L255.6,752.0L286.1,752.4","regions":["chesapeake","chesapeake"],"thick":false},{"d":"M506.1,641.1L518.9,643.6L522.0,643.1L533.4,634.2L546.0,636.4","regions":["chesapeake","middlecolonies"],"thick":true},{"d":"M375.0,731.6L376.3,760.5","regions":["chesapeake","chesapeake"],"thick":false},{"d":"M141.1,737.5L139.5,747.6L140.4,751.4L143.3,754.0L157.2,754.7L175.7,746.4L197.1,748.0L212.3,749.8L223.0,761.7L225.9,762.8L255.8,767.3L271.8,763.6L286.7,766.3","regions":["carolinas","chesapeake"],"thick":true},{"d":"M288.2,806.7L286.0,825.1L293.7,853.0L292.6,868.5L284.8,886.4","regions":["carolinas","carolinas"],"thick":false},{"d":"M378.9,814.9L388.3,813.7L397.8,819.7L407.3,819.5L410.4,818.2L419.2,808.0L428.5,807.3L438.4,812.6L447.7,810.7","regions":["carolinas","chesapeake"],"thick":true},{"d":"M175.2,871.9L190.8,868.8L200.0,868.9L211.8,873.7L222.9,882.4L236.3,882.3L237.3,884.3L234.8,901.6L237.2,908.8L240.0,911.4L243.4,913.1L263.5,909.8L281.2,914.8","regions":["carolinas","carolinas"],"thick":false},{"d":"M284.8,886.4L306.1,888.7L329.8,897.7L360.6,899.8L397.7,899.9L418.8,893.2","regions":["carolinas","carolinas"],"thick":false},{"d":"M284.8,886.4L281.2,914.8","regions":["carolinas","carolinas"],"thick":false},{"d":"M281.2,914.8L282.0,921.0L275.4,929.2L280.0,936.0L276.7,944.6","regions":["carolinas","carolinas"],"thick":false},{"d":"M179.2,931.1L198.2,927.5L207.2,930.4L221.0,942.5L248.3,946.6L264.6,942.0L276.7,944.6","regions":["carolinas","carolinas"],"thick":false},{"d":"M276.7,944.6L289.4,942.9L297.9,949.6L307.3,948.7","regions":["carolinas","carolinas"],"thick":false}];
const MAP_OUTLINE = [{"tid":"backcountry","d":"M141.1,737.5L113.7,734.9L103.6,737.9L99.1,743.7L96.4,766.0L108.1,793.0L108.0,799.0L105.1,853.4L96.1,868.3L99.4,874.0L118.6,878.2L139.3,877.3L160.2,872.5L175.2,871.9M286.7,766.3L284.6,775.8L292.5,784.8L292.2,787.9L284.9,797.5L288.2,806.7"},{"tid":"boston","d":"M762.3,61.9L785.9,69.3L807.1,69.9L825.3,58.8L863.9,57.7L879.8,66.2L891.6,63.6L894.7,74.0L904.4,74.0L905.9,76.0L905.3,84.5M905.3,84.5L906.3,100.6L903.7,107.2L898.9,112.2L886.4,115.4L881.9,122.9L871.0,128.2L867.3,136.4L856.0,141.1L853.0,147.2L853.9,154.2"},{"tid":"capefear","d":"M288.2,806.7L297.2,807.6L305.6,814.0L320.7,816.2L323.8,815.8L333.9,806.7L351.9,808.2L360.6,815.6L366.6,817.8L378.9,814.9M447.7,810.7L451.2,820.7L460.2,821.6L464.0,833.1L471.0,836.2L470.5,842.4L469.3,844.6L461.1,848.2L456.9,859.1L446.8,865.0L444.6,873.8L434.2,879.1L429.0,889.1L418.8,893.2"},{"tid":"charleston","d":"M418.8,893.2L413.3,907.6L412.3,917.8L405.0,921.1L403.4,924.0L404.0,933.1L402.1,945.3L395.9,954.2L379.4,958.7L364.4,946.5L337.7,945.2L319.3,950.1L307.3,948.7"},{"tid":"ctriver","d":"M762.3,61.9L744.4,59.1L723.8,52.5L705.8,51.2L689.3,52.8L682.8,56.6L680.8,59.8L676.3,78.5L666.6,83.3L665.4,98.1L660.7,107.3L651.0,110.8L634.0,110.2L632.0,111.5L629.0,128.5L621.2,135.9L595.9,133.7"},{"tid":"easternshore","d":"M506.1,641.1L504.5,682.9L500.6,687.0L494.4,688.4L490.7,693.9L488.1,712.8L492.5,793.9L496.1,813.3L498.6,816.3L502.5,816.9L521.6,808.9L523.6,800.5L533.7,794.9L534.0,775.0L537.7,769.2L546.1,766.7L545.9,750.4L547.6,743.8L549.8,741.3L558.0,738.5L559.0,736.3L557.4,722.7L558.7,715.8L563.1,710.4L569.4,709.8L573.7,706.9L578.2,685.7L579.7,683.9L588.5,681.8L593.1,676.0L594.7,662.8L593.9,640.6L590.0,633.8L582.7,631.8L546.0,636.4"},{"tid":"ebenezer","d":"M175.2,871.9L174.2,881.2L167.1,892.7L165.7,901.8L171.5,918.5L166.4,930.2M166.4,930.2L179.2,931.1"},{"tid":"hudsonvalley","d":"M367.9,56.1L421.9,65.7L473.8,64.3L503.8,58.4L571.2,38.8L592.4,36.7L605.8,38.4L611.7,42.3L612.6,51.1L621.4,52.3L624.2,54.5L626.1,61.8L626.2,75.0L618.1,92.9L604.9,98.9L598.1,120.8M367.9,56.1L364.9,83.9M364.9,83.9L363.2,93.5L360.9,95.8L348.0,95.4M348.0,95.4L344.2,107.2L346.6,122.8L342.3,134.4M342.3,134.4L354.6,137.1L356.3,139.7L355.5,149.2M598.1,120.8L585.8,123.7L574.9,119.5L571.4,121.1L567.1,128.2L566.7,132.8L568.6,137.1L572.5,138.9L586.4,132.8L595.9,133.7M355.5,149.2L367.3,153.0L388.7,149.1L400.5,152.9M400.5,152.9L412.6,154.5L414.1,157.1L413.3,166.3M413.3,166.3L455.9,169.8L471.1,168.2L487.1,163.9L489.4,164.2L490.4,173.2L493.7,174.9L510.5,174.7L523.4,170.1L524.7,171.7L522.8,178.1L515.5,182.4L513.2,188.1L515.5,218.4L514.4,233.8L516.1,235.5L522.1,235.7L524.4,238.3L527.4,252.1L529.4,303.2L526.2,342.6M577.0,336.0L590.8,335.1"},{"tid":"jamestown","d":"M391.7,639.7L390.5,651.9L384.1,663.8L383.6,679.2L386.3,699.7L384.9,702.7L379.6,704.3L378.3,706.3L379.2,719.3L375.0,731.6M286.1,752.4L294.9,755.1L307.7,750.0L322.7,751.0L325.6,752.0L333.6,763.4L336.6,764.0L351.8,765.2L364.3,758.2L376.3,760.5"},{"tid":"lancaster","d":"M398.5,411.4L377.7,408.4L351.4,401.4L280.4,390.9L264.5,390.7L257.4,392.3L253.2,398.2L250.1,414.0L248.2,464.8L243.1,494.3M413.8,513.2L427.5,512.7"},{"tid":"longisland","d":"M591.9,364.3L682.3,360.1L849.9,371.9L854.1,375.8L855.7,385.3L864.1,387.2L865.6,389.2L865.9,406.6L865.2,409.1L855.2,414.7L854.1,420.7L850.3,423.8L777.2,422.3L699.5,416.5L591.2,418.6"},{"tid":"maryland","d":"M413.8,513.2L409.1,527.8L412.1,547.2L404.1,589.1L392.6,602.7L389.1,611.6L388.1,620.8L391.7,639.7"},{"tid":"newamsterdam","d":"M526.2,342.6L513.4,340.8L506.5,342.4L501.0,347.4L499.0,354.4L498.6,370.2L508.0,397.5L507.0,428.2L501.0,443.0M577.0,336.0L575.5,345.4L580.6,359.4L583.9,362.1L591.9,364.3M591.2,418.6L588.5,429.1L594.4,433.6L604.8,433.7L623.4,426.9L634.3,429.6L636.8,432.8L637.9,440.5L631.7,455.8"},{"tid":"newhaven","d":"M678.5,276.3L678.6,288.3L685.6,306.1L686.7,315.1L684.5,331.6L679.8,337.0L666.7,337.8L664.7,340.1L663.9,345.8L662.0,347.1L645.9,343.8L630.7,343.3L615.6,351.7L606.6,353.9L592.8,351.6L590.1,348.7L590.8,335.1"},{"tid":"norfolk","d":"M375.0,731.6L399.1,725.3L429.0,722.9L447.6,728.8L452.6,728.6L454.2,733.1L452.0,744.8L452.2,756.9L455.7,776.7L453.8,781.2L447.6,782.6L445.8,785.5L447.7,810.7M376.3,760.5L376.0,769.6L371.5,788.0L372.2,797.0L378.9,814.9"},{"tid":"philadelphia","d":"M398.5,411.4L399.1,396.3L402.6,381.3L401.3,373.9L402.7,372.3L419.0,375.0L431.3,375.0L454.7,361.8L472.5,360.2L486.1,361.1L492.1,365.4L495.3,381.8L486.1,405.9L487.1,440.0L488.4,443.2L491.4,445.0L501.0,443.0M631.7,455.8L626.4,475.3L622.5,478.3L616.6,478.7L610.5,481.7L608.4,484.6L605.1,501.8L591.6,507.0L587.8,514.9L553.3,515.8L541.2,517.5L528.0,521.6L525.9,521.3L525.7,519.3L528.2,501.3L525.4,498.8L521.6,498.5L514.8,501.0L512.6,503.8L505.8,524.7L506.6,538.8L509.4,541.3L513.1,541.6L527.9,538.4L530.0,539.7L529.3,559.4L530.5,561.7L539.6,562.9L541.5,569.4L540.3,588.7L548.4,590.8L551.4,596.8L546.0,636.4M427.5,512.7L417.5,538.6L417.5,549.8L419.5,553.0L428.0,554.7L422.2,575.7L415.1,624.1L414.9,646.5L417.3,653.8L420.8,655.6L424.6,655.3L466.8,644.8L506.1,641.1"},{"tid":"plymouth","d":"M853.9,154.2L874.6,147.8L891.2,148.5L894.0,150.5L896.1,158.5L905.0,159.3L907.4,162.3L907.2,173.3L903.0,182.0L896.2,186.7L890.1,188.6L886.6,193.9L885.6,199.7L875.8,205.6L871.4,216.4L860.9,221.8L856.8,232.3L843.7,232.7L819.9,239.8L795.5,239.3"},{"tid":"providence","d":"M795.5,239.3L785.3,237.2L782.1,239.0L779.8,248.1L771.0,257.4L768.9,265.8L763.9,269.5L758.3,270.2L755.4,281.7L749.0,285.4L739.4,276.5L733.5,274.7L709.3,272.6L693.6,278.2L678.5,276.3"},{"tid":"savannah","d":"M179.2,931.1L180.3,946.7L168.8,960.1L168.3,963.1L166.7,975.2L170.1,985.0L168.6,993.9M307.3,948.7L309.2,967.6L305.4,978.0L299.1,982.0L291.0,983.0L278.9,998.7L277.4,1004.9L268.5,1005.1L265.5,1007.3L262.9,1009.8L260.5,1017.9L256.5,1018.2L246.0,1014.7L220.9,1018.0L206.0,1014.6M168.6,993.9L178.3,995.6L180.2,998.2L179.2,1011.1M179.2,1011.1L206.0,1014.6"},{"tid":"shenandoah","d":"M243.1,494.3L238.6,504.9L209.4,505.3L205.2,507.5L196.9,553.3L191.2,568.6L186.2,572.9L180.3,573.7L178.6,575.7L175.2,613.2L163.5,643.1L147.3,644.4L143.8,645.7L139.4,651.6L136.5,667.9L135.6,698.2L141.1,737.5M286.1,752.4L286.7,766.3"}];
const MAP_LAKE_LABELS = [[169,42,"Lake Huron"],[180,121,"Lake Erie"],[316,46,"Lake Ontario"]];
const MAP_FLORIDA_LABEL = [142, 1002];
const MAP_ATLANTIC = [845, 514];
const MAP_VIEW_H = {"2":1085,"3":1085,"4":1085,"5":1085};
function mapHTML(game) {
  const inPlay = new Set(game.regionsInPlay);
  const viewH = MAP_VIEW_H[game.regionsInPlay.length] || MAP_VIEW_H[5];
  const REGION_FILL = { newengland: '#d7e3bd', middlecolonies: '#c9dfc0', chesapeake: '#eedcae', carolinas: '#ecd9a0' };
  const POLICY_NAME = { establishment: 'Establishment', community: 'Congregational Community', toleration: 'Toleration' };
  let svg = `<rect x="0" y="0" width="1000" height="${viewH}" fill="#aec6d1"/>`;
  // Real land (interior backdrop west/north of the colonies, Florida and
  // Nova Scotia at the crop edges); lakes are cut out of the land data.
  svg += `<path d="${MAP_BACKDROP}" fill="#dcd4bd" stroke="#4a3d28" stroke-width="2.2" stroke-linejoin="round"/>`;
  for (const [lx, ly, name] of MAP_LAKE_LABELS) {
    svg += `<text x="${lx}" y="${ly}" font-size="12" font-style="italic" fill="#41606e" text-anchor="middle">${name}</text>`;
  }
  if (inPlay.has('carolinas')) {
    svg += `<text x="${MAP_FLORIDA_LABEL[0]}" y="${MAP_FLORIDA_LABEL[1]}" font-size="12" font-style="italic" fill="#6d5f43" text-anchor="middle">Florida</text>`;
  }
  svg += `<text x="${MAP_ATLANTIC[0]}" y="${MAP_ATLANTIC[1]}" font-size="16" font-weight="700" letter-spacing="2" fill="#41606e" text-anchor="middle">ATLANTIC</text>` +
    `<text x="${MAP_ATLANTIC[0]}" y="${MAP_ATLANTIC[1] + 22}" font-size="16" font-weight="700" letter-spacing="2" fill="#41606e" text-anchor="middle">OCEAN</text>`;
  // Territory land, coloured by claim holder.
  const terrInfo = {};
  let land = '';
  for (const rid of game.regionsInPlay) {
    const unlocked = E.regionUnlocked(game, rid);
    for (const tid of D.REGION_TERRITORIES[rid]) {
      const t = game.territories[tid], dt = D.TERRITORIES[tid];
      let fill = unlocked ? REGION_FILL[rid] : '#c9c2ae', opacity = unlocked ? 1 : 0.55;
      let own = 0, mins = 0, sub = '', status = 'empty', dashed = false;
      if (typeof t.claim === 'number') {
        const owner = game.players[t.claim];
        fill = SEAT_COLORS[t.claim];
        own = t.residents.filter(r => r.owner === t.claim).length;
        mins = t.residents.length - own;
        const bld = t.buildings.map(b => ({ farm: 'F', church: 'Ch', university: 'U' }[b])).join(' ');
        sub = `Ctrl ${t.control}${bld ? ' · ' + bld : ''}${t.pressure > 0 ? ` · P${t.pressure}/${E.boilThreshold(game, owner, rid)}` : ''}`;
        status = `${ptag(owner)} claim, Control ${t.control}, pressure ${t.pressure}` +
          (t.buildings.length ? ', buildings: ' + t.buildings.join(', ') : ', no buildings');
      } else if (t.claim === 'neutral') {
        fill = '#9a917e';
        own = t.residents.filter(r => r.owner === 'neutral').length;
        mins = t.residents.length - own;
        sub = 'Frontier';
        status = `frontier settlement (neutral claim), ${t.residents.length} residents`;
      } else if (t.residents.length) {
        own = t.residents.filter(r => typeof r.owner === 'number').length;
        mins = t.residents.length - own;
        // Name the seeded Native explicitly (Playtest-5 fix): at game start
        // every Refuge holds one Native resident and nobody else — a bare
        // "1 people here" read as settlers starting in the New World.
        const natives = t.residents.filter(r => r.native).length;
        const settlers = t.residents.length - natives;
        if (!settlers && natives) {
          sub = natives === 1 ? '1 Native resident' : `${natives} Native residents`;
          status = `unclaimed — no settlers here; ${natives === 1 ? 'a seeded Native resident waits' : `${natives} seeded Native residents wait`} at this Refuge`;
        } else {
          sub = `${t.residents.length} people here${natives ? ` · ${natives} Native` : ''}`;
          status = `unclaimed — presence only, ${t.residents.length} people here${natives ? ` (including ${natives} Native resident${natives === 1 ? '' : 's'})` : ''}`;
        }
        dashed = true;
      }
      terrInfo[tid] = { own, mins, sub, occupied: t.residents.length > 0, neutral: t.claim === 'neutral', claimed: typeof t.claim === 'number' };
      const title = `${dt.name} (${D.REGION_NAMES[rid]})` +
        (dt.traits.length ? ' · ' + dt.traits.join(', ') : '') + ' — ' + status + (unlocked ? '' : ' · opens Round 5');
      land += `<path d="${MAP_PATH[tid]}" fill="${fill}" fill-opacity="${opacity}"><title>${esc(title)}</title></path>`;
      if (dashed) land += `<path d="${MAP_PATH[tid]}" fill="none" stroke="#33291a" stroke-width="2.4" stroke-dasharray="7 5"/>`;
    }
  }
  // Borders: shared territory edges on land (thin within a region, thick
  // across region boundaries), territory outlines against the backdrop,
  // and the real coastline on top.
  let borders = '';
  for (const o of MAP_OUTLINE) {
    if (!inPlay.has(D.TERRITORIES[o.tid].region)) continue;
    borders += `<path d="${o.d}" fill="none" stroke="#4a3d28" stroke-width="2.8" stroke-linecap="round"/>`;
  }
  for (const pass of [false, true]) {
    for (const b of MAP_BORDERS) {
      if (b.thick !== pass) continue;
      if (!inPlay.has(b.regions[0]) || !inPlay.has(b.regions[1])) continue;
      borders += `<path d="${b.d}" fill="none" stroke="${b.thick ? '#4a3d28' : '#7a6a4a'}" stroke-width="${b.thick ? 3.6 : 1.8}" stroke-linecap="round"/>`;
    }
  }
  borders += `<path d="${MAP_COAST}" fill="none" stroke="#4a3d28" stroke-width="2.6" stroke-linejoin="round"/>`;
  // Sea lanes for the adjacencies that cross water.
  let lanes = '';
  for (const lane of MAP_SEA_LANES) {
    if (!inPlay.has(lane.regions[0]) || !inPlay.has(lane.regions[1])) continue;
    lanes += `<path d="${lane.d}" fill="none" stroke="#33565f" stroke-width="2.2" stroke-dasharray="7 5" stroke-linejoin="round" opacity="0.85"/>`;
  }
  // Labels, people tokens (white circles = the claim holder's people —
  // in an unclaimed territory, anyone's people; hollow diamonds =
  // everyone else: minorities, natives, neutral residents, other
  // players' presence), and a compact status line.
  let labels = '';
  for (const rid of game.regionsInPlay) {
    const unlocked = E.regionUnlocked(game, rid);
    for (const tid of D.REGION_TERRITORIES[rid]) {
      const info = terrInfo[tid];
      const white = info.claimed || info.neutral;
      const textFill = white ? '#ffffff' : '#332b1c';
      const halo = white ? '#33291a' : '#f4ecd4';
      const [lx, ly, lines] = MAP_LABEL[tid];
      labels += `<g opacity="${unlocked ? 1 : 0.55}">`;
      lines.forEach((line, i) => {
        labels += `<text x="${lx}" y="${ly + i * 18}" font-size="16" font-weight="700" fill="${textFill}" stroke="${halo}" stroke-width="3" style="paint-order:stroke" text-anchor="middle">${esc(line)}</text>`;
      });
      // Printed farm yield + resident cap: discreet numerals beside the
      // name (a small £ amount, * = cash crop; a person mark + the cap).
      {
        const nameW = Math.max(...lines.map(l => l.length));
        const fx = lx + nameW * 4.7 + 12;
        const ccrop = !E.farmFeedsTerritory(game, game.territories[tid]);
        labels += `<text x="${fx}" y="${ly}" font-size="13" font-weight="700" fill="${textFill}" stroke="${halo}" stroke-width="3" style="paint-order:stroke">£${E.farmYieldFor(game, game.territories[tid])}${ccrop ? '*' : ''}</text>`;
        const pcx = fx + (ccrop ? 31 : 25);
        labels += `<circle cx="${pcx}" cy="${ly - 7.5}" r="3" fill="${textFill}"/>` +
          `<path d="M${pcx - 4.6},${ly + 0.5} a4.6,4.6 0 0 1 9.2,0 Z" fill="${textFill}"/>` +
          `<text x="${pcx + 6.5}" y="${ly}" font-size="13" font-weight="700" fill="${textFill}" stroke="${halo}" stroke-width="3" style="paint-order:stroke">${CFG.rules.territoryCap}</text>`;
      }
      const total = info.own + info.mins;
      const [tx, ty, perRow] = MAP_TOKEN[tid];
      if (total) {
        const shown = Math.min(total, 12);
        for (let k = 0; k < shown; k++) {
          const row = Math.floor(k / perRow), col = k % perRow;
          const cnt = Math.min(perRow, shown - row * perRow);
          const x = tx - (cnt - 1) * 7.5 + col * 15, y = ty + row * 14;
          if (k < info.own) labels += `<circle cx="${x}" cy="${y}" r="5.5" fill="${info.neutral ? '#5c5546' : '#ffffff'}" stroke="#33291a" stroke-width="1"/>`;
          else labels += `<rect x="${x - 4.6}" y="${y - 4.6}" width="9.2" height="9.2" transform="rotate(45 ${x} ${y})" fill="none" stroke="#ffe9a8" stroke-width="2"/>`;
        }
        if (total > shown) labels += `<text x="${tx + perRow * 7.5 + 3}" y="${ty + 5}" font-size="13" font-weight="700" fill="${textFill}" stroke="${halo}" stroke-width="3" style="paint-order:stroke">+${total - shown}</text>`;
      }
      if (info.sub) {
        const rows = total ? Math.ceil(Math.min(total, 12) / perRow) : 0;
        labels += `<text x="${tx}" y="${ty + rows * 14 + 10}" font-size="12.5" fill="${textFill}" stroke="${halo}" stroke-width="3" style="paint-order:stroke" text-anchor="middle">${esc(info.sub)}</text>`;
      }
      labels += `</g>`;
    }
  }
  // Region names and covenant badges.
  let regionLabels = '';
  for (const rid of game.regionsInPlay) {
    const unlocked = E.regionUnlocked(game, rid);
    const cov = E.covenantOf(game, rid);
    const [lx, ly] = MAP_REGION_LABEL[rid];
    regionLabels += `<text x="${lx}" y="${ly}" font-size="19" font-weight="700" letter-spacing="1" fill="${unlocked ? '#4a3f2a' : '#8a8172'}" stroke="#f4ecd4" stroke-width="3" style="paint-order:stroke" text-anchor="middle">${esc(D.REGION_NAMES[rid].toUpperCase())}${unlocked ? '' : ' — OPENS ROUND 5'}</text>`;
    if (cov) {
      regionLabels += `<circle cx="${lx}" cy="${ly + 20}" r="9" fill="${SEAT_COLORS[cov.holder]}" stroke="#33291a"/>` +
        `<text x="${lx}" y="${ly + 24}" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">${cov.policy[0].toUpperCase()}</text>` +
        `<text x="${lx + 14}" y="${ly + 24}" font-size="12" fill="#4a3f2a" stroke="#f4ecd4" stroke-width="3" style="paint-order:stroke">${esc(POLICY_NAME[cov.policy])} — ${esc(churchName(game.players[cov.holder].churchId))}</text>`;
    }
  }
  return `<div class="mapwrap"><svg viewBox="0 0 1000 ${viewH}" role="img" aria-label="Map of the colonies">` +
    `${svg}${land}${borders}${lanes}${labels}${regionLabels}</svg>` +
    `<div class="small">The eastern seaboard, smoothed and stretched so every colony is readable. The land is fully joined up: territories that share a border are adjacent; dashed lines are sea lanes. ` +
    `Thick borders are region boundaries and coastline. Territory colour = claim holder (seat colour); pale tint = unclaimed, ` +
    `dashed outline = unclaimed but occupied (presence only — nobody claims it yet), grey = neutral frontier settlement or a region that opens Round 5. ` +
    `● white tokens are the claim holder's people (in an unclaimed territory, any player's people); ◇ hollow ` +
    `diamonds are everyone else — minorities, natives, neutral residents, other players' presence. Ctrl = Control, F/Ch/U = farm/church/university, ` +
    `P = dissent pressure. The small £ beside a territory's name is its printed Farm yield (* = cash crop: the farm earns £5 but feeds nobody); ` +
    `the person mark + ${CFG.rules.territoryCap} is the most residents that territory may hold. Hover a territory for detail; the panels below carry the full state.</div></div>`;
}
// ------------------------------------------------------------------ decisions
function decisionHTML() {
  const req = S.req, game = req.game, p = game.players[req.playerId];
  const head = `<h2 style="margin-top:0;"><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span>${esc(ptag(p))} — `;
  if (S.gateFor === req.playerId) {
    return `<div class="panel decision">${head}pass the device</h2>
      <p>Turns are taken one player at a time, in the open — it is now ${esc(ptag(p))}'s turn. Hand the device over.</p>
      <p><button class="primary" onclick="openGate()">I am ${esc(ptag(p))} — take my turn</button></p></div>`;
  }
  switch (req.kind) {
    case 'plan': return planHTML(req);
    case 'charter': {
      S.phaseLabel = 'Phase 2: Voyages — signing a charter';
      const tier = game.round <= 3 ? CFG.charters.bonusTiers.tier1Rounds1to3 : game.round <= 7 ? CFG.charters.bonusTiers.tier2Rounds4to7 : CFG.charters.bonusTiers.tier3Rounds8plus;
      return `<div class="panel decision">${head}sign a charter</h2>
        <p>Your first ship is ready to sail. Signing is required before it leaves, and the bonus shrinks the longer you wait
        (signing in rounds 1–3 pays the most). Current bonuses: Company £${tier.company}, Royal £${tier.royal}, Compact £0.</p>
        ${['company', 'royal', 'compact'].map(c => `<p><button onclick="answerDecision('${c}')"><b>${c.charAt(0).toUpperCase() + c.slice(1)}</b></button> <span class="small">${esc(CHARTER_BLURBS[c])}</span></p>`).join('')}
      </div>`;
    }
    case 'boil': {
      S.phaseLabel = 'Phase 4: Winter — a territory boils over';
      const { territory, canDepart } = req.args;
      const t = game.territories[territory];
      const mins = t.residents.filter(r => r.faith !== p.churchId && !r.native); // the engine never expels natives
      const cost = CFG.actions.boilSuppressCost;
      return `<div class="panel decision">${head}a territory boils over</h2>
        <p><b>${esc(D.TERRITORIES[territory].name)}</b> (${esc(D.REGION_NAMES[D.TERRITORIES[territory].region])}), claimed by you, has reached its dissent limit:
        ${t.residents.length} residents (${esc(faithCounts(t.residents))}), Control ${t.control}, pressure ${t.pressure}. You hold £${p.money}.</p>
        <p><button ${canDepart ? '' : 'disabled'} onclick="answerDecision('expel')">Expel</button> <span class="small">Free. ${canDepart ? (mins.length ? `A ${esc(faithLabel(mins[0].faith))} resident departs into the region's Exodus, where anyone may shelter them. (Natives are never expelled.)` : 'One of your own people departs as a schismatic into the Exodus.') : 'Nobody can depart (no minority present outside the Awakening).'}</span></p>
        <p><button ${p.money >= cost ? '' : 'disabled'} onclick="answerDecision('suppress')">Suppress — £${cost}</button> <span class="small">Everyone stays; pressure clears.</span></p>
        <p><button onclick="answerDecision('standdown')">Stand down</button> <span class="small">Everyone stays; pressure clears; Control falls by 1.</span></p>
      </div>`;
    }
    case 'draft': {
      S.phaseLabel = 'Phase 4: Winter — the Exodus draft';
      const pool = req.args.pool, rid = req.args.regionId;
      const hasClaim = E.claimedBy(game, p.id).length > 0;
      return `<div class="panel decision">${head}the Exodus draft</h2>
        <p>${rid ? `Exiles in <b>${esc(D.REGION_NAMES[rid])}</b>` : '<b>Frontier pool</b> exiles'} — pick one to shelter in a territory you claim
        (you hold £${p.money}). Kin (your own faith) count fully toward your denomination; others work and eat but do not.
        ${hasClaim ? '' : '<b>You claim no territory to house anyone — you can only pass.</b>'}</p>
        <p>${pool.map((f, i) => {
          const cost = E.costs.draftCost(CFG, p, f, game, rid);
          const kin = f === p.churchId || hasFlag(p, 'draftAllKin');
          return `<button ${hasClaim && p.money >= cost ? '' : 'disabled'} onclick="answerDecision(${i})">${esc(faithLabel(f))}${kin ? ' (kin)' : ''} — £${cost}</button>`;
        }).join(' ')}</p>
        <p><button onclick="answerDecision(null)">Pass this pick</button></p>
      </div>`;
    }
    case 'covenant': {
      const rid = req.args.regionId;
      const mine = E.claimedInRegion(game, p.id, rid).length;
      const adh = E.adherentsInRegion(game, rid, p.churchId);
      return `<div class="panel decision">${head}set a covenant?</h2>
        <p>You may set the covenant of <b>${esc(D.REGION_NAMES[rid])}</b> now (you hold ${mine} claimed territor${mine === 1 ? 'y' : 'ies'} there and ${adh} adherents of your faith in the region;
        you have ${2 - Object.keys(p.covenants).length} of your 2 covenant tokens left). A covenant is never changed voluntarily — it can only fall.</p>
        ${['establishment', 'community', 'toleration'].map(pol => `<p><button onclick="answerDecision('${pol}')"><b>${POLICY_NAMES[pol]}</b></button> <span class="small">${esc(POLICY_BLURBS[pol])}</span></p>`).join('')}
        <p><button onclick="answerDecision(null)">Not now</button></p>
      </div>`;
    }
    default: return '';
  }
}

// ------------------------------------------------------------------ end screen
function endHTML() {
  const r = S.result, game = r.game;
  const top = r.results[0].total;
  const winners = r.results.filter(x => x.total === top);
  const bdNames = { university: 'Universities', covenants: 'Covenants held', sheltered: 'Sheltered dissenters', community: 'Community churches', tolerationSheltered: 'Toleration sheltering', swedish: 'Swedish bonus', control: 'Control held', moneyConversion: 'Money converted', largestDenomination: 'Largest denomination' };
  let html = `<div class="panel"><h2 style="margin-top:0;">Final standings — game ended in round ${r.endRound} (${YEARS[r.endRound]})</h2>`;
  html += `<p><b>${winners.length > 1 ? 'Shared victory: ' : 'Winner: '}${winners.map(w => esc(ptag(game.players[w.player]))).join(' and ')}</b> with ${top} points.</p>`;
  html += `<table><tr><th>Player</th><th>Charter</th><th>Track Influence</th>${Object.values(bdNames).map(n => `<th>${n}</th>`).join('')}<th>Endgame</th><th>Total</th></tr>`;
  for (const x of r.results) {
    const b = r.breakdown[x.player];
    html += `<tr${x.total === top ? ' class="win"' : ''}><td><span class="dot" style="background:${SEAT_COLORS[x.player]}"></span>${esc(ptag(game.players[x.player]))}</td><td>${x.charter || '—'}</td><td>${x.trackInfluence}</td>` +
      Object.keys(bdNames).map(k => `<td>${b[k] || 0}</td>`).join('') + `<td>${b.total}</td><td><b>${x.total}</b></td></tr>`;
  }
  html += `</table><p class="small">Game stats: ${r.stats.voyages} voyages · ${r.stats.boils} boil-overs · ${r.stats.covenantsSet} covenants set · ${r.stats.covenantsFallen} fallen · ${r.stats.starvations} starvation losses · ${r.stats.sharesBought || 0} shares bought (${r.stats.founderSharesBought || 0} founder) · £${r.stats.dividendWaived || 0} of dividends waived by share ownership.</p>`;
  html += `<p><button class="primary" onclick="renderSetup()">New game</button></p></div>`;
  if (S.autoplay) html += `<div id="autoplay-done" data-winner="${esc(winners.map(w => w.player).join(','))}"></div>`;
  return html;
}

// ------------------------------------------------------------------ planning
// SEQUENTIAL ACTION-TAKING (Ben ruling, 2026-12-24): the human takes their
// Phase-1 actions one at a time, in the order they choose them, and each
// action TAKES EFFECT IMMEDIATELY — the purse, Home, and board update
// before the next action is chosen, so Fundraise proceeds can pay for the
// next action in the same round. Taken actions are locked in (only the
// last can be undone, which walks back one step); there is no reordering,
// because the order you take them IS the order they resolve. The engine
// receives the taken list as the player's plan and resolves it in exactly
// that order. Playtest-6 UNIFIED TURNS: the plan request arrives at the
// human's own turn, so the projection starts from the LIVE board —
// earlier players' turns this round are already executed in req.game —
// and replays only this player's taken actions on top of it. A projection
// — money, Home, market pool, tableau, royal Church credit, every
// player's venture-share slots, AND the full board state (every
// territory's residents / buildings / control / claim / buildingOwner,
// deep-cloned) — is recomputed whenever the taken list changes, and each
// form is gated on the projected state after the actions taken so far.
// Claims in the projection are re-derived with the engine's claim rule
// after every change (2+ of a player's people, or 1 + their building; a
// change of holder razes the previous owner's buildings and resets
// Control and pressure; a neutral claim persists while a neutral
// resident remains). The engine remains the final arbiter.
function startPlan(req) {
  const game = req.game, p = game.players[req.playerId];
  S.plan = { playerId: p.id, intents: [], form: null, formFrom: null, formTarget: null, formTerr: null, formBuilding: null, migFrom: null, migrateMoves: [] };
  recomputeProjection();
}
function cloneTerr(t) {
  return { id: t.id, region: t.region, residents: t.residents.map(r => ({ ...r })), buildings: t.buildings.slice(), control: t.control, pressure: t.pressure, claim: t.claim, buildingOwner: t.buildingOwner };
}
function projClaimCondition(t, pid) {
  const n = t.residents.filter(r => r.owner === pid).length;
  if (n >= 2) return true;
  if (n === 1 && t.buildings.length > 0 && t.buildingOwner === pid) return true;
  return false;
}
function projRefreshClaim(t) {
  let candidate = null, bestOwned = -1;
  for (const pl of S.game.players) {
    if (!projClaimCondition(t, pl.id)) continue;
    const n = t.residents.filter(r => r.owner === pl.id).length;
    if (n > bestOwned) { bestOwned = n; candidate = pl.id; }
  }
  let next = candidate;
  if (next === null && t.residents.some(r => r.owner === 'neutral')) next = 'neutral';
  if (next === t.claim) return;
  if (next !== null && t.buildings.length > 0 && typeof t.buildingOwner === 'number' && t.buildingOwner !== next) {
    t.buildings = []; t.buildingOwner = null; // razed as the claim changes hands
  }
  t.claim = next;
  t.control = 0; t.pressure = 0;
}
function projStaffed(t, building) {
  if (!t.buildings.includes(building)) return false;
  const present = ['farm', 'church', 'university'].filter(b => t.buildings.includes(b));
  return t.residents.length >= present.indexOf(building) + 1;
}
function projOwnedIn(t, pid) { return t.residents.filter(r => r.owner === pid).length; }
function recomputeProjection() {
  const pl = S.plan, game = S.game, p = game.players[pl.playerId];
  pl.projMoney = p.money;
  pl.projHome = p.home;
  pl.projRow = p.row.slice();
  pl.projTableau = p.tableau.slice();
  pl.projRoyalCredit = p.royalChurchCredit;
  pl.projCapacityBonus = 0;
  pl.projShares = {};
  for (const q of game.players) pl.projShares[q.id] = (q.ventureShares || []).slice();
  pl.projTerr = {};
  for (const t of Object.values(game.territories)) pl.projTerr[t.id] = cloneTerr(t);
  pl.stepStates = [];
  for (const intent of pl.intents) {
    applyToProjection(intent, p);
    pl.stepStates.push({ money: pl.projMoney, home: pl.projHome });
  }
}
function useCount(action) { return S.plan.intents.filter(i => i.action === action).length; }
function continentUsed(cont) {
  const set = cont === 'europe' ? E.EUROPE_ACTIONS : E.AMERICA_ACTIONS;
  return S.plan.intents.filter(i => set.includes(i.action)).length;
}
function projDiscount(target) {
  return S.plan.projTableau.reduce((n, c) => n + (c.effect.kind === 'discount' && c.effect.target === target ? (c.effect.amount || 0) : 0), 0);
}
function projActionBonus(action) {
  return S.plan.projTableau.reduce((n, c) => n + (c.effect.kind === 'actionBonus' && c.effect.action === action ? (c.effect.amount || 0) : 0), 0);
}
function projRecruitPer(p) { // Era-1 per-person price (engine costs.recruitPerPerson, projected tableau)
  let c = CFG.actions.recruitCostPerPerson + (hasFlag(p, 'recruitCostly') ? CFG.actions.dutchRecruitExtra : 0);
  if (p.charter === 'compact' && CFG.compact && CFG.compact.recruitDiscount) c -= CFG.compact.recruitDiscount;
  return Math.max(1, c - projDiscount('recruit'));
}
function projBuildCost(p, building) { // engine costs.buildCost, projected tableau + royal credit
  let c = { farm: CFG.buildings.farmCost, church: CFG.buildings.churchCost, university: CFG.buildings.universityCost }[building];
  if (building === 'church' && hasFlag(p, 'cheapChurch')) {
    c -= (CFG.buildings.churchDiscountByChurch || {})[p.churchId] || CFG.buildings.anglicanChurchDiscount;
  }
  if (building === 'university' && hasFlag(p, 'universityDiscount')) c -= CFG.buildings.catholicUniversityDiscount || 0;
  if (building === 'church' && S.plan.projRoyalCredit) return 0;
  return Math.max(0, c - projDiscount('build'));
}
function projGovernCost(p, regionId, target) { // engine costs.governCost, projected tableau
  let c = CFG.govern.costToLevel[target];
  if (target === 2) {
    const cov = E.covenantOf(S.game, regionId);
    if (!cov || cov.policy === 'toleration') c *= CFG.govern.noCovenantOrTolerationLevel2Multiplier;
  }
  if (p.charter === 'royal' && CFG.charters.royalGovernDiscount) c -= CFG.charters.royalGovernDiscount;
  return Math.max(0, c - projDiscount('govern'));
}
function projInvestCost(p, card) {
  let c = card.cost - projDiscount('invest') - (hasFlag(p, 'investDiscount') ? 2 : 0) - (p.charter === 'company' ? (CFG.charters.companyInvestDiscount || 0) : 0);
  return Math.max(0, c);
}
function projCrossingCapacity(p) {
  const raw = CFG.passage.baseCrossingCapacity + p.capacityBonus + S.plan.projCapacityBonus +
    S.plan.projTableau.reduce((n, c) => n + (c.effect.kind === 'capacity' ? c.effect.amount : 0), 0);
  const max = CFG.passage.maxCrossingCapacity; // numbers-2.2.1 hard ship maximum
  return (max === null || max === undefined) ? raw : Math.min(raw, max);
}
// Passage priced on the PROJECTED state: the engine's passageTotal reads
// the player's live tableau (Tidewater Factor) and venture shares (the
// founder ladder's £2 rate at 3 shares), so swap the projected values in
// for the duration of the call and restore them after.
function projPassageTotal(p, n) {
  const pl = S.plan;
  const saveTableau = p.tableau, saveShares = p.ventureShares;
  p.tableau = pl.projTableau;
  if (pl.projShares[p.id]) p.ventureShares = pl.projShares[p.id];
  try { return E.costs.passageTotal(CFG, p, n); }
  finally { p.tableau = saveTableau; p.ventureShares = saveShares; }
}
function projFounderCount(p) { return (S.plan.projShares[p.id] || []).filter(s => s === 'self').length; }
function fundraiseYield(p) {
  let y = Math.round(CFG.actions.fundraiseBase * CFG.actions.fundraiseEraFactors[E.eraOf(S.game.round)]);
  if (hasFlag(p, 'fundraiseLess')) y -= CFG.actions.separatistFundraisePenalty;
  y += projActionBonus('fundraise');
  return Math.max(0, y);
}
function projMissionEligible(r, p) {
  if (r.faith === p.churchId) return false;
  if (typeof r.owner === 'number' && r.faith === S.game.players[r.owner].churchId) return false;
  return true;
}
function projMoveOne(p, from, to) {
  if (to.claim !== null && to.claim !== p.id) return false; // rivals'/neutral claims are closed
  let idx = from.residents.findIndex(r => r.owner === p.id && r.faith === p.churchId);
  if (idx < 0) idx = from.residents.findIndex(r => r.owner === p.id && r.drafted);
  if (idx < 0) idx = from.residents.findIndex(r => r.owner === p.id);
  if (idx < 0) return false;
  const [person] = from.residents.splice(idx, 1);
  to.residents.push(person);
  projRefreshClaim(from);
  projRefreshClaim(to);
  return true;
}
function applyToProjection(intent, p) {
  const pl = S.plan, game = S.game;
  switch (intent.action) {
    case 'recruit': {
      const era = E.eraOf(game.round);
      const cap = era >= 2 && CFG.actions.recruitCapEra2Plus != null ? CFG.actions.recruitCapEra2Plus : 99;
      const per = era >= 2 && CFG.actions.recruitCostEra2Plus != null
        ? Math.max(1, CFG.actions.recruitCostEra2Plus - projDiscount('recruit'))
        : projRecruitPer(p);
      const room = CFG.start.homeCapacity - pl.projHome;
      const add = Math.min(Math.max(0, intent.count | 0), cap, room, Math.floor(pl.projMoney / per));
      if (add > 0) {
        pl.projMoney -= add * per;
        let total = add + ((hasFlag(p, 'recruitBonus') && CFG.actions.recruitBonusEnabled !== false) ? 1 : 0);
        pl.projHome += Math.min(total, cap, room);
      }
      break;
    }
    case 'fundraise': pl.projMoney += fundraiseYield(p); break;
    case 'invest': {
      if (intent.mode === 'capacity') { pl.projMoney -= CFG.passage.capacityUpgradeCost; const maxC = CFG.passage.maxCrossingCapacity; let inc = CFG.passage.capacityUpgradeSize; if (maxC !== null && maxC !== undefined) inc = Math.min(inc, Math.max(0, maxC - projCrossingCapacity(p))); pl.projCapacityBonus += inc; break; }
      if (intent.mode === 'founderShare') {
        const slots = pl.projShares[p.id];
        const slot = slots.indexOf(null);
        if (slot >= 0) { slots[slot] = 'self'; pl.projMoney -= SHARE_PRICE; }
        break;
      }
      if (intent.mode === 'shareBuy') {
        const slots = pl.projShares[intent.target];
        if (slots) {
          const slot = slots.indexOf(null);
          if (slot >= 0) { slots[slot] = intent.target === p.id ? 'self' : p.id; pl.projMoney -= SHARE_PRICE; }
        }
        break;
      }
      if (intent.mode === 'shareBuyback') {
        const slots = pl.projShares[p.id];
        const slot = slots.findIndex(s => typeof s === 'number');
        if (slot >= 0) { slots[slot] = 'self'; pl.projMoney -= SHARE_PRICE; }
        break;
      }
      const card = pl.projRow[intent.rowIndex];
      if (!card) break;
      pl.projMoney -= projInvestCost(p, card);
      pl.projRow.splice(intent.rowIndex, 1);
      pl.projTableau.push(card);
      // No refill: the market pool only shrinks.
      break;
    }
    case 'voyage': {
      pl.projHome -= intent.people;
      pl.projMoney -= projPassageTotal(p, intent.people);
      break;
    }
    case 'build': {
      const t = pl.projTerr[intent.territory];
      if (!t || t.claim !== p.id || t.buildings.includes(intent.building)) break;
      pl.projMoney -= projBuildCost(p, intent.building);
      if (intent.building === 'church' && pl.projRoyalCredit) pl.projRoyalCredit = false;
      t.buildings.push(intent.building);
      t.buildingOwner = p.id;
      break;
    }
    case 'mission': {
      const from = pl.projTerr[intent.from], tt = pl.projTerr[intent.target];
      if (!from || !tt || from.claim !== p.id) break;
      const era3 = E.eraOf(game.round) === 3;
      if (!(projStaffed(from, 'church') || projStaffed(from, 'university') || era3)) break;
      if (intent.target !== intent.from && !D.TERRITORIES[intent.from].adj.includes(intent.target)) break;
      let strength = projStaffed(from, 'university') ? 2 : 1;
      if (hasFlag(p, 'missionPlus')) strength += 1;
      for (const c of pl.projTableau) if (c.effect.kind === 'missionStrength') strength += c.effect.amount || 0;
      const targets = tt.residents.filter(r => projMissionEligible(r, p))
        .sort((a, b) => (b.native ? 1 : 0) - (a.native ? 1 : 0));
      const n = Math.min(strength, targets.length);
      for (let i = 0; i < n; i++) {
        if (targets[i].native) delete targets[i].native;
        targets[i].faith = p.churchId;
        if (tt.claim === null || tt.claim === p.id) targets[i].owner = p.id;
      }
      if (n) projRefreshClaim(tt);
      break;
    }
    case 'govern': {
      const t = pl.projTerr[intent.territory];
      if (!t || t.claim !== p.id) break;
      pl.projMoney -= projGovernCost(p, t.region, t.control + 1);
      t.control += 1;
      break;
    }
    case 'migrate': {
      const maxPeople = hasFlag(p, 'migratePlus') ? 8 : 6;
      const maxDist = hasFlag(p, 'migratePlus') ? 3 : 2;
      let moved = 0;
      for (const mv of intent.moves || []) {
        if (moved >= maxPeople) break;
        const from = pl.projTerr[mv.from], to = pl.projTerr[mv.to];
        if (!from || !to || !E.regionUnlocked(game, to.region)) continue;
        if (E.distance(game, mv.from, mv.to) > maxDist) continue;
        const count = Math.min(mv.count | 0, maxPeople - moved);
        for (let i = 0; i < count; i++) { if (projMoveOne(p, from, to)) moved++; else break; }
      }
      break;
    }
    default: break;
  }
}
function addIntent(intent) {
  S.plan.intents.push(intent);
  S.plan.form = null;
  recomputeProjection();
  renderAll();
}
function undoLast() {
  S.plan.intents.pop();
  recomputeProjection();
  renderAll();
}
function describeIntent(it) {
  const T = id => D.TERRITORIES[id].name;
  switch (it.action) {
    case 'recruit': return `Recruit ${it.count} people`;
    case 'fundraise': return 'Fundraise';
    case 'invest':
      if (it.mode === 'capacity') return `Invest: +${CFG.passage.capacityUpgradeSize} crossing capacity`;
      if (it.mode === 'founderShare') return 'Invest: buy a founder share in your own future company';
      if (it.mode === 'shareBuyback') return 'Invest: buy back a share of your own company';
      if (it.mode === 'shareBuy') return it.target === S.plan.playerId ? 'Invest: buy an unissued share of your own company (waives that dividend slice)' : `Invest: buy a share in ${ptag(S.game.players[it.target])}'s company`;
      return 'Invest: buy a tableau card';
    case 'build': return `Build ${it.building} at ${T(it.territory)}`;
    case 'mission': return `Mission from ${T(it.from)} → convert at ${T(it.target)}`;
    case 'govern': return `Govern: raise Control at ${T(it.territory)}`;
    case 'migrate': return `Migrate: ${it.moves.map(mv => `${mv.count} from ${T(mv.from)} to ${T(mv.to)}`).join('; ')}`;
    case 'voyage': return `Voyage: ${it.people} people to ${T(it.target)}`;
    default: return it.action;
  }
}
function setForm(f) { S.plan.form = f; renderAll(); }
function planHTML(req) {
  if (!S.plan || S.plan.playerId !== req.playerId) startPlan(req);
  const game = req.game, p = game.players[req.playerId], pl = S.plan;
  const allot = allotmentOf(p, game);
  const euUsed = continentUsed('europe'), amUsed = continentUsed('america');
  const allTaken = euUsed >= allot.europe && amUsed >= allot.america;
  const era3 = E.eraOf(game.round) === 3;
  let html = `<div class="panel decision"><h2 style="margin-top:0;"><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span>${esc(ptag(p))} — take your actions</h2>`;
  html += `<p class="small">Phase 1 runs in turns, in seat order from the First Player (${esc(ptag(game.players[game.firstPlayerIdx]))} this round): ` +
    `earlier players' actions this round are already on the board. ` +
    (era3
      ? `<b>Europe is closed in the Awakening</b> — no Europe actions for anyone; the last ships have sailed. `
      : '') +
    (allot.america
      ? `You have <b>${allot.europe} Europe action${allot.europe === 1 ? '' : 's'}</b> and <b>2 America actions</b> this round (you have landed). `
      : `You have <b>${allot.europe} Europe action${allot.europe === 1 ? '' : 's'}</b> this round — America actions unlock the round after you land. `) +
    `Each action at most once per round. <b>Take your actions one at a time — each takes effect immediately</b>, ` +
    `in the order you take it: Fundraise first and the money is in your purse for your next action; ` +
    `Migrate then Build claims and builds in a territory reached this same round. ` +
    `In hand now: <b>£${pl.projMoney}</b>, <b>${pl.projHome}</b> people at Home.</p>`;
  html += `<div class="planlist"><b>Actions taken</b> <span class="small">(Europe ${euUsed}/${allot.europe} · America ${amUsed}/${allot.america}):</span>`;
  if (!pl.intents.length) html += ` <span class="small">none yet — choose an action below</span>`;
  html += `<ol style="margin:4px 0;">${pl.intents.map((it, i) => `<li>${esc(describeIntent(it))} <span class="small">→ £${pl.stepStates[i].money} · ${pl.stepStates[i].home} at Home</span></li>`).join('')}</ol>`;
  if (pl.intents.length) html += `<button onclick="undoLast()">Undo last action</button> `;
  if (allTaken) html += `<span class="small">All actions taken. </span>`;
  html += `<button class="primary" onclick="submitPlan()">Done — submit</button></div>`;
  const group = (title, acts, used, slots) => {
    let h = `<div class="actiongroup"><div class="actiongroup-title">${title} <span class="small">(${used}/${slots} used)</span></div><div class="actiongrid">`;
    h += acts.map(a => `<button ${used >= slots || useCount(a) >= 1 ? 'disabled' : ''} onclick="setForm('${a}')">${ACTION_LABELS[a]}${useCount(a) >= 1 ? ' ✓' : ''}</button>`).join('');
    return h + `</div></div>`;
  };
  html += group(era3 ? '🌍 Europe actions — CLOSED in the Awakening (no Europe actions for anyone)' : '🌍 Europe actions', E.EUROPE_ACTIONS, euUsed, allot.europe);
  if (allot.america) {
    html += group('🗽 America actions', E.AMERICA_ACTIONS, amUsed, allot.america);
  } else {
    html += `<div class="actiongroup locked"><div class="actiongroup-title">🗽 America actions <span class="small">(unlock the round after you land)</span></div></div>`;
  }
  if (pl.form) html += formHTML(pl.form, game, p);
  html += `</div>`;
  return html;
}
function submitPlan() {
  const intents = S.plan.intents.slice();
  S.plan = null;
  answerDecision(intents);
}

// ------------------------------------------------------------------ plan forms
function myProjClaims(p) { return Object.values(S.plan.projTerr).filter(t => t.claim === p.id); }
function formHTML(form, game, p) {
  const pl = S.plan, T = id => D.TERRITORIES[id].name;
  switch (form) {
    case 'recruit': {
      const era = E.eraOf(game.round);
      const era2 = era >= 2 && CFG.actions.recruitCapEra2Plus != null;
      const per = era2 ? Math.max(1, CFG.actions.recruitCostEra2Plus - projDiscount('recruit')) : projRecruitPer(p);
      const room = CFG.start.homeCapacity - pl.projHome;
      const max = Math.min(era2 ? CFG.actions.recruitCapEra2Plus : 99, room, Math.floor(pl.projMoney / per));
      if (max < 1) return `<div class="subform">Recruit: no room at Home or not enough money (£${per}/person).</div>`;
      return `<div class="subform"><div class="row">Recruit people to your Home at <b>£${per}</b> each${era2 ? ` — Era 2+: at most ${CFG.actions.recruitCapEra2Plus} person per Recruit action` : ''}:
        <input type="number" id="f_n" min="1" max="${max}" value="${Math.min(2, max)}"> <button onclick="addRecruit()">Add Recruit</button></div></div>`;
    }
    case 'fundraise':
      return `<div class="subform"><div class="row">Fundraise yields <b>£${fundraiseYield(p)}</b> right now (era-decayed; once per round).
        <button onclick="addIntent({action:'fundraise'})">Add Fundraise</button></div></div>`;
    case 'invest': {
      let h = `<div class="subform"><div><b>Your market pool</b> — ${CFG.start.marketPoolSize} distinct cards dealt face-up at setup (the Granary, Tidewater Factor and Storehouse <b>core</b> cards are always among them); buying leaves an empty slot and the pool never refills:</div>`;
      pl.projRow.forEach((c, i) => {
        const cost = projInvestCost(p, c);
        h += `<div class="row"><button ${pl.projMoney >= cost && pl.projTableau.length < CFG.start.tableauSlots ? '' : 'disabled'} onclick="addIntent({action:'invest', rowIndex:${i}})">Buy: ${esc(c.name)} — £${cost}</button> <span class="small">${esc(cardText(c))}</span></div>`;
      });
      if (!pl.projRow.length) h += `<div class="small">Your card pool is exhausted — the other Invest options remain.</div>`;
      const capNow = projCrossingCapacity(p);
      const capMaxed = CFG.passage.maxCrossingCapacity !== null && CFG.passage.maxCrossingCapacity !== undefined && capNow >= CFG.passage.maxCrossingCapacity;
      h += capMaxed
        ? `<div class="row"><button disabled>Expand crossing capacity — already at the ship maximum of ${CFG.passage.maxCrossingCapacity}</button></div>`
        : `<div class="row"><button ${pl.projMoney >= CFG.passage.capacityUpgradeCost ? '' : 'disabled'} onclick="addIntent({action:'invest', mode:'capacity'})">Expand crossing capacity +${CFG.passage.capacityUpgradeSize} — £${CFG.passage.capacityUpgradeCost} (boats max out at ${CFG.passage.maxCrossingCapacity})</button></div>`;
      // --- unified shares (Playtest-6) ---
      if (!p.hasLanded && !p.firstVoyageDone) {
        const fc = projFounderCount(p);
        const slotsFree = pl.projShares[p.id].includes(null);
        const alreadyThisRound = pl.intents.some(i => i.action === 'invest' && i.mode === 'founderShare');
        const rungs = ['+£6 landing purse', 'a free Farm where you land', 'passage at £2/person on that expedition'];
        h += `<div style="margin-top:8px;"><b>Founder shares</b> — buy a share in your OWN future company (£${SHARE_PRICE}, at most 1 per round). ` +
          `You hold <b>${fc} of 3</b>. At your first sailing they pay the ladder: ${rungs.map((r, i) => i < fc ? `<b>${r}</b>` : r).join(' · ')}. After landing, each founder share waives 1/3 of your Company dividend.` +
          (fc === 0 ? ` <b class="pressure">Buying your first founder share LOCKS your charter to Company</b> — you will not get to choose Royal or Compact when you sail.` : '') + `</div>`;
        h += `<div class="row"><button ${slotsFree && !alreadyThisRound && pl.projMoney >= SHARE_PRICE ? '' : 'disabled'} onclick="addIntent({action:'invest', mode:'founderShare'})">Buy a founder share — £${SHARE_PRICE}</button>` +
          (alreadyThisRound ? ` <span class="small">At most one founder share per round.</span>` : '') + `</div>`;
      }
      const market = game.players.filter(q => q.charter === 'company');
      if (market.length) {
        h += `<div style="margin-top:8px;"><b>Company shares on the market</b> — once a Company has sailed, its unheld shares are buyable (£${SHARE_PRICE}). A share you hold in another's company pays you 1/3 of their dividend each Winter; a share of your own company waives that 1/3 instead.</div>`;
        for (const q of market) {
          const unissued = pl.projShares[q.id].filter(s => s === null).length;
          if (!unissued) continue;
          const selfBuy = q.id === p.id;
          h += `<div class="row"><button ${pl.projMoney >= SHARE_PRICE ? '' : 'disabled'} onclick="addIntent({action:'invest', mode:'shareBuy', target:${q.id}})">Buy a share in ${selfBuy ? 'your own company (waives that dividend slice)' : esc(ptag(q)) + "'s company"} — £${SHARE_PRICE}</button> <span class="small">${unissued} unissued</span></div>`;
        }
        if (p.charter === 'company') {
          const extSlot = pl.projShares[p.id].findIndex(s => typeof s === 'number');
          if (extSlot >= 0) {
            const holder = game.players[pl.projShares[p.id][extSlot]];
            h += `<div class="row"><button ${pl.projMoney >= SHARE_PRICE ? '' : 'disabled'} onclick="addIntent({action:'invest', mode:'shareBuyback'})">Buy back your share held by ${esc(ptag(holder))} — £${SHARE_PRICE} (paid to them; the slice is waived again)</button></div>`;
          }
        }
      }
      return h + `</div>`;
    }
    case 'build': {
      const claims = myProjClaims(p);
      if (!claims.length) return `<div class="subform">Build: you claim no territory. Build needs a claim — 2+ of your people in a territory, or 1 of your people where one of your buildings already stands.</div>`;
      const terr = pl.formTerr && claims.some(t => t.id === pl.formTerr) ? pl.formTerr : claims[0].id;
      const t = pl.projTerr[terr];
      const options = BUILDINGS.filter(b => !t.buildings.includes(b)).map(b => {
        let req = '';
        if (b === 'university') {
          if (E.eraOf(game.round) < 2) req = 'needs the Colonization era (Era 2)';
          else if (!t.buildings.includes('church')) req = 'needs a Church here first';
          else if (t.residents.length < CFG.buildings.universityMinResidents) req = `needs ${CFG.buildings.universityMinResidents}+ residents (has ${t.residents.length})`;
        }
        return { b, cost: projBuildCost(p, b), req };
      });
      if (!options.length) return `<div class="subform">Build: ${esc(T(terr))} already has every building.</div>`;
      const sel = pl.formBuilding && options.some(o => o.b === pl.formBuilding) ? pl.formBuilding : options[0].b;
      const opt = options.find(o => o.b === sel);
      let h = `<div class="subform"><div class="row">Territory: <select id="f_bterr" onchange="S.plan.formTerr=this.value; S.plan.formBuilding=null; renderAll()">${claims.map(c => `<option value="${c.id}" ${c.id === terr ? 'selected' : ''}>${esc(T(c.id))}</option>`).join('')}</select>
        Building: <select id="f_bbuild" onchange="S.plan.formBuilding=this.value; renderAll()">${options.map(o => `<option value="${o.b}" ${o.b === sel ? 'selected' : ''}>${o.b}</option>`).join('')}</select></div>`;
      h += `<div class="row">${opt.req ? `<span class="err">${esc(opt.req)}.</span>` : `Cost: <b>£${opt.cost}</b>${sel === 'church' && pl.projRoyalCredit ? ' (Royal free Church)' : ''}`} <button ${opt.req || pl.projMoney < opt.cost ? 'disabled' : ''} onclick="addBuildFromForm()">Add Build</button></div></div>`;
      return h;
    }
    case 'mission': {
      const era3 = E.eraOf(game.round) === 3;
      const senders = myProjClaims(p).filter(t => projStaffed(t, 'church') || projStaffed(t, 'university') || era3);
      if (!senders.length) return `<div class="subform">Mission: you need a claimed territory with a staffed Church or University${era3 ? ' (in the Awakening, any claimed territory may send)' : ''}.</div>`;
      const from = pl.formFrom && senders.some(t => t.id === pl.formFrom) ? pl.formFrom : senders[0].id;
      const fromT = pl.projTerr[from];
      const strength = (projStaffed(fromT, 'university') ? 2 : 1) + (hasFlag(p, 'missionPlus') ? 1 : 0) +
        pl.projTableau.reduce((n, c) => n + (c.effect.kind === 'missionStrength' ? (c.effect.amount || 0) : 0), 0);
      const targetIds = [from, ...D.TERRITORIES[from].adj];
      const target = pl.formTarget && targetIds.includes(pl.formTarget) ? pl.formTarget : from;
      const eligible = tid => pl.projTerr[tid].residents.filter(r => projMissionEligible(r, p)).length;
      let h = `<div class="subform"><div class="row">Send from:
        <select id="f_mfrom" onchange="S.plan.formFrom=this.value; S.plan.formTarget=null; renderAll()">${senders.map(t => `<option value="${t.id}" ${t.id === from ? 'selected' : ''}>${esc(T(t.id))}${projStaffed(t, 'university') ? ' (University — converts 2)' : ''}</option>`).join('')}</select>
        Target: <select id="f_mtarget" onchange="S.plan.formTarget=this.value; renderAll()">${targetIds.map(tid => `<option value="${tid}" ${tid === target ? 'selected' : ''}>${esc(T(tid))} — ${eligible(tid)} eligible</option>`).join('')}</select></div>`;
      h += `<div class="row"><span class="small">Converts up to <b>${strength}</b> eligible residents at the target (not your faith, and not a rival's own-faith adherents; natives and minorities qualify).</span>
        <button ${eligible(target) ? '' : 'disabled'} onclick="addIntent({action:'mission', from:'${from}', target:'${target}'})">Add Mission</button></div></div>`;
      return h;
    }
    case 'govern': {
      const options = myProjClaims(p).filter(t => t.control + 1 <= E.controlCeiling(game, p, t.region));
      if (!options.length) return `<div class="subform">Govern: no claimed territory can raise Control (capped by the region's covenant and your church).</div>`;
      const terr = pl.formTerr && options.some(t => t.id === pl.formTerr) ? pl.formTerr : options[0].id;
      const t = pl.projTerr[terr];
      const cost = projGovernCost(p, t.region, t.control + 1);
      return `<div class="subform"><div class="row">Territory: <select id="f_gterr" onchange="S.plan.formTerr=this.value; renderAll()">${options.map(o => `<option value="${o.id}" ${o.id === terr ? 'selected' : ''}>${esc(T(o.id))} (Control ${o.control})</option>`).join('')}</select>
        Raise Control to ${t.control + 1} — <b>£${cost}</b> <button ${pl.projMoney >= cost ? '' : 'disabled'} onclick="addIntent({action:'govern', mode:'raise', territory:'${terr}'})">Add Govern</button></div></div>`;
    }
    case 'migrate': {
      const maxPeople = hasFlag(p, 'migratePlus') ? 8 : 6;
      const maxDist = hasFlag(p, 'migratePlus') ? 3 : 2;
      const stagedOut = {}, stagedIn = {};
      for (const mv of pl.migrateMoves) { stagedOut[mv.from] = (stagedOut[mv.from] || 0) + mv.count; stagedIn[mv.to] = (stagedIn[mv.to] || 0) + mv.count; }
      const effOwn = tid => projOwnedIn(pl.projTerr[tid], p.id) - (stagedOut[tid] || 0) + (stagedIn[tid] || 0);
      const sources = Object.values(pl.projTerr).filter(t => effOwn(t.id) > 0);
      if (!sources.length) return `<div class="subform">Migrate: you have nobody in America to move.</div>`;
      const from = pl.migFrom && sources.some(t => t.id === pl.migFrom) ? pl.migFrom : sources[0].id;
      const dests = Object.keys(D.TERRITORIES).filter(tid => tid !== from && E.distance(game, from, tid) <= maxDist &&
        E.regionUnlocked(game, D.TERRITORIES[tid].region) &&
        (pl.projTerr[tid].claim === null || pl.projTerr[tid].claim === p.id));
      const moved = pl.migrateMoves.reduce((n, mv) => n + mv.count, 0);
      let h = `<div class="subform"><div class="row">Move your own people (each at most ${maxDist} territories; up to ${maxPeople} per Migrate action; the destination must not be claimed by a rival or neutral). From:
        <select id="f_migfrom" onchange="S.plan.migFrom=this.value; renderAll()">${sources.map(t => `<option value="${t.id}" ${t.id === from ? 'selected' : ''}>${esc(T(t.id))} (${effOwn(t.id)} of your people)</option>`).join('')}</select></div>
        <div class="row">To: <select id="f_mto">${dests.map(tid => `<option value="${tid}">${esc(T(tid))}</option>`).join('')}</select>
        Count: <input type="number" id="f_mcount" min="1" max="${Math.min(effOwn(from), maxPeople - moved)}" value="1">
        <button ${dests.length && moved < maxPeople ? '' : 'disabled'} onclick="addMove()">Add move</button></div>`;
      if (pl.migrateMoves.length) {
        h += `<div class="small">Moves: ${pl.migrateMoves.map(mv => `${mv.count} from ${esc(T(mv.from))} to ${esc(T(mv.to))}`).join('; ')} (${moved}/${maxPeople})</div>
          <div class="row"><button onclick="addIntent({action:'migrate', moves: S.plan.migrateMoves.slice()}); S.plan.migrateMoves=[];">Add Migrate action</button>
          <button onclick="S.plan.migrateMoves=[]; renderAll()">Clear moves</button></div>`;
      }
      return h + `</div>`;
    }
    case 'voyage': {
      if (useCount('voyage') >= 1) return `<div class="subform">Voyage: already in this plan (once per round).</div>`;
      const maxPeople = Math.min(pl.projHome, projCrossingCapacity(p));
      if (maxPeople < 1) return `<div class="subform">Voyage: nobody at Home to send.</div>`;
      const minFirst = firstVoyageMin(game);
      // A first expedition below the minimum can NEVER sail — the engine
      // keeps the ship home (Ben playtest, 2026-12-24: the form defaulted
      // to 4 in a 2-player game whose minimum is 5, and the ship silently
      // never sailed). Never default to an unsailable size: when fewer
      // than the minimum could sail right now, propose the minimum
      // itself. Capacity and Home are re-checked when the ship sails in
      // Phase 2, so a Recruit / capacity Invest taken after this Voyage
      // in the same round can still make it legal; the bill panel spells
      // out what is missing.
      const defPeople = (!p.firstVoyageDone && maxPeople < minFirst) ? minFirst : maxPeople;
      const inputMax = Math.max(maxPeople, defPeople);
      const opts = [];
      for (const t of myProjClaims(p)) opts.push({ tid: t.id, label: `Sail to your claimed territory ${T(t.id)}` });
      for (const rid of game.regionsInPlay) {
        if (!E.regionUnlocked(game, rid)) continue;
        for (const tid of D.REGION_TERRITORIES[rid]) {
          const t = pl.projTerr[tid];
          if (t.claim === null && D.TERRITORIES[tid].traits.includes('landing')) opts.push({ tid, label: `Land at ${T(tid)} (${D.REGION_NAMES[rid]})` });
        }
      }
      if (!opts.length) return `<div class="subform">Voyage: no legal landing place.</div>`;
      const target = pl.formTarget && opts.some(o => o.tid === pl.formTarget) ? pl.formTarget : opts[0].tid;
      const est = projFounderCount(p) >= 3 && !p.firstVoyageDone ? 'You hold 3 founder shares — this first expedition sails at the ladder rate of £2/person.' :
        p.charter ? `Passage is £${E.costs.passagePerPerson(CFG, p)}/person at your charter${hasFlag(p, 'freePassage') ? ' (Separatists: 1 person crosses free)' : ''}.` :
        p.charterLocked ? 'Your charter is locked to Company (founder shares) — it signs itself when the ship sails; passage is the standard rate.' :
        'You have not signed a charter yet — you will choose one when the ship sails; passage is the standard rate under every charter in this edition.';
      return `<div class="subform"><div class="row">Destination: <select id="f_vtarget" onchange="S.plan.formTarget=this.value; updateVoyageBill()">${opts.map(o => `<option value="${o.tid}" ${o.tid === target ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
        People: <input type="number" id="f_vpeople" min="1" max="${inputMax}" value="${defPeople}" oninput="updateVoyageBill()">
        <button onclick="setVoyage()">Add Voyage</button></div>
        <div class="small">The ship sails in Phase 2 (player order) and lands the same round. ${esc(est)}</div>
        <div class="voyagebill" id="voyagebill">${voyageBillHTML(p, target, defPeople)}</div></div>`;
    }
    default: return '';
  }
}
// Projected Winter feeding bill if a Voyage of n people lands at target
// this round, computed on the projected board after the landing: the
// claim owner feeds ALL residents of each territory they claim; a staffed
// Farm feeds up to farmFeedLimit of them free (cash-crop farms feed
// none) — except in your first Winter in America (your Starving winter),
// when farms don't feed free. In unclaimed territory you feed your own
// people. Mixed-ships minorities eat too. Swedish: after farm feeding,
// a third of the remaining billable mouths eat free.
function voyageBillHTML(p, target, n) {
  const pl = S.plan, game = S.game;
  const terr = {};
  for (const [tid, t] of Object.entries(pl.projTerr)) terr[tid] = cloneTerr(t);
  const lt = terr[target];
  const perFull = CFG.passage.minorityPerFull;
  const minorities = perFull > 0 ? Math.floor(((p.arrivalRemainder || 0) + n) / perFull) : 0;
  const roomBefore = lt ? (CFG.rules.territoryCap ?? Infinity) - lt.residents.length : 0;
  if (lt) {
    for (let i = 0; i < n; i++) lt.residents.push({ faith: p.churchId, owner: p.id, drafted: false });
    for (let i = 0; i < minorities; i++) lt.residents.push({ faith: 'baptist', owner: null, drafted: false });
    projRefreshClaim(lt);
  }
  const starving = !p.hasLanded; // this landing is your first: the coming Winter is your Starving winter
  const rate = CFG.winter.feedingCostPerPerson * (starving ? CFG.winter.starvingTimeMultiplier : 1);
  let bill = 0, mouths = 0, fedFree = 0;
  for (const t of Object.values(terr)) {
    if (t.claim === p.id) {
      let billable = t.residents.length;
      mouths += billable;
      if (!starving && projStaffed(t, 'farm') && E.farmFeedsTerritory(game, t)) {
        const limit = (CFG.production.farmFeedLimit ?? Infinity) +
          pl.projTableau.reduce((n, c) => n + (c.effect.kind === 'feedBonus' ? (c.effect.amount || 0) : 0), 0);
        const free = Math.min(limit, billable);
        fedFree += free; billable -= free;
      }
      if (hasFlag(p, 'feedingDiscount') && billable > 0) billable = Math.max(0, billable - Math.floor(billable / 3));
      bill += billable * rate;
    } else if (t.claim === null) {
      const mine = projOwnedIn(t, p.id);
      if (mine) {
        mouths += mine;
        let billable = mine;
        if (hasFlag(p, 'feedingDiscount') && billable > 0) billable = Math.max(0, billable - Math.floor(billable / 3));
        bill += billable * rate;
      }
    }
  }
  const passage = projPassageTotal(p, n);
  const founderN = !p.firstVoyageDone ? projFounderCount(p) : 0;
  const moneyAfter = pl.projMoney - passage + (founderN >= 1 ? 6 : 0); // ladder rung 1 lands with the ship
  const min = firstVoyageMin(game);
  let h = `❄ <b>Projected Winter feeding bill: £${bill}</b> — ${mouths} mouths in America after this landing` +
    (minorities ? ` (including ${minorities} minority settler${minorities > 1 ? 's' : ''} coming ashore with the crossing)` : '') +
    (fedFree ? `, ${fedFree} fed free by staffed Farms (up to ${CFG.production.farmFeedLimit} per farm territory; cash-crop farms feed none)` : '') +
    ` at £${rate}/person${starving ? ' — <b>Starving winter</b>: your first Winter in America, and staffed Farms do <b>not</b> feed free in it' : ''}.` +
    ` Passage is £${passage}; you would hold about £${moneyAfter} after passage (before Harvest income).`;
  if (founderN >= 1) h += ` <b>Founder ladder (${founderN} share${founderN > 1 ? 's' : ''}):</b> +£6 purse on landing${founderN >= 2 ? ', a free Farm here' : ''}${founderN >= 3 ? ', and passage at £2/person (already in the price above)' : ''}.`;
  if (lt) h += lt.claim === p.id ? ` You will <b>claim ${esc(D.TERRITORIES[target].name)}</b> on landing.` : ` ${n} people is only <b>presence</b> at ${esc(D.TERRITORIES[target].name)} — a claim needs 2+ of your people there, or 1 plus your building.`;
  if (lt && roomBefore <= 0) h += ` <b class="pressure">${esc(D.TERRITORIES[target].name)} is full (${CFG.rules.territoryCap} residents) — the ship cannot land there; it will divert to another Landing in the region or stay home.</b>`;
  else if (lt && n > roomBefore) h += ` <b class="pressure">Only ${roomBefore} of these ${n} people can land at ${esc(D.TERRITORIES[target].name)} (territory cap ${CFG.rules.territoryCap}); the rest stay home and pay no passage.</b>`;
  if (!p.firstVoyageDone && n < min) h += ` <b class="pressure">First-expedition minimum is ${min} people in this game — with fewer, the ship stays home and nothing sails.</b>`;
  if (!p.firstVoyageDone && n >= min) {
    const canSail = Math.min(pl.projHome, projCrossingCapacity(p));
    if (n > canSail) h += ` <b class="pressure">Only ${canSail} of these ${n} can sail right now (crossing capacity ${projCrossingCapacity(p)} · ${pl.projHome} people at Home) — Recruit or Expand crossing capacity with your remaining action(s) this round, or this ship stays home too.</b>`;
  }
  if (bill > moneyAfter) h += ` <b class="pressure">The feeding bill is more than the £${moneyAfter} you would hold — unpaid food costs people, minorities first.</b>`;
  return h;
}
function updateVoyageBill() {
  const inp = el('f_vpeople'), box = el('voyagebill'), sel = el('f_vtarget');
  if (!inp || !box || !S.plan) return;
  const p = S.game.players[S.plan.playerId];
  const n = Math.max(1, parseInt(inp.value, 10) || 1);
  box.innerHTML = voyageBillHTML(p, sel ? sel.value : S.plan.formTarget, n);
}

function addRecruit() {
  const n = Math.max(1, parseInt(el('f_n').value, 10) || 1);
  addIntent({ action: 'recruit', count: n });
}
function addBuildFromForm() {
  addIntent({ action: 'build', territory: el('f_bterr').value, building: el('f_bbuild').value });
}
function addMove() {
  const from = el('f_migfrom').value;
  const to = el('f_mto').value;
  const count = Math.max(1, parseInt(el('f_mcount').value, 10) || 1);
  S.plan.migrateMoves.push({ from, to, count });
  renderAll();
}
function setVoyage() {
  const target = el('f_vtarget').value;
  const people = Math.max(1, parseInt(el('f_vpeople').value, 10) || 1);
  addIntent({ action: 'voyage', target, people });
}

// Test hook (used by the headless UI tests; harmless in play).
window.CCCDebug = { get S() { return S; }, setReq(r) { S.req = r; }, decisionHTML, renderAll };

// ------------------------------------------------------------------ boot
function boot() {
  const q = new URLSearchParams(location.search);
  if (q.get('autoplay')) {
    const n = Math.min(4, Math.max(2, parseInt(q.get('players'), 10) || 3));
    const humans = Math.min(n, Math.max(1, parseInt(q.get('humans'), 10) || 1));
    const seed = parseInt(q.get('seed'), 10) || 42;
    const botPool = ['builder', 'control', 'missionary', 'toleration', 'planter', 'rusher'];
    const seats = [];
    for (let i = 0; i < n; i++) {
      if (i < humans) seats.push({ type: 'human', church: D.CHURCHES[i].id });
      else seats.push({ type: 'bot', bot: botPool[(i - humans) % botPool.length] });
    }
    beginGame(seats, seed, true);
    return;
  }
  renderSetup();
}
boot();
