window.CCCModules = window.CCCModules || {};
window.CCCModules['data'] = (function () {
  const module = { exports: {} };
  const exports = module.exports;
  function require(name) { return window.CCCModules[String(name).replace(/^\.\//, '')]; }
'use strict';
// Static game data for the LEANER-AMERICA experiment (Ben-approved candidate,
// 2026-12-22). Forked from sim/src/data.js; differences are the cascade fixes
// for cutting Trade/Endow and the Wharf:
//   - Quakers: sole-wharf bonus -> migratePlus (move up to 8 people, each up
//     to 3 territories) + freeDraft (dissenters sheltered free).
//     Shelter-no-pressure and Control cap 2 kept.
//   - Dutch Reformed: endowBetter + wharfBonus removed with NO replacement
//     bend — passage-discount and farm-bonus replacements both measured too
//     strong; the existing Invest discount carries the church in the leaner
//     economy, Recruit friction raised to £2 (config) to trim.
//   - Swedish: settlementEndgame renamed claimedEndgame (presence model).
//   - Tableau cards that referenced wharves retargeted (see below).
// Map: V6 swaps in Ben's adopted historical layout (research doc:
// research/territory-layout-proposal.md, 2026-12-23). Encoding notes:
// `adj` is the union of land borders (L) and sea lanes (S) from doc §7.1,
// exactly as the placeholder encoded them (e.g. old Boston<->New Amsterdam
// sea lane sat in `adj`). Sea lanes (5): providence<->longisland,
// newhaven<->longisland, delaware<->newjersey, maryland<->easternshore,
// norfolk<->easternshore. Only 'landing' and 'refuge' traits are functional
// in the engine; 'harbor'/'river'/'fertile' are flavor, as before.

const CHURCHES = [
  { id: 'anglican',   name: 'Anglicans',         flags: { cheapChurch: true, boilAt4: true, universityEndgame: true, control3Pressure: true } },
  { id: 'puritan',    name: 'Puritans',          flags: { recruitBonus: true, churchConvertsExtra: true, cheapChurch: true, control3Pressure: true } },
  { id: 'separatist', name: 'Separatists',       flags: { freePassage: true, draftAllKin: true, fundraiseLess: true } },
  { id: 'quaker',     name: 'Quakers',           flags: { migratePlus: true, shelterNoPressure: true, freeDraft: true, controlCap2: true } },
  { id: 'catholic',   name: 'Catholics',         flags: { missionPlus: true, catholicChurchConvertExtra: true, universityDiscount: true, establishmentGuestFriction: true } },
  { id: 'dutch',      name: 'Dutch Reformed',    flags: { investDiscount: true, recruitCostly: true } },
  { id: 'swedish',    name: 'Swedish Lutherans', flags: { farmBonus: true, feedingDiscount: true, claimedEndgame: true } },
];
const CHURCH_BY_ID = Object.fromEntries(CHURCHES.map(c => [c.id, c]));

// Faiths that exist only as dissenters/minorities (never playable).
const MINORITY_FAITHS = ['baptist', 'mennonite', 'presbyterian', 'methodist'];

// -------------------------------------------------------------------- map
// Ben-adopted historical layout (research/territory-layout-proposal.md).
// Opening order: New England, Hudson Valley, Delaware Valley, Chesapeake,
// Carolinas & Georgia (last in play, locked until R5). Refuges: Providence,
// Long Island, Germantown, Maryland, Ebenezer (one per region, via trait).
const MAP_FULL = [
  { id: 'newengland', name: 'New England', territories: [
    { id: 'boston',     name: 'Boston',            traits: ['landing', 'harbor'],           adj: ['plymouth', 'providence', 'ctriver'] },
    { id: 'plymouth',   name: 'Plymouth',          traits: ['landing'],                     adj: ['boston', 'providence'] },
    { id: 'providence', name: 'Providence',        traits: ['landing', 'refuge'],           adj: ['boston', 'plymouth', 'ctriver', 'longisland'] },
    { id: 'ctriver',    name: 'Connecticut River', traits: ['landing', 'river', 'fertile'], adj: ['boston', 'providence', 'newhaven', 'kingston'] },
    { id: 'newhaven',   name: 'New Haven',         traits: ['landing'],                     adj: ['ctriver', 'kingston', 'longisland'] },
  ]},
  { id: 'hudson', name: 'Hudson Valley', territories: [
    { id: 'newamsterdam', name: 'New Amsterdam',   traits: ['landing', 'harbor'],           adj: ['kingston', 'longisland', 'newjersey'] },
    { id: 'longisland',   name: 'Long Island',     traits: ['landing', 'refuge'],           adj: ['newamsterdam', 'providence', 'newhaven'] },
    { id: 'kingston',     name: 'Kingston',        traits: ['landing', 'river', 'fertile'], adj: ['newamsterdam', 'albany', 'mohawk', 'ctriver', 'newhaven'] },
    { id: 'albany',       name: 'Albany',          traits: ['landing', 'river'],            adj: ['kingston', 'mohawk'] },
    { id: 'mohawk',       name: 'Mohawk Valley',   traits: [],                              adj: ['albany', 'kingston'] },
  ]},
  { id: 'delawarevalley', name: 'Delaware Valley', territories: [
    { id: 'philadelphia', name: 'Philadelphia',    traits: ['landing', 'harbor'],           adj: ['germantown', 'delaware', 'newjersey', 'lancaster'] },
    { id: 'germantown',   name: 'Germantown',      traits: ['refuge'],                      adj: ['philadelphia', 'lancaster'] },
    { id: 'lancaster',    name: 'Lancaster',       traits: ['fertile'],                     adj: ['germantown', 'philadelphia', 'maryland'] },
    { id: 'delaware',     name: 'Delaware',        traits: ['landing'],                     adj: ['philadelphia', 'easternshore', 'newjersey'] },
    { id: 'newjersey',    name: 'New Jersey',      traits: ['landing'],                     adj: ['philadelphia', 'newamsterdam', 'delaware'] },
  ]},
  { id: 'chesapeake', name: 'Chesapeake', territories: [
    { id: 'jamestown',    name: 'Jamestown',       traits: ['landing'],                     adj: ['norfolk', 'maryland', 'shenandoah'] },
    { id: 'norfolk',      name: 'Norfolk',         traits: ['landing', 'harbor'],           adj: ['jamestown', 'capefear', 'easternshore'] },
    { id: 'maryland',     name: 'Maryland',         traits: ['landing', 'refuge'],           adj: ['jamestown', 'shenandoah', 'lancaster', 'easternshore'] },
    { id: 'easternshore', name: 'Eastern Shore',   traits: ['landing'],                     adj: ['delaware', 'norfolk', 'maryland'] },
    { id: 'shenandoah',   name: 'Shenandoah Valley', traits: ['fertile'],                   adj: ['jamestown', 'maryland', 'backcountry'] },
  ]},
  { id: 'carolinas', name: 'Carolinas & Georgia', territories: [
    { id: 'charleston',   name: 'Charleston',      traits: ['landing', 'harbor'],           adj: ['capefear', 'backcountry', 'ebenezer', 'savannah'] },
    { id: 'capefear',     name: 'Cape Fear',       traits: ['landing'],                     adj: ['charleston', 'backcountry', 'norfolk'] },
    { id: 'savannah',     name: 'Savannah',        traits: ['landing'],                     adj: ['charleston', 'ebenezer'] },
    { id: 'ebenezer',     name: 'Ebenezer',        traits: ['landing', 'river', 'refuge'],  adj: ['savannah', 'charleston', 'backcountry'] },
    { id: 'backcountry',  name: 'Backcountry',     traits: ['fertile'],                     adj: ['charleston', 'capefear', 'ebenezer', 'shenandoah'] },
  ]},
];
const TERRITORIES = {};
const REGION_TERRITORIES = {};
for (const region of MAP_FULL) {
  REGION_TERRITORIES[region.id] = [];
  for (const t of region.territories) {
    TERRITORIES[t.id] = { ...t, region: region.id };
    REGION_TERRITORIES[region.id].push(t.id);
  }
}
const REGION_ORDER = ['newengland', 'hudson', 'delawarevalley', 'chesapeake', 'carolinas'];
const REGION_NAMES = Object.fromEntries(MAP_FULL.map(r => [r.id, r.name]));

// ------------------------------------------------------------- tableau deck
// Placeholder content. Wharf-referencing cards retargeted for the experiment:
//   Merchant House      wharf harvest -> +£1 per claimed territory at Harvest
//   Meeting Network     wharf harvest -> +£2 per staffed Church at Harvest
//   West India Shares   wharf harvest -> +£2 on Fundraise (share dividends)
const COMMON_CARDS = [
  { id: 'congregation-network', name: 'Congregation Network', cost: 6, copies: 3, effect: { kind: 'actionBonus', action: 'fundraise', amount: 3 } },
  { id: 'merchant-house',       name: 'Merchant House',       cost: 7, copies: 2, effect: { kind: 'harvestBonus', building: 'claimed', amount: 1 } },
  { id: 'shipwright',           name: 'Shipwright',           cost: 5, copies: 2, effect: { kind: 'capacity', amount: 2 } },
  { id: 'patron',               name: 'Wealthy Patron',       cost: 4, copies: 2, effect: { kind: 'discount', target: 'build', amount: 2 } },
  { id: 'recruiting-sermon',    name: 'Recruiting Sermon',    cost: 4, copies: 2, effect: { kind: 'discount', target: 'recruit', amount: 2 } },
  { id: 'printing-shop',        name: 'Printing Shop',        cost: 9, copies: 1, effect: { kind: 'actionBonus', action: 'fundraise', amount: 3 } },
  { id: 'seminary-contact',     name: 'Seminary Contact',     cost: 6, copies: 1, effect: { kind: 'discount', target: 'govern', amount: 2 } },
  { id: 'granary',              name: 'Granary',              cost: 6, copies: 2, effect: { kind: 'harvestBonus', building: 'farm', amount: 2 } },
  { id: 'refuge-congregation',  name: 'Refuge Congregation',  cost: 4, copies: 2, effect: { kind: 'discount', target: 'draft', amount: 2 } },
];
const CHURCH_CARDS = {
  anglican:   [ { id: 'anglican-bishops-fund', name: "Bishop's Fund", cost: 6, copies: 1, effect: { kind: 'discount', target: 'build', amount: 3 } },
                { id: 'anglican-library', name: 'SPCK Library', cost: 5, copies: 1, effect: { kind: 'discount', target: 'govern', amount: 2 } } ],
  puritan:    [ { id: 'puritan-psalm-book', name: 'Bay Psalm Book', cost: 6, copies: 1, effect: { kind: 'actionBonus', action: 'fundraise', amount: 3 } },
                { id: 'puritan-lecture-day', name: 'Lecture Day', cost: 4, copies: 1, effect: { kind: 'discount', target: 'recruit', amount: 2 } } ],
  separatist: [ { id: 'separatist-hidden-church', name: 'Hidden Church', cost: 4, copies: 1, effect: { kind: 'discount', target: 'draft', amount: 2 } },
                { id: 'separatist-leiden', name: 'Leiden Contacts', cost: 5, copies: 1, effect: { kind: 'discount', target: 'recruit', amount: 2 } } ],
  quaker:     [ { id: 'quaker-meeting-network', name: 'Meeting Network', cost: 6, copies: 1, effect: { kind: 'harvestBonus', building: 'church', amount: 2 } },
                { id: 'quaker-plain-dealing', name: 'Plain Dealing', cost: 4, copies: 1, effect: { kind: 'discount', target: 'build', amount: 2 } } ],
  catholic:   [ { id: 'catholic-jesuit-letters', name: 'Jesuit Letters', cost: 6, copies: 1, effect: { kind: 'discount', target: 'govern', amount: 2 } },
                { id: 'catholic-proprietor', name: "Proprietor's Purse", cost: 6, copies: 1, effect: { kind: 'actionBonus', action: 'fundraise', amount: 3 } } ],
  dutch:      [ { id: 'dutch-west-india', name: 'West India Shares', cost: 7, copies: 1, effect: { kind: 'actionBonus', action: 'fundraise', amount: 2 } },
                { id: 'dutch-exchange', name: 'Amsterdam Exchange', cost: 5, copies: 1, effect: { kind: 'discount', target: 'invest', amount: 2 } } ],
  swedish:    [ { id: 'swedish-fort-christina', name: 'Fort Christina Stores', cost: 6, copies: 1, effect: { kind: 'harvestBonus', building: 'farm', amount: 2 } },
                { id: 'swedish-log-cabins', name: 'Log Cabins', cost: 4, copies: 1, effect: { kind: 'discount', target: 'build', amount: 2 } } ],
};
function buildDeck(churchId, rng) {
  const cards = [];
  for (const c of COMMON_CARDS) for (let i = 0; i < c.copies; i++) cards.push({ ...c });
  for (const c of (CHURCH_CARDS[churchId] || [])) for (let i = 0; i < c.copies; i++) cards.push({ ...c });
  return rng.shuffle(cards);
}

module.exports = { CHURCHES, CHURCH_BY_ID, MINORITY_FAITHS, TERRITORIES, REGION_TERRITORIES, REGION_ORDER, REGION_NAMES, buildDeck };

  return module.exports;
})();
