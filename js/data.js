window.CCCModules = window.CCCModules || {};
window.CCCModules['data'] = (function () {
  const module = { exports: {} };
  const exports = module.exports;
  function require(name) { return window.CCCModules[String(name).replace(/^\.\//, '')]; }
'use strict';
// Static game data: churches, the placeholder map, and the placeholder
// tableau deck. Geography and card lists are PLACEHOLDER content (stage 1);
// the structure follows the spec: 5 territories per region, >=3 landing
// territories (coastal or river) per region, exactly one Refuge per region,
// printed traits, adjacency including sea/river lanes.

// ---------------------------------------------------------------- churches
// Bends/frictions per the v2.1 brief. `flags` are read by the engine.
const CHURCHES = [
  { id: 'anglican',   name: 'Anglicans',         flags: { cheapChurch: true, boilAt4: true, universityEndgame: true, control3Pressure: true } },
  { id: 'puritan',    name: 'Puritans',          flags: { recruitBonus: true, churchConvertsExtra: true, pressureExtra: true } },
  { id: 'separatist', name: 'Separatists',       flags: { freePassage: true, draftAllKin: true, fundraiseLess: true } },
  { id: 'quaker',     name: 'Quakers',           flags: { soleWharfBonus: true, nativeMissionBonus: true, neverSeize: true, controlCap2: true } },
  { id: 'catholic',   name: 'Catholics',         flags: { nativeMissionDouble: true, convertedVillageEndgame: true, establishmentGuestFriction: true } },
  { id: 'dutch',      name: 'Dutch Reformed',    flags: { investDiscount: true, endowBetter: true, wharfBonus: true, recruitCostly: true } },
  { id: 'swedish',    name: 'Swedish Lutherans', flags: { farmBonus: true, feedingDiscount: true, settlementEndgame: true } },
];
const CHURCH_BY_ID = Object.fromEntries(CHURCHES.map(c => [c.id, c]));

// Faiths that exist only as dissenters/minorities (never playable).
const MINORITY_FAITHS = ['baptist', 'mennonite', 'presbyterian', 'methodist'];

// -------------------------------------------------------------------- map
// traits: landing = coastal/river (shiploads may land), refuge = the region's
// Refuge territory, native = a Native town is printed here; the rest flavour.
const MAP_FULL = [
  { id: 'newengland', name: 'New England', territories: [
    { id: 'boston',     name: 'Boston',            traits: ['landing', 'harbor'],           adj: ['plymouth', 'providence', 'mainecoast', 'newamsterdam'] },
    { id: 'plymouth',   name: 'Plymouth',          traits: ['landing'],                     adj: ['boston', 'providence', 'ctriver'] },
    { id: 'ctriver',    name: 'Connecticut River', traits: ['landing', 'river', 'fertile'], adj: ['plymouth', 'providence', 'hudson'] },
    { id: 'mainecoast', name: 'Maine Coast',       traits: ['landing', 'timber', 'native'], adj: ['boston'] },
    { id: 'providence', name: 'Providence',        traits: ['landing', 'refuge'],           adj: ['boston', 'plymouth', 'ctriver', 'longisland'] },
  ]},
  { id: 'middle', name: 'Middle Colonies', territories: [
    { id: 'newamsterdam', name: 'New Amsterdam',   traits: ['landing', 'harbor'],           adj: ['longisland', 'hudson', 'newjersey', 'boston', 'delawarebay'] },
    { id: 'longisland',   name: 'Long Island',     traits: ['landing'],                     adj: ['newamsterdam', 'providence'] },
    { id: 'hudson',       name: 'Hudson Valley',   traits: ['landing', 'river', 'fertile'], adj: ['newamsterdam', 'albany', 'ctriver', 'susquehanna'] },
    { id: 'albany',       name: 'Albany',          traits: ['native'],                      adj: ['hudson'] },
    { id: 'newjersey',    name: 'New Jersey',      traits: ['landing', 'refuge'],           adj: ['newamsterdam', 'delawarebay', 'philadelphia'] },
  ]},
  { id: 'pennsylvania', name: 'Pennsylvania', territories: [
    { id: 'philadelphia', name: 'Philadelphia',    traits: ['landing', 'harbor'],           adj: ['delawarebay', 'lancaster', 'newjersey'] },
    { id: 'delawarebay',  name: 'Delaware Bay',    traits: ['landing'],                     adj: ['philadelphia', 'newamsterdam', 'newjersey', 'easternshore'] },
    { id: 'lancaster',    name: 'Lancaster',       traits: ['landing', 'river', 'fertile'], adj: ['philadelphia', 'susquehanna', 'potomac'] },
    { id: 'susquehanna',  name: 'Susquehanna',     traits: ['native'],                      adj: ['lancaster', 'hudson', 'allegheny'] },
    { id: 'allegheny',    name: 'Allegheny Frontier', traits: ['refuge', 'timber'],         adj: ['susquehanna', 'potomac', 'piedmont'] },
  ]},
  { id: 'chesapeake', name: 'Chesapeake', territories: [
    { id: 'jamestown',    name: 'Jamestown',       traits: ['landing'],                     adj: ['norfolk', 'potomac'] },
    { id: 'norfolk',      name: 'Norfolk',         traits: ['landing', 'harbor'],           adj: ['jamestown', 'easternshore', 'capefear'] },
    { id: 'easternshore', name: 'Eastern Shore',   traits: ['landing', 'refuge'],           adj: ['norfolk', 'delawarebay', 'baltimore'] },
    { id: 'baltimore',    name: 'Baltimore',       traits: ['landing'],                     adj: ['easternshore', 'potomac'] },
    { id: 'potomac',      name: 'Potomac',         traits: ['landing', 'river', 'native'],  adj: ['baltimore', 'jamestown', 'lancaster', 'allegheny'] },
  ]},
  { id: 'south', name: 'The South', territories: [
    { id: 'charleston',   name: 'Charleston',      traits: ['landing', 'harbor'],           adj: ['capefear', 'savannah', 'piedmont'] },
    { id: 'capefear',     name: 'Cape Fear',       traits: ['landing'],                     adj: ['charleston', 'norfolk'] },
    { id: 'savannah',     name: 'Savannah',        traits: ['landing'],                     adj: ['charleston', 'piedmont', 'cherokee'] },
    { id: 'piedmont',     name: 'Piedmont',        traits: ['fertile', 'refuge'],           adj: ['charleston', 'savannah', 'cherokee', 'allegheny'] },
    { id: 'cherokee',     name: 'Cherokee Towns',  traits: ['native'],                      adj: ['savannah', 'piedmont'] },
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
// Region play order: regions in play = the first (players+1) of this list;
// the LAST region in play is locked until round 5 (v2.1 delta). Order chosen
// so the in-play map stays connected at every player count.
const REGION_ORDER = ['newengland', 'middle', 'pennsylvania', 'chesapeake', 'south'];
const REGION_NAMES = Object.fromEntries(MAP_FULL.map(r => [r.id, r.name]));

// ------------------------------------------------------------- tableau deck
// Placeholder content (stage 1): common staples in multiples + 2 unique cards
// per church. Effects are small and data-driven:
//   {kind:'actionBonus', action, amount}   added on first use of action/round
//   {kind:'discount', target, amount}      build|recruit|govern|invest|draft
//   {kind:'harvestBonus', building, amount} per staffed building at Harvest
//   {kind:'capacity', amount}              permanent crossing capacity
const COMMON_CARDS = [
  { id: 'congregation-network', name: 'Congregation Network', cost: 6, copies: 3, effect: { kind: 'actionBonus', action: 'fundraise', amount: 2 } },
  { id: 'merchant-house',       name: 'Merchant House',       cost: 7, copies: 2, effect: { kind: 'harvestBonus', building: 'wharf', amount: 1 } },
  { id: 'shipwright',           name: 'Shipwright',           cost: 5, copies: 2, effect: { kind: 'capacity', amount: 1 } },
  { id: 'patron',               name: 'Wealthy Patron',       cost: 4, copies: 2, effect: { kind: 'discount', target: 'build', amount: 1 } },
  { id: 'recruiting-sermon',    name: 'Recruiting Sermon',    cost: 4, copies: 2, effect: { kind: 'discount', target: 'recruit', amount: 1 } },
  { id: 'printing-shop',        name: 'Printing Shop',        cost: 9, copies: 1, effect: { kind: 'actionBonus', action: 'fundraise', amount: 3 } },
  { id: 'seminary-contact',     name: 'Seminary Contact',     cost: 6, copies: 1, effect: { kind: 'discount', target: 'govern', amount: 1 } },
  { id: 'granary',              name: 'Granary',              cost: 6, copies: 2, effect: { kind: 'harvestBonus', building: 'farm', amount: 1 } },
  { id: 'refuge-congregation',  name: 'Refuge Congregation',  cost: 4, copies: 2, effect: { kind: 'discount', target: 'draft', amount: 1 } },
];
const CHURCH_CARDS = {
  anglican:   [ { id: 'anglican-bishops-fund', name: "Bishop's Fund", cost: 6, copies: 1, effect: { kind: 'discount', target: 'build', amount: 2 } },
                { id: 'anglican-library', name: 'SPCK Library', cost: 5, copies: 1, effect: { kind: 'discount', target: 'govern', amount: 1 } } ],
  puritan:    [ { id: 'puritan-psalm-book', name: 'Bay Psalm Book', cost: 6, copies: 1, effect: { kind: 'actionBonus', action: 'fundraise', amount: 2 } },
                { id: 'puritan-lecture-day', name: 'Lecture Day', cost: 4, copies: 1, effect: { kind: 'discount', target: 'recruit', amount: 1 } } ],
  separatist: [ { id: 'separatist-hidden-church', name: 'Hidden Church', cost: 4, copies: 1, effect: { kind: 'discount', target: 'draft', amount: 1 } },
                { id: 'separatist-leiden', name: 'Leiden Contacts', cost: 5, copies: 1, effect: { kind: 'discount', target: 'recruit', amount: 1 } } ],
  quaker:     [ { id: 'quaker-meeting-network', name: 'Meeting Network', cost: 6, copies: 1, effect: { kind: 'harvestBonus', building: 'wharf', amount: 1 } },
                { id: 'quaker-plain-dealing', name: 'Plain Dealing', cost: 4, copies: 1, effect: { kind: 'discount', target: 'build', amount: 1 } } ],
  catholic:   [ { id: 'catholic-jesuit-letters', name: 'Jesuit Letters', cost: 6, copies: 1, effect: { kind: 'discount', target: 'govern', amount: 1 } },
                { id: 'catholic-proprietor', name: "Proprietor's Purse", cost: 6, copies: 1, effect: { kind: 'actionBonus', action: 'fundraise', amount: 2 } } ],
  dutch:      [ { id: 'dutch-west-india', name: 'West India Shares', cost: 7, copies: 1, effect: { kind: 'harvestBonus', building: 'wharf', amount: 1 } },
                { id: 'dutch-exchange', name: 'Amsterdam Exchange', cost: 5, copies: 1, effect: { kind: 'discount', target: 'invest', amount: 1 } } ],
  swedish:    [ { id: 'swedish-fort-christina', name: 'Fort Christina Stores', cost: 6, copies: 1, effect: { kind: 'harvestBonus', building: 'farm', amount: 1 } },
                { id: 'swedish-log-cabins', name: 'Log Cabins', cost: 4, copies: 1, effect: { kind: 'discount', target: 'build', amount: 1 } } ],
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
