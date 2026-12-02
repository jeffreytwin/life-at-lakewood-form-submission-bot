// The to-do list each Community Alert carries (Jeff, 2026-10-17). An alert
// is a job for the frontlines person, not a notice: once every item is
// done or marked not applicable they mark it complete, or they dismiss it
// with a reason. It never closes on its own.
//
// The wording lives here and only the item keys are stored, so rewording
// an item reaches every alert, open or closed. Pure.

export type AlertKind = "sold_out" | "new_neighborhood" | "announcement" | "school_zones" | "hoa_cdd";

export interface ChecklistChoice {
  value: string;
  label: string;
}

export interface ChecklistItem {
  key: string;
  label: string;
  hint?: string;
  /** The Hub checks this one for itself while the alert is open; a person can still check it by hand. */
  auto?: boolean;
  /** Answers to pick from; picking one completes the item. */
  choices?: ChecklistChoice[];
  /** The page the item is about, linked beside it. */
  url?: string;
}

/** What an item's row says was done about it. */
export interface ItemState {
  item_key: string;
  done_at: string | null;
  by_hand: boolean;
  not_applicable: boolean;
  choice: string | null;
  note: string | null;
}

/** Facts about the alert that change what its items say. */
export interface ChecklistContext {
  /** The neighborhood is on Life At Lakewood, whose pages are sometimes built one by one rather than from the dynamic page. */
  legacySite: boolean;
  /** A school zones alert whose village page is built by hand, so is edited by hand rather than written with Apply. */
  staticPage?: boolean;
  /** An HOA/CDD alert's pages, as it was raised with them. */
  feePages?: FeePage[];
  /** An HOA/CDD alert raised for a site with no pages on the list yet: the fees to update across the site. */
  siteFees?: SiteFees;
}

/** The fees a site's HOA/CDD alert asks about with no pages to name, and where on the site they are stated. */
export interface SiteFees {
  fees: Fee[];
  where: string;
}

/** HOA dues and CDD fees, the two a fee check asks about. */
export type Fee = "hoa" | "cdd";

export const FEE_LABEL: Record<Fee, string> = { hoa: "HOA dues", cdd: "CDD fees" };

/** A page that states HOA dues or CDD fees, as an alert carries it: the fees it is to be checked for. */
export interface FeePage {
  id: string;
  label: string;
  url: string;
  fees: Fee[];
}

/** An HOA/CDD item's key: the page and the fee. */
export const feeItemKey = (pageId: string, fee: Fee) => `${pageId}:${fee}`;

/** The key of a to-do for the whole site, raised before any page is on the list. */
export const siteFeeItemKey = (fee: Fee) => `site:${fee}`;

const FEE_CHOICES: ChecklistChoice[] = [
  { value: "updated", label: "Updated" },
  { value: "no_change", label: "No change" },
];

export const LEGACY_DOMAIN = "lifeatlakewood.com";

const LEGACY_PAGES =
  "Life At Lakewood's neighborhood pages are sometimes built one by one: if this one is, edit the page itself in the Wix editor.";

const VILLAGE_ROW_HINT =
  "Start the row as a draft, then ask Claude to fill it in from the builder's and the community's pages: it fills blanks only and the row stays a draft. The price, square feet, bedroom, bathroom, garage and home type ranges fill themselves from the floor plans and listings. The main photo, the video and the map are yours to add.";

/**
 * A sold-out neighborhood: its new-build inventory reached zero, so the
 * website has to stop selling new builds there and start showing the
 * homes for sale. Both landing pages: the neighborhood page, which leads
 * with what the neighborhood is like, and the homes-for-sale page, which
 * leads with the inventory.
 */
export function soldOutItems(ctx: ChecklistContext): ChecklistItem[] {
  const pageHint = ctx.legacySite ? LEGACY_PAGES : undefined;
  return [
    {
      key: "confirm",
      label: "Confirm it's sold out: the builder's pages list no homes",
      hint: "The builder pages are linked above. If one still lists homes, the reading went wrong: dismiss this alert and check Floor Plans → Builder Connections.",
    },
    {
      key: "landing_language",
      label: "Landing page language no longer sells new builds (neighborhood page and homes-for-sale page)",
      hint: pageHint,
    },
    {
      key: "landing_images",
      label: "Landing page images no longer new-build specific (both pages)",
      hint: pageHint,
    },
    {
      key: "new_build_section",
      label: "The new-build section collapses, or is gone, on both pages",
      hint: pageHint,
    },
    {
      key: "listings_engine",
      label: "Set up in the listings engine with search terms",
      hint: "Listings → Neighborhoods. Checks itself once the neighborhood is there with a search term.",
      auto: true,
    },
    {
      key: "listings_section",
      label: "Both landing pages have a listings section ready to populate",
      hint: pageHint,
    },
    { key: "ad_language", label: "Advertising language is no longer new-build specific" },
    { key: "ad_images", label: "Advertising images are no longer new-build specific" },
    {
      key: "connections",
      label: "The builder connections: retire them, or keep them running to catch a new phase",
      hint: "Retiring is Floor Plans → Builder Connections → Remove. Checks itself once no connection is left running.",
      auto: true,
      choices: [
        { value: "retire", label: "Retire" },
        { value: "keep", label: "Keep running for a new phase" },
      ],
    },
  ];
}

/**
 * A neighborhood with homes for sale in a place we cover that is in
 * neither engine yet. Adding it to the engines is left to the person on
 * purpose: they choose the listings search terms, and set the new-build
 * connection up with Claude. The Hub ticks those two once it sees them.
 */
export function newNeighborhoodItems(ctx: ChecklistContext): ChecklistItem[] {
  const pageHint = ctx.legacySite ? LEGACY_PAGES : undefined;
  // Life At Lakewood's villages are AmenitiesbyVillage ("Villages"); Wellen
  // Park's, Parrish's and Sarasota's are the Neighborhoods collection
  // (docs/VILLAGE_RANGES.md).
  const collection = ctx.legacySite ? "Villages" : "Neighborhoods";
  return [
    {
      key: "village_row",
      label: `Row filled in, in the ${collection} collection: descriptions, amenities and links`,
      hint: VILLAGE_ROW_HINT,
    },
    {
      key: "pages",
      label: "Neighborhood page and homes-for-sale page created on the website",
      hint: pageHint,
    },
    {
      key: "landing_content",
      label: "Landing page language and images",
      hint: pageHint,
    },
    {
      key: "listings_engine",
      label: "Added to the listings engine with search terms",
      hint: "Listings → Neighborhoods, with whatever terms you want. Checks itself once the neighborhood is there with a search term.",
      auto: true,
    },
    {
      key: "new_build_engine",
      label: "Added to the new-build engine with a builder connection",
      hint: "Set the connection up with Claude. Checks itself once the community has a connection running.",
      auto: true,
    },
    { key: "advertising", label: "Advertising set up" },
    { key: "live_check", label: "Listings and new builds are showing on the live pages" },
  ];
}

/**
 * A village whose page names other schools than its homes are zoned for
 * (school-zones/scan.ts). A page built by hand (most of Life At Lakewood's
 * still are) is edited by hand; every other is written with Apply.
 */
export function schoolZoneItems(ctx: ChecklistContext): ChecklistItem[] {
  if (!ctx.staticPage) return [];
  return [
    {
      key: "page_schools",
      label: "Update the Schools section on the village page",
      hint: "The page is built by hand: edit it in the Wix editor. Checks itself when the next scan finds the page as it should be.",
      auto: true,
    },
  ];
}

/** A Wix blog post's address has /post/ in it; anything else is a page. */
const isBlogPost = (url: string) => /\/post\//i.test(url);

/**
 * The twice-yearly HOA/CDD check (Jeff, 2026-11-02): one item per page
 * and fee. The frontlines person asks Claude for the current figures by
 * hand, edits the page if they changed, and says which it was.
 */
export function hoaCddItems(ctx: ChecklistContext): ChecklistItem[] {
  // A site with no pages listed yet still gets its reminder (Jeff, 2026-11-02): one to-do per fee for the whole site.
  const siteItems: ChecklistItem[] = (ctx.siteFees?.fees ?? []).map((fee) => ({
    key: siteFeeItemKey(fee),
    label: `Update the ${FEE_LABEL[fee]} on ${ctx.siteFees!.where}`,
    hint:
      `Ask Claude for the current ${FEE_LABEL[fee]}, compare them with what each page says, and edit any that changed in Wix. ` +
      "Pick Updated or No change; a note with the figures keeps a record for next time. " +
      "Add the pages on the HOA/CDD Info tab and each gets its own to-do from the next check.",
    choices: FEE_CHOICES,
  }));
  const pageItems = (ctx.feePages ?? []).flatMap((page) =>
    page.fees.map((fee) => ({
      key: feeItemKey(page.id, fee),
      label: `${page.label}: ${FEE_LABEL[fee]}`,
      hint:
        `Ask Claude for the current ${FEE_LABEL[fee]} for the communities this page covers and compare them with what it says. ` +
        `If they've changed, edit it in ${isBlogPost(page.url) ? "the Wix Blog editor (it's a blog post)" : "the Wix editor"}. ` +
        "Pick Updated or No change; a note with the figures keeps a record for next time.",
      url: page.url,
      choices: FEE_CHOICES,
    }))
  );
  return [...siteItems, ...pageItems];
}

export function checklistFor(kind: AlertKind, ctx: ChecklistContext): ChecklistItem[] {
  switch (kind) {
    case "sold_out":
      return soldOutItems(ctx);
    case "new_neighborhood":
      return newNeighborhoodItems(ctx);
    // An announcement asks for a decision, not a list: watch it, ignore it
    // or dismiss it (watch-list.ts).
    case "announcement":
      return [];
    case "school_zones":
      return schoolZoneItems(ctx);
    case "hoa_cdd":
      return hoaCddItems(ctx);
  }
}

/** Done, or marked not applicable. */
export function isSettled(state: Pick<ItemState, "done_at" | "not_applicable"> | undefined): boolean {
  return Boolean(state && (state.done_at || state.not_applicable));
}

/** How far along an alert's list is; complete when every item is settled. */
export function progressOf(items: ChecklistItem[], states: Pick<ItemState, "item_key" | "done_at" | "not_applicable">[]) {
  const byKey = new Map(states.map((s) => [s.item_key, s]));
  const settled = items.filter((i) => isSettled(byKey.get(i.key))).length;
  return { settled, total: items.length, complete: items.length > 0 && settled === items.length };
}
