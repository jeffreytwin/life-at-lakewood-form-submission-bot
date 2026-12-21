// How each site spells the village range fields (ranges.ts,
// VillageRangeProfile). Lakewood's AmenitiesbyVillage is the model the
// logical fields are named after; Wellen Park's HousesforSale-DynamicPages
// names them its own way and keeps its own methodology where it differs
// (Jeff, 2026-10-27): tags that read "2 Car" and "Single Family Homes",
// coach homes as their own filter, a one-line comma-separated home types
// text, and no dropdown fields.

import { BUILD_COLOR_GREEN, BUILD_COLOR_GREY, type VillageRangeProfile } from "@/lib/villages/ranges";

export const LAKEWOOD_PROFILE: VillageRangeProfile = {
  name: "lakewood",
  fields: {
    priceRange: "priceRange",
    priceRangeDropdown: "priceRangeDropdown",
    priceRangeNew: "priceRangeNew",
    squareFootageRange: "squareFootageRange",
    bedrooms: "bedrooms",
    bedroomsNew: "bedroomsNew",
    bedroomsDropdown: "bedroomsDropdown",
    bathrooms: "bathrooms",
    bathroomsNew: "bathroomsNew",
    bathroomsDropdown: "bathroomsDropdown",
    garages: "garages",
    garagesNew: "garagesNew",
    garagesDropdown: "garagesDropdown",
    homeTypeNew: "homeTypeNew",
    homeTypesDropdown: "homeTypesDropdown",
    homeTypes: "homeTypes",
    hasListingsOrNewConstruction: "hasListingsOrNewConstruction",
    hasNewConstruction: "hasNewConstruction",
    buildYourHomeColor: "buildYourHomeColor",
  },
  titleKeys: ["title", "villagesTitle"],
  garageTagSuffix: "",
  sqftSuffix: " square feet",
  buildColors: { green: BUILD_COLOR_GREEN, grey: BUILD_COLOR_GREY },
  villageAliases: {},
  homeTypes: [
    { kind: "single-family", tag: "Single Family Home", dropdown: "Single Family Home", display: "Single Family" },
    { kind: "villa", tag: "Villa", dropdown: "Attached Villas", display: "Villas" },
    { kind: "townhome", tag: "Townhome", dropdown: "Townhomes", display: "Townhomes" },
    { kind: "condominium", tag: "Condominium", dropdown: "Condominiums", display: "Condominiums" },
  ],
  // Lakewood has no coach home filter: a coach home is a condominium there.
  foldHomeTypes: { "coach-home": "condominium" },
  homeTypesSeparator: "\n",
};

export const WELLEN_PARK_PROFILE: VillageRangeProfile = {
  name: "wellen-park",
  fields: {
    priceRange: "priceRange",
    priceRangeDropdown: null,
    priceRangeNew: "priceRangeTags",
    squareFootageRange: "squareFeet",
    bedrooms: "bedroomRange",
    bedroomsNew: "bedroomTags",
    bedroomsDropdown: null,
    bathrooms: "bathroomRange",
    bathroomsNew: "bathroomTags",
    bathroomsDropdown: null,
    garages: "garageSizeRange",
    garagesNew: "garageSizeTags",
    garagesDropdown: null,
    homeTypeNew: "homeTypeTags",
    homeTypesDropdown: null,
    homeTypes: "homeTypes",
    hasListingsOrNewConstruction: "hasListingsOrNewConstruction",
    hasNewConstruction: "hasNewConstruction",
    buildYourHomeColor: "buildYourHomeColor",
  },
  // "Wellen Park Golf & Country Club" is the title; the plans and listings
  // call it "Wellen Park Country Club", its filtering name.
  titleKeys: ["title", "villageNameForFiltering"],
  garageTagSuffix: " Car",
  sqftSuffix: " square feet",
  buildColors: { green: BUILD_COLOR_GREEN, grey: BUILD_COLOR_GREY },
  villageAliases: {},
  homeTypes: [
    { kind: "single-family", tag: "Single Family Homes", dropdown: "Single Family Homes", display: "Single Family" },
    { kind: "villa", tag: "Villas", dropdown: "Villas", display: "Villas" },
    { kind: "townhome", tag: "Townhomes", dropdown: "Townhomes", display: "Townhomes" },
    { kind: "condominium", tag: "Condominiums", dropdown: "Condominiums", display: "Condos" },
    { kind: "coach-home", tag: "Coach Homes", dropdown: "Coach Homes", display: "Coach Homes" },
  ],
  foldHomeTypes: {},
  homeTypesSeparator: ", ",
};

/**
 * Parrish's HousesforSale-DynamicPages is Wellen Park's shape with one
 * difference (Jeff, 2026-10-27): the grey is #BEBEBE. Its square footage
 * now reads "1,500 - 4,900 square feet" like Wellen Park's, though its
 * rows had no suffix before (Jeff, 2026-10-27). Its fallback fields
 * (priceRangeFallback and friends) serve something else and are not
 * touched. Two villages the sources name otherwise are aliased to their
 * rows; The Towns at Firethorn and Firethorn are separate communities.
 */
export const PARRISH_PROFILE: VillageRangeProfile = {
  ...WELLEN_PARK_PROFILE,
  name: "parrish",
  buildColors: { green: BUILD_COLOR_GREEN, grey: "#BEBEBE" },
  villageAliases: {
    "Crosswind Ranch": "Crosswind",
    "Del Webb Explore North River Ranch": "Del Webb Explore",
  },
};

/**
 * Life At Sarasota's Wix site is a duplicate of Life At Parrish (made
 * 2026-11-30), so its HousesforSale-DynamicPages is Parrish's shape, the
 * #BEBEBE grey included. The two aliases are Parrish's own villages and
 * are not carried over. Its own: Skye Ranch is one neighborhood page
 * (Jeff, 2026-11-30) and Taylor Morrison's three communities there are
 * each a community in the new-build engine, so their plans count toward
 * the "Skye Ranch" row with the listings (wix-references.ts, VILLAGE_PAGES,
 * points their rows at the same page). Without these the three would be
 * villages no row matches, and the row would say it has no new
 * construction. The Towns at Tiburon is Taylor Morrison's townhome
 * community at Tiburon and counts toward the "Tiburon" row the same way
 * (2026-12-21).
 */
export const SARASOTA_PROFILE: VillageRangeProfile = {
  ...PARRISH_PROFILE,
  name: "sarasota",
  villageAliases: {
    "Esplanade at Skye Ranch": "Skye Ranch",
    "Cassia at Skye Ranch": "Skye Ranch",
    "The Towns at Skye Ranch": "Skye Ranch",
    "The Towns at Tiburon": "Tiburon",
  },
};
