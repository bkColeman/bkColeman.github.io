'use strict';
/* Church, Charter & Covenant — playtest UI.
   Plain DOM, no framework. Drives the interactive engine generator:
   every yield is a human decision; this file renders it and feeds the
   answer back. Bots are answered inside the engine by their policies. */
const M = window.CCCModules;
const E = M['engine'], D = M['data'], BOTS = M['bots'], RNG = M['rng'].RNG;
const CFG = M['numbers'];

const YEARS = { 1: 1620, 2: 1621, 3: 1622, 4: 1623, 5: 1625, 6: 1635, 7: 1645, 8: 1655, 9: 1665, 10: 1675, 11: 1690, 12: 1710, 13: 1730, 14: 1750 };
const SEAT_COLORS = ['#7a3b2e', '#2e5a7a', '#3f7a2e', '#7a2e6d'];
const BUILDINGS = ['farm', 'wharf', 'church', 'university'];
const CHURCH_BLURBS = {
  anglican: 'Churches cost £2 less to build. Your settlements boil over at 4 pressure. Each University +1 endgame. Friction: your Control-3 settlements gain +1 pressure each Winter.',
  puritan: 'Recruit brings +1 extra person. Your Churches convert 1 extra minority each Winter. Friction: your settlements gain +1 extra pressure.',
  separatist: '1 person crosses free on each of your Voyages. You draft any faith at kin prices (non-kin still do not count toward your majorities). Fundraise yields £3 less.',
  quaker: 'Your Wharves pay +£2 when yours is the only staffed wharf in the region. Minority residents in your settlements generate no dissent pressure — your colonies shelter quietly. Your Control caps at 2.',
  catholic: 'Your Missions convert 1 extra minority, your Churches convert 1 extra each Winter, and Universities cost you £4 less (Jesuit colleges). Friction: inside another faith\'s Establishment region your Control caps at 1.',
  dutch: 'Invest cards cost £2 less. Endow at £1 per Influence (others £2). Wharves pay +£2.',
  swedish: 'Every third person in your unfed settlements eats free. Endgame +1 per settlement above three (max +1).',
};
const CHARTER_BLURBS = {
  company: 'Modest signing bonus. Your first Voyage\'s passage is free. Invest cards cost £1 less and your Wharves pay +£1. Every Winter pay a dividend of £2 per full £10 you hold; an unpaid dividend costs Influence.',
  royal: 'Largest signing bonus, plus one free Church (the Build action is still spent). Every Winter pay a Crown fine of £1 per settlement above your total Control (max £1); an unpaid fine costs Influence.',
  compact: 'No bonus and no obligations, ever — passage costs the standard rate, like everyone. But your colonies govern themselves: you may set a Covenant in any region where you have a settlement (no plurality, no Church needed), each Winter you gain £1 per settlement you hold, Recruit costs £1 less per person, and your Covenants score 3 Influence at game end instead of 2.',
};
const POLICY_BLURBS = {
  establishment: 'Establishment — your settlements here collect tax (Control × residents, max 3 residents counted, £ at Harvest). Other faiths\' settlements here gain +1 pressure each Winter. Control may reach 3.',
  community: 'Congregational Community — no tax. Your settlements here boil over at 4 pressure. Control may reach 3. Endgame +1 per own settlement in the region (max 2).',
  toleration: 'Toleration — no tax. Control caps at 2 for everyone here; no dissent pressure and no boil-overs. Your settlements here pay +£5 at Harvest, you draft exiles free, and endgame +2 per dissenter sheltered in this region (max 5).',
};
const BOT_NAMES = Object.keys(BOTS.PERSONALITIES).concat(['random']);
// What each phase is, what you decide, and why it matters (playtest fix:
// the game must explain itself outside Phase 1 too).
const PHASE_GUIDES = {
  plan: '<b>Phase 1 — Actions.</b> Everyone plans secretly and simultaneously. Before you land in America you have <b>2 Europe actions</b>; from the round after landing, <b>1 Europe + 2 America actions</b> every round. Each action at most once per round. Europe actions never contend — order cannot matter there. America actions resolve in player order for contested claims, and <i>your</i> actions resolve in the order you list them — so Migrate then Build founds in a territory you reach this same round.',
  charter: '<b>Phase 2 — Voyages.</b> Committed ships sail in player order and land the same round; new arrivals are inactive until next round. The only decision here is signing your first charter.',
  boil: '<b>Phase 4 — Winter.</b> Obligations and feeding are automatic; then dissent pressure boils over and you choose the response. After Winter, read the Winter report below the board: who ate, who starved, who converted, and whose covenant fell.',
  draft: '<b>Phase 4 — Winter.</b> This Winter\'s exiles are drafted in turn. Sheltering your own faith (kin) grows your denomination; sheltering anyone at all pays a Toleration holder at game end.',
  covenant: '<b>Covenant decision.</b> Covenants are set between phases the moment a player qualifies. They are never changed voluntarily — but they can fall in Winter if the holder loses the region.',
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
  const c = D.CHURCH_BY_ID[f];
  return c ? c.name.replace(/s$/, '') : (f.charAt(0).toUpperCase() + f.slice(1));
}
function hasFlag(p, f) { return !!D.CHURCH_BY_ID[p.churchId].flags[f]; }
function ptag(p) { return 'P' + (p.id + 1) + ' ' + churchName(p.churchId); }
function allotmentOf(p) { return E.actionAllotment(p); }
function actionsSummary(p) { const a = allotmentOf(p); return a.america ? '1 Europe + 2 America actions' : '2 Europe actions (not yet landed)'; }
function nowStamp() { return new Date().toLocaleTimeString('en-GB'); } // HH:MM:SS, local time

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
    const pl = { plan: 'Phase 1: Actions — planning', charter: 'Phase 2: Voyages — signing a charter', boil: 'Phase 4: Winter — boil-over', draft: 'Phase 4: Winter — the Exodus draft', covenant: 'Covenant decision' }[S.req.kind];
    if (pl) S.phaseLabel = pl;
    if (S.autoplay) { step = S.gen.next(autoAnswer(S.req)); continue; }
    // Hot-seat privacy gate: plans are simultaneous/secret, so pass the device.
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
    <p>Each round: <b>Phase 1 — Actions</b> (everyone plans simultaneously. Before landing: <b>2 Europe actions</b>
    — Recruit, Fundraise, Invest, Voyage. From the round after you land: <b>1 Europe + 2 America actions</b>
    — Build, Trade, Mission, Govern, Migrate. Each action at most once per round; no doubling). Your actions
    resolve <b>in the order you choose them</b>, so Migrate then Build settles a territory reached the same round. <b>Phase 2 — Voyages</b> (committed ships sail in player order and
    land the same round). <b>Phase 3 — Harvest</b> (farms, wharves, establishment tax, a settler musters at Home,
    the packet boat brings a settler once you have landed). <b>Phase 4 — Winter</b> (charter obligations, feeding,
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
    ['Your actions', `Before landing: <b>2 Europe actions</b> per round. From the round after landing: <b>1 Europe + 2 America actions</b>. Each action at most once per round. Europe: Recruit, Fundraise, Invest, Voyage. America: Build, Trade, Mission, Govern, Migrate. Europe actions are truly simultaneous (nobody can block yours); America plans are simultaneous but resolve in player order where claims contest. Your own actions resolve in the order you list them.`],
    ['Influence (on the track)', `Settlement founded +${I.settlement} · first settlement in a region +${I.firstSettlementInRegion} more (banked at Winter if still held) · Church +${I.church} · University +${I.university} · first to Control 2 in a region +${I.firstControl2InRegion} · first to Control 3 +${I.firstControl3InRegion} · Largest Church in a region at an era break / game end +${I.majorityFirst} (tied leaders +${I.majoritySecond}) · Endow (below). Reaching ${I.trackTrigger} triggers one final round.`],
    ['Endgame points', `Largest denomination overall +${G.largestDenominationFirst} / +${G.largestDenominationSecond} · each University +${G.universityEach} (Anglicans +${G.anglicanUniversityExtra} more) · each covenant held +${G.covenantHeldEach} (Compact +${CFG.compact.covenantEndgameExtra} more) · each sheltered dissenter +${G.shelteredDissenterEach} (max ${G.shelteredDissenterCap}) · Community: +${G.communityPerSettlement} per own settlement in the region (max ${G.communityCap}) · Toleration: +${G.tolerationPerShelteredInRegion} per dissenter sheltered in the region (max ${G.tolerationCap}) · Swedish: +${G.swedishPerSettlementAbove3} per settlement above 3 (max ${G.swedishCap}).`],
    ['Buildings', `Found a settlement £${B.foundSettlementCost} (flat — a camp of 2+ people). Farm £${B.farmCost} — pays £${CFG.production.farmYield} at Harvest and, when staffed, feeds its whole settlement free at Winter. Wharf £${B.wharfCost} — pays £${CFG.production.wharfYield} at Harvest when staffed. Church £${B.churchCost} — when staffed, −1 pressure and converts 1 minority resident each Winter, and its settlement may send Missions. University £${B.universityCost} — needs a Church in the settlement, ${B.universityMinResidents}+ residents, Colonization era; when staffed, converts up to 2 minorities each Winter and its scholar's Missions convert 2. One Build action per round: founding and building take separate rounds.`],
    ['Europe actions', `Recruit £${A.recruitCostPerPerson}/person to Home (capacity ${CFG.start.homeCapacity}; Compact £${A.recruitCostPerPerson - CFG.compact.recruitDiscount}). Fundraise +£${A.fundraiseBase} in Era 1, decaying to ⅔ then ⅓ in later eras. Invest: buy a card from your pool of ${CFG.start.marketPoolSize} distinct cards (dealt face-up at setup; bought cards leave an empty slot and the pool never refills; tableau limit ${CFG.start.tableauSlots}), or +${P.capacityUpgradeSize} crossing capacity for £${P.capacityUpgradeCost}. Voyage: once per round, £${P.costPerPerson}/person, up to ${P.baseCrossingCapacity} people; every ${P.minorityPerFull} people you bring across (packet boat included), a minority-faith settler comes ashore with them.`],
    ['America actions', `Build (above). Trade — Endow: buy 1 Influence for £${A.endowRate} (Dutch £${A.dutchEndowRate}), once per round. Mission: from a settlement with a staffed Church (or University) convert minority residents in your own settlement there or an adjacent one (scholar: 2; in the Awakening any settlement may send). Govern: raise Control (to 1: £${CFG.govern.costToLevel['1']}, to 2: £${CFG.govern.costToLevel['2']} — doubled in a Toleration or un-covenanted region, to 3: £${CFG.govern.costToLevel['3']}). Migrate: move up to 6 people, each at most 2 territories.`],
    ['Winter', `Feeding: £${CFG.winter.feedingCostPerPerson} per person in a settlement without a staffed Farm (camps pay too); your first Winter in America (Starving Time) costs double and Farms don't feed free — the Voyage form projects this bill before you commit. Unpaid food costs people — minorities first. Pressure: a settlement at Control ≥1 gains (minority residents + Control − 1) pressure each Winter, −1 with a staffed Church; at the boil-over threshold (3, or 4 for Anglicans / Community holders) you choose: Expel (free), Suppress (£${A.boilSuppressCost}), or Stand Down (Control −1). Sheltering a drafted exile costs £${CFG.draft.kinCost} (free for a Toleration holder).`],
    ['Charters', `Company — bonus £${CFG.charters.bonusTiers.tier1Rounds1to3.company}/${CFG.charters.bonusTiers.tier2Rounds4to7.company}/${CFG.charters.bonusTiers.tier3Rounds8plus.company} by signing round (1–3 / 4–7 / 8+), first Voyage's passage free, Invest £${CFG.charters.companyInvestDiscount} less, Wharves +£${CFG.production.companyWharfBonus}, Winter dividend £${CFG.charters.companyDividendPerFull10} per full £10 held. Royal — bonus £${CFG.charters.bonusTiers.tier1Rounds1to3.royal}/${CFG.charters.bonusTiers.tier2Rounds4to7.royal}/${CFG.charters.bonusTiers.tier3Rounds8plus.royal}, one free Church, Winter Crown fine = settlements − total Control (max £${CFG.charters.royalFineCap}). Compact — ${esc(CHARTER_BLURBS.compact)}`],
    ['Covenants', `Set one when you hold settlements in 2+ territories of a region with the settlement plurality (ties count) and a Church in the region — Compact needs only a single settlement. Choose Establishment, Congregational Community, or Toleration. Never changed voluntarily; falls in Winter if you lose the plurality to a rival holding the Largest Church, a rival holds 3+ territories at Control 3, or you hold no settlement there.`],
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
    const mine = E.settlementsOf(game, p.id).length;
    return `<span class="standing-chip"><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span><b>${esc(ptag(p))}</b>` +
      ` · Influence ${p.influence}/${CFG.influence.trackTrigger} · £${p.money} · ${mine} settlement${mine === 1 ? '' : 's'}</span>`;
  }).join('');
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
// Residents as chips: the owner's own faith plain, minority faiths marked
// with the .min style so dissenters are visible at a glance.
function residentChips(residents, ownerFaith) {
  const counts = {};
  for (const r of residents) counts[r.faith] = (counts[r.faith] || 0) + 1;
  return Object.entries(counts).map(([f, n]) =>
    `<span class="faithchip${f === ownerFaith ? '' : ' min'}">${n} ${esc(faithLabel(f))}${f === ownerFaith ? '' : ' (minority)'}</span>`).join(' ');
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
    const s = game.territories[tid].settlement;
    const owner = s && s.owner !== 'neutral' ? ptag(game.players[s.owner]) : 'Frontier settlement';
    return `<div class="small">${esc(D.TERRITORIES[tid].name)} (${esc(owner)}): pressure ${wr.pressureBefore[tid] || 0} → ${wr.pressureAfter[tid]}</div>`;
  });
  if (prows.length) h += `<div style="margin-top:6px;"><b>Pressure changes</b>${prows.join('')}</div>`;
  const sections = [
    ['Boil-overs', lines.filter(l => l.includes('boiled over'))],
    ['Conversions', lines.filter(l => l.includes('converted to'))],
    ['Covenants fallen', lines.filter(l => l.includes('has fallen'))],
    ['Exiles & the draft', lines.filter(l => l.includes('sheltered') || l.includes('Revival Harvest') || l.includes('frontier settlement') || l.includes('Frontier pool'))],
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
function pressureMeter(game, s, owner, region) {
  const th = E.boilThreshold(game, owner, region);
  const pct = Math.max(0, Math.min(100, Math.round(100 * s.pressure / th)));
  return `<span class="pmeter" title="Dissent pressure — boils over at ${th}"><span class="pfill" style="width:${pct}%"></span></span> Pressure ${s.pressure}/${th}`;
}
function terrHTML(game, tid) {
  const t = game.territories[tid], dt = D.TERRITORIES[tid];
  const tags = dt.traits.map(tr => {
    const label = { landing: 'Landing', refuge: 'Refuge', harbor: 'Harbor', river: 'River', fertile: 'Fertile', timber: 'Timber' }[tr] || tr;
    return `<span class="tag ${tr}">${label}</span>`;
  }).join('');
  let body = '';
  if (t.settlement) {
    const s = t.settlement;
    if (s.owner === 'neutral') {
      body += `<div><span class="owner">Frontier settlement (neutral)</span> — ${residentChips(s.residents, null)}</div>`;
    } else {
      const owner = game.players[s.owner];
      const staff = BUILDINGS.filter(b => s.buildings.includes(b))
        .map(b => `${b}${E.staffed(game, s, b) ? ' ●' : ' ○'}`).join(' · ') || 'no buildings';
      body += `<div><span class="owner" style="color:${SEAT_COLORS[s.owner]}">${esc(ptag(owner))}</span> — ${residentChips(s.residents, owner.churchId)}</div>`;
      body += `<div class="small">Buildings: ${staff} <span class="small">(● staffed, ○ unstaffed)</span></div>`;
      body += `<div class="small">Control <span class="pips">${'●'.repeat(s.control)}${'○'.repeat(3 - s.control)}</span> · ${pressureMeter(game, s, owner, t.region)}</div>`;
    }
  } else if (t.camp) {
    const c = t.camp, owner = game.players[c.owner];
    const guests = (c.guests || []).length ? ` + ${(c.guests || []).map(f => `<span class="faithchip min">${esc(faithLabel(f))} (minority)</span>`).join(' ')}` : '';
    body += `<div><span class="owner" style="color:${SEAT_COLORS[c.owner]}">${esc(ptag(owner))}</span> camp — ${c.people} people${guests}${c.arrivedRound === game.round ? ' · <i>just landed, inactive this round</i>' : ''}</div>`;
  } else {
    body += `<div class="small">Empty</div>`;
  }
  return `<div class="terr"><span class="tname">${esc(dt.name)}</span> ${tags}${body}</div>`;
}
function cardText(c) {
  const e = c.effect;
  switch (e.kind) {
    case 'actionBonus': return `+${e.amount} on your ${e.action} action`;
    case 'discount': return `£${e.amount} off ${e.target} costs`;
    case 'harvestBonus': return `+£${e.amount} per staffed ${e.building} at Harvest`;
    case 'capacity': return `+${e.amount} crossing capacity`;
    default: return '';
  }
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
      <span>Home: ${p.home}/${CFG.start.homeCapacity} people</span><span>Crossing capacity: ${E.crossingCapacity(game, p)}</span>
      <span>${actionsSummary(p)}</span></div>
    <div class="kv"><span>Charter: ${p.charter ? `<b>${p.charter}</b>${p.royalChurchCredit ? ' (free Church still available)' : ''}` : '<i>not signed yet</i>'}</span>
      <span>Covenants: ${esc(covs)}</span></div>
    ${p.charter ? `<div class="small">${esc(CHARTER_BLURBS[p.charter])}</div>` : ''}
    <div><b>Market pool</b> (only ${esc(churchName(p.churchId))} may buy; bought cards leave an empty slot — the pool never refills):</div>
    <div class="marketrow">${p.row.map(c => `<span class="mcard"><span class="cname">${esc(c.name)}</span> — £${c.cost}<br><span class="small">${esc(cardText(c))}</span></span>`).join('')}${'<span class="mcard empty">empty slot</span>'.repeat(emptySlots)}${p.row.length + emptySlots === 0 ? '<span class="small">pool exhausted</span>' : ''}</div>
    <div style="margin-top:6px;"><b>Tableau</b> (${p.tableau.length}/${CFG.start.tableauSlots}):</div>
    <div class="cardlist">${p.tableau.length ? p.tableau.map(c => `<span class="mcard"><span class="cname">${esc(c.name)}</span><br><span class="small">${esc(cardText(c))}</span></span>`).join('') : '<span class="small">no cards yet</span>'}</div>
  </div>`;
}

// ------------------------------------------------------------------ SVG map
// Schematic map (not artwork): hand-placed territory boxes at roughly
// geographic positions, adjacency lines, owner colors, compact counts.
const MAP_POS = {
  mainecoast: [856, 52], boston: [772, 108], plymouth: [838, 150], providence: [742, 168], ctriver: [648, 150],
  albany: [566, 138], hudson: [596, 196], newamsterdam: [668, 246], longisland: [742, 238], newjersey: [622, 282],
  philadelphia: [576, 318], delawarebay: [646, 344], lancaster: [492, 306], susquehanna: [452, 254], allegheny: [352, 272],
  baltimore: [548, 382], potomac: [492, 404], jamestown: [566, 424], easternshore: [668, 408], norfolk: [618, 462],
  piedmont: [428, 528], charleston: [540, 540], capefear: [596, 492], savannah: [496, 586], cherokee: [352, 566],
};
const REGION_LABEL_POS = { newengland: [636, 34], middle: [404, 120], pennsylvania: [296, 232], chesapeake: [420, 478], south: [316, 506] };
function mapHTML(game) {
  // Territories as irregular land shapes (deterministic per territory id)
  // over a sea, adjacency as faint trails, and every person visible as a
  // token: filled = owner's people, hollow diamond = minority resident.
  const inPlay = new Set(game.regionsInPlay);
  const center = tid => [MAP_POS[tid][0] + 59, MAP_POS[tid][1] + 17];
  const hash = str => { let h = 2166136261; for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };
  const blob = tid => {
    const [cx, cy] = center(tid);
    const pts = [];
    const n = 9;
    for (let k = 0; k < n; k++) {
      const ang = (k / n) * Math.PI * 2;
      const wob = 0.82 + 0.36 * hash(tid + ':' + k);
      pts.push(`${(cx + Math.cos(ang) * 56 * wob).toFixed(1)},${(cy + Math.sin(ang) * 30 * wob).toFixed(1)}`);
    }
    return pts.join(' ');
  };
  const REGION_FILL = { newengland: '#d9e2c4', middle: '#e6dcbc', pennsylvania: '#d3dfc9', chesapeake: '#ead9b8', south: '#e2d3ae' };
  let edges = '';
  const seen = new Set();
  for (const tid of Object.keys(MAP_POS)) {
    if (!inPlay.has(D.TERRITORIES[tid].region)) continue;
    for (const adj of D.TERRITORIES[tid].adj) {
      if (!MAP_POS[adj] || !inPlay.has(D.TERRITORIES[adj].region)) continue;
      const key = [tid, adj].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const [x1, y1] = center(tid), [x2, y2] = center(adj);
      edges += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#7d6c46" stroke-width="1.4" stroke-dasharray="3 4" opacity="0.6"/>`;
    }
  }
  let land = '', labels = '';
  for (const rid of game.regionsInPlay) {
    const unlocked = E.regionUnlocked(game, rid);
    const cov = E.covenantOf(game, rid);
    const [lx, ly] = REGION_LABEL_POS[rid];
    labels += `<text x="${lx}" y="${ly}" font-size="15" font-weight="700" fill="${unlocked ? '#4a3f2a' : '#8a8172'}">${esc(D.REGION_NAMES[rid].toUpperCase())}${unlocked ? '' : ' — OPENS ROUND 5'}</text>`;
    if (cov) {
      labels += `<circle cx="${lx + 7}" cy="${ly + 11}" r="8" fill="${SEAT_COLORS[cov.holder]}"/><text x="${lx + 7}" y="${ly + 15}" font-size="10" font-weight="700" fill="#ffffff" text-anchor="middle">${cov.policy[0].toUpperCase()}</text><text x="${lx + 19}" y="${ly + 15}" font-size="11" fill="#4a3f2a">${esc(cov.policy)} — ${esc(churchName(game.players[cov.holder].churchId))}</text>`;
    }
    for (const tid of D.REGION_TERRITORIES[rid]) {
      const [cx, cy] = center(tid);
      const t = game.territories[tid], dt = D.TERRITORIES[tid];
      let fill = REGION_FILL[rid] || '#e6dcbc', stroke = '#8a7c5c', dash = '';
      if (!unlocked) fill = '#c9c2ae';
      let own = 0, mins = 0, sub = '';
      if (t.settlement) {
        const st = t.settlement;
        if (st.owner === 'neutral') { fill = '#9a917e'; own = st.residents.length; sub = 'Frontier settlement'; }
        else {
          fill = SEAT_COLORS[st.owner];
          own = st.residents.filter(r => r.faith === game.players[st.owner].churchId).length;
          mins = st.residents.length - own;
          sub = `Control ${st.control}${st.buildings.length ? ' · ' + st.buildings.join(', ') : ''}`;
        }
      } else if (t.camp) {
        fill = SEAT_COLORS[t.camp.owner]; dash = ' stroke-dasharray="5 3"';
        own = t.camp.people; mins = (t.camp.guests || []).length;
        sub = 'camp';
      }
      const occupied = !!(t.settlement || t.camp);
      const textFill = occupied && (!t.settlement || t.settlement.owner !== 'neutral') ? '#ffffff' : '#4a3f2a';
      land += `<g opacity="${unlocked ? '1' : '0.55'}">` +
        `<polygon points="${blob(tid)}" fill="${fill}" fill-opacity="${t.camp ? '0.5' : occupied ? '0.88' : '0.95'}" stroke="${stroke}" stroke-width="1.6"${dash}/>` +
        `<text x="${cx}" y="${cy - 6}" font-size="11.5" font-weight="700" fill="${textFill}" text-anchor="middle">${esc(dt.name)}</text>`;
      // settler tokens: own people filled circles, minorities hollow diamonds
      const total = own + mins;
      if (total) {
        const shown = Math.min(total, 12);
        const perRow = 6;
        let tokens = '';
        for (let k = 0; k < shown; k++) {
          const tx = cx - (Math.min(shown, perRow) - 1) * 6 + (k % perRow) * 12;
          const ty = cy + 5 + Math.floor(k / perRow) * 11;
          if (k < own) tokens += `<circle cx="${tx}" cy="${ty}" r="4" fill="${t.settlement && t.settlement.owner === 'neutral' ? '#5c5546' : '#ffffff'}" stroke="#3a3226" stroke-width="1"/>`;
          else tokens += `<rect x="${tx - 3.6}" y="${ty - 3.6}" width="7.2" height="7.2" transform="rotate(45 ${tx} ${ty})" fill="none" stroke="#ffe9a8" stroke-width="1.8"/>`;
        }
        if (total > shown) tokens += `<text x="${cx + 40}" y="${cy + 16}" font-size="9.5" font-weight="700" fill="${textFill}">+${total - shown}</text>`;
        land += tokens;
      }
      if (sub) land += `<text x="${cx}" y="${cy + 27}" font-size="9" fill="${textFill}" text-anchor="middle">${esc(sub)}</text>`;
      land += `</g>`;
    }
  }
  return `<div class="mapwrap"><svg viewBox="0 0 1000 640" role="img" aria-label="Map of the colonies">` +
    `<rect x="0" y="0" width="1000" height="640" fill="#b8cdd4"/>` +
    `<path d="M1000,0 L1000,640 L700,640 Q760,520 720,440 Q690,380 760,320 Q840,250 800,160 Q770,90 850,40 Q920,0 1000,0 Z" fill="#a8c2cc" opacity="0.7"/>` +
    `<text x="905" y="330" font-size="15" font-style="italic" fill="#4d6a76" transform="rotate(72 905 330)">ATLANTIC OCEAN</text>` +
    `${land}${edges}${labels}</svg>` +
    `<div class="small">Land shapes are territories (dashed trails = adjacency). Territory color = owner; dashed outline = a camp. ` +
    `● white tokens are the owner's people; ◇ hollow diamonds are minority residents living there. The panels below carry the full detail.</div></div>`;
}
// ------------------------------------------------------------------ decisions
function decisionHTML() {
  const req = S.req, game = req.game, p = game.players[req.playerId];
  const head = `<h2 style="margin-top:0;"><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span>${esc(ptag(p))} — `;
  if (S.gateFor === req.playerId) {
    return `<div class="panel decision">${head}pass the device</h2>
      <p>Planning is simultaneous and secret. Everyone else, look away.</p>
      <p><button class="primary" onclick="openGate()">I am ${esc(ptag(p))} — begin planning</button></p></div>`;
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
      S.phaseLabel = 'Phase 4: Winter — a settlement boils over';
      const { territory, settlement: s, canDepart } = req.args;
      const mins = E.minoritiesIn(s, p.churchId);
      const cost = CFG.actions.boilSuppressCost;
      return `<div class="panel decision">${head}a settlement boils over</h2>
        <p><b>${esc(D.TERRITORIES[territory].name)}</b> (${esc(D.REGION_NAMES[D.TERRITORIES[territory].region])}) has reached its dissent limit:
        ${s.residents.length} residents (${esc(faithCounts(s.residents))}), Control ${s.control}, pressure ${s.pressure}. You hold £${p.money}.</p>
        <p><button ${canDepart ? '' : 'disabled'} onclick="answerDecision('expel')">Expel</button> <span class="small">Free. ${canDepart ? (mins.length ? `A ${esc(faithLabel(mins[0].faith))} resident departs into the region's Exodus, where anyone may shelter them.` : 'One of your own people departs as a schismatic into the Exodus.') : 'Nobody can depart (no minority present outside the Awakening).'}</span></p>
        <p><button ${p.money >= cost ? '' : 'disabled'} onclick="answerDecision('suppress')">Suppress — £${cost}</button> <span class="small">Everyone stays; pressure clears.</span></p>
        <p><button onclick="answerDecision('standdown')">Stand down</button> <span class="small">Everyone stays; pressure clears; Control falls by 1.</span></p>
      </div>`;
    }
    case 'draft': {
      S.phaseLabel = 'Phase 4: Winter — the Exodus draft';
      const pool = req.args.pool, rid = req.args.regionId;
      const hasSettlement = E.settlementsOf(game, p.id).length > 0;
      return `<div class="panel decision">${head}the Exodus draft</h2>
        <p>${rid ? `Exiles in <b>${esc(D.REGION_NAMES[rid])}</b>` : '<b>Frontier pool</b>'} — pick one to shelter in your settlement
        (you hold £${p.money}). Kin (your own faith) count fully toward your denomination; others work and eat but do not.
        ${hasSettlement ? '' : '<b>You have no settlement to house anyone — you can only pass.</b>'}</p>
        <p>${pool.map((f, i) => {
          const cost = E.costs.draftCost(CFG, p, f);
          const kin = f === p.churchId || hasFlag(p, 'draftAllKin');
          return `<button ${hasSettlement && p.money >= cost ? '' : 'disabled'} onclick="answerDecision(${i})">${esc(faithLabel(f))}${kin ? ' (kin)' : ''} — £${cost}</button>`;
        }).join(' ')}</p>
        <p><button onclick="answerDecision(null)">Pass this pick</button></p>
      </div>`;
    }
    case 'covenant': {
      const rid = req.args.regionId;
      const mine = E.settlementsOf(game, p.id).filter(s => game.territories[Object.keys(game.territories).find(tid => game.territories[tid].settlement === s)].region === rid).length;
      return `<div class="panel decision">${head}set a covenant?</h2>
        <p>You may set the covenant of <b>${esc(D.REGION_NAMES[rid])}</b> now (you hold ${mine} settlement(s) there and meet the conditions;
        you have ${2 - Object.keys(p.covenants).length} of your 2 covenant tokens left). A covenant is never changed voluntarily — it can only fall.</p>
        ${['establishment', 'community', 'toleration'].map(pol => `<p><button onclick="answerDecision('${pol}')"><b>${pol === 'community' ? 'Congregational Community' : pol.charAt(0).toUpperCase() + pol.slice(1)}</b></button> <span class="small">${esc(POLICY_BLURBS[pol])}</span></p>`).join('')}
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
  const bdNames = { universities: 'Universities', covenantsHeld: 'Covenants held', sheltered: 'Sheltered dissenters', community: 'Community bonus', toleration: 'Toleration bonus', swedish: 'Swedish settlements', denomination: 'Largest denomination' };
  let html = `<div class="panel"><h2 style="margin-top:0;">Final standings — game ended in round ${r.endRound} (${YEARS[r.endRound]})</h2>`;
  html += `<p><b>${winners.length > 1 ? 'Shared victory: ' : 'Winner: '}${winners.map(w => esc(ptag(game.players[w.player]))).join(' and ')}</b> with ${top} points.</p>`;
  html += `<table><tr><th>Player</th><th>Charter</th><th>Track Influence</th>${Object.values(bdNames).map(n => `<th>${n}</th>`).join('')}<th>Total</th></tr>`;
  for (const x of r.results) {
    const b = r.breakdown[x.player];
    html += `<tr${x.total === top ? ' class="win"' : ''}><td><span class="dot" style="background:${SEAT_COLORS[x.player]}"></span>${esc(ptag(game.players[x.player]))}</td><td>${x.charter || '—'}</td><td>${x.trackInfluence}</td>` +
      Object.keys(bdNames).map(k => `<td>${b[k] || 0}</td>`).join('') + `<td><b>${x.total}</b></td></tr>`;
  }
  html += `</table><p class="small">Game stats: ${r.stats.voyages} voyages · ${r.stats.boils} boil-overs · ${r.stats.covenantsSet} covenants set · ${r.stats.covenantsFallen} fallen · ${r.stats.starvations} starvation losses.</p>`;
  html += `<p><button class="primary" onclick="renderSetup()">New game</button></p></div>`;
  if (S.autoplay) html += `<div id="autoplay-done" data-winner="${esc(winners.map(w => w.player).join(','))}"></div>`;
  return html;
}

// ------------------------------------------------------------------ planning
// The human composes a plan of intents; the engine resolves them IN ORDER
// during Phase 1 (Voyage commitments sail in Phase 2). A projection —
// money, Home, market pool, tableau, AND board state (camps created by
// Migrate, settlements founded, buildings added, Control raised) — is
// recomputed by replaying the plan from the round-start state whenever
// the plan changes, so the panel only offers what the player can actually
// do in sequence. The engine remains the final arbiter.
function mySpots(game, p) {
  const out = [];
  for (const t of Object.values(game.territories)) {
    if (t.settlement && t.settlement.owner === p.id) out.push({ terr: t.id, region: t.region, settlement: t.settlement });
    else if (t.camp && t.camp.owner === p.id) out.push({ terr: t.id, region: t.region, camp: t.camp });
  }
  return out;
}
function startPlan(req) {
  const game = req.game, p = game.players[req.playerId];
  S.plan = { playerId: p.id, intents: [], form: null, formFrom: null, migFrom: null, migrateMoves: [] };
  recomputeProjection();
}
function recomputeProjection() {
  const pl = S.plan, game = S.game, p = game.players[pl.playerId];
  pl.projMoney = p.money;
  pl.projHome = p.home;
  pl.projRow = p.row.slice();
  pl.projDeck = p.deck.slice();
  pl.projTableau = p.tableau.slice();
  pl.projRoyalCredit = p.royalChurchCredit;
  pl.projEndowed = 0;
  pl.projCapacityBonus = 0;
  pl.projSpots = mySpots(game, p).map(s => s.settlement
    ? { terr: s.terr, region: s.region, kind: 'settlement', residents: s.settlement.residents.map(r => r.faith), buildings: s.settlement.buildings.slice(), control: s.settlement.control, arrivedRound: -1 }
    : { terr: s.terr, region: s.region, kind: 'camp', people: s.camp.people, guests: (s.camp.guests || []).slice(), arrivedRound: s.camp.arrivedRound });
  const prefix = [];
  for (const intent of pl.intents) { applyToProjection(intent, p, prefix); prefix.push(intent); }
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
function projRecruitPer(p) {
  let c = CFG.actions.recruitCostPerPerson + (hasFlag(p, 'recruitCostly') ? CFG.actions.dutchRecruitExtra : 0);
  if (p.charter === 'compact') c -= CFG.compact.recruitDiscount || 0;
  return Math.max(1, c - projDiscount('recruit'));
}
function projBuildCost(p, building) {
  let c = { farm: CFG.buildings.farmCost, wharf: CFG.buildings.wharfCost, church: CFG.buildings.churchCost, university: CFG.buildings.universityCost }[building];
  if (building === 'church' && hasFlag(p, 'cheapChurch')) c -= CFG.buildings.anglicanChurchDiscount;
  if (building === 'university' && hasFlag(p, 'universityDiscount')) c -= CFG.buildings.catholicUniversityDiscount || 0;
  if (building === 'church' && S.plan.projRoyalCredit) return 0;
  return Math.max(0, c - projDiscount('build'));
}
function projGovernCost(p, regionId, target) {
  let c = CFG.govern.costToLevel[target];
  if (target === 2) {
    const cov = E.covenantOf(S.game, regionId);
    if (!cov || cov.policy === 'toleration') c *= CFG.govern.noCovenantOrTolerationLevel2Multiplier;
  }
  return Math.max(0, c - projDiscount('govern'));
}
function projCrossingCapacity(p) {
  return CFG.passage.baseCrossingCapacity + p.capacityBonus + S.plan.projCapacityBonus +
    S.plan.projTableau.reduce((n, c) => n + (c.effect.kind === 'capacity' ? c.effect.amount : 0), 0);
}
function endowBase(p) { return hasFlag(p, 'endowBetter') ? CFG.actions.dutchEndowRate : CFG.actions.endowRate; } // flat, once per round
function nextEndowPrice(p) { return endowBase(p); }
function fundraiseYield(p, priorUses) {
  let y = Math.round(CFG.actions.fundraiseBase * CFG.actions.fundraiseEraFactors[E.eraOf(S.game.round)]);
  if (hasFlag(p, 'fundraiseLess')) y -= CFG.actions.separatistFundraisePenalty;
  y += projActionBonus('fundraise');
  return Math.max(0, y);
}
function spotTotal(spot) { return spot.kind === 'settlement' ? spot.residents.length : spot.people + spot.guests.length; }
function takeFromSpot(spot, count, p) {
  const moved = [];
  if (spot.kind === 'settlement') {
    for (let i = 0; i < count && spot.residents.length; i++) moved.push(spot.residents.pop());
  } else {
    let n = count;
    while (n > 0 && spot.people > 0) { spot.people--; moved.push(p.churchId); n--; }
    while (n > 0 && spot.guests.length) { moved.push(spot.guests.pop()); n--; }
  }
  return moved;
}
function giveToSpot(spot, faiths, p) {
  if (spot.kind === 'settlement') spot.residents.push(...faiths);
  else for (const f of faiths) { if (f === p.churchId) spot.people++; else spot.guests.push(f); }
}
function applyToProjection(intent, p, prefix) {
  const pl = S.plan;
  const prior = a => prefix.filter(i => i.action === a).length;
  switch (intent.action) {
    case 'recruit': {
      const per = projRecruitPer(p), room = CFG.start.homeCapacity - pl.projHome;
      const add = Math.min(intent.count, room);
      pl.projMoney -= add * per;
      pl.projHome += Math.min(add + (hasFlag(p, 'recruitBonus') ? 1 : 0), room);
      break;
    }
    case 'fundraise': pl.projMoney += fundraiseYield(p, prior('fundraise')); break;
    case 'invest': {
      if (intent.mode === 'capacity') { pl.projMoney -= CFG.passage.capacityUpgradeCost; pl.projCapacityBonus += CFG.passage.capacityUpgradeSize; break; }
      const card = pl.projRow[intent.rowIndex];
      if (!card) break;
      let c = card.cost - projDiscount('invest') - (hasFlag(p, 'investDiscount') ? 2 : 0) - (p.charter === 'company' ? CFG.charters.companyInvestDiscount || 0 : 0);
      pl.projMoney -= Math.max(0, c);
      pl.projRow.splice(intent.rowIndex, 1);
      pl.projTableau.push(card);
      // No refill: the market pool only shrinks.
      break;
    }
    case 'build': {
      if (intent.kind === 'found') {
        pl.projMoney -= Math.max(0, CFG.buildings.foundSettlementCost - projDiscount('build'));
        const spot = pl.projSpots.find(s => s.terr === intent.territory && s.kind === 'camp');
        if (spot) {
          const residents = [];
          for (let i = 0; i < spot.people; i++) residents.push(p.churchId);
          residents.push(...spot.guests);
          Object.assign(spot, { kind: 'settlement', residents, buildings: [], control: 0 });
          delete spot.people; delete spot.guests;
        }
      } else {
        pl.projMoney -= projBuildCost(p, intent.building);
        if (intent.building === 'church' && pl.projRoyalCredit) pl.projRoyalCredit = false;
        const spot = pl.projSpots.find(s => s.terr === intent.territory && s.kind === 'settlement');
        if (spot && !spot.buildings.includes(intent.building)) spot.buildings.push(intent.building);
      }
      break;
    }
    case 'trade': { // Endow only
      pl.projMoney -= intent.amount;
      pl.projEndowed += 1;
      break;
    }
    case 'govern': {
      const spot = pl.projSpots.find(s => s.terr === intent.territory && s.kind === 'settlement');
      if (spot) {
        pl.projMoney -= projGovernCost(p, spot.region, spot.control + 1);
        spot.control += 1;
      }
      break;
    }
    case 'migrate': {
      for (const mv of intent.moves) {
        const src = pl.projSpots.find(s => s.terr === mv.from);
        if (!src) continue;
        const moved = takeFromSpot(src, mv.count, p);
        if (!moved.length) continue;
        let dst = pl.projSpots.find(s => s.terr === mv.to);
        if (!dst) {
          dst = { terr: mv.to, region: D.TERRITORIES[mv.to].region, kind: 'camp', people: 0, guests: [], arrivedRound: -1 };
          pl.projSpots.push(dst);
        }
        giveToSpot(dst, moved, p);
      }
      break;
    }
    case 'voyage': {
      pl.projHome -= intent.people;
      if (p.charter) pl.projMoney -= E.costs.passageTotal(CFG, p, intent.people);
      break;
    }
    default: break; // mission: no money or board movement in the projection
  }
}
function addIntent(intent) {
  S.plan.intents.push(intent);
  S.plan.form = null;
  recomputeProjection();
  renderAll();
}
function removeIntent(i) {
  S.plan.intents.splice(i, 1);
  recomputeProjection();
  renderAll();
}
function moveIntent(i, d) {
  const pl = S.plan, j = i + d;
  if (j < 0 || j >= pl.intents.length) return;
  const t = pl.intents[i]; pl.intents[i] = pl.intents[j]; pl.intents[j] = t;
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
    case 'invest': return it.mode === 'capacity' ? 'Invest: +2 crossing capacity' : `Invest: buy a tableau card`;
    case 'build': return it.kind === 'found' ? `Found settlement at ${T(it.territory)}` : `Build ${it.building} at ${T(it.territory)}`;
    case 'trade': return `Trade: Endow for 1 Influence`;
    case 'mission': return `Mission from ${T(it.from)} → convert minorities at ${T(it.target)}`;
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
  const allot = allotmentOf(p);
  const euUsed = continentUsed('europe'), amUsed = continentUsed('america');
  let html = `<div class="panel decision"><h2 style="margin-top:0;"><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span>${esc(ptag(p))} — plan your actions</h2>`;
  html += `<p class="small">Phase 1 is simultaneous: everyone plans from the same board. ` +
    (allot.america
      ? `You have <b>1 Europe action</b> and <b>2 America actions</b> this round (you have landed). `
      : `You have <b>2 Europe actions</b> this round — America actions unlock the round after you land. `) +
    `Each action at most once per round. <b>Your actions resolve in the order listed</b> — reorder with ↑/↓, remove with ✕ — ` +
    `so Migrate then Build founds in a territory reached this same round. ` +
    `Projected after this plan: <b>£${pl.projMoney}</b>, <b>${pl.projHome}</b> people at Home.</p>`;
  html += `<div class="planlist"><b>Your plan</b> <span class="small">(Europe ${euUsed}/${allot.europe} · America ${amUsed}/${allot.america}):</span>`;
  if (!pl.intents.length) html += ` <span class="small">nothing yet</span>`;
  html += `<ol style="margin:4px 0;">${pl.intents.map((it, i) => `<li>${esc(describeIntent(it))} <span class="planbtns"><button onclick="moveIntent(${i},-1)" ${i === 0 ? 'disabled' : ''} title="Move earlier">↑</button><button onclick="moveIntent(${i},1)" ${i === pl.intents.length - 1 ? 'disabled' : ''} title="Move later">↓</button><button onclick="removeIntent(${i})" title="Remove">✕</button></span></li>`).join('')}</ol>`;
  if (pl.intents.length) html += `<button onclick="undoLast()">Undo last action</button> `;
  html += `<button class="primary" onclick="submitPlan()">Done planning — submit</button></div>`;
  const group = (title, acts, used, slots) => {
    let h = `<div class="actiongroup"><div class="actiongroup-title">${title} <span class="small">(${used}/${slots} used)</span></div><div class="actiongrid">`;
    h += acts.map(([a, label]) => `<button ${used >= slots || useCount(a) >= 1 ? 'disabled' : ''} onclick="setForm('${a}')">${label}${useCount(a) >= 1 ? ' ✓' : ''}</button>`).join('');
    return h + `</div></div>`;
  };
  html += group('🌍 Europe actions', [['recruit', 'Recruit'], ['fundraise', 'Fundraise'], ['invest', 'Invest'], ['voyage', 'Voyage']], euUsed, allot.europe);
  if (allot.america) {
    html += group('🗽 America actions', [['build', 'Build'], ['trade', 'Trade (Endow)'], ['mission', 'Mission'], ['govern', 'Govern'], ['migrate', 'Migrate']], amUsed, allot.america);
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
function projStaffed(spot, building) {
  const fake = { buildings: spot.buildings, residents: spot.residents.map(f => ({ faith: f })) };
  return E.staffed(S.game, fake, building);
}
function formHTML(form, game, p) {
  const pl = S.plan, T = id => D.TERRITORIES[id].name;
  const settlements = pl.projSpots.filter(s => s.kind === 'settlement');
  const camps = pl.projSpots.filter(s => s.kind === 'camp');
  switch (form) {
    case 'recruit': {
      const per = projRecruitPer(p);
      const room = CFG.start.homeCapacity - pl.projHome;
      const max = Math.min(room, Math.floor(pl.projMoney / per));
      if (max < 1) return `<div class="subform">Recruit: no room at Home or not enough money (£${per}/person).</div>`;
      return `<div class="subform"><div class="row">Recruit people to your Home at <b>£${per}</b> each${hasFlag(p, 'recruitBonus') ? ' (+1 free — Puritans)' : ''}:
        <input type="number" id="f_n" min="1" max="${max}" value="${Math.min(2, max)}"> <button onclick="addRecruit()">Add Recruit</button></div></div>`;
    }
    case 'fundraise':
      return `<div class="subform"><div class="row">Fundraise yields <b>£${fundraiseYield(p)}</b> right now (era-decayed; once per round).
        <button onclick="addIntent({action:'fundraise'})">Add Fundraise</button></div></div>`;
    case 'invest': {
      let h = `<div class="subform"><div><b>Your market pool</b> — ${CFG.start.marketPoolSize} distinct cards dealt face-up at setup; buying leaves an empty slot and the pool never refills:</div>`;
      pl.projRow.forEach((c, i) => {
        const cost = Math.max(0, c.cost - projDiscount('invest') - (hasFlag(p, 'investDiscount') ? 2 : 0) - (p.charter === 'company' ? CFG.charters.companyInvestDiscount || 0 : 0));
        h += `<div class="row"><button ${pl.projMoney >= cost && pl.projTableau.length < CFG.start.tableauSlots ? '' : 'disabled'} onclick="addIntent({action:'invest', rowIndex:${i}})">Buy: ${esc(c.name)} — £${cost}</button> <span class="small">${esc(cardText(c))}</span></div>`;
      });
      if (!pl.projRow.length) h += `<div class="small">Your pool is exhausted — only the capacity option remains.</div>`;
      h += `<div class="row"><button ${pl.projMoney >= CFG.passage.capacityUpgradeCost ? '' : 'disabled'} onclick="addIntent({action:'invest', mode:'capacity'})">Expand crossing capacity +${CFG.passage.capacityUpgradeSize} — £${CFG.passage.capacityUpgradeCost}</button></div></div>`;
      return h;
    }
    case 'build': {
      let h = `<div class="subform">`;
      let any = false;
      for (const c of camps) {
        if (spotTotal(c) < 2 || c.arrivedRound === game.round) continue;
        const base = Math.max(0, CFG.buildings.foundSettlementCost - projDiscount('build'));
        any = true;
        h += `<div class="row"><button ${pl.projMoney >= base ? '' : 'disabled'} onclick="addIntent({action:'build', kind:'found', territory:'${c.terr}'})">Found settlement at ${esc(T(c.terr))} — £${base}</button></div>`;
      }
      for (const s of settlements) {
        for (const b of BUILDINGS) {
          if (s.buildings.includes(b)) continue;
          if (b === 'university' && (E.eraOf(game.round) < 2 || !s.buildings.includes('church') || s.residents.length < CFG.buildings.universityMinResidents)) continue;
          const cost = projBuildCost(p, b);
          any = true;
          h += `<div class="row"><button ${pl.projMoney >= cost ? '' : 'disabled'} onclick="addIntent({action:'build', kind:'building', territory:'${s.terr}', building:'${b}'})">Build ${b} at ${esc(T(s.terr))} — £${cost}${b === 'church' && pl.projRoyalCredit ? ' (Royal free Church)' : ''}</button></div>`;
        }
      }
      if (!any) h += `<div class="small">Nothing you can build right now (founding needs a camp of 2+ people that did not land this round — a camp your Migrate creates this plan counts; a University needs a Church, ${CFG.buildings.universityMinResidents}+ residents, and the Colonization era).</div>`;
      return h + `</div>`;
    }
    case 'trade': {
      const price = nextEndowPrice(p);
      if (pl.projMoney < price) return `<div class="subform">Trade — Endow: 1 Influence costs £${price}; you cannot afford it in this plan.</div>`;
      return `<div class="subform"><div class="row">Trade — Endow for <b>1 Influence at £${price}</b> (once per round).
        <button onclick="addEndow()">Add Endow</button></div></div>`;
    }
    case 'mission': {
      const era3 = E.eraOf(game.round) === 3;
      const senders = settlements.filter(s => projStaffed(s, 'church') || projStaffed(s, 'university') || era3);
      if (!senders.length) return `<div class="subform">Mission: you need a settlement with a staffed Church or University${era3 ? ' (in the Awakening, any settlement may send)' : ''}.</div>`;
      const from = pl.formFrom && senders.some(s => s.terr === pl.formFrom) ? pl.formFrom : senders[0].terr;
      const fromSpot = senders.find(s => s.terr === from);
      let h = `<div class="subform"><div class="row">Send from:
        <select onchange="S.plan.formFrom=this.value; renderAll()">${senders.map(s => `<option value="${s.terr}" ${s.terr === from ? 'selected' : ''}>${esc(T(s.terr))}${projStaffed(s, 'university') ? ' (University — scholar converts 2)' : ''}</option>`).join('')}</select></div>`;
      const targets = new Map();
      for (const tid of [from, ...D.TERRITORIES[from].adj]) {
        const spot = pl.projSpots.find(s => s.terr === tid && s.kind === 'settlement');
        if (spot) {
          const mins = spot.residents.filter(f => f !== p.churchId).length;
          if (mins) targets.set(tid, { target: tid, label: `Convert minorities at ${T(tid)} (${mins} present)` });
        }
      }
      if (!targets.size) h += `<div class="small">No reachable targets from there (missions are local: your own settlement or an adjacent territory).</div>`;
      for (const t of targets.values()) {
        h += `<div class="row"><button onclick="addIntent({action:'mission', from:'${from}', target:'${t.target}'})">${esc(t.label)}</button></div>`;
      }
      return h + `</div>`;
    }
    case 'govern': {
      let h = `<div class="subform">`, any = false;
      for (const s of settlements) {
        const target = s.control + 1;
        if (target <= E.controlCeiling(game, p, s.region)) {
          const cost = projGovernCost(p, s.region, target);
          any = true;
          h += `<div class="row"><button ${pl.projMoney >= cost ? '' : 'disabled'} onclick="addIntent({action:'govern', mode:'raise', territory:'${s.terr}'})">Raise Control at ${esc(T(s.terr))} to ${target} — £${cost}</button></div>`;
        }
      }
      if (!any) h += `<div class="small">No Govern options (Control is capped by the region's covenant).</div>`;
      return h + `</div>`;
    }
    case 'migrate': {
      const sources = [];
      for (const s of settlements) if (s.residents.length) sources.push({ terr: s.terr, label: `${T(s.terr)} (settlement, ${s.residents.length} residents)`, avail: s.residents.length });
      for (const c of camps) {
        const total = spotTotal(c);
        if (total && c.arrivedRound !== game.round) sources.push({ terr: c.terr, label: `${T(c.terr)} (camp, ${total} people)`, avail: total });
      }
      if (!sources.length) return `<div class="subform">Migrate: nobody in America can move right now.</div>`;
      const from = pl.migFrom && sources.some(s => s.terr === pl.migFrom) ? pl.migFrom : sources[0].terr;
      const srcAvail = sources.find(s => s.terr === from).avail;
      const dests = Object.keys(D.TERRITORIES).filter(tid => tid !== from && E.distance(game, from, tid) <= 2 && E.regionUnlocked(game, D.TERRITORIES[tid].region) &&
        (pl.projSpots.some(s => s.terr === tid) ||
         (!game.territories[tid].settlement && !game.territories[tid].camp)));
      const moved = pl.migrateMoves.reduce((n, mv) => n + mv.count, 0);
      let h = `<div class="subform"><div class="row">Move people (each at most 2 territories; up to 6 per Migrate action). From:
        <select onchange="S.plan.migFrom=this.value; renderAll()">${sources.map(s => `<option value="${s.terr}" ${s.terr === from ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></div>
        <div class="row">To: <select id="f_mto">${dests.map(tid => `<option value="${tid}">${esc(T(tid))}</option>`).join('')}</select>
        Count: <input type="number" id="f_mcount" min="1" max="${Math.min(srcAvail, 6 - moved)}" value="1">
        <button ${dests.length && moved < 6 ? '' : 'disabled'} onclick="addMove('${from}')">Add move</button></div>`;
      if (pl.migrateMoves.length) {
        h += `<div class="small">Moves: ${pl.migrateMoves.map(mv => `${mv.count} from ${esc(T(mv.from))} to ${esc(T(mv.to))}`).join('; ')} (${moved}/6)</div>
          <div class="row"><button onclick="addIntent({action:'migrate', moves: S.plan.migrateMoves.slice()}); S.plan.migrateMoves=[];">Add Migrate action</button>
          <button onclick="S.plan.migrateMoves=[]; renderAll()">Clear moves</button></div>`;
      }
      return h + `</div>`;
    }
    case 'voyage': {
      if (useCount('voyage') >= 1) return `<div class="subform">Voyage: already in this plan (once per round).</div>`;
      const maxPeople = Math.min(pl.projHome, projCrossingCapacity(p));
      if (maxPeople < 1) return `<div class="subform">Voyage: nobody at Home to send.</div>`;
      const opts = [];
      for (const rid of game.regionsInPlay) {
        if (!E.regionUnlocked(game, rid)) continue;
        for (const tid of D.REGION_TERRITORIES[rid]) {
          const t = game.territories[tid];
          if (!t.settlement && !t.camp && D.TERRITORIES[tid].traits.includes('landing')) opts.push({ tid, label: `Land at ${T(tid)} (${D.REGION_NAMES[rid]})` });
        }
      }
      for (const s of settlements) opts.push({ tid: s.terr, label: `Reinforce your settlement at ${T(s.terr)}` });
      for (const c of camps) opts.push({ tid: c.terr, label: `Reinforce your camp at ${T(c.terr)}` });
      if (!opts.length) return `<div class="subform">Voyage: no legal landing place.</div>`;
      const est = p.charter ? `Passage for a full load is £${E.costs.passageTotal(CFG, p, maxPeople)} at your current charter.` :
        'You have not signed a charter yet — you will choose one when the ship sails, and passage depends on it (a Company\'s first crossing is free; Royal pays the largest bonus; Compact pays standard passage but sets covenants with a single settlement).';
      return `<div class="subform"><div class="row">Destination: <select id="f_vtarget">${opts.map(o => `<option value="${o.tid}">${esc(o.label)}</option>`).join('')}</select>
        People: <input type="number" id="f_vpeople" min="1" max="${maxPeople}" value="${maxPeople}" oninput="updateVoyageBill()">
        <button onclick="setVoyage()">Add Voyage</button></div>
        <div class="small">The ship sails in Phase 2 (player order) and lands the same round; the settlers are inactive until next round. ${esc(est)}</div>
        <div class="voyagebill" id="voyagebill">${voyageBillHTML(p, maxPeople)}</div></div>`;
    }
    default: return '';
  }
}
// Projected Winter feeding bill if a Voyage of n people lands this round:
// everyone in America eats, camps included; a staffed Farm feeds its own
// settlement free — except in your first Winter (Starving Time), when the
// rate doubles and Farms don't help. Mixed-ships minorities eat too.
function voyageBillHTML(p, n) {
  const pl = S.plan;
  const perFull = CFG.passage.minorityPerFull;
  const minorities = perFull > 0 ? Math.floor(((p.arrivalRemainder || 0) + n) / perFull) : 0;
  const firstLanding = !p.hasLanded;
  let mouths = n + minorities, fedFree = 0;
  for (const spot of pl.projSpots) {
    const total = spotTotal(spot);
    mouths += total;
    if (!firstLanding && spot.kind === 'settlement' && spot.buildings.includes('farm') && spot.residents.length >= 1) fedFree += total;
  }
  // Packet boat adds one more mouth at Harvest once landed (not on the
  // landing round itself — it starts the following Harvest).
  const rate = CFG.winter.feedingCostPerPerson * (firstLanding ? CFG.winter.starvingTimeMultiplier : 1);
  const bill = Math.max(0, mouths - fedFree) * rate;
  const moneyAfter = pl.projMoney - (p.charter ? E.costs.passageTotal(CFG, p, n) : 0);
  const warn = bill > moneyAfter
    ? ` <b class="pressure">That is more than the £${moneyAfter} you would hold — unpaid food costs people, minorities first.</b>` : '';
  return `❄ <b>Projected Winter feeding bill: £${bill}</b> — ${mouths} mouths in America` +
    (minorities ? ` (including ${minorities} minority settler${minorities > 1 ? 's' : ''} coming ashore with the crossing)` : '') +
    (fedFree ? `, ${fedFree} fed free by staffed Farms` : '') +
    ` at £${rate}/person${firstLanding ? ' — <b>Starving Time</b>: your first Winter costs double and Farms do not feed free' : ''}.` +
    ` You would hold about £${moneyAfter} after passage (before Harvest income).${warn}`;
}
function updateVoyageBill() {
  const inp = el('f_vpeople'), box = el('voyagebill');
  if (!inp || !box || !S.plan) return;
  const p = S.game.players[S.plan.playerId];
  const n = Math.max(1, parseInt(inp.value, 10) || 1);
  box.innerHTML = voyageBillHTML(p, n);
}

function addRecruit() {
  const n = Math.max(1, parseInt(el('f_n').value, 10) || 1);
  addIntent({ action: 'recruit', count: n });
}
function addEndow() {
  const p = S.game.players[S.plan.playerId];
  addIntent({ action: 'trade', mode: 'endow', amount: nextEndowPrice(p) });
}
function addMove(from) {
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
    const botPool = ['builder', 'control', 'missionary', 'toleration', 'economist', 'rusher'];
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
