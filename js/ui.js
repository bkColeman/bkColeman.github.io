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
// Risk-style board on the real eastern seaboard: territory polygons are
// hand-defined in lon/lat (shared borders identical by construction) and
// clipped to Natural Earth land (ne_50m_land minus ne_50m_lakes, public
// domain), so the coastline, bays, Delmarva, Long Island, Cape Cod and the
// Great Lakes are the real shapes. Adjacency audited against the engine:
// every land adjacency shares a border, no non-adjacent pair does, and the
// six water adjacencies are dashed sea lanes. Display only — no rules here.
// The view crops south at lower player counts so out-of-play regions are
// not drawn at all.
const MAP_PATH = {"albany":"M543.1,253.8L539.2,222.7L563.7,199.1L592.2,206.5L603.9,233.3L600.5,260.0L559.8,272.5L543.1,253.8Z","allegheny":"M389.7,335.9L397.1,370.1L404.4,430.5L365.2,444.8L350.5,482.1L377.5,519.4L419.1,544.3L384.8,566.1L350.5,594.1L311.3,609.6L259.8,584.7L223.0,525.6L237.7,457.2L257.4,388.8L289.2,314.1L348.0,287.4L402.0,301.7L389.7,335.9Z","baltimore":"M474.5,452.9L473.5,453.9L469.8,455.4L469.5,452.8L468.3,451.7L467.8,457.1L466.8,458.9L464.2,453.9L463.4,454.9L463.5,456.3L462.8,458.8L460.5,460.1L460.6,463.3L459.8,465.0L452.4,462.2L452.3,463.2L456.4,469.1L459.4,471.2L459.8,474.4L457.2,477.1L453.6,474.8L453.0,474.9L456.2,482.4L454.9,485.3L454.8,492.2L454.1,495.0L455.3,504.0L450.0,502.6L442.2,482.1L440.2,460.3L453.4,444.8L474.5,452.9ZM473.6,458.7L471.3,473.7L469.8,475.0L468.8,467.1L472.9,459.4L473.6,458.7ZM468.5,482.6L464.2,484.7L464.2,481.9L465.1,478.4L468.4,478.4L469.6,478.9L468.5,482.6ZM466.1,490.3L464.6,494.1L465.7,490.3Z","boston":"M701.0,255.0L715.7,239.5L736.3,227.1L737.6,229.5L733.9,241.0L736.2,247.5L738.4,250.7L740.3,251.0L742.4,250.4L743.9,250.6L744.9,252.0L744.5,253.6L742.1,254.0L737.7,256.9L733.8,258.0L728.9,265.5L723.2,271.8L725.7,273.7L734.4,275.9L735.9,276.7L734.3,293.6L716.7,290.5L706.9,278.7L698.5,267.5L701.0,255.0Z","capefear":"M416.7,640.7L414.2,712.3L448.7,723.9L442.2,728.4L438.2,727.5L427.9,718.2L432.6,726.3L436.3,729.7L443.9,731.5L458.0,728.5L462.6,731.8L458.8,737.6L455.1,741.7L450.1,742.1L445.7,743.2L444.5,746.0L428.9,746.6L424.8,746.0L419.0,751.7L416.9,752.5L413.8,751.4L412.5,746.8L411.2,744.6L411.1,753.2L411.7,755.5L412.8,757.3L406.0,761.9L397.2,769.4L394.6,772.3L389.2,780.7L387.8,786.9L385.9,786.9L386.0,785.5L384.6,779.5L384.1,786.9L355.4,786.9L365.2,755.8L379.9,718.5L389.7,681.2L399.5,631.4L419.1,544.3L416.7,640.7ZM486.5,718.3L482.2,720.4L481.2,720.2L487.1,717.0L486.5,718.3ZM452.5,749.4L447.9,747.4L447.4,746.5L449.9,746.8L453.6,749.3L452.5,749.4ZM455.7,750.0L454.5,750.7L459.0,743.0L467.8,733.1L470.2,731.6L462.9,740.0L455.7,750.0Z","charleston":"M419.1,544.3L399.5,631.4L389.7,681.2L379.9,718.5L365.2,755.8L355.4,786.9L346.9,803.0L341.1,807.2L337.2,811.3L326.6,827.0L323.8,837.0L321.6,832.8L322.2,827.0L319.5,832.6L322.1,840.7L319.8,843.8L312.7,849.6L304.6,852.2L303.2,857.9L297.3,863.1L293.9,865.5L287.6,864.0L289.5,869.1L287.2,872.9L283.2,875.9L278.3,877.8L275.5,877.6L273.1,878.6L271.2,881.0L266.5,883.3L261.7,882.0L256.3,881.2L253.2,882.6L258.3,884.9L261.1,888.2L252.9,891.2L252.6,889.8L251.1,890.7L250.9,891.9L249.0,892.6L245.0,886.6L245.2,891.8L245.9,893.7L240.2,895.8L264.7,790.0L289.2,746.5L318.6,696.7L348.0,640.7L382.4,591.0L419.1,544.3Z","cherokee":"M277.0,643.8L247.5,681.2L227.9,724.7L193.6,768.3L171.9,801.4L170.2,799.5L167.6,794.6L166.1,792.9L164.6,793.9L159.5,789.5L157.4,788.9L158.0,792.7L159.2,793.9L158.2,797.3L132.4,777.6L120.1,718.5L149.5,668.7L191.2,631.4L240.2,606.5L311.3,609.6L277.0,643.8ZM169.1,805.6L158.8,797.7L162.2,796.4L170.5,803.4L169.1,805.6Z","ctriver":"M584.3,353.3L597.1,349.6L608.8,299.8L611.8,275.0L618.6,253.8L644.6,247.6L674.0,247.6L682.4,266.2L672.5,282.4L662.7,303.6L666.7,326.6L661.2,335.9L658.3,335.2L653.0,337.4L634.9,338.0L631.1,336.8L626.3,341.1L618.5,343.6L600.2,352.6L584.3,353.3Z","delawarebay":"M501.6,438.0L500.6,439.1L500.9,442.3L501.6,444.6L501.3,449.3L503.9,453.9L509.2,461.5L510.2,473.2L514.2,481.1L520.3,490.2L525.1,492.8L525.3,496.2L523.1,501.9L520.2,504.4L523.1,504.0L520.6,525.6L518.4,526.1L515.1,533.2L511.7,537.9L499.0,533.7L494.1,513.2L491.2,488.3L489.2,463.4L492.6,434.2L501.6,438.0ZM507.4,440.4L523.5,432.3L525.5,444.8L524.7,466.0L522.7,466.1L518.1,461.3L512.1,457.9L503.7,448.5L503.7,441.6L504.6,439.3L507.4,440.4Z","easternshore":"M491.2,488.3L494.1,513.2L499.0,533.7L511.7,537.9L500.8,562.7L484.8,568.5L485.9,564.9L490.6,556.4L494.2,552.3L497.1,544.1L493.4,542.8L487.7,543.0L488.8,539.2L490.4,535.8L487.5,532.5L485.7,532.0L483.9,530.7L486.0,527.9L487.1,524.9L486.4,521.4L487.3,518.7L485.8,519.1L482.0,523.1L481.1,520.6L480.1,521.1L479.4,522.9L477.9,523.8L474.2,521.2L477.0,503.8L480.3,503.8L479.6,502.3L477.6,502.6L477.2,502.2L482.8,463.4L489.2,463.4L491.2,488.3ZM518.2,538.9L513.1,548.1L510.9,549.2L517.1,538.8L518.2,538.9ZM480.8,588.2L480.5,587.0L481.9,577.7L480.8,588.2Z","hudson":"M569.6,355.8L551.5,343.4L540.2,323.5L533.3,289.3L559.8,272.5L600.5,260.0L618.6,253.8L611.8,275.0L608.8,299.8L597.1,349.6L584.3,353.3L584.7,351.1L584.2,344.0L582.1,341.0L579.9,339.0L582.5,346.1L582.8,353.6L569.6,355.8Z","jamestown":"M438.7,556.8L446.0,553.5L450.0,556.4L453.5,561.8L456.7,564.3L465.4,567.9L462.4,570.4L467.2,572.6L467.9,576.6L467.5,581.2L460.7,579.4L460.5,582.8L461.1,584.7L459.0,585.9L453.2,583.2L443.2,572.0L443.3,573.6L444.2,575.5L448.7,581.1L436.3,575.4L419.1,544.3L438.7,556.8ZM464.7,545.2L467.4,547.8L467.6,550.6L466.0,554.0L465.4,558.5L463.5,561.4L459.0,561.7L456.3,561.0L448.4,552.5L464.7,545.2Z","lancaster":"M492.6,434.2L482.8,435.4L463.2,434.2L443.6,419.9L438.7,395.0L453.4,370.1L477.9,357.7L502.5,363.9L517.2,382.6L497.5,395.0L487.7,413.7L492.6,434.2Z","longisland":"M596.5,355.2L594.5,356.7L592.4,358.9L592.2,355.8L596.5,355.2ZM660.4,347.6L651.5,355.4L648.0,359.5L651.1,359.9L653.9,358.7L656.4,356.3L662.4,353.1L669.1,351.4L670.6,352.8L656.6,362.0L649.2,365.4L643.3,367.6L639.1,368.4L618.4,375.9L616.2,376.3L614.4,375.5L597.2,379.4L594.1,378.2L592.8,363.1L593.4,362.7L595.5,364.7L595.9,362.0L597.6,360.4L599.3,359.6L603.6,359.6L609.2,358.1L613.8,359.3L618.3,358.9L622.0,357.3L625.8,356.7L635.8,356.3L645.8,355.1L649.8,352.9L656.8,347.8L660.4,347.6Z","mainecoast":"M736.3,227.1L715.7,239.5L701.0,255.0L708.3,230.2L720.6,196.0L737.7,143.1L784.3,98.3L843.1,82.1L904.4,93.3L917.6,106.3L916.0,109.2L916.3,112.9L920.9,114.0L922.0,115.1L922.2,116.5L915.0,123.2L911.4,125.8L903.7,124.6L899.1,127.1L894.3,127.8L892.2,132.1L889.6,133.0L885.9,132.7L882.8,131.5L880.4,132.1L877.1,139.7L874.4,139.1L873.3,141.8L869.8,144.1L868.0,140.7L866.8,137.4L865.1,136.7L862.8,135.9L858.9,136.4L857.0,138.5L854.2,140.3L852.1,138.8L850.5,136.4L847.0,144.3L847.3,149.1L846.4,151.9L844.5,151.1L842.5,148.6L837.1,146.7L832.7,146.8L833.6,144.2L837.7,140.4L836.5,139.7L834.5,140.2L833.6,139.7L835.0,136.2L835.2,132.5L833.3,133.8L831.0,137.8L825.4,141.0L825.7,146.3L820.4,157.2L820.2,161.9L816.8,165.6L812.4,168.8L806.6,167.9L802.2,170.7L800.0,173.9L798.0,174.3L797.0,170.3L796.2,169.0L794.6,175.0L792.9,175.4L791.5,168.3L789.3,170.8L787.8,177.2L786.2,176.6L785.7,174.2L784.5,173.5L784.2,176.2L784.7,180.1L783.9,182.1L780.8,179.2L778.2,180.6L775.8,181.2L776.2,177.0L771.5,178.2L765.7,182.5L761.3,188.4L764.6,191.2L756.9,200.3L749.0,208.5L743.8,220.1L736.3,227.1ZM838.2,155.5L838.1,153.5L839.4,152.0L840.4,152.9L841.4,154.7L838.2,155.5ZM854.8,151.3L852.4,149.6L852.5,145.3L855.5,141.2L857.9,139.6L860.9,140.7L863.2,145.3L863.4,147.3L860.5,148.5L857.4,148.0L857.4,150.6L854.8,151.3Z","newamsterdam":"M582.8,353.6L582.0,359.9L577.2,369.7L575.1,372.0L569.3,376.5L567.3,379.0L565.5,383.9L566.6,388.4L571.4,389.2L567.6,390.7L564.7,393.1L554.9,379.5L557.8,359.6L569.6,355.8L582.8,353.6ZM584.3,353.3L592.2,355.8L592.4,358.9L585.7,365.1L582.8,366.0L581.0,368.5L579.1,370.0L583.0,360.0L584.3,353.3ZM594.1,378.2L591.3,379.8L583.4,381.3L588.2,378.1L588.3,376.9L587.1,376.0L584.5,376.3L581.9,379.5L577.7,380.6L576.9,377.1L580.2,371.7L584.4,367.5L590.3,364.9L592.8,363.1L594.1,378.2ZM575.1,376.4L575.1,378.5L574.5,380.3L571.6,383.1L569.2,384.3L566.9,384.5L569.2,378.6L573.5,375.8L575.1,376.4Z","newjersey":"M557.8,359.6L554.9,379.5L576.0,409.3L576.7,415.3L576.0,421.6L574.5,430.0L574.3,427.4L575.3,417.2L573.7,418.3L572.7,420.6L569.8,433.8L565.9,440.8L562.2,445.7L558.5,444.9L559.3,448.7L558.3,450.7L557.4,454.9L555.2,457.7L553.1,457.4L550.1,459.3L548.9,460.8L548.8,463.6L546.8,466.1L539.5,478.9L533.2,482.7L531.7,482.1L533.3,476.1L534.5,469.9L530.6,467.3L527.0,465.9L524.7,466.0L525.5,444.8L523.5,432.3L527.0,413.7L531.9,395.0L539.2,370.1L543.1,351.5L551.5,343.4L557.8,359.6ZM571.9,436.6L566.2,446.1L566.0,444.2L573.2,432.6L571.9,436.6Z","norfolk":"M436.3,575.4L448.7,581.1L450.4,583.3L456.0,588.0L460.7,590.2L464.4,594.1L465.6,596.5L466.5,600.1L463.8,602.6L460.7,603.9L457.7,601.5L450.9,594.5L449.5,589.6L445.9,589.9L431.0,583.6L419.1,582.9L421.8,585.0L431.3,586.5L435.0,589.4L442.9,592.0L447.5,592.6L449.3,600.5L455.7,605.8L456.5,609.8L460.8,610.3L468.4,606.4L473.3,607.7L480.4,608.8L482.0,612.0L483.3,618.0L485.8,624.7L492.3,651.4L494.7,656.7L494.8,661.3L489.7,648.8L485.6,630.4L484.4,626.3L483.0,624.6L482.1,625.9L481.7,628.3L482.4,630.1L480.7,636.1L481.4,638.9L484.1,641.8L486.9,648.9L489.2,658.6L486.1,654.7L482.8,652.6L477.7,651.0L473.1,648.2L473.5,652.2L473.0,656.5L467.1,653.8L469.2,658.4L464.6,657.0L461.6,657.3L459.6,661.4L456.9,663.9L453.0,664.7L447.1,660.9L445.2,656.4L444.4,651.4L444.1,657.3L445.2,663.5L444.8,668.2L450.4,669.1L455.7,668.3L462.8,668.5L467.5,667.7L470.3,666.2L477.0,667.5L477.4,673.2L476.3,684.9L478.2,684.8L480.3,682.9L481.4,672.1L487.6,668.1L489.6,668.4L491.6,671.8L492.9,680.2L491.5,687.6L482.1,696.2L475.3,704.2L471.9,705.8L466.9,704.9L461.3,702.9L458.5,702.5L456.4,703.1L455.1,700.7L454.3,696.2L452.1,694.7L450.4,694.9L449.3,699.6L444.0,701.0L436.9,699.0L429.4,695.0L432.6,699.3L451.2,707.3L453.3,708.8L455.2,711.0L452.6,714.4L450.6,718.3L450.3,721.3L449.6,723.3L448.7,723.9L414.2,712.3L416.7,640.7L419.1,544.3L436.3,575.4ZM459.0,585.9L458.1,586.4L454.0,584.2L453.2,583.2L459.0,585.9ZM495.1,670.7L494.3,669.0L495.0,669.5L495.1,670.7Z","philadelphia":"M492.6,434.2L487.7,413.7L497.5,395.0L517.2,382.6L531.9,395.0L527.0,413.7L523.5,432.3L507.4,440.4L504.6,439.3L506.3,434.7L508.7,429.9L512.1,427.4L521.9,424.8L524.3,421.0L525.8,417.8L520.9,423.3L513.7,425.2L509.8,427.3L506.6,430.4L504.8,434.4L501.6,438.0L492.6,434.2Z","piedmont":"M382.4,591.0L348.0,640.7L318.6,696.7L289.2,746.5L264.7,790.0L237.7,762.0L227.9,724.7L247.5,681.2L277.0,643.8L311.3,609.6L350.5,594.1L384.8,566.1L419.1,544.3L382.4,591.0Z","plymouth":"M709.8,306.1L716.7,290.5L734.3,293.6L743.6,290.4L742.9,291.0L742.3,293.2L747.6,296.2L749.3,304.6L753.6,307.5L760.0,309.2L767.9,306.7L774.4,303.2L774.2,300.3L770.1,293.6L769.1,290.6L772.1,291.1L777.6,307.2L777.7,310.2L774.5,312.1L754.7,315.6L750.9,318.3L742.3,321.3L741.8,319.8L742.4,316.8L741.8,310.4L740.1,310.1L726.8,320.5L721.6,321.1L717.2,324.1L716.3,322.5L715.5,314.7L718.2,308.2L716.7,308.3L712.2,312.2L710.3,309.8L708.8,306.6L709.8,306.1ZM666.7,326.6L688.7,318.5L707.0,307.7L707.7,310.9L704.6,315.2L703.7,326.4L699.9,331.0L687.8,334.0L679.9,333.4L672.8,334.3L663.5,336.4L661.2,335.9L666.7,326.6ZM765.1,289.8L764.4,289.7L765.1,289.8ZM707.6,324.4L706.2,325.5L705.7,322.5L706.7,319.1L707.6,319.0L708.1,320.8L707.6,324.4ZM710.4,319.7L712.5,314.9L714.1,313.9L713.7,324.0L711.2,325.7L708.5,325.4L709.9,323.1L710.4,319.7Z","potomac":"M463.2,434.2L482.8,435.4L453.4,444.8L440.2,460.3L442.2,482.1L454.7,515.6L452.3,514.1L448.7,507.7L447.2,503.1L447.6,507.8L448.9,512.9L456.5,520.6L462.4,534.8L458.1,530.4L451.3,527.0L442.7,524.8L437.8,516.9L437.9,520.2L436.8,523.0L433.8,519.6L431.9,516.7L431.3,513.5L427.6,513.7L423.7,516.5L420.0,515.8L419.5,510.4L420.5,507.5L424.8,500.8L428.7,497.3L430.5,492.8L429.9,485.9L429.1,492.9L426.9,496.4L423.3,499.1L418.6,503.9L417.5,508.3L416.0,516.5L418.0,519.3L420.0,520.0L426.0,518.2L429.1,519.0L436.0,528.9L448.8,532.9L453.5,535.3L457.3,540.5L463.0,543.5L464.7,545.2L448.4,552.5L439.8,543.6L434.3,535.3L427.9,530.8L425.9,530.9L435.0,539.1L438.8,544.9L446.0,553.5L438.7,556.8L419.1,544.3L377.5,519.4L350.5,482.1L365.2,444.8L404.4,430.5L443.6,419.9L463.2,434.2Z","providence":"M706.9,278.7L716.7,290.5L709.8,306.1L708.8,306.6L707.9,305.7L706.4,305.1L707.0,307.7L688.7,318.5L666.7,326.6L662.7,303.6L672.5,282.4L682.4,266.2L690.2,260.0L698.5,267.5L706.9,278.7Z","savannah":"M193.6,768.3L227.9,724.7L237.7,762.0L264.7,790.0L240.2,895.8L237.7,898.9L232.7,921.1L231.2,921.0L229.7,922.0L230.6,924.3L231.7,925.6L230.9,929.2L230.5,929.8L227.3,930.4L225.6,932.8L226.1,935.2L227.2,936.5L227.0,938.7L218.1,917.5L193.6,892.7L178.9,849.1L170.2,810.4L176.1,811.0L177.1,809.1L174.2,804.1L171.9,801.4L193.6,768.3ZM169.1,805.6L170.5,803.4L171.2,804.0L172.8,807.1L169.7,808.4L169.1,805.6Z","susquehanna":"M531.9,354.6L517.2,382.6L502.5,363.9L477.9,357.7L453.4,370.1L438.7,395.0L397.1,370.1L389.7,335.9L402.0,301.7L436.3,287.4L485.3,281.2L533.3,289.3L540.2,323.5L531.9,354.6Z"};
const MAP_LABEL = {"albany":[582.4,239.5,["Albany"]],"allegheny":[303.9,419.9,["Allegheny","Frontier"]],"baltimore":[490.2,464.1,["Baltimore"]],"boston":[763.7,246.3,["Boston"]],"capefear":[437.3,755.2,["Cape Fear"]],"charleston":[342.2,802.5,["Charleston"]],"cherokee":[167.6,714.1,["Upcountry"]],"ctriver":[633.3,260.0,["Connecticut","River"]],"delawarebay":[546.1,476.5,["Delaware","Bay"]],"easternshore":[459.8,513.8,["Eastern","Shore"]],"hudson":[574.5,304.8,["Hudson"]],"jamestown":[424.5,553.6,["Jamestown"]],"lancaster":[461.8,389.4,["Lancaster"]],"longisland":[661.8,345.9,["Long Island"]],"mainecoast":[813.7,129.4,["Maine Coast"]],"newamsterdam":[631.4,410.6,["New","Amsterdam"]],"newjersey":[544.1,416.8,["New Jersey"]],"norfolk":[437.3,613.4,["Norfolk"]],"philadelphia":[549.0,383.2,["Philadelphia"]],"piedmont":[275.5,670.6,["Piedmont"]],"plymouth":[790.2,327.2,["Plymouth"]],"potomac":[402.0,490.2,["Potomac"]],"providence":[709.8,317.3,["Providence"]],"savannah":[260.8,916.9,["Savannah"]],"susquehanna":[471.6,304.8,["Susquehanna"]]};
const MAP_TOKEN = {"albany":[582.4,256.3,5],"allegheny":[303.9,438.6,5],"baltimore":[451.0,472.8,4],"boston":[724.5,273.7,5],"capefear":[393.1,741.5,5],"charleston":[281.9,849.1,6],"cherokee":[167.6,732.8,5],"ctriver":[643.1,295.5,5],"delawarebay":[502.5,474.0,4],"easternshore":[486.3,538.1,3],"hudson":[578.4,328.5,5],"jamestown":[447.1,577.3,6],"lancaster":[468.1,409.3,6],"longisland":[627.5,367.0,8],"mainecoast":[813.7,149.3,6],"newamsterdam":[580.9,370.1,5],"newjersey":[551.5,440.4,5],"norfolk":[451.0,634.5,6],"philadelphia":[510.8,415.5,5],"piedmont":[275.5,689.3,5],"plymouth":[736.3,306.1,6],"potomac":[402.0,508.9,5],"providence":[698.5,303.6,4],"savannah":[216.7,897.0,6],"susquehanna":[471.6,330.9,6]};
const MAP_REGION_LABEL = {"newengland":[742.6,48.5],"middle":[718.1,446.6],"pennsylvania":[149.5,351.5],"chesapeake":[546.6,584.7],"south":[80.9,805.6]};
const MAP_SEA_LANES = [{"d":"M744.1,275.0L777.0,317.3L757.4,368.3L693.6,399.4L627.5,398.1L587.3,386.9","regions":["newengland","middle"]},{"d":"M704.9,324.7L680.4,345.9","regions":["newengland","middle"]},{"d":"M584.3,389.4L592.2,434.2L577.5,474.0L543.1,491.4L526.5,484.0","regions":["middle","pennsylvania"]},{"d":"M535.3,482.7L526.5,482.7","regions":["middle","pennsylvania"]},{"d":"M461.8,480.2L479.4,481.5L485.3,485.2","regions":["chesapeake","chesapeake"]},{"d":"M479.4,602.2L475.5,583.5L478.4,602.2","regions":["chesapeake","chesapeake"]}];
const MAP_BACKDROP = "M694.9,0.1L688.4,1.6L682.4,0.8L675.1,5.8L666.4,8.8L663.9,13.4L643.1,25.7L628.4,30.5L626.4,36.1L620.3,39.4L613.6,49.8L604.1,59.8L592.6,61.5L583.5,70.7L576.6,74.5L563.0,72.7L578.5,78.8L579.7,84.3L573.6,85.6L560.9,92.9L543.7,105.5L550.7,103.2L565.2,94.0L576.0,90.7L590.0,81.2L600.1,79.3L602.0,77.2L604.6,66.4L615.0,52.0L619.6,42.9L627.9,37.1L640.5,32.2L652.1,21.6L664.7,16.0L667.3,11.7L671.1,9.3L681.3,4.2L700.4,0.0L1000.0,0.0L1000.0,80.1L992.9,84.8L976.3,91.9L972.8,91.9L965.2,86.1L969.3,79.8L961.6,84.9L965.3,89.8L963.5,91.6L949.0,99.8L945.5,96.8L935.9,100.6L927.8,101.6L925.6,96.7L917.4,96.8L915.4,95.2L917.6,106.4L916.0,109.2L916.3,112.9L920.9,114.0L922.2,116.5L912.2,125.9L903.7,124.6L894.3,127.8L892.2,132.1L889.6,133.0L880.4,132.1L877.1,139.7L874.4,139.1L873.3,141.8L869.8,144.1L866.8,137.4L865.1,136.7L858.9,136.4L854.2,140.3L850.5,136.4L847.0,144.3L846.4,151.9L842.5,148.6L832.7,146.8L837.7,140.4L833.6,139.7L835.2,132.5L831.0,137.8L825.4,141.0L825.7,146.3L820.4,157.2L820.2,161.9L812.4,168.8L806.6,167.9L798.0,174.3L796.2,169.0L794.6,175.0L792.9,175.4L791.5,168.3L789.3,170.8L787.8,177.2L784.5,173.5L783.9,182.1L780.8,179.2L775.8,181.2L776.2,177.0L771.5,178.2L765.7,182.5L761.3,188.4L764.6,191.2L749.0,208.5L743.0,221.8L738.6,225.8L733.9,241.0L738.4,250.7L743.9,250.6L744.5,253.6L733.8,258.0L723.2,271.8L738.3,278.1L744.2,289.9L742.3,293.2L747.6,296.2L749.3,304.6L753.6,307.5L760.0,309.2L774.4,303.2L769.1,290.5L766.1,288.5L764.9,290.2L762.7,286.7L769.2,287.5L775.6,294.8L777.4,304.3L777.0,312.5L754.7,315.6L742.3,321.3L741.8,310.4L740.1,310.1L726.8,320.5L721.6,321.1L717.2,324.1L715.5,314.7L718.2,308.2L712.2,312.2L706.4,305.1L707.7,310.9L704.6,315.2L703.7,326.4L699.9,331.0L687.8,334.0L679.9,333.4L663.5,336.4L658.3,335.2L653.0,337.4L631.1,336.8L626.3,341.1L598.9,353.2L579.1,370.0L583.0,360.0L584.7,351.1L584.2,344.0L579.9,339.0L582.5,346.1L582.0,359.9L577.2,369.7L569.3,376.5L565.5,383.9L566.6,388.4L576.0,390.0L578.5,388.7L579.8,391.9L580.5,396.4L574.5,430.0L575.3,417.2L572.7,420.6L569.8,433.8L565.9,440.8L562.2,445.7L558.5,444.9L559.3,448.7L557.4,454.9L548.9,460.8L548.8,463.6L539.5,478.9L531.7,482.1L534.5,469.9L527.0,465.9L522.7,466.1L512.1,457.9L503.7,448.5L503.7,441.6L508.7,429.9L512.1,427.4L521.9,424.8L525.8,417.8L520.9,423.3L509.8,427.3L500.6,439.1L501.3,449.3L509.2,461.5L510.2,473.2L520.3,490.2L525.1,492.8L525.3,496.2L523.1,501.9L520.2,504.4L525.8,505.2L527.7,509.9L527.5,514.7L525.8,518.4L525.8,515.7L523.7,515.9L521.6,525.3L518.4,526.1L512.1,537.2L500.2,564.1L500.6,568.7L495.2,571.3L489.6,577.0L483.6,594.0L480.5,587.0L481.6,578.6L485.9,564.9L494.2,552.3L497.1,544.1L487.7,543.0L490.4,535.8L483.9,530.7L487.1,524.9L487.3,518.7L482.0,523.1L481.1,520.6L477.9,523.8L470.0,518.7L467.4,514.1L465.9,510.4L467.4,503.9L470.7,502.7L480.3,503.8L479.6,502.3L477.6,502.6L470.0,494.0L466.7,493.1L463.7,497.1L465.7,490.3L472.1,488.2L471.0,484.2L468.6,482.5L464.2,484.7L465.1,478.4L471.3,479.6L473.8,473.9L473.9,471.3L469.8,475.0L468.8,467.1L472.9,459.4L476.7,456.0L486.5,455.6L480.2,453.4L486.6,447.2L481.8,447.6L482.4,442.6L477.3,444.1L475.6,452.1L469.8,455.4L468.3,451.7L466.8,458.9L464.2,453.9L462.8,458.8L460.5,460.1L459.8,465.0L452.4,462.2L456.4,469.1L459.4,471.2L459.8,474.4L457.2,477.1L453.0,474.9L456.2,482.4L454.1,495.0L455.8,508.1L461.1,518.2L458.9,518.7L452.3,514.1L447.2,503.1L447.6,507.8L448.9,512.9L460.4,524.5L464.1,532.4L463.7,535.8L458.1,530.4L442.7,524.8L437.8,516.9L436.8,523.0L431.9,516.7L431.3,513.5L427.6,513.7L423.7,516.5L420.0,515.8L420.5,507.5L428.7,497.3L430.5,492.8L429.9,485.9L429.1,492.9L418.6,503.9L416.0,516.5L420.0,520.0L426.0,518.2L429.1,519.0L436.0,528.9L453.5,535.3L457.3,540.5L467.4,547.8L465.4,558.5L463.5,561.4L456.3,561.0L439.8,543.6L434.3,535.3L425.9,530.9L435.0,539.1L453.5,561.8L465.4,567.9L462.4,570.4L467.2,572.6L467.5,581.2L460.7,579.4L461.1,584.7L458.1,586.4L454.0,584.2L443.2,572.0L444.2,575.5L450.4,583.3L464.4,594.1L466.5,600.1L460.7,603.9L450.9,594.5L449.5,589.6L445.9,589.9L431.0,583.6L419.1,582.9L421.8,585.0L431.3,586.5L435.0,589.4L447.5,592.6L449.3,600.5L455.7,605.8L456.5,609.8L460.8,610.3L468.4,606.4L480.4,608.8L492.3,651.4L503.2,676.9L493.7,659.2L483.0,624.6L480.7,636.1L486.9,648.9L489.2,658.6L486.1,654.7L473.1,648.2L473.0,656.5L467.1,653.8L469.2,658.4L461.6,657.3L456.9,663.9L453.0,664.7L447.1,660.9L444.4,651.4L444.8,668.2L462.8,668.5L470.3,666.2L477.0,667.5L476.3,684.9L480.3,682.9L481.4,672.1L487.6,668.1L489.6,668.4L492.2,675.4L492.9,680.2L491.5,687.6L475.3,704.2L471.9,705.8L456.4,703.1L454.3,696.2L452.1,694.7L450.4,694.9L449.3,699.6L444.0,701.0L429.4,695.0L432.6,699.3L451.2,707.3L455.2,711.0L450.6,718.3L449.6,723.3L442.2,728.4L438.2,727.5L427.9,718.2L432.6,726.3L436.3,729.7L443.9,731.5L458.0,728.5L462.6,731.8L458.8,737.6L455.1,741.7L445.7,743.2L444.5,746.0L424.8,746.0L416.9,752.5L413.8,751.4L411.2,744.6L411.1,753.2L412.8,757.3L394.6,772.3L389.2,780.7L385.9,793.8L384.6,779.5L383.8,790.4L381.7,795.5L362.5,795.2L354.0,797.9L341.1,807.2L326.6,827.0L323.8,837.0L321.6,832.8L322.2,827.0L319.5,832.6L322.1,840.7L319.8,843.8L312.7,849.6L304.6,852.2L303.2,857.9L293.9,865.5L287.6,864.0L289.5,869.1L287.2,872.9L283.2,875.9L273.1,878.6L266.5,883.3L256.3,881.2L253.2,882.6L258.3,884.9L261.1,888.1L260.5,892.6L255.9,896.6L254.5,896.2L252.6,889.8L249.5,893.5L245.0,886.6L245.2,891.8L250.3,901.0L247.2,905.6L242.7,907.4L239.0,917.9L229.7,922.0L232.1,927.6L225.6,932.8L227.0,938.7L222.6,943.1L226.7,943.6L220.8,953.6L216.6,954.7L221.2,960.2L217.4,966.0L213.6,964.2L209.8,984.4L210.6,993.4L212.9,999.0L218.6,1029.5L9.2,1029.5L6.7,1027.1L9.6,1021.0L2.9,1023.7L2.2,1028.5L0.0,1027.8L0.0,105.7L9.0,93.8L11.5,92.9L7.5,115.9L8.7,117.9L10.1,117.2L13.0,107.3L15.0,106.1L12.3,119.9L15.5,115.7L20.1,103.7L20.8,88.5L28.3,83.6L42.7,80.1L36.5,76.7L34.4,71.3L34.9,68.1L41.4,59.5L40.1,58.0L41.6,57.5L50.4,56.3L66.6,63.7L76.4,65.7L84.7,74.1L92.2,75.5L113.8,84.7L117.8,88.7L117.8,92.0L121.0,95.5L123.6,102.8L116.4,102.1L115.1,106.2L121.2,113.9L122.6,119.1L121.1,144.6L114.6,151.5L112.1,151.1L107.2,164.3L94.2,170.3L92.1,175.7L91.3,184.3L95.7,188.9L104.5,191.5L109.2,186.8L114.3,184.7L120.0,175.5L118.5,172.7L137.5,164.2L143.2,165.0L151.2,171.8L153.8,177.0L163.7,225.1L165.8,229.1L177.4,224.9L196.8,209.8L200.4,200.7L199.4,164.2L200.6,159.8L205.4,152.2L207.6,145.6L215.6,139.3L221.7,127.9L221.7,118.8L217.7,111.3L217.9,107.1L213.2,104.8L206.4,95.4L200.7,91.8L201.1,90.1L221.3,90.7L220.0,96.0L222.6,104.0L228.5,107.7L228.7,110.9L231.7,111.1L236.6,107.6L235.0,113.5L228.9,120.1L237.1,117.6L240.4,119.4L239.7,129.5L245.6,124.4L251.5,122.7L255.3,128.2L261.8,132.0L280.2,137.5L283.9,132.4L284.4,127.4L283.3,123.8L279.0,119.7L279.0,117.8L287.8,114.3L288.0,117.4L292.8,120.2L300.1,120.1L298.6,118.7L299.2,113.5L295.5,117.0L292.7,109.7L289.1,108.5L287.0,104.7L280.1,98.9L284.0,96.2L281.9,93.1L279.0,93.2L278.4,91.9L281.9,87.0L281.5,82.5L275.7,81.1L275.6,84.4L267.2,80.9L264.0,67.2L262.5,69.4L259.3,69.1L249.3,52.3L244.2,46.6L230.5,47.2L227.4,46.4L226.8,42.5L223.7,45.2L213.3,43.9L206.0,45.6L204.6,44.9L206.0,42.8L203.9,41.1L208.7,38.9L205.1,36.1L197.8,39.9L197.6,37.0L176.7,35.2L169.1,31.5L155.0,32.8L151.0,30.7L136.0,32.3L114.7,28.8L83.7,21.1L84.0,12.0L80.1,8.5L67.0,11.1L63.7,13.5L60.4,9.7L60.4,7.7L66.1,0.0L694.9,0.1ZM158.1,812.3L170.0,810.4L176.1,811.0L177.1,809.1L166.1,792.9L164.6,793.9L157.4,788.9L159.2,793.9L157.9,798.4L162.2,796.4L171.2,804.0L172.8,807.1L158.1,812.3ZM152.4,290.1L145.4,292.5L140.4,292.0L132.0,288.0L131.5,284.9L133.5,275.2L136.6,273.0L143.8,271.5L157.4,272.8L165.3,269.6L165.1,261.4L156.2,259.7L154.7,257.7L155.3,251.3L152.6,249.0L147.7,251.0L146.8,252.6L147.9,254.3L143.6,260.1L142.1,267.9L132.1,274.6L128.7,283.3L128.6,289.3L124.7,293.3L123.9,296.4L119.5,299.8L114.9,308.4L139.1,320.9L145.6,318.5L152.0,322.2L135.9,326.3L139.2,327.2L154.8,325.5L162.7,329.8L180.3,323.9L199.8,322.8L224.1,306.7L267.9,289.8L298.8,273.7L323.1,257.8L339.3,242.7L337.0,230.3L338.5,226.6L330.1,223.6L331.4,228.8L337.1,234.9L330.5,238.7L314.4,237.6L279.4,242.5L273.5,244.2L264.9,250.3L262.2,254.2L281.3,257.9L279.7,258.4L261.1,256.7L233.4,251.2L215.5,253.2L199.5,264.6L195.6,269.5L192.8,276.3L191.8,276.4L192.4,272.8L189.3,275.6L178.4,278.5L166.1,286.0L163.6,288.8L161.2,296.6L156.7,290.8L152.4,290.1ZM425.8,257.0L424.1,257.0L422.0,265.9L426.1,260.0L428.6,252.3L427.6,252.0L425.8,257.0ZM437.3,266.5L437.2,249.9L432.8,237.8L435.8,263.8L437.3,266.5ZM447.8,250.8L444.4,233.7L442.5,244.0L447.7,254.9L454.5,261.9L447.8,250.8ZM418.1,236.7L413.7,246.7L414.0,249.5L418.5,241.7L419.4,237.9L418.1,236.7ZM454.5,240.4L456.9,244.5L454.1,235.0L454.5,240.4ZM459.4,235.7L467.1,243.4L459.5,232.6L459.4,235.7ZM487.2,214.7L477.4,213.8L475.7,214.4L482.4,219.2L493.5,217.4L487.2,214.7ZM465.4,165.3L463.1,161.4L488.6,143.2L491.4,139.4L490.9,137.8L488.7,137.5L483.3,142.4L460.4,151.6L446.7,154.4L431.8,163.3L428.3,162.3L436.5,156.3L430.9,158.4L429.7,158.2L430.4,155.7L428.5,155.2L419.1,156.2L404.5,160.3L402.7,162.1L415.1,158.4L416.0,159.1L415.1,161.5L416.9,161.9L418.1,159.3L425.7,157.2L427.3,158.7L425.6,163.0L426.3,165.1L438.1,161.7L429.2,171.0L437.7,170.1L437.3,171.5L428.7,175.2L421.2,175.7L422.1,171.2L418.3,172.8L415.9,171.3L418.7,170.2L406.7,170.3L403.5,167.5L404.5,166.4L398.0,165.2L395.8,167.4L330.4,178.2L318.5,187.3L309.8,190.6L305.4,194.2L295.4,211.4L297.7,214.4L316.8,217.9L348.6,207.7L373.8,205.6L390.3,208.0L405.4,213.5L418.1,211.8L433.2,213.8L437.0,210.6L445.0,208.9L457.2,198.6L470.5,194.4L469.7,183.0L466.4,176.1L469.0,174.5L468.8,176.0L470.7,175.8L476.9,168.1L471.0,167.7L472.8,165.1L471.9,163.0L465.4,165.3ZM605.5,166.0L609.4,183.1L607.6,164.6L614.2,143.3L616.3,140.3L614.6,134.3L617.0,131.5L619.0,110.8L618.0,108.5L622.0,105.2L623.1,102.9L622.4,100.9L617.5,104.4L613.5,111.2L611.6,104.0L608.7,109.7L605.7,128.3L610.1,150.5L605.7,156.0L605.5,166.0ZM304.7,142.8L307.0,146.0L308.9,153.8L311.4,148.7L323.5,144.0L325.4,140.0L323.0,134.7L316.6,128.4L315.1,124.5L311.5,136.2L304.7,142.8ZM278.5,26.3L271.9,28.0L267.4,25.8L262.4,26.0L269.9,29.5L283.6,29.1L285.0,33.5L295.5,30.3L305.3,33.2L309.5,32.1L312.0,28.9L309.1,24.2L301.3,21.3L281.7,22.0L278.2,23.4L277.3,24.8L278.5,26.3ZM703.8,191.1L711.9,197.1L715.0,194.8L709.3,186.6L705.9,185.1L703.8,191.1ZM890.9,68.3L899.5,68.0L898.0,63.3L895.5,65.8L892.1,66.1L883.0,58.5L879.3,59.7L883.4,64.1L890.9,68.3ZM969.3,40.5L966.8,46.5L961.3,51.0L963.2,52.5L971.1,47.1L974.5,37.8L969.3,40.5ZM1000.0,195.1L996.0,197.9L991.9,195.7L987.2,196.9L983.4,195.3L976.1,180.7L971.6,179.5L968.7,184.0L964.4,179.5L961.1,159.0L965.7,145.1L977.1,132.6L973.4,132.2L963.4,140.8L966.1,136.5L974.7,129.7L986.2,127.5L994.1,122.4L995.0,120.7L983.9,124.6L987.4,120.7L1000.0,113.0L1000.0,195.1ZM62.5,0.0L61.8,0.2L62.5,0.0ZM0.0,0.0L38.7,0.0L36.8,11.0L46.5,14.3L54.1,13.0L62.3,16.4L70.7,12.1L77.0,20.8L78.3,28.2L76.1,30.9L85.5,33.7L86.2,38.1L92.3,42.3L93.1,44.7L89.3,45.9L62.7,43.9L57.3,40.3L52.7,46.2L53.3,51.6L51.1,52.1L34.3,40.7L20.3,36.8L15.7,36.9L9.1,42.3L0.0,44.7L0.0,0.0ZM211.5,983.0L214.8,978.4L212.6,993.6L211.6,988.2L211.5,983.0ZM453.6,749.3L447.9,747.4L447.4,746.5L453.6,749.3ZM470.2,731.6L454.5,750.7L459.0,743.0L470.2,731.6ZM482.2,720.4L481.2,720.2L491.1,716.0L482.2,720.4ZM496.2,714.6L503.1,710.5L505.8,692.2L504.7,680.0L507.0,692.7L504.4,710.4L502.7,712.9L496.2,714.6ZM494.3,669.0L497.6,671.2L497.5,675.8L494.3,669.0ZM519.4,536.7L513.1,548.1L510.9,549.2L524.6,522.7L519.4,536.7ZM573.2,432.6L566.2,446.1L566.0,444.2L573.2,432.6ZM575.1,376.4L574.5,380.3L566.9,384.5L569.2,378.6L575.1,376.4ZM655.5,362.3L617.9,376.1L583.4,381.3L588.3,376.9L584.5,376.3L581.9,379.5L577.7,380.6L576.9,377.1L584.4,367.5L593.4,362.7L595.5,364.7L595.9,362.0L599.3,359.6L609.2,358.1L618.3,358.9L625.8,356.7L645.8,355.1L663.0,345.1L648.0,359.5L651.1,359.9L667.5,351.7L671.5,353.6L681.2,350.8L655.5,362.3ZM771.4,334.1L772.5,329.9L775.6,338.1L771.8,339.1L763.1,336.8L771.4,334.1ZM748.8,328.8L749.5,331.2L736.0,334.2L733.9,332.2L737.2,331.3L741.5,326.7L744.3,326.1L748.8,328.8ZM708.1,320.8L706.2,325.5L706.7,319.1L708.1,320.8ZM711.8,316.0L714.1,313.9L713.7,324.0L708.5,325.4L711.8,316.0ZM838.7,152.5L842.0,155.8L838.2,156.6L838.7,152.5ZM954.7,152.0L958.3,144.4L960.3,143.6L954.7,152.0ZM863.4,147.3L857.4,148.0L857.1,152.4L852.4,149.6L852.5,145.3L857.9,139.6L860.9,140.7L863.4,147.3ZM926.6,128.8L929.2,120.4L931.3,117.9L934.0,118.7L933.2,125.5L926.6,128.8ZM595.9,77.8L589.4,76.7L580.4,78.3L585.6,73.7L593.8,70.8L601.8,62.1L604.1,61.9L600.4,75.3L595.9,77.8ZM585.4,70.1L591.9,64.0L599.4,62.6L593.4,69.3L585.4,70.1ZM332.4,228.7L333.9,226.2L337.4,226.9L335.3,230.9L332.4,228.7ZM155.5,306.6L152.7,308.8L154.2,303.1L155.5,306.6ZM441.8,159.8L441.2,158.3L448.9,155.6L446.7,159.4L441.8,159.8ZM467.5,168.6L467.7,166.6L469.1,166.2L467.5,168.6ZM456.7,156.9L459.3,153.8L469.3,152.2L464.2,155.0L459.7,160.4L456.6,160.0L456.7,156.9ZM476.4,149.6L473.0,150.5L476.7,148.9L476.4,149.6ZM14.3,66.9L9.2,67.9L12.8,57.5L15.1,58.5L14.3,66.9ZM121.0,51.0L118.3,51.7L113.7,49.3L115.8,45.8L120.3,44.0L124.1,46.9L121.0,51.0ZM97.0,43.2L103.8,40.0L103.7,36.9L107.4,37.5L113.1,44.1L108.4,47.2L96.9,46.3L94.4,44.1L94.6,42.5L97.0,43.2ZM83.5,25.7L85.2,24.3L93.6,25.9L97.0,27.8L98.3,30.2L97.6,33.2L94.3,34.3L92.8,37.5L89.3,36.7L83.5,25.7ZM82.4,25.8L81.6,28.6L79.2,26.2L79.0,23.4L82.4,25.8ZM77.7,10.2L81.3,10.5L80.2,18.0L81.7,22.4L79.0,21.1L74.8,13.2L77.7,10.2ZM69.9,58.1L66.6,60.1L60.6,55.7L67.8,55.1L69.9,58.1ZM173.7,64.7L150.2,56.2L140.4,55.3L129.4,51.3L126.4,49.6L126.7,47.7L128.6,45.5L132.5,47.6L138.9,47.0L144.8,44.1L146.0,45.0L145.9,49.2L148.8,52.4L153.9,52.3L160.2,55.6L160.8,52.9L157.8,50.0L160.4,47.4L163.6,47.7L170.0,44.7L173.1,47.5L174.7,46.9L177.7,51.6L179.3,51.7L183.6,46.3L189.3,44.8L192.2,50.2L194.1,50.7L194.2,56.7L195.9,59.5L201.1,50.2L202.7,51.5L201.7,55.9L206.2,56.5L198.3,69.0L192.1,72.4L187.4,70.3L192.9,67.8L198.1,62.4L195.0,62.7L183.6,70.8L173.7,64.7ZM200.4,73.0L196.7,76.8L194.2,75.6L199.3,72.7L200.4,73.0ZM275.8,118.4L272.7,114.2L276.6,115.2L275.8,118.4Z";
const MAP_COAST = "M690.0,1.2L685.5,1.2M681.7,1.2L675.1,5.8L666.4,8.8L663.9,13.4L643.1,25.7L628.4,30.5L626.4,36.1L620.3,39.4L613.6,49.8L604.1,59.8L592.6,61.5L583.5,70.7L576.6,74.5L563.0,72.7L578.5,78.8L579.7,84.3L573.6,85.6L560.9,92.9L543.7,105.5L550.7,103.2L565.2,94.0L576.0,90.7L590.0,81.2L600.1,79.3L602.0,77.2L604.6,66.4L615.0,52.0L619.6,42.9L627.9,37.1L640.5,32.2L652.1,21.6L664.7,16.0L667.3,11.7L671.1,9.3L681.3,4.2L697.0,1.2M999.0,195.2L996.0,197.9L991.9,195.7L987.2,196.9L983.4,195.3L976.1,180.7L971.6,179.5L968.7,184.0L964.4,179.5L961.1,159.0L965.7,145.1L977.1,132.6L973.4,132.2L963.4,140.8L966.1,136.5L974.7,129.7L986.2,127.5L994.1,122.4L995.0,120.7L983.9,124.6L987.4,120.7L999.0,113.6M999.0,80.7L976.3,91.9L972.8,91.9L965.2,86.1L969.3,79.8L961.6,84.9L965.3,89.8L963.5,91.6L949.0,99.8L945.5,96.8L935.9,100.6L927.8,101.6L925.6,96.7L917.4,96.8L915.4,95.2L917.6,106.4L916.0,109.2L916.3,112.9L920.9,114.0L922.2,116.5L912.2,125.9L903.7,124.6L894.3,127.8L892.2,132.1L889.6,133.0L880.4,132.1L877.1,139.7L874.4,139.1L873.3,141.8L869.8,144.1L866.8,137.4L865.1,136.7L858.9,136.4L854.2,140.3L850.5,136.4L847.0,144.3L846.4,151.9L842.5,148.6L832.7,146.8L837.7,140.4L833.6,139.7L835.2,132.5L831.0,137.8L825.4,141.0L825.7,146.3L820.4,157.2L820.2,161.9L812.4,168.8L806.6,167.9L798.0,174.3L796.2,169.0L794.6,175.0L792.9,175.4L791.5,168.3L789.3,170.8L787.8,177.2L784.5,173.5L783.9,182.1L780.8,179.2L775.8,181.2L776.2,177.0L771.5,178.2L765.7,182.5L761.3,188.4L764.6,191.2L749.0,208.5L743.0,221.8L738.6,225.8L733.9,241.0L738.4,250.7L743.9,250.6L744.5,253.6L733.8,258.0L723.2,271.8L738.3,278.1L744.2,289.9L742.3,293.2L747.6,296.2L749.3,304.6L753.6,307.5L760.0,309.2L774.4,303.2L769.1,290.5L766.1,288.5L764.9,290.2L762.7,286.7L769.2,287.5L775.6,294.8L777.4,304.3L777.0,312.5L754.7,315.6L742.3,321.3L741.8,310.4L740.1,310.1L726.8,320.5L721.6,321.1L717.2,324.1L715.5,314.7L718.2,308.2L712.2,312.2L706.4,305.1L707.7,310.9L704.6,315.2L703.7,326.4L699.9,331.0L687.8,334.0L679.9,333.4L663.5,336.4L658.3,335.2L653.0,337.4L631.1,336.8L626.3,341.1L598.9,353.2L579.1,370.0L583.0,360.0L584.7,351.1L584.2,344.0L579.9,339.0L582.5,346.1L582.0,359.9L577.2,369.7L569.3,376.5L565.5,383.9L566.6,388.4L576.0,390.0L578.5,388.7L579.8,391.9L580.5,396.4L574.5,430.0L575.3,417.2L572.7,420.6L569.8,433.8L565.9,440.8L562.2,445.7L558.5,444.9L559.3,448.7L557.4,454.9L548.9,460.8L548.8,463.6L539.5,478.9L531.7,482.1L534.5,469.9L527.0,465.9L522.7,466.1L512.1,457.9L503.7,448.5L503.7,441.6L508.7,429.9L512.1,427.4L521.9,424.8L525.8,417.8L520.9,423.3L509.8,427.3L500.6,439.1L501.3,449.3L509.2,461.5L510.2,473.2L520.3,490.2L525.1,492.8L525.3,496.2L523.1,501.9L520.2,504.4L525.8,505.2L527.7,509.9L527.5,514.7L525.8,518.4L525.8,515.7L523.7,515.9L521.6,525.3L518.4,526.1L512.1,537.2L500.2,564.1L500.6,568.7L495.2,571.3L489.6,577.0L483.6,594.0L480.5,587.0L481.6,578.6L485.9,564.9L494.2,552.3L497.1,544.1L487.7,543.0L490.4,535.8L483.9,530.7L487.1,524.9L487.3,518.7L482.0,523.1L481.1,520.6L477.9,523.8L470.0,518.7L467.4,514.1L465.9,510.4L467.4,503.9L470.7,502.7L480.3,503.8L479.6,502.3L477.6,502.6L470.0,494.0L466.7,493.1L463.7,497.1L465.7,490.3L472.1,488.2L471.0,484.2L468.6,482.5L464.2,484.7L465.1,478.4L471.3,479.6L473.8,473.9L473.9,471.3L469.8,475.0L468.8,467.1L472.9,459.4L476.7,456.0L486.5,455.6L480.2,453.4L486.6,447.2L481.8,447.6L482.4,442.6L477.3,444.1L475.6,452.1L469.8,455.4L468.3,451.7L466.8,458.9L464.2,453.9L462.8,458.8L460.5,460.1L459.8,465.0L452.4,462.2L456.4,469.1L459.4,471.2L459.8,474.4L457.2,477.1L453.0,474.9L456.2,482.4L454.1,495.0L455.8,508.1L461.1,518.2L458.9,518.7L452.3,514.1L447.2,503.1L447.6,507.8L448.9,512.9L460.4,524.5L464.1,532.4L463.7,535.8L458.1,530.4L442.7,524.8L437.8,516.9L436.8,523.0L431.9,516.7L431.3,513.5L427.6,513.7L423.7,516.5L420.0,515.8L420.5,507.5L428.7,497.3L430.5,492.8L429.9,485.9L429.1,492.9L418.6,503.9L416.0,516.5L420.0,520.0L426.0,518.2L429.1,519.0L436.0,528.9L453.5,535.3L457.3,540.5L467.4,547.8L465.4,558.5L463.5,561.4L456.3,561.0L439.8,543.6L434.3,535.3L425.9,530.9L435.0,539.1L453.5,561.8L465.4,567.9L462.4,570.4L467.2,572.6L467.5,581.2L460.7,579.4L461.1,584.7L458.1,586.4L454.0,584.2L443.2,572.0L444.2,575.5L450.4,583.3L464.4,594.1L466.5,600.1L460.7,603.9L450.9,594.5L449.5,589.6L445.9,589.9L431.0,583.6L419.1,582.9L421.8,585.0L431.3,586.5L435.0,589.4L447.5,592.6L449.3,600.5L455.7,605.8L456.5,609.8L460.8,610.3L468.4,606.4L480.4,608.8L492.3,651.4L503.2,676.9L493.7,659.2L483.0,624.6L480.7,636.1L486.9,648.9L489.2,658.6L486.1,654.7L473.1,648.2L473.0,656.5L467.1,653.8L469.2,658.4L461.6,657.3L456.9,663.9L453.0,664.7L447.1,660.9L444.4,651.4L444.8,668.2L462.8,668.5L470.3,666.2L477.0,667.5L476.3,684.9L480.3,682.9L481.4,672.1L487.6,668.1L489.6,668.4L492.2,675.4L492.9,680.2L491.5,687.6L475.3,704.2L471.9,705.8L456.4,703.1L454.3,696.2L452.1,694.7L450.4,694.9L449.3,699.6L444.0,701.0L429.4,695.0L432.6,699.3L451.2,707.3L455.2,711.0L450.6,718.3L449.6,723.3L442.2,728.4L438.2,727.5L427.9,718.2L432.6,726.3L436.3,729.7L443.9,731.5L458.0,728.5L462.6,731.8L458.8,737.6L455.1,741.7L445.7,743.2L444.5,746.0L424.8,746.0L416.9,752.5L413.8,751.4L411.2,744.6L411.1,753.2L412.8,757.3L394.6,772.3L389.2,780.7L385.9,793.8L384.6,779.5L383.8,790.4L381.7,795.5L362.5,795.2L354.0,797.9L341.1,807.2L326.6,827.0L323.8,837.0L321.6,832.8L322.2,827.0L319.5,832.6L322.1,840.7L319.8,843.8L312.7,849.6L304.6,852.2L303.2,857.9L293.9,865.5L287.6,864.0L289.5,869.1L287.2,872.9L283.2,875.9L273.1,878.6L266.5,883.3L256.3,881.2L253.2,882.6L258.3,884.9L261.1,888.1L260.5,892.6L255.9,896.6L254.5,896.2L252.6,889.8L249.5,893.5L245.0,886.6L245.2,891.8L250.3,901.0L247.2,905.6L242.7,907.4L239.0,917.9L229.7,922.0L232.1,927.6L225.6,932.8L227.0,938.7L222.6,943.1L226.7,943.6L220.8,953.6L216.6,954.7L221.2,960.2L217.4,966.0L213.6,964.2L212.7,968.7L210.0,989.0L218.2,1028.3M7.9,1028.3L6.7,1027.1L9.6,1021.0L2.9,1023.7L2.2,1028.3M158.1,812.3L176.1,811.0L177.1,809.1L166.1,792.9L164.6,793.9L157.4,788.9L159.2,793.9L157.9,798.4L162.2,796.4L171.2,804.0L172.8,807.1L158.1,812.3M154.7,290.1L145.4,292.5L140.4,292.0L132.0,288.0L131.5,284.9L133.5,275.2L136.6,273.0L143.8,271.5L157.4,272.8L165.3,269.6L165.1,261.4L156.2,259.7L154.7,257.7L155.3,251.3L152.6,249.0L147.7,251.0L146.8,252.6L147.9,254.3L143.6,260.1L142.1,267.9L132.1,274.6L128.7,283.3L128.6,289.3L124.7,293.3L123.9,296.4L119.5,299.8L114.9,308.4L139.1,320.9L145.6,318.5L152.0,322.2L135.9,326.3L139.2,327.2L154.8,325.5L162.7,329.8L180.3,323.9L199.8,322.8L224.1,306.7L267.9,289.8L298.8,273.7L323.1,257.8L339.3,242.7L337.0,230.3L338.5,226.6L330.1,223.6L331.4,228.8L337.1,234.9L330.5,238.7L314.4,237.6L279.4,242.5L273.5,244.2L264.9,250.3L262.2,254.2L281.3,257.9L279.7,258.4L261.1,256.7L233.4,251.2L215.5,253.2L199.5,264.6L195.6,269.5L192.8,276.3L191.8,276.4L192.4,272.8L189.3,275.6L178.4,278.5L166.1,286.0L163.6,288.8L161.2,296.6L158.5,292.4L154.7,290.1M427.6,252.0L425.8,257.0L424.1,257.0L422.0,265.9L426.1,260.0L428.6,252.3L427.6,252.0M437.4,264.7L437.2,249.9L432.8,237.8L435.8,263.8L437.3,266.5L437.4,264.7M447.8,250.8L446.0,245.2L444.4,233.7L442.5,244.0L447.7,254.9L454.5,261.9L447.8,250.8M419.4,237.9L418.1,236.7L413.7,246.7L414.0,249.5L419.4,237.9M453.5,236.6L454.5,240.4L457.4,244.5L454.1,235.0L453.5,236.6M459.4,235.7L462.7,239.5L467.1,243.4L459.5,232.6L459.4,235.7M492.6,216.1L487.2,214.7L475.7,214.4L482.4,219.2L490.2,218.9L493.5,217.4L492.6,216.1M465.4,165.3L463.1,161.4L488.6,143.2L491.4,139.4L490.9,137.8L488.7,137.5L483.3,142.4L460.4,151.6L446.7,154.4L431.8,163.3L428.3,162.3L436.5,156.3L430.9,158.4L429.7,158.2L430.4,155.7L428.5,155.2L419.1,156.2L404.5,160.3L402.7,162.1L415.1,158.4L416.0,159.1L415.1,161.5L416.9,161.9L418.1,159.3L425.7,157.2L427.3,158.7L425.6,163.0L426.3,165.1L438.1,161.7L429.2,171.0L437.7,170.1L437.3,171.5L428.7,175.2L421.2,175.7L422.1,171.2L418.3,172.8L415.9,171.3L418.7,170.2L406.7,170.3L403.5,167.5L404.5,166.4L398.0,165.2L395.8,167.4L330.4,178.2L318.5,187.3L309.8,190.6L305.4,194.2L295.4,211.4L297.7,214.4L316.8,217.9L348.6,207.7L373.8,205.6L390.3,208.0L405.4,213.5L418.1,211.8L433.2,213.8L437.0,210.6L445.0,208.9L457.2,198.6L470.5,194.4L469.7,183.0L466.4,176.1L469.0,174.5L468.8,176.0L470.7,175.8L476.9,168.1L471.0,167.7L472.8,165.1L471.9,163.0L465.4,165.3M36.9,64.9L41.4,59.5L40.1,58.0L50.4,56.3L66.6,63.7L76.4,65.7L84.7,74.1L92.2,75.5L116.9,87.2L117.8,92.0L121.0,95.5L123.6,102.8L116.4,102.1L115.1,106.2L121.2,113.9L122.6,119.1L121.1,144.6L114.6,151.5L112.1,151.1L107.2,164.3L94.2,170.3L92.1,175.7L91.3,184.3L95.7,188.9L104.5,191.5L109.2,186.8L114.3,184.7L120.0,175.5L118.5,172.7L137.5,164.2L143.2,165.0L151.2,171.8L153.8,177.0L163.7,225.1L165.8,229.1L177.4,224.9L196.8,209.8L200.4,200.7L199.4,164.2L200.6,159.8L205.4,152.2L207.6,145.6L215.6,139.3L221.7,127.9L221.7,118.8L217.7,111.3L217.9,107.1L213.2,104.8L206.4,95.4L200.7,91.8L201.1,90.1L221.3,90.7L220.0,96.0L222.6,104.0L228.5,107.7L228.7,110.9L231.7,111.1L236.6,107.6L235.0,113.5L228.9,120.1L237.1,117.6L240.4,119.4L239.7,129.5L245.6,124.4L251.5,122.7L255.3,128.2L261.8,132.0L280.2,137.5L283.9,132.4L284.4,127.4L283.3,123.8L279.0,119.7L279.0,117.8L287.8,114.3L288.0,117.4L292.8,120.2L300.1,120.1L298.6,118.7L299.2,113.5L295.5,117.0L292.7,109.7L289.1,108.5L287.0,104.7L280.1,98.9L284.0,96.2L281.9,93.1L279.0,93.2L278.4,91.9L281.9,87.0L281.5,82.5L275.7,81.1L275.6,84.4L267.2,80.9L264.0,67.2L262.5,69.4L259.3,69.1L249.3,52.3L244.2,46.6L230.5,47.2L227.4,46.4L226.8,42.5L223.7,45.2L213.3,43.9L206.0,45.6L204.6,44.9L206.0,42.8L203.9,41.1L208.7,38.9L205.1,36.1L197.8,39.9L197.6,37.0L176.7,35.2L169.1,31.5L155.0,32.8L151.0,30.7L136.0,32.3L95.9,24.8L94.0,22.8L83.7,21.1L84.0,12.0L80.1,8.5L67.0,11.1L63.7,13.5L60.4,9.7L60.4,7.7L65.6,1.2M38.5,1.2L37.5,12.1L46.5,14.3L57.1,13.5L59.2,16.0L62.3,16.4L69.3,12.3L72.2,13.0L77.0,20.8L78.3,25.9L76.1,30.9L85.5,33.7L86.2,38.1L92.3,42.3L93.1,44.7L89.3,45.9L62.7,43.9L57.3,40.3L52.7,46.2L53.3,51.6L51.1,52.1L34.3,40.7L20.3,36.8L15.7,36.9L9.1,42.3L1.0,44.6M1.0,104.7L9.0,93.8L11.5,92.9L7.5,115.9L8.7,117.9L10.1,117.2L13.0,107.3L15.0,106.1L12.3,119.9L15.5,115.7L20.1,103.7L20.8,88.5L28.3,83.6L42.7,80.1L34.9,74.2L34.9,68.1L36.9,64.9M606.4,167.6L609.4,183.1L607.6,164.6L614.2,143.3L616.3,140.3L614.6,134.3L617.0,131.5L619.0,110.8L618.0,108.5L622.0,105.2L623.1,102.9L622.4,100.9L617.5,104.4L613.5,111.2L611.6,104.0L608.7,109.7L605.7,128.3L610.1,150.5L605.7,156.0L606.4,167.6M305.5,141.1L304.7,142.8L307.0,146.0L308.9,153.8L311.4,148.7L323.5,144.0L325.4,140.0L323.0,134.7L316.6,128.4L315.1,124.5L311.5,136.2L305.5,141.1M277.3,24.8L278.5,26.3L277.1,27.5L271.9,28.0L267.4,25.8L262.4,26.0L269.9,29.5L283.6,29.1L285.0,33.5L295.5,30.3L305.3,33.2L309.5,32.1L312.0,28.9L309.1,24.2L301.3,21.3L281.7,22.0L277.3,24.8M703.8,191.1L711.9,197.1L715.0,194.8L707.2,185.2L705.9,185.1L703.8,191.1M883.4,64.1L890.9,68.3L899.5,68.0L898.0,63.3L895.5,65.8L892.1,66.1L883.0,58.5L879.3,59.7L883.4,64.1M970.5,39.4L966.8,46.5L961.3,51.0L963.2,52.5L971.1,47.1L974.5,37.8L970.5,39.4M211.6,988.2L211.5,983.0L214.8,978.4L212.6,993.6L211.6,988.2M453.6,749.3L450.6,748.7L447.4,746.5L449.9,746.8L453.6,749.3M462.9,740.0L455.7,750.0L454.5,750.7L459.0,743.0L470.2,731.6L462.9,740.0M491.1,716.0L482.2,720.4L481.2,720.2L487.0,717.0L491.1,716.0M502.7,712.9L495.6,714.0L503.1,710.5L505.8,692.2L504.7,680.0L507.0,692.7L506.6,699.9L504.4,710.4L502.7,712.9M497.5,675.8L494.3,669.0L497.6,671.2L497.5,675.8M522.7,530.0L513.1,548.1L510.9,549.2L524.6,522.7L522.7,530.0M573.2,432.6L571.9,436.6L566.2,446.1L566.0,444.2L573.2,432.6M573.5,375.8L575.1,376.4L574.5,380.3L566.9,384.5L569.2,378.6L573.5,375.8M659.9,361.2L617.9,376.1L583.4,381.3L588.3,376.9L584.5,376.3L581.9,379.5L577.7,380.6L576.9,377.1L584.4,367.5L593.4,362.7L595.5,364.7L595.9,362.0L599.3,359.6L609.2,358.1L618.3,358.9L625.8,356.7L645.8,355.1L663.0,345.1L648.0,359.5L651.1,359.9L667.5,351.7L671.5,353.6L681.2,350.8L659.9,361.2M771.4,334.1L772.5,329.9L775.6,338.1L771.8,339.1L763.1,336.8L771.4,334.1M744.3,326.1L748.8,328.8L749.5,331.2L736.0,334.2L733.9,332.2L744.3,326.1M708.1,320.8L707.6,324.4L706.2,325.5L706.7,319.1L708.1,320.8M710.4,319.7L711.8,316.0L714.1,313.9L713.7,324.0L708.5,325.4L710.4,319.7M839.4,152.0L842.0,155.8L840.1,157.0L838.2,156.6L839.4,152.0M954.7,152.0L958.3,144.4L960.3,143.6L957.2,149.8L954.7,152.0M863.4,147.3L857.4,148.0L857.1,152.4L852.4,149.6L852.5,145.3L857.9,139.6L860.9,140.7L863.4,147.3M933.2,125.5L926.6,128.8L931.3,117.9L934.0,118.7L933.2,125.5M599.7,76.6L595.9,77.8L589.4,76.7L580.4,78.3L585.6,73.7L593.8,70.8L601.8,62.1L604.1,61.9L599.7,76.6M587.5,70.6L585.4,70.1L591.9,64.0L599.4,62.6L593.4,69.3L587.5,70.6M332.7,230.0L332.6,227.0L337.4,226.9L335.3,230.9L332.7,230.0M155.5,306.6L155.0,308.1L152.7,308.8L154.2,303.1L155.5,306.6M444.6,160.1L440.7,159.3L448.9,155.6L446.7,159.4L444.6,160.1M466.8,168.8L467.7,166.6L469.1,166.2L467.5,168.6L466.8,168.8M456.3,157.9L459.3,153.8L469.3,152.2L464.2,155.0L459.7,160.4L456.6,160.0L456.3,157.9M476.4,149.6L473.4,151.2L473.0,150.5L474.6,148.9L476.4,149.6M15.1,64.5L12.2,68.3L9.2,67.9L12.8,57.5L15.1,58.5L15.1,64.5M124.1,46.9L121.0,51.0L118.3,51.7L113.7,49.3L118.0,44.3L122.7,45.0L124.1,46.9M99.3,42.9L103.8,40.0L103.7,36.9L108.8,38.6L113.1,44.1L108.4,47.2L96.9,46.3L94.4,44.1L94.6,42.5L99.3,42.9M84.4,28.8L83.5,25.7L89.7,24.7L97.0,27.8L98.3,30.2L96.6,34.4L94.3,34.3L91.7,37.8L89.3,36.7L84.4,28.8M81.5,24.5L82.6,27.3L81.6,28.6L78.7,24.7L80.0,23.4L81.5,24.5M74.8,13.2L77.7,10.2L81.3,10.5L80.2,18.0L81.7,22.4L79.0,21.1L74.8,13.2M69.6,56.8L69.1,59.3L66.6,60.1L60.6,55.7L67.8,55.1L69.6,56.8M176.1,66.7L155.6,57.7L140.4,55.3L129.4,51.3L126.4,49.6L126.7,47.7L128.6,45.5L132.5,47.6L138.9,47.0L144.8,44.1L146.0,45.0L145.9,49.2L148.8,52.4L153.9,52.3L160.2,55.6L160.8,52.9L157.8,50.0L160.4,47.4L163.6,47.7L170.0,44.7L173.1,47.5L174.7,46.9L177.7,51.6L179.3,51.7L183.6,46.3L189.3,44.8L192.2,50.2L194.1,50.7L194.2,56.7L195.9,59.5L201.1,50.2L202.7,51.5L201.7,55.9L206.2,56.5L201.7,64.9L194.7,71.7L192.1,72.4L187.4,70.3L192.9,67.8L198.1,62.4L195.0,62.7L183.6,70.8L176.1,66.7M200.4,73.0L196.7,76.8L194.2,75.6L199.3,72.7L200.4,73.0M275.8,118.4L273.7,116.8L272.7,114.2L275.9,114.2L275.8,118.4";
const MAP_BORDERS = [{"d":"M559.8,272.5L600.5,260.0","regions":["middle","middle"],"thick":false},{"d":"M419.1,544.3L384.8,566.1M384.8,566.1L350.5,594.1M350.5,594.1L311.3,609.6","regions":["pennsylvania","south"],"thick":true},{"d":"M404.4,430.5L365.2,444.8M365.2,444.8L350.5,482.1M350.5,482.1L377.5,519.4M377.5,519.4L419.1,544.3","regions":["pennsylvania","chesapeake"],"thick":true},{"d":"M402.0,301.7L389.7,335.9M389.7,335.9L397.1,370.1","regions":["pennsylvania","pennsylvania"],"thick":false},{"d":"M450.0,502.6L442.2,482.1M442.2,482.1L440.2,460.3M440.2,460.3L453.4,444.8","regions":["chesapeake","chesapeake"],"thick":false},{"d":"M701.0,255.0L715.7,239.5M715.7,239.5L736.3,227.1","regions":["newengland","newengland"],"thick":false},{"d":"M734.3,293.6L716.7,290.5","regions":["newengland","newengland"],"thick":false},{"d":"M716.7,290.5L706.9,278.7M706.9,278.7L698.5,267.5","regions":["newengland","newengland"],"thick":false},{"d":"M355.4,786.9L365.2,755.8M365.2,755.8L379.9,718.5M379.9,718.5L389.7,681.2M389.7,681.2L399.5,631.4M399.5,631.4L409.3,587.9M409.3,587.9L419.1,544.3","regions":["south","south"],"thick":false},{"d":"M419.1,544.3L416.7,640.7M416.7,640.7L414.2,712.3M414.2,712.3L448.7,723.9","regions":["south","chesapeake"],"thick":true},{"d":"M264.7,790.0L289.2,746.5M289.2,746.5L318.6,696.7M318.6,696.7L348.0,640.7M348.0,640.7L382.4,591.0M382.4,591.0L419.1,544.3","regions":["south","south"],"thick":false},{"d":"M240.2,895.8L264.7,790.0","regions":["south","south"],"thick":false},{"d":"M311.3,609.6L277.0,643.8M277.0,643.8L247.5,681.2M247.5,681.2L227.9,724.7","regions":["south","south"],"thick":false},{"d":"M227.9,724.7L193.6,768.3M193.6,768.3L171.9,801.4M170.5,803.4L169.1,805.6","regions":["south","south"],"thick":false},{"d":"M618.6,253.8L611.8,275.0M611.8,275.0L608.8,299.8M608.8,299.8L597.1,349.6M597.1,349.6L584.3,353.3","regions":["newengland","middle"],"thick":true},{"d":"M661.2,335.9L666.7,326.6","regions":["newengland","newengland"],"thick":false},{"d":"M666.7,326.6L662.7,303.6M662.7,303.6L672.5,282.4M672.5,282.4L682.4,266.2","regions":["newengland","newengland"],"thick":false},{"d":"M511.7,537.9L499.0,533.7M499.0,533.7L494.1,513.2M494.1,513.2L491.2,488.3M491.2,488.3L489.2,463.4","regions":["pennsylvania","chesapeake"],"thick":true},{"d":"M523.5,432.3L525.5,444.8M525.5,444.8L524.7,466.0","regions":["pennsylvania","middle"],"thick":true},{"d":"M492.6,434.2L501.6,438.0M504.6,439.3L507.4,440.4M507.4,440.4L523.5,432.3","regions":["pennsylvania","pennsylvania"],"thick":false},{"d":"M569.6,355.8L582.8,353.6","regions":["middle","middle"],"thick":false},{"d":"M533.3,289.3L540.2,323.5","regions":["middle","pennsylvania"],"thick":true},{"d":"M459.0,585.9L453.2,583.2M448.7,581.1L436.3,575.4M436.3,575.4L419.1,544.3","regions":["chesapeake","chesapeake"],"thick":false},{"d":"M419.1,544.3L438.7,556.8M438.7,556.8L446.0,553.5M448.4,552.5L464.7,545.2","regions":["chesapeake","chesapeake"],"thick":false},{"d":"M487.7,413.7L497.5,395.0M497.5,395.0L517.2,382.6M492.6,434.2L487.7,413.7","regions":["pennsylvania","pennsylvania"],"thick":false},{"d":"M443.6,419.9L463.2,434.2M463.2,434.2L482.8,435.4","regions":["pennsylvania","chesapeake"],"thick":true},{"d":"M517.2,382.6L502.5,363.9M502.5,363.9L477.9,357.7M477.9,357.7L453.4,370.1M453.4,370.1L438.7,395.0","regions":["pennsylvania","pennsylvania"],"thick":false},{"d":"M594.1,378.2L592.8,363.1M592.4,358.9L592.2,355.8","regions":["middle","middle"],"thick":false},{"d":"M564.7,393.1L554.9,379.5M554.9,379.5L557.8,359.6","regions":["middle","middle"],"thick":false},{"d":"M523.5,432.3L527.0,413.7M527.0,413.7L531.9,395.0","regions":["middle","pennsylvania"],"thick":true},{"d":"M227.9,724.7L237.7,762.0M237.7,762.0L264.7,790.0","regions":["south","south"],"thick":false},{"d":"M716.7,290.5L709.8,306.1M709.8,306.1L708.8,306.6M707.0,307.7L688.7,318.5M688.7,318.5L666.7,326.6","regions":["newengland","newengland"],"thick":false}];
const MAP_OUTLINE = [{"tid":"albany","d":"M600.5,259.8L603.9,233.3L592.2,206.5L563.7,199.1L539.2,222.7L543.1,253.8L559.6,272.3"},{"tid":"allegheny","d":"M397.1,370.4L404.4,430.2M311.1,609.5L259.8,584.7L223.0,525.6L237.7,457.2L257.4,388.8L289.2,314.1L348.0,287.4L401.8,301.7"},{"tid":"baltimore","d":"M453.8,444.9L474.5,453.0M473.6,458.7L471.3,473.7M469.6,478.9L468.5,482.6M466.1,490.3L464.6,494.1M455.3,504.0L450.2,502.7"},{"tid":"boston","d":"M698.6,267.2L700.9,255.3M736.4,227.3L737.6,229.5M735.9,276.7L734.3,293.3"},{"tid":"capefear","d":"M487.1,717.0L486.5,718.3M387.8,786.9L385.9,786.9M384.1,786.9L355.6,786.9"},{"tid":"charleston","d":"M355.3,787.1L346.9,803.0M261.1,888.2L252.9,891.2M250.9,891.9L249.0,892.6M245.9,893.7L240.4,895.7"},{"tid":"cherokee","d":"M168.9,805.4L158.8,797.7M158.2,797.3L132.4,777.6L120.1,718.5L149.5,668.7L191.2,631.4L240.2,606.5L311.0,609.6"},{"tid":"ctriver","d":"M682.3,266.0L674.0,247.6L644.6,247.6L618.8,253.8M585.4,353.3L600.2,352.6"},{"tid":"delawarebay","d":"M523.1,504.0L520.6,525.6M489.2,463.2L492.6,434.5"},{"tid":"easternshore","d":"M517.1,538.8L518.2,538.9M500.8,562.7L484.8,568.5M481.9,577.7L480.8,588.2M474.2,521.2L477.0,503.8M477.2,502.2L482.8,463.4L489.0,463.4"},{"tid":"hudson","d":"M618.4,253.9L600.7,260.0M559.6,272.6L533.5,289.2M540.3,323.7L551.5,343.4L569.4,355.6"},{"tid":"lancaster","d":"M438.8,395.3L443.6,419.7M483.0,435.4L492.4,434.2"},{"tid":"longisland","d":"M592.4,355.8L596.5,355.2M656.8,347.8L660.4,347.6M670.6,352.8L656.6,362.0M618.4,375.9L617.7,376.1M597.2,379.4L594.3,378.3"},{"tid":"mainecoast","d":"M736.4,226.9L743.8,220.1M838.1,155.6L841.4,154.7M854.8,151.3L857.4,150.6M911.4,125.8L915.0,123.2M917.6,106.3L904.4,93.3L843.1,82.1L784.3,98.3L737.7,143.1L720.6,196.0L708.3,230.2L701.1,254.6"},{"tid":"newamsterdam","d":"M584.7,353.5L592.0,355.8M593.9,378.3L591.3,379.8M571.4,389.2L567.6,390.7L564.9,393.0M558.0,359.5L569.3,355.9"},{"tid":"newjersey","d":"M551.5,343.4L557.8,359.3M564.8,393.3L576.0,409.3L576.7,415.3M531.9,394.8L539.2,370.1L543.1,351.5L551.5,343.4"},{"tid":"norfolk","d":"M494.7,656.7L494.8,661.3M495.0,669.5L495.1,670.7"},{"tid":"philadelphia","d":"M531.7,394.9L517.3,382.7"},{"tid":"plymouth","d":"M774.5,312.1L777.7,310.2M777.6,307.2L772.1,291.1L769.1,290.6M765.1,289.8L764.4,289.7M743.6,290.4L734.5,293.5"},{"tid":"potomac","d":"M482.2,435.7L453.8,444.7M450.1,502.9L454.7,515.6M456.5,520.6L458.3,525.6L462.4,534.8M404.6,430.4L443.4,419.9"},{"tid":"providence","d":"M682.5,266.1L690.2,260.0L698.4,267.3"},{"tid":"savannah","d":"M169.2,805.8L169.7,808.4M170.2,810.4L178.9,849.1L193.6,892.7L218.1,917.5L226.6,938.9M230.9,929.2L231.7,925.6M232.7,921.1L237.7,898.9L240.1,896.0"},{"tid":"susquehanna","d":"M533.1,289.2L485.3,281.2L436.3,287.4L402.1,301.6M397.3,370.3L438.5,394.9M517.3,382.4L531.9,354.6L540.1,323.8"}];
const MAP_LAKE_LABELS = [[387.3,191.6,"Lake Ontario"],[230.4,275.0,"Lake Erie"],[161.8,129.4,"Lake Huron"]];
const MAP_FLORIDA_LABEL = [208.3,1002.8];
const MAP_ATLANTIC = [916.7,382.6];
const MAP_VIEW_H = {"3":546,"4":733,"5":1030};
function mapHTML(game) {
  const inPlay = new Set(game.regionsInPlay);
  const viewH = MAP_VIEW_H[game.regionsInPlay.length] || MAP_VIEW_H[5];
  const REGION_FILL = { newengland: '#d7e3bd', middle: '#e8dcb4', pennsylvania: '#c9dfc0', chesapeake: '#eedcae', south: '#ecd9a0' };
  const POLICY_NAME = { establishment: 'Establishment', community: 'Congregational Community', toleration: 'Toleration' };
  let svg = `<rect x="0" y="0" width="1000" height="${viewH}" fill="#aec6d1"/>`;
  // Real land (interior backdrop west/north of the colonies, Florida and
  // Nova Scotia at the crop edges); lakes are cut out of the land data.
  svg += `<path d="${MAP_BACKDROP}" fill="#e6dcbf"/>`;
  for (const [lx, ly, name] of MAP_LAKE_LABELS) {
    svg += `<text x="${lx}" y="${ly}" font-size="12" font-style="italic" fill="#41606e" text-anchor="middle">${name}</text>`;
  }
  if (inPlay.has('south')) {
    svg += `<text x="${MAP_FLORIDA_LABEL[0]}" y="${MAP_FLORIDA_LABEL[1]}" font-size="12" font-style="italic" fill="#6d5f43" text-anchor="middle">Florida</text>`;
  }
  svg += `<text x="${MAP_ATLANTIC[0]}" y="${MAP_ATLANTIC[1]}" font-size="16" font-weight="700" letter-spacing="2" fill="#41606e" text-anchor="middle">ATLANTIC</text>` +
    `<text x="${MAP_ATLANTIC[0]}" y="${MAP_ATLANTIC[1] + 22}" font-size="16" font-weight="700" letter-spacing="2" fill="#41606e" text-anchor="middle">OCEAN</text>`;
  // Territory land, coloured by owner.
  const terrInfo = {};
  let land = '';
  for (const rid of game.regionsInPlay) {
    const unlocked = E.regionUnlocked(game, rid);
    for (const tid of D.REGION_TERRITORIES[rid]) {
      const t = game.territories[tid], dt = D.TERRITORIES[tid];
      let fill = unlocked ? REGION_FILL[rid] : '#c9c2ae', opacity = unlocked ? 1 : 0.55;
      let own = 0, mins = 0, sub = '', status = 'empty';
      if (t.settlement) {
        const st = t.settlement;
        if (st.owner === 'neutral') {
          fill = '#9a917e'; own = st.residents.length; sub = 'Frontier';
          status = `frontier settlement, ${own} residents`;
        } else {
          const owner = game.players[st.owner];
          fill = SEAT_COLORS[st.owner];
          own = st.residents.filter(r => r.faith === owner.churchId).length;
          mins = st.residents.length - own;
          const bld = st.buildings.map(b => ({ farm: 'F', wharf: 'W', church: 'Ch', university: 'U' }[b])).join(' ');
          sub = `Ctrl ${st.control}${bld ? ' · ' + bld : ''}${st.pressure > 0 ? ` · P${st.pressure}/${E.boilThreshold(game, owner, rid)}` : ''}`;
          status = `${ptag(owner)} settlement, Control ${st.control}, pressure ${st.pressure}` +
            (st.buildings.length ? ', buildings: ' + st.buildings.join(', ') : ', no buildings');
        }
      } else if (t.camp) {
        fill = SEAT_COLORS[t.camp.owner]; opacity *= 0.5;
        own = t.camp.people; mins = (t.camp.guests || []).length;
        status = `${ptag(game.players[t.camp.owner])} camp, ${own} people` + (mins ? ` + ${mins} minority` : '');
      }
      terrInfo[tid] = { own, mins, sub, occupied: !!(t.settlement || t.camp), neutral: !!(t.settlement && t.settlement.owner === 'neutral') };
      const title = `${dt.name} (${D.REGION_NAMES[rid]})` +
        (dt.traits.length ? ' · ' + dt.traits.join(', ') : '') + ' — ' + status + (unlocked ? '' : ' · opens Round 5');
      land += `<path d="${MAP_PATH[tid]}" fill="${fill}" fill-opacity="${opacity}"><title>${esc(title)}</title></path>`;
      if (t.camp) land += `<path d="${MAP_PATH[tid]}" fill="none" stroke="#33291a" stroke-width="2.4" stroke-dasharray="7 5"/>`;
    }
  }
  // Borders: shared territory edges on land (thin within a region, thick
  // across region boundaries), territory outlines against the backdrop,
  // and the real coastline on top.
  let borders = '';
  for (const o of MAP_OUTLINE) {
    if (!inPlay.has(D.TERRITORIES[o.tid].region)) continue;
    borders += `<path d="${o.d}" fill="none" stroke="#7a6a4a" stroke-width="1.6" stroke-linecap="round"/>`;
  }
  for (const pass of [false, true]) {
    for (const b of MAP_BORDERS) {
      if (b.thick !== pass) continue;
      if (!inPlay.has(b.regions[0]) || !inPlay.has(b.regions[1])) continue;
      borders += `<path d="${b.d}" fill="none" stroke="${b.thick ? '#4a3d28' : '#7a6a4a'}" stroke-width="${b.thick ? 3.2 : 1.6}" stroke-linecap="round"/>`;
    }
  }
  borders += `<path d="${MAP_COAST}" fill="none" stroke="#4a3d28" stroke-width="2.6" stroke-linejoin="round"/>`;
  // Sea lanes for the adjacencies that cross water.
  let lanes = '';
  for (const lane of MAP_SEA_LANES) {
    if (!inPlay.has(lane.regions[0]) || !inPlay.has(lane.regions[1])) continue;
    lanes += `<path d="${lane.d}" fill="none" stroke="#33565f" stroke-width="2" stroke-dasharray="6 5" stroke-linejoin="round" opacity="0.85"/>`;
  }
  // Labels, settler tokens (white = owner's people, hollow diamond =
  // minority resident), and a compact status line.
  let labels = '';
  for (const rid of game.regionsInPlay) {
    const unlocked = E.regionUnlocked(game, rid);
    for (const tid of D.REGION_TERRITORIES[rid]) {
      const info = terrInfo[tid];
      const white = info.occupied && !info.neutral;
      const textFill = white ? '#ffffff' : '#332b1c';
      const halo = white ? '#33291a' : '#f4ecd4';
      const [lx, ly, lines] = MAP_LABEL[tid];
      labels += `<g opacity="${unlocked ? 1 : 0.55}">`;
      lines.forEach((line, i) => {
        labels += `<text x="${lx}" y="${ly + i * 15}" font-size="13" font-weight="700" fill="${textFill}" stroke="${halo}" stroke-width="3" style="paint-order:stroke" text-anchor="middle">${esc(line)}</text>`;
      });
      const total = info.own + info.mins;
      const [tx, ty, perRow] = MAP_TOKEN[tid];
      if (total) {
        const shown = Math.min(total, 12);
        for (let k = 0; k < shown; k++) {
          const row = Math.floor(k / perRow), col = k % perRow;
          const cnt = Math.min(perRow, shown - row * perRow);
          const x = tx - (cnt - 1) * 6.5 + col * 13, y = ty + row * 12;
          if (k < info.own) labels += `<circle cx="${x}" cy="${y}" r="4.5" fill="${info.neutral ? '#5c5546' : '#ffffff'}" stroke="#33291a" stroke-width="1"/>`;
          else labels += `<rect x="${x - 3.8}" y="${y - 3.8}" width="7.6" height="7.6" transform="rotate(45 ${x} ${y})" fill="none" stroke="#ffe9a8" stroke-width="2"/>`;
        }
        if (total > shown) labels += `<text x="${tx + perRow * 6.5 + 3}" y="${ty + 4}" font-size="11" font-weight="700" fill="${textFill}" stroke="${halo}" stroke-width="3" style="paint-order:stroke">+${total - shown}</text>`;
      }
      if (info.sub) {
        const rows = total ? Math.ceil(Math.min(total, 12) / perRow) : 0;
        labels += `<text x="${tx}" y="${ty + rows * 12 + 8}" font-size="10.5" fill="${textFill}" stroke="${halo}" stroke-width="3" style="paint-order:stroke" text-anchor="middle">${esc(info.sub)}</text>`;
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
    regionLabels += `<text x="${lx}" y="${ly}" font-size="16" font-weight="700" letter-spacing="1" fill="${unlocked ? '#4a3f2a' : '#8a8172'}" stroke="#f4ecd4" stroke-width="3" style="paint-order:stroke" text-anchor="middle">${esc(D.REGION_NAMES[rid].toUpperCase())}${unlocked ? '' : ' — OPENS ROUND 5'}</text>`;
    if (cov) {
      regionLabels += `<circle cx="${lx}" cy="${ly + 20}" r="9" fill="${SEAT_COLORS[cov.holder]}" stroke="#33291a"/>` +
        `<text x="${lx}" y="${ly + 24}" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">${cov.policy[0].toUpperCase()}</text>` +
        `<text x="${lx + 14}" y="${ly + 24}" font-size="12" fill="#4a3f2a" stroke="#f4ecd4" stroke-width="3" style="paint-order:stroke">${esc(POLICY_NAME[cov.policy])} — ${esc(churchName(game.players[cov.holder].churchId))}</text>`;
    }
  }
  return `<div class="mapwrap"><svg viewBox="0 0 1000 ${viewH}" role="img" aria-label="Map of the colonies">` +
    `${svg}${land}${borders}${lanes}${labels}${regionLabels}</svg>` +
    `<div class="small">The real eastern seaboard (Natural Earth coastline). Territories that share a border are adjacent; dashed lines are sea lanes. ` +
    `Thick borders are region boundaries and coastline. Territory colour = owner (pale tint = unclaimed, ` +
    `dashed outline = a camp, grey = opens Round 5). ● white tokens are the owner's people; ◇ hollow ` +
    `diamonds are minority residents. Ctrl = Control, F/W/Ch/U = farm/wharf/church/university, ` +
    `P = dissent pressure. Hover a territory for detail; the panels below carry the full state.</div></div>`;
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
