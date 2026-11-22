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
  separatist: '3 people cross free on each of your Voyages. You draft any faith at kin prices (non-kin still do not count toward your majorities). Fundraise yields £1 less.',
  quaker: 'Your Wharves pay +£2 when yours is the only staffed wharf in the region. Missions at Native towns make +1 progress. You may never Seize Native land. Your Control caps at 2.',
  catholic: 'Missions at Native towns make double progress. +1 endgame per converted Native village. Friction: inside another faith\'s Establishment region you pay +£1 per settlement each Winter and your Control there caps at 1.',
  dutch: 'Invest cards cost £2 less. Endow at £3 per Influence (others £4). Wharves pay +£1. Friction: Recruit costs +£1 per person.',
  swedish: 'Farms pay +£1. Every third person in your unfed settlements eats free. Endgame +1 per settlement above three (max +2).',
};
const CHARTER_BLURBS = {
  company: 'Largest signing bonus. Your first Voyage\'s passage is free. Every Winter pay a dividend of £2 per full £10 you hold (minimum £1); an unpaid dividend costs Influence.',
  royal: 'Moderate signing bonus, plus one free Church (the Build action is still spent). Every Winter pay a Crown fine of £1 per settlement above your total Control; an unpaid fine costs Influence.',
  compact: 'No bonus and no obligations, ever. Passage is free for all your people. You may set covenants without a church in the region.',
};
const POLICY_BLURBS = {
  establishment: 'Establishment — your settlements here collect tax (Control × residents £ at Harvest). Other faiths\' settlements here gain +1 pressure each Winter. Control may reach 3.',
  community: 'Congregational Community — no tax. Your settlements here boil over at 4 pressure, and their church conversion works at Control 1. Control may reach 3.',
  toleration: 'Toleration — no tax. Control caps at 2 for everyone here; no dissent pressure and no boil-overs. Endgame +1 per dissenter sheltered in this region (max 5).',
};
const BOT_NAMES = Object.keys(BOTS.PERSONALITIES).concat(['random']);

// ------------------------------------------------------------------ session
let S = null;
function freshSession() {
  return {
    gen: null, game: null, req: null, result: null, seats: [],
    logSeen: 0, logLines: [], focus: 0, plan: null, gateFor: -1,
    autoplay: false, autoPolicy: null, phaseLabel: 'Setup',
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
function markersOf(p) { return p.foundedSettlement ? 3 : 2; }

// A little added noise so the sim bots stay rational but beatable.
function addNoise(policy, rng) {
  const w = { name: policy.name };
  w.chooseCharter = (g, p) => rng.next() < 0.10 ? rng.pick(['company', 'royal', 'compact']) : policy.chooseCharter(g, p);
  w.chooseCovenant = (g, p, r) => rng.next() < 0.10 ? rng.pick(['establishment', 'community', 'toleration', null]) : policy.chooseCovenant(g, p, r);
  w.chooseNativeFounding = (g, p, t) => rng.next() < 0.10 ? rng.pick(['purchase', 'seize']) : policy.chooseNativeFounding(g, p, t);
  w.chooseBoil = (g, p, ctx) => {
    if (rng.next() < 0.12) return rng.pick(ctx.canDepart ? ['expel', 'suppress', 'standdown'] : ['suppress', 'standdown']);
    return policy.chooseBoil(g, p, ctx);
  };
  w.chooseDraft = (g, p, pool, r) => (rng.next() < 0.12 && pool.length) ? rng.int(pool.length) : policy.chooseDraft(g, p, pool, r);
  w.planActions = (g, p) => {
    const plan = policy.planActions(g, p);
    if (plan.length && rng.next() < 0.15) {
      const idxs = plan.map((it, i) => i).filter(i => plan[i].action !== 'voyage');
      if (idxs.length) {
        const i = idxs[rng.int(idxs.length)];
        plan[i] = rng.next() < 0.5 ? { action: 'fundraise' } : { action: 'recruit', count: 2 };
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
    const pl = { plan: 'Phase 1: Actions — planning', charter: 'Phase 2: Voyages — signing a charter', nativeFounding: 'Phase 1: Actions resolving', boil: 'Phase 4: Winter — boil-over', draft: 'Phase 4: Winter — the Exodus draft', covenant: 'Covenant decision' }[S.req.kind];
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
  while (S.logSeen < log.length) S.logLines.push(log[S.logSeen++]);
}
function autoAnswer(req) {
  const game = req.game, p = game.players[req.playerId], pol = S.autoPolicy;
  switch (req.kind) {
    case 'plan': return pol.planActions(game, p);
    case 'charter': return pol.chooseCharter(game, p);
    case 'nativeFounding': return pol.chooseNativeFounding(game, p, req.args.territory);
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
    <p>Each round: <b>Phase 1 — Actions</b> (everyone plans simultaneously; 2 action markers, 3 once you have
    founded a settlement; taking the same action twice yields half the second time). <b>Phase 2 — Voyages</b>
    (committed ships sail in player order and land the same round). <b>Phase 3 — Harvest</b> (farms, wharves,
    establishment tax, a settler musters at Home, the packet boat brings a settler once you have landed).
    <b>Phase 4 — Winter</b> (charter obligations, feeding, dissent pressure and boil-overs, the Exodus draft,
    covenant collapse checks). First to ${CFG.influence.trackTrigger} Influence triggers one final round;
    otherwise the game ends after round 14 (1750). Highest total after endgame points wins; a tie is a shared victory.</p>
    <p><b>Actions.</b> Europe: Recruit (£${CFG.actions.recruitCostPerPerson}/person, to your Home),
    Fundraise (+£${CFG.actions.fundraiseBase}, decaying by era), Invest (buy a card from your own market row, or +2 crossing
    capacity for £${CFG.passage.capacityUpgradeCost}). America: Build (found a settlement for £${CFG.buildings.foundSettlementCost}
    where 2+ of your people stand, or build Farm £${CFG.buildings.farmCost} / Wharf £${CFG.buildings.wharfCost} /
    Church £${CFG.buildings.churchCost} / University £${CFG.buildings.universityCost}), Trade (endow £${CFG.actions.endowRate} per
    Influence, max ${CFG.actions.endowCapPerRound}/round; or trade at a Native town), Mission (convert minorities or win over
    a Native town, sent from a settlement with a staffed Church — or a University, whose scholar converts 2),
    Govern (raise Control, or pay £${CFG.actions.governSuppressCost} to drive out a dissenter), Migrate (move up to 6 of your
    people, each at most 2 territories). Passage costs £${CFG.passage.costPerPerson} per person; every
    ${CFG.passage.minorityPerFull} people you bring across, a minority-faith settler comes ashore with them.</p>
  </details>`;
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

// ------------------------------------------------------------------ rendering
function renderAll() {
  const game = S.game;
  if (!game) return;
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
  if (S.result) html += endHTML();
  else if (S.req) html += decisionHTML();
  html += `<h2>The board</h2><div class="board">${game.regionsInPlay.map(rid => regionHTML(game, rid)).join('')}</div>`;
  if (game.frontierPool.length) {
    html += `<div class="panel"><b>Frontier pool</b> (unclaimed exiles, 2-player): ${game.frontierPool.map(f => faithChip(f)).join(' ')}</div>`;
  }
  html += `<h2>Players</h2><div class="players">${game.players.map(p => playerHTML(game, p)).join('')}</div>`;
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
function regionHTML(game, rid) {
  const cov = E.covenantOf(game, rid);
  const lc = E.largestChurch(game, rid);
  const unlocked = E.regionUnlocked(game, rid);
  const pool = game.exodus[rid] || [];
  let meta = '';
  if (!unlocked) meta += `<div><b>Closed until the Colonization era (round 5).</b></div>`;
  meta += `<div>Covenant: ${cov ? `<b>${esc(cov.policy)}</b> — held by ${esc(ptag(game.players[cov.holder]))}` : 'none set'}</div>`;
  meta += `<div>Largest Church: ${lc !== null && lc !== undefined ? esc(churchName(game.players[lc].churchId)) + ' (' + E.adherentsInRegion(game, rid, game.players[lc].churchId) + ' adherents)' : '—'}</div>`;
  meta += `<div>Exodus pool: ${pool.length ? pool.map(f => faithChip(f)).join(' ') : '—'}</div>`;
  return `<div class="region${unlocked ? '' : ' locked'}"><h3>${esc(D.REGION_NAMES[rid])}</h3><div class="meta">${meta}</div>` +
    D.REGION_TERRITORIES[rid].map(tid => terrHTML(game, tid)).join('') + `</div>`;
}
function terrHTML(game, tid) {
  const t = game.territories[tid], dt = D.TERRITORIES[tid];
  const tags = dt.traits.map(tr => {
    const label = { landing: 'Landing', refuge: 'Refuge', native: 'Native town', harbor: 'Harbor', river: 'River', fertile: 'Fertile', timber: 'Timber' }[tr] || tr;
    return `<span class="tag ${tr}">${label}</span>`;
  }).join('');
  let body = '';
  const nv = game.natives[tid];
  if (nv) {
    if (nv.convertedTo !== null && nv.convertedTo !== undefined) body += `<div>Native town: <b>converted</b> to ${esc(churchName(game.players[nv.convertedTo].churchId))}</div>`;
    else if (nv.alliedTo !== null && nv.alliedTo !== undefined) body += `<div>Native town: allied with ${esc(ptag(game.players[nv.alliedTo]))}</div>`;
    else body += `<div>Native town: no alliance yet</div>`;
    const prog = Object.entries(nv.progress).filter(([, v]) => v > 0)
      .map(([pid, v]) => `${esc(ptag(game.players[pid]))}: ${v}/${CFG.natives.conversionProgressThreshold}`).join(' · ');
    if (prog) body += `<div class="small">Mission/trade progress — ${prog} (alliance at ${CFG.natives.allianceProgressThreshold})</div>`;
  }
  if (t.settlement) {
    const s = t.settlement;
    if (s.owner === 'neutral') {
      body += `<div><span class="owner">Frontier settlement (neutral)</span> — ${s.residents.length} residents (${esc(faithCounts(s.residents))})</div>`;
    } else {
      const owner = game.players[s.owner];
      const staff = BUILDINGS.filter(b => s.buildings.includes(b))
        .map(b => `${b}${E.staffed(game, s, b) ? ' ●' : ' ○'}`).join(' · ') || 'no buildings';
      body += `<div><span class="owner" style="color:${SEAT_COLORS[s.owner]}">${esc(ptag(owner))}</span> — ${s.residents.length} residents (${esc(faithCounts(s.residents))})</div>`;
      body += `<div class="small">Buildings: ${staff} <span class="small">(● staffed, ○ unstaffed)</span></div>`;
      body += `<div class="small">Control <span class="pips">${'●'.repeat(s.control)}${'○'.repeat(3 - s.control)}</span>${s.pressure > 0 ? ` · <span class="pressure">Pressure ${s.pressure}</span>` : ''}</div>`;
    }
  } else if (t.camp) {
    const c = t.camp, owner = game.players[c.owner];
    const guests = (c.guests || []).length ? ` + ${(c.guests || []).map(f => esc(faithLabel(f))).join(', ')} (minorities)` : '';
    body += `<div><span class="owner" style="color:${SEAT_COLORS[c.owner]}">${esc(ptag(owner))}</span> camp — ${c.people} people${guests}${c.arrivedRound === game.round ? ' · <i>just landed, inactive this round</i>' : ''}</div>`;
  } else if (!nv) {
    body += `<div class="small">Empty</div>`;
  }
  return `<div class="terr"><span class="tname">${esc(dt.name)}</span> ${tags}${body}</div>`;
}
function cardText(c) {
  const e = c.effect;
  switch (e.kind) {
    case 'actionBonus': return `+${e.amount} on your first ${e.action} each round`;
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
  return `<div class="pcard${focus}">
    <h3><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span>${esc(ptag(p))} <span class="small">— ${who}</span></h3>
    <div class="small">${esc(CHURCH_BLURBS[p.churchId])}</div>
    <div class="kv"><span><b>£${p.money}</b></span><span>Influence <b>${p.influence}</b></span>
      <span>Home: ${p.home}/${CFG.start.homeCapacity} people</span><span>Crossing capacity: ${E.crossingCapacity(game, p)}</span>
      <span>Markers: ${markersOf(p)}</span></div>
    <div class="kv"><span>Charter: ${p.charter ? `<b>${p.charter}</b>${p.royalChurchCredit ? ' (free Church still available)' : ''}` : '<i>not signed yet</i>'}</span>
      <span>Covenants: ${esc(covs)}</span></div>
    ${p.charter ? `<div class="small">${esc(CHARTER_BLURBS[p.charter])}</div>` : ''}
    <div><b>Market row</b> (only ${esc(churchName(p.churchId))} may buy):</div>
    <div class="marketrow">${p.row.length ? p.row.map(c => `<span class="mcard"><span class="cname">${esc(c.name)}</span> — £${c.cost}<br><span class="small">${esc(cardText(c))}</span></span>`).join('') : '<span class="small">deck exhausted</span>'}</div>
    <div style="margin-top:6px;"><b>Tableau</b> (${p.tableau.length}/${CFG.start.tableauSlots}):</div>
    <div class="cardlist">${p.tableau.length ? p.tableau.map(c => `<span class="mcard"><span class="cname">${esc(c.name)}</span><br><span class="small">${esc(cardText(c))}</span></span>`).join('') : '<span class="small">no cards yet</span>'}</div>
  </div>`;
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
    case 'nativeFounding': {
      const tid = req.args.territory, dt = D.TERRITORIES[tid];
      const seizeBlocked = hasFlag(p, 'neverSeize');
      return `<div class="panel decision">${head}founding on a Native town</h2>
        <p>You are founding a settlement at <b>${esc(dt.name)}</b>, a Native town. Buy the land, or seize it?</p>
        <p><button class="primary" onclick="answerDecision('purchase')">Purchase</button> <span class="small">Pay £${CFG.buildings.nativePurchaseExtraCost} extra. Peaceful.</span></p>
        <p><button ${seizeBlocked ? 'disabled' : ''} onclick="answerDecision('seize')">Seize</button> <span class="small">Free, but the settlement starts with ${CFG.natives.seizeImmediatePressure} dissent pressure, and every Seize after your first in a region adds +1 pressure each Winter to your settlements there.${seizeBlocked ? ' Quakers may never seize land.' : ''}</span></p>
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
  const bdNames = { universities: 'Universities', covenantsHeld: 'Covenants held', convertedVillages: 'Converted villages', sheltered: 'Sheltered dissenters', community: 'Community bonus', toleration: 'Toleration bonus', swedish: 'Swedish settlements', denomination: 'Largest denomination' };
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
// The human composes a plan of intents; the engine resolves them in order
// during Phase 1 (the Voyage commitment sails in Phase 2). A projection of
// money/Home/row/tableau is maintained so the panel only offers what the
// player can actually do; the engine remains the final arbiter.
function startPlan(req) {
  const game = req.game, p = game.players[req.playerId];
  S.plan = {
    playerId: p.id, intents: [], voyage: null, snaps: [],
    projMoney: p.money, projHome: p.home,
    projRow: p.row.slice(), projDeck: p.deck.slice(), projTableau: p.tableau.slice(),
    projRoyalCredit: p.royalChurchCredit, projEndowed: 0,
    projCapacityBonus: 0, form: null, formFrom: null, migrateMoves: [],
  };
}
function snapshot() {
  const pl = S.plan;
  pl.snaps.push(JSON.stringify({
    m: pl.projMoney, h: pl.projHome, r: pl.projRow, d: pl.projDeck, t: pl.projTableau,
    rc: pl.projRoyalCredit, e: pl.projEndowed, cb: pl.projCapacityBonus,
  }));
}
function undoLast() {
  const pl = S.plan, s = pl.snaps.pop();
  if (!s) return;
  const o = JSON.parse(s);
  pl.projMoney = o.m; pl.projHome = o.h; pl.projRow = o.r; pl.projDeck = o.d; pl.projTableau = o.t;
  pl.projRoyalCredit = o.rc; pl.projEndowed = o.e; pl.projCapacityBonus = o.cb;
  pl.intents.pop(); renderAll();
}
function useCount(action) { return S.plan.intents.filter(i => i.action === action).length; }
function markersUsed() { return S.plan.intents.length + (S.plan.voyage ? 1 : 0); }
function projDiscount(target) {
  return S.plan.projTableau.reduce((n, c) => n + (c.effect.kind === 'discount' && c.effect.target === target ? (c.effect.amount || 0) : 0), 0);
}
function projActionBonus(action) {
  return S.plan.projTableau.reduce((n, c) => n + (c.effect.kind === 'actionBonus' && c.effect.action === action ? (c.effect.amount || 0) : 0), 0);
}
function projRecruitPer(p) {
  let c = CFG.actions.recruitCostPerPerson + (hasFlag(p, 'recruitCostly') ? CFG.actions.dutchRecruitExtra : 0);
  return Math.max(1, c - projDiscount('recruit'));
}
function projBuildCost(p, building) {
  let c = { farm: CFG.buildings.farmCost, wharf: CFG.buildings.wharfCost, church: CFG.buildings.churchCost, university: CFG.buildings.universityCost }[building];
  if (building === 'church' && hasFlag(p, 'cheapChurch')) c -= CFG.buildings.anglicanChurchDiscount;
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
function fundraiseYield(p) {
  let y = Math.round(CFG.actions.fundraiseBase * CFG.actions.fundraiseEraFactors[E.eraOf(S.game.round)]);
  if (hasFlag(p, 'fundraiseLess')) y -= CFG.actions.separatistFundraisePenalty;
  const useNum = useCount('fundraise') + 1;
  if (useNum === 1) y += projActionBonus('fundraise');
  if (useNum >= 2) y = Math.floor(y / 2);
  return Math.max(0, y);
}
function applyToProjection(intent, p) {
  const pl = S.plan;
  switch (intent.action) {
    case 'recruit': {
      const per = projRecruitPer(p), room = CFG.start.homeCapacity - pl.projHome;
      const add = Math.min(intent.count, room);
      pl.projMoney -= add * per;
      pl.projHome += Math.min(add + (hasFlag(p, 'recruitBonus') ? 1 : 0), room);
      break;
    }
    case 'fundraise': pl.projMoney += fundraiseYield(p); break;
    case 'invest': {
      if (intent.mode === 'capacity') { pl.projMoney -= CFG.passage.capacityUpgradeCost; pl.projCapacityBonus += CFG.passage.capacityUpgradeSize; break; }
      const card = pl.projRow[intent.rowIndex];
      let c = card.cost - projDiscount('invest') - (hasFlag(p, 'investDiscount') ? 2 : 0);
      pl.projMoney -= Math.max(0, c);
      pl.projRow.splice(intent.rowIndex, 1);
      pl.projTableau.push(card);
      if (pl.projDeck.length && pl.projRow.length < CFG.start.marketRowSize) pl.projRow.push(pl.projDeck.pop());
      break;
    }
    case 'build': {
      if (intent.kind === 'found') {
        let cost = Math.max(0, CFG.buildings.foundSettlementCost - projDiscount('build'));
        if (D.TERRITORIES[intent.territory].traits.includes('native')) cost += CFG.buildings.nativePurchaseExtraCost;
        pl.projMoney -= cost;
      } else {
        pl.projMoney -= projBuildCost(p, intent.building);
        if (intent.building === 'church' && pl.projRoyalCredit) pl.projRoyalCredit = false;
      }
      break;
    }
    case 'trade': {
      if (intent.mode === 'endow') {
        const rate = hasFlag(p, 'endowBetter') ? CFG.actions.dutchEndowRate : CFG.actions.endowRate;
        pl.projEndowed += Math.floor(intent.amount / rate);
        pl.projMoney -= intent.amount;
      } else {
        let y = CFG.actions.nativeTradeYield;
        if (useCount('trade') + 1 >= 2) y = Math.floor(y / 2);
        pl.projMoney += y;
      }
      break;
    }
    case 'govern': {
      if (intent.mode === 'suppress') pl.projMoney -= CFG.actions.governSuppressCost;
      else {
        const t = S.game.territories[intent.territory];
        pl.projMoney -= projGovernCost(p, t.region, t.settlement.control + 1);
      }
      break;
    }
    default: break; // mission, migrate: no money movement
  }
}
function addIntent(intent) {
  const p = S.game.players[S.plan.playerId];
  snapshot();
  applyToProjection(intent, p);
  S.plan.intents.push(intent);
  S.plan.form = null;
  renderAll();
}
function describeIntent(it) {
  const T = id => D.TERRITORIES[id].name;
  switch (it.action) {
    case 'recruit': return `Recruit ${it.count} people`;
    case 'fundraise': return 'Fundraise';
    case 'invest': return it.mode === 'capacity' ? 'Invest: +2 crossing capacity' : `Invest: buy a tableau card`;
    case 'build': return it.kind === 'found' ? `Found settlement at ${T(it.territory)}` : `Build ${it.building} at ${T(it.territory)}`;
    case 'trade': return it.mode === 'endow' ? `Endow £${it.amount} for Influence` : `Trade at ${T(it.territory)}`;
    case 'mission': return `Mission from ${T(it.from)} → ${T(it.target)} (${it.targetType === 'native' ? 'Native town' : 'convert residents'})`;
    case 'govern': return it.mode === 'suppress' ? `Govern: drive out a dissenter at ${T(it.territory)}` : `Govern: raise Control at ${T(it.territory)}`;
    case 'migrate': return `Migrate: ${it.moves.map(mv => `${mv.count} from ${T(mv.from)} to ${T(mv.to)}`).join('; ')}`;
    case 'voyage': return `Voyage: ${it.people} people to ${T(it.target)}`;
    default: return it.action;
  }
}
function setForm(f) { S.plan.form = f; renderAll(); }
function planHTML(req) {
  if (!S.plan || S.plan.playerId !== req.playerId) startPlan(req);
  const game = req.game, p = game.players[req.playerId], pl = S.plan;
  const markers = markersOf(p);
  let html = `<div class="panel decision"><h2 style="margin-top:0;"><span class="dot" style="background:${SEAT_COLORS[p.id]}"></span>${esc(ptag(p))} — plan your actions</h2>`;
  html += `<p class="small">Phase 1 is simultaneous: everyone plans from the same board, then actions resolve in player order.
    You have <b>${markers} action markers</b> (the Voyage commitment uses one). Taking the same action twice yields half the second time.
    Projected after this plan: <b>£${pl.projMoney}</b>, <b>${pl.projHome}</b> people at Home.</p>`;
  html += `<div class="planlist"><b>Your plan (${markersUsed()}/${markers} markers):</b>`;
  if (!pl.intents.length && !pl.voyage) html += ` <span class="small">nothing yet</span>`;
  html += `<ol style="margin:4px 0;">${pl.intents.map(it => `<li>${esc(describeIntent(it))}</li>`).join('')}${pl.voyage ? `<li>${esc(describeIntent(pl.voyage))} <button onclick="clearVoyage()">remove</button></li>` : ''}</ol>`;
  if (pl.intents.length) html += `<button onclick="undoLast()">Undo last action</button> `;
  html += `<button class="primary" onclick="submitPlan()">Done planning — submit</button></div>`;
  const acts = [['recruit', 'Recruit'], ['fundraise', 'Fundraise'], ['invest', 'Invest'], ['build', 'Build'], ['trade', 'Trade'], ['mission', 'Mission'], ['govern', 'Govern'], ['migrate', 'Migrate'], ['voyage', 'Voyage']];
  html += `<div class="actiongrid">${acts.map(([a, label]) => `<button ${markersUsed() >= markers && a !== 'voyage' ? 'disabled' : ''} ${a === 'voyage' && (pl.voyage || markersUsed() >= markers) ? 'disabled' : ''} onclick="setForm('${a}')">${label}</button>`).join('')}</div>`;
  if (pl.form) html += formHTML(pl.form, game, p);
  html += `</div>`;
  return html;
}
function submitPlan() {
  const pl = S.plan;
  const intents = pl.intents.slice();
  if (pl.voyage) intents.push(pl.voyage);
  S.plan = null;
  answerDecision(intents);
}
function clearVoyage() { S.plan.voyage = null; renderAll(); }

// ------------------------------------------------------------------ plan forms
function mySpots(game, p) {
  const out = [];
  for (const t of Object.values(game.territories)) {
    if (t.settlement && t.settlement.owner === p.id) out.push({ terr: t.id, region: t.region, settlement: t.settlement });
    else if (t.camp && t.camp.owner === p.id) out.push({ terr: t.id, region: t.region, camp: t.camp });
  }
  return out;
}
function formHTML(form, game, p) {
  const pl = S.plan, T = id => D.TERRITORIES[id].name;
  const spots = mySpots(game, p);
  const settlements = spots.filter(s => s.settlement), camps = spots.filter(s => s.camp);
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
      return `<div class="subform"><div class="row">Fundraise yields <b>£${fundraiseYield(p)}</b> right now (era-decayed; a second Fundraise this round yields half).
        <button onclick="addIntent({action:'fundraise'})">Add Fundraise</button></div></div>`;
    case 'invest': {
      let h = `<div class="subform"><div><b>Your market row</b> (buying refills it from your own deck):</div>`;
      pl.projRow.forEach((c, i) => {
        const cost = Math.max(0, c.cost - projDiscount('invest') - (hasFlag(p, 'investDiscount') ? 2 : 0));
        h += `<div class="row"><button ${pl.projMoney >= cost && pl.projTableau.length < CFG.start.tableauSlots ? '' : 'disabled'} onclick="addIntent({action:'invest', rowIndex:${i}})">Buy: ${esc(c.name)} — £${cost}</button> <span class="small">${esc(cardText(c))}</span></div>`;
      });
      if (!pl.projRow.length) h += `<div class="small">Your deck is exhausted — only the capacity option remains.</div>`;
      h += `<div class="row"><button ${pl.projMoney >= CFG.passage.capacityUpgradeCost ? '' : 'disabled'} onclick="addIntent({action:'invest', mode:'capacity'})">Expand crossing capacity +${CFG.passage.capacityUpgradeSize} — £${CFG.passage.capacityUpgradeCost}</button></div></div>`;
      return h;
    }
    case 'build': {
      let h = `<div class="subform">`;
      let any = false;
      for (const c of camps) {
        const total = c.camp.people + (c.camp.guests ? c.camp.guests.length : 0);
        if (total < 2 || c.camp.arrivedRound === game.round) continue;
        const native = D.TERRITORIES[c.terr].traits.includes('native');
        const cost = Math.max(0, CFG.buildings.foundSettlementCost - projDiscount('build')) + (native ? CFG.buildings.nativePurchaseExtraCost : 0);
        any = true;
        h += `<div class="row"><button ${pl.projMoney >= CFG.buildings.foundSettlementCost - projDiscount('build') ? '' : 'disabled'} onclick="addIntent({action:'build', kind:'found', territory:'${c.terr}'})">Found settlement at ${esc(T(c.terr))} — £${CFG.buildings.foundSettlementCost - projDiscount('build')}${native ? ` (+£${CFG.buildings.nativePurchaseExtraCost} if you purchase the Native town's land; seizing is free — you will be asked)` : ''}</button></div>`;
      }
      for (const s of settlements) {
        for (const b of BUILDINGS) {
          if (s.settlement.buildings.includes(b)) continue;
          if (b === 'university' && (E.eraOf(game.round) < 2 || !s.settlement.buildings.includes('church') || s.settlement.residents.length < CFG.buildings.universityMinResidents)) continue;
          const cost = projBuildCost(p, b);
          any = true;
          h += `<div class="row"><button ${pl.projMoney >= cost ? '' : 'disabled'} onclick="addIntent({action:'build', kind:'building', territory:'${s.terr}', building:'${b}'})">Build ${b} at ${esc(T(s.terr))} — £${cost}${b === 'church' && pl.projRoyalCredit ? ' (Royal free Church)' : ''}</button></div>`;
        }
      }
      if (!any) h += `<div class="small">Nothing you can build right now (founding needs a camp of 2+ people that did not land this round; a University needs a Church, ${CFG.buildings.universityMinResidents}+ residents, and the Colonization era).</div>`;
      return h + `</div>`;
    }
    case 'trade': {
      const rate = hasFlag(p, 'endowBetter') ? CFG.actions.dutchEndowRate : CFG.actions.endowRate;
      const maxGain = Math.min(CFG.actions.endowCapPerRound - pl.projEndowed, Math.floor(pl.projMoney / rate));
      let h = `<div class="subform">`;
      if (maxGain >= 1) {
        h += `<div class="row">Endow money for Influence at <b>£${rate} per point</b> (max ${CFG.actions.endowCapPerRound}/round):
          <input type="number" id="f_gain" min="1" max="${maxGain}" value="1"> <button onclick="addEndow(${rate})">Add Endow</button></div>`;
      } else h += `<div class="small">Endow unavailable (cap reached or not enough money at £${rate}/point).</div>`;
      const towns = Object.keys(game.natives).filter(tid => E.playerPresenceNear(game, p.id, tid));
      for (const tid of towns) {
        const y = useCount('trade') >= 1 ? Math.floor(CFG.actions.nativeTradeYield / 2) : CFG.actions.nativeTradeYield;
        h += `<div class="row"><button onclick="addIntent({action:'trade', mode:'native', territory:'${tid}'})">Trade at ${esc(T(tid))} (Native town) — +£${y} and +1 alliance progress</button></div>`;
      }
      if (!towns.length) h += `<div class="small">No Native town within reach for trade (you need a settlement or camp on or beside one).</div>`;
      return h + `</div>`;
    }
    case 'mission': {
      const era3 = E.eraOf(game.round) === 3;
      const senders = settlements.filter(s => E.staffed(game, s.settlement, 'church') || E.staffed(game, s.settlement, 'university') || era3);
      if (!senders.length) return `<div class="subform">Mission: you need a settlement with a staffed Church or University${era3 ? ' (in the Awakening, any settlement may send)' : ''}.</div>`;
      const from = pl.formFrom && senders.some(s => s.terr === pl.formFrom) ? pl.formFrom : senders[0].terr;
      let h = `<div class="subform"><div class="row">Send from:
        <select onchange="S.plan.formFrom=this.value; renderAll()">${senders.map(s => `<option value="${s.terr}" ${s.terr === from ? 'selected' : ''}>${esc(T(s.terr))}${E.staffed(game, s.settlement, 'university') ? ' (University — scholar converts 2)' : ''}</option>`).join('')}</select></div>`;
      const targets = new Map();
      for (const tid of [from, ...D.TERRITORIES[from].adj]) {
        const tt = game.territories[tid];
        if (game.natives[tid]) targets.set(tid + ':native', { target: tid, targetType: 'native', label: `Mission to the Native town at ${T(tid)}` });
        if (tt.settlement && tt.settlement.owner === p.id && E.minoritiesIn(tt.settlement, p.churchId).length) {
          targets.set(tid + ':res', { target: tid, targetType: 'residents', label: `Convert minorities at ${T(tid)} (${E.minoritiesIn(tt.settlement, p.churchId).length} present)` });
        }
      }
      if (!targets.size) h += `<div class="small">No reachable targets from there (missions are local: your own settlement or an adjacent territory).</div>`;
      for (const t of targets.values()) {
        h += `<div class="row"><button onclick="addIntent({action:'mission', from:'${from}', target:'${t.target}', targetType:'${t.targetType}'})">${esc(t.label)}</button></div>`;
      }
      return h + `</div>`;
    }
    case 'govern': {
      let h = `<div class="subform">`, any = false;
      for (const s of settlements) {
        const target = s.settlement.control + 1;
        if (target <= E.controlCeiling(game, p, s.region)) {
          const cost = projGovernCost(p, s.region, target);
          any = true;
          h += `<div class="row"><button ${pl.projMoney >= cost ? '' : 'disabled'} onclick="addIntent({action:'govern', mode:'raise', territory:'${s.terr}'})">Raise Control at ${esc(T(s.terr))} to ${target} — £${cost}</button></div>`;
        }
        if (E.minoritiesIn(s.settlement, p.churchId).length) {
          any = true;
          h += `<div class="row"><button ${pl.projMoney >= CFG.actions.governSuppressCost ? '' : 'disabled'} onclick="addIntent({action:'govern', mode:'suppress', territory:'${s.terr}'})">Drive out a dissenter at ${esc(T(s.terr))} — £${CFG.actions.governSuppressCost} (they join the region's Exodus; pressure −2)</button></div>`;
        }
      }
      if (!any) h += `<div class="small">No Govern options (Control is capped by the region's covenant, or no dissenters to drive out).</div>`;
      return h + `</div>`;
    }
    case 'migrate': {
      const sources = [];
      for (const s of settlements) if (s.settlement.residents.length) sources.push({ terr: s.terr, label: `${T(s.terr)} (settlement, ${s.settlement.residents.length} residents)`, avail: s.settlement.residents.length });
      for (const c of camps) {
        const total = c.camp.people + (c.camp.guests ? c.camp.guests.length : 0);
        if (total && c.camp.arrivedRound !== game.round) sources.push({ terr: c.terr, label: `${T(c.terr)} (camp, ${total} people)`, avail: total });
      }
      if (!sources.length) return `<div class="subform">Migrate: nobody in America can move right now.</div>`;
      const from = pl.migFrom && sources.some(s => s.terr === pl.migFrom) ? pl.migFrom : sources[0].terr;
      const srcAvail = sources.find(s => s.terr === from).avail;
      const dests = Object.keys(D.TERRITORIES).filter(tid => tid !== from && E.distance(game, from, tid) <= 2 && E.regionUnlocked(game, D.TERRITORIES[tid].region) &&
        ((game.territories[tid].settlement && game.territories[tid].settlement.owner === p.id) ||
         (game.territories[tid].camp && game.territories[tid].camp.owner === p.id) ||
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
      const est = p.charter ? `Passage for a full load is about £${E.costs.passageTotal(CFG, p, maxPeople)} at your current charter.` :
        'You have not signed a charter yet — you will choose one when the ship sails, and passage depends on it (a Company\'s first crossing is free; a Compact\'s crossings are always free).';
      return `<div class="subform"><div class="row">Destination: <select id="f_vtarget">${opts.map(o => `<option value="${o.tid}">${esc(o.label)}</option>`).join('')}</select>
        People: <input type="number" id="f_vpeople" min="1" max="${maxPeople}" value="${maxPeople}">
        <button onclick="setVoyage()">Commit Voyage</button></div>
        <div class="small">The ship sails in Phase 2 (player order) and lands the same round; the settlers are inactive until next round. ${esc(est)}</div></div>`;
    }
    default: return '';
  }
}
function addRecruit() {
  const n = Math.max(1, parseInt(el('f_n').value, 10) || 1);
  addIntent({ action: 'recruit', count: n });
}
function addEndow(rate) {
  const gain = Math.max(1, parseInt(el('f_gain').value, 10) || 1);
  addIntent({ action: 'trade', mode: 'endow', amount: gain * rate });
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
  S.plan.voyage = { action: 'voyage', target, people };
  S.plan.form = null;
  renderAll();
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
