window.CCCModules = window.CCCModules || {};
window.CCCModules['numbers'] = {
  "actions": {
    "boilSuppressCost": 3,
    "dutchEndowRate": 1,
    "dutchRecruitExtra": 0,
    "endowRate": 2,
    "endowStep": 2,
    "fundraiseBase": 9,
    "fundraiseEraFactors": {
      "1": 1.0,
      "2": 0.6666667,
      "3": 0.3333333
    },
    "recruitCostPerPerson": 2,
    "separatistFundraisePenalty": 3
  },
  "buildings": {
    "anglicanChurchDiscount": 2,
    "churchCost": 5,
    "farmCost": 3,
    "foundSettlementCost": 4,
    "universityCost": 10,
    "universityMinResidents": 4,
    "wharfCost": 4,
    "catholicUniversityDiscount": 4
  },
  "charters": {
    "bonusTiers": {
      "tier1Rounds1to3": {
        "company": 3,
        "royal": 6
      },
      "tier2Rounds4to7": {
        "company": 3,
        "royal": 4
      },
      "tier3Rounds8plus": {
        "company": 1,
        "royal": 2
      }
    },
    "companyDividendMin": 0,
    "companyDividendPerFull10": 2,
    "royalFineCap": 1,
    "royalGovernDiscount": 0,
    "companyInvestDiscount": 1
  },
  "compact": {
    "boilAt4": false,
    "covenantEndgameExtra": 1,
    "draftAnywhere": false,
    "draftFree": false,
    "markerAtSigning": false,
    "minSettlements": 1,
    "minusPressure": false,
    "musterExtra": 0,
    "neverCollapse": false,
    "recruitDiscount": 1,
    "signingBonus": 0,
    "threeCovenants": false,
    "waivePlurality": true,
    "winterCovenantIncome": 0,
    "winterSettlementIncome": 1
  },
  "draft": {
    "kinCost": 1,
    "nonKinCost": 1,
    "tolerationHolderFree": true
  },
  "endgame": {
    "anglicanUniversityExtra": 1,
    "communityCap": 2,
    "communityPerSettlement": 1,
    "covenantHeldEach": 2,
    "largestDenominationFirst": 3,
    "largestDenominationSecond": 2,
    "shelteredDissenterCap": 8,
    "shelteredDissenterEach": 1,
    "swedishCap": 1,
    "swedishPerSettlementAbove3": 1,
    "tolerationCap": 5,
    "tolerationPerShelteredInRegion": 2,
    "universityEach": 2
  },
  "govern": {
    "costToLevel": {
      "1": 2,
      "2": 2,
      "3": 4
    },
    "noCovenantOrTolerationLevel2Multiplier": 2
  },
  "influence": {
    "church": 3,
    "firstControl2InRegion": 2,
    "firstControl3InRegion": 3,
    "firstSettlementInRegion": 1,
    "majorityFirst": 2,
    "majoritySecond": 1,
    "settlement": 1,
    "trackTrigger": 20,
    "university": 3
  },
  "passage": {
    "baseCrossingCapacity": 4,
    "capacityUpgradeCost": 5,
    "capacityUpgradeSize": 2,
    "costPerPerson": 3,
    "minorityPerFull": 8,
    "separatistFreePassage": 1
  },
  "production": {
    "dutchWharfBonus": 2,
    "farmYield": 4,
    "quakerSoleWharfBonus": 2,
    "swedishFarmBonus": 0,
    "wharfYield": 5,
    "taxResidentCap": 3,
    "tolerationHarvestBonus": 5,
    "companyWharfBonus": 1
  },
  "rulesVersion": "simplification-1",
  "start": {
    "homeCapacity": 8,
    "homePeople": 3,
    "marketPoolSize": 7,
    "money": 14,
    "tableauSlots": 6
  },
  "version": "numbers-1.4.0",
  "winter": {
    "catholicEstablishmentExtraPerSettlement": 0,
    "feedingCostPerPerson": 1,
    "starvingTimeMultiplier": 2
  },
  "rules": {
    "communityConvertThreshold": 2,
    "covenantTiedOk": true,
    "establishmentHolderPressure": 0
  }
};
