window.CCCModules = window.CCCModules || {};
window.CCCModules['numbers'] = {
  "actions": {
    "boilSuppressCost": 3,
    "dutchRecruitExtra": 0,
    "fundraiseBase": 9,
    "fundraiseEraFactors": {
      "1": 1,
      "2": 0.6666667,
      "3": 0.3333333
    },
    "recruitBonusEnabled": false,
    "recruitCapEra2Plus": 1,
    "recruitCostEra2Plus": 1,
    "recruitCostPerPerson": 2,
    "separatistFundraisePenalty": 3
  },
  "buildings": {
    "anglicanChurchDiscount": 2,
    "catholicUniversityDiscount": 4,
    "churchCost": 5,
    "churchDiscountByChurch": {
      "anglican": 2,
      "puritan": 0
    },
    "farmCost": 3,
    "universityCost": 12,
    "universityMinResidents": 4
  },
  "candidate": "leaner-0.13",
  "charters": {
    "bonusTiers": {
      "tier1Rounds1to3": {
        "company": 7,
        "royal": 7
      },
      "tier2Rounds4to7": {
        "company": 4,
        "royal": 3
      },
      "tier3Rounds8plus": {
        "company": 2,
        "royal": 2
      }
    },
    "companyDividendMin": 0,
    "companyDividendPerFull10": 1,
    "companyFreeFirstPassage": false,
    "companyInvestDiscount": 0,
    "royalFineCap": 1,
    "royalGovernDiscount": 1
  },
  "compact": {
    "adherentFloor": 6,
    "covenantEndgameExtra": 0,
    "minClaimed": 1,
    "recruitDiscount": 0,
    "waiveChurch": true,
    "waivePlurality": true,
    "winterClaimedIncome": 1,
    "winterClaimedIncomeDivisor": 2
  },
  "covenant": {
    "adherentFloor": 7,
    "minClaimed": 2
  },
  "draft": {
    "kinCost": 1,
    "nonKinCost": 1,
    "tolerationDraftAnywhere": true,
    "tolerationFirstPick": true,
    "tolerationHolderFree": true
  },
  "endgame": {
    "anglicanUniversityExtra": 1,
    "communityCap": 3,
    "communityPerChurch": 1,
    "communityPerClaimed": 1,
    "control2Each": 1,
    "control3Each": 4,
    "controlCapTotal": 99,
    "covenantHeldEach": 2,
    "largestDenominationFirst": 3,
    "largestDenominationSecond": 2,
    "moneyConversionCap": 4,
    "moneyPerInfluence": 15,
    "shelteredDissenterCap": 8,
    "shelteredDissenterEach": 1,
    "swedishCap": 0,
    "swedishPerClaimedAbove3": 1,
    "tolerationCap": 5,
    "tolerationCovenantExtra": 1,
    "tolerationPerShelteredInRegion": 2,
    "universityEach": 0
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
    "church": 1,
    "claim": 1,
    "firstClaimInRegion": 1,
    "majorityFirst": 1,
    "majoritySecond": 0,
    "tolerationShelter": 0,
    "trackTrigger": 13,
    "university": 4
  },
  "investStructure": "hybrid",
  "lab15": {
    "era3Shutdown": true
  },
  "lab16": {
    "turnBased": true,
    "waiver": true
  },
  "lab17": {
    "unified": {
      "sharePrice": 4
    }
  },
  "lab18": {
    "winterDeclare": true
  },
  "passage": {
    "baseCrossingCapacity": 4,
    "capacityUpgradeCost": 5,
    "capacityUpgradeSize": 2,
    "costPerPerson": 4,
    "firstVoyageAttrition": 0,
    "firstVoyageMinPeople": 4,
    "maxCrossingCapacity": 7,
    "minorityPerFull": 10,
    "separatistFreePassage": 1
  },
  "production": {
    "cashCropNoFeed": true,
    "cashCropTerritories": [
      "jamestown",
      "maryland",
      "charleston"
    ],
    "companyFarmBonus": 0,
    "farmFeedLimit": 4,
    "farmYield": 2,
    "farmYieldByTerritory": {
      "backcountry": 3,
      "boston": 2,
      "capefear": 3,
      "charleston": 5,
      "ctriver": 4,
      "easternshore": 4,
      "ebenezer": 4,
      "hudsonvalley": 4,
      "jamestown": 5,
      "lancaster": 5,
      "longisland": 4,
      "maryland": 5,
      "newamsterdam": 3,
      "newhaven": 2,
      "norfolk": 4,
      "philadelphia": 4,
      "plymouth": 3,
      "providence": 3,
      "savannah": 4,
      "shenandoah": 5
    },
    "swedishFarmBonus": 0,
    "taxResidentCap": 1,
    "tolerationHarvestBonus": 5,
    "tolerationShelterHarvestEach": 2
  },
  "rules": {
    "communityConvertThreshold": 2,
    "communityPackage": true,
    "controlWinterConversion": false,
    "covenantTiedOk": true,
    "establishmentHolderPressure": 0,
    "missionReachAdjacent": true,
    "nativeSeedPerRegion": 1,
    "regionCount": 4,
    "territoryCap": 7,
    "universityControlPressureFactor": 0
  },
  "rulesVersion": "leaner-america-1",
  "start": {
    "homeCapacity": 8,
    "homePeople": 4,
    "marketPoolSize": 7,
    "money": 10,
    "tableauSlots": 6
  },
  "twoPlayer": {
    "passage": {
      "firstVoyageMinPeople": 5
    }
  },
  "version": "numbers-2.2.1",
  "winter": {
    "catholicEstablishmentExtraPerClaimed": 0,
    "feedingCostPerPerson": 1,
    "starvingTimeMultiplier": 1
  }
}
;
