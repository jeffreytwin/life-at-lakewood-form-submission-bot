// What every plan reads like on the site whatever the builder called it
// (Jeff, 2026-09-20): one of five home types, and a single number for
// bedrooms and bathrooms, the larger end of any range. Applied to every
// engine's output before the diff (sync.ts), so a builder engine can pass
// through whatever its page says. No IO here.

import { normKey, type NormalizedPlan } from "@/lib/floorplans/types";

export const HOME_TYPES = ["Single Family Home", "Townhome", "Condominium", "Coach Home", "Attached Villa"] as const;
export type HomeType = (typeof HOME_TYPES)[number];

export const isHomeType = (value: unknown): value is HomeType => HOME_TYPES.includes(value as HomeType);

/**
 * The standard home type a builder's label means, or null when the label
 * names none (the Hub then asks for it). Only a label that names a kind of
 * home counts: "Homes", "Houses", "Estates" or "Single-Story" say nothing
 * of whether the house stands alone, and reading them as single-family
 * filed townhomes and villas as houses (Jeff, 2026-10-14: "we should not
 * guess"). Order matters: "Coach Home" before the condominium words,
 * "detached" before the villa words (a detached villa is a single-family
 * home).
 */
export function standardHomeType(raw: string | null | undefined): HomeType | null {
  const t = (raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;
  if (isHomeType(raw?.trim())) return raw!.trim() as HomeType;
  if (/\b(town ?homes?|town ?houses?|towns|row ?homes?|row ?houses?)\b/.test(t)) return "Townhome";
  if (/\b(coach|carriage)\b/.test(t)) return "Coach Home";
  if (/\bcondo/.test(t) || /\b(flats?|apartments?)\b/.test(t)) return "Condominium";
  // A "detached villa" (Taylor Morrison's Detached Villa Golf Collection) stands alone: single-family.
  if (/\bdetached\b/.test(t)) return "Single Family Home";
  if (/\bvillas?\b|\bduplex\b|\bpaired\b|\btwin\b/.test(t)) return "Attached Villa";
  if (/\bsingle ?family\b|\bsfh\b|\bsfr\b/.test(t)) return "Single Family Home";
  return null;
}

/**
 * Bathrooms from a count of full baths and a count of half baths, as the
 * whole site writes them: the full baths, and ".5" for any half baths at
 * all — four full and one half are "4.5", five full and three half "5.5"
 * (Jeff, 2026-09-24: ".5 everywhere", as every builder on the site already
 * shows it). None gives the full baths alone. Adding a half for each half
 * bath, as Pulte's and Highland's readers did, made three full and two
 * half "4". Null without a count of full baths.
 */
export function bathsOf(full: number | null | undefined, half: number | null | undefined): string | null {
  if (full == null || !Number.isFinite(full)) return null;
  const halves = half != null && Number.isFinite(half) && half > 0;
  if (!Number.isInteger(full) || !halves) return String(full);
  return `${full}.5`;
}

/**
 * The bathrooms Perry's plan pages give as two counts in their strip of
 * facts, "2 Baths 2 Cars 1 Half Baths", as bathsOf writes them. Only that
 * strip: other builders lay their counts out differently — David Weekley's
 * "Bedrooms 3 Full Baths 2 Half Bath 1" puts each number after its label,
 * and read the other way it pairs the wrong numbers — so a page without
 * the strip says nothing here. Pure.
 */
export function bathsStated(text: string): string | null {
  const strip = /(\d+)\s*Baths?\s+\d+\s*Cars?\s+(\d+)\s*Half\s*Baths?\b/i.exec(text);
  return strip ? bathsOf(Number(strip[1]), Number(strip[2])) : null;
}

/**
 * The bedrooms and bathrooms on David Weekley's own home or plan page, from
 * its strip of facts with each number before its label: "2 Stories 3
 * Bedrooms 2 Full Baths 1 Half Baths 2 Car Garage" is 3 beds and "2.5".
 * The cards on its community pages put each number after its label
 * instead — "Sq. Ft: 1864 Stories 2 Bedrooms 3 Full Baths 2 Half Bath 1
 * Car Garage 2" — and read the other way they gave the Magbee II at 10780
 * Oak Bend Drive 3 full and 2 half baths, "3.5", where it has 2 and 1
 * (North River Ranch, Jeff 2026-10-05). A card's stories follow its square
 * feet, so "1864 Stories" is no strip. The page's first strip is its own;
 * the cards for other homes come after it. A count given as a range is its
 * larger end: The Crab Creek's strip reads "4 Bedrooms 3 - 4 Full Baths 1
 * Half Baths", 4.5, where the strip went unread and a reading gave 4 one
 * night and 4.5 the next (Palmera, Jeff 2026-10-07).
 *
 * The garage is the strip's too, as the page writes it, range and all, for
 * standardGarages to take the larger end of. The strip was read only where
 * its garage was one number, so The Boundary's "1 Stories 3 Bedrooms 2 Full
 * Baths 2 - 3 Car Garage" went unread, and the counts came from the
 * community page's card instead — "Full Baths 2 Car Garage 2 - 3", which a
 * reading paired the wrong way round: 3 baths and a 2 car garage, where the
 * plan has 2 baths and up to 3 (Vistera of Venice, Jeff 2026-12-03). Null
 * without a strip. Pure.
 *
 * The page's data gives the same counts and is asked before the strip
 * (weekley.ts, weekleyFacts); the strip is what is left where a page
 * carries no data.
 */
export function weekleyCounts(text: string): { beds: string; baths: string; garages: string } | null {
  const count = String.raw`(\d+)(?:\s*(?:-|–|to)\s*(\d+))?`;
  const cars = String.raw`(\d+(?:\.\d+)?(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?)`;
  const strip = new RegExp(
    String.raw`\b(\d)\s*Stor(?:y|ies)\s+${count}\s*Bedrooms?\s+${count}\s*Full\s*Baths?(?:\s+(\d+)\s*Half\s*Baths?)?\s+${cars}\s*Car\b`,
    "i"
  ).exec(text);
  const top = (low: string, high: string | undefined) => Math.max(Number(low), high != null ? Number(high) : 0);
  if (strip) {
    return {
      beds: String(top(strip[2], strip[3])),
      baths: bathsOf(top(strip[4], strip[5]), strip[6] != null ? Number(strip[6]) : null)!,
      garages: strip[7].replace(/\s+/g, " "),
    };
  }
  // The strip as the pages drawn since 2026-12-08 write it, the stories
  // after the baths: a home's "3 bedrooms 2 full baths 1 half bath 2
  // stories 2 car garage", a plan's "3 Bedrooms 2 Bathrooms 1 Half Baths 2
  // Stories 2 Car Garage". A card's "Bedrooms 3 Full Baths 2 Half Bath 1 Car
  // Garage 2" has no stories before its garage, and is still no strip.
  const anew = new RegExp(
    String.raw`\b${count}\s*Bedrooms?\s+${count}\s*(?:Full\s*Baths?|Bathrooms?)(?:\s+(\d+)\s*Half\s*Baths?)?\s+\d\s*Stor(?:y|ies)\s+${cars}\s*Car\b`,
    "i"
  ).exec(text);
  if (!anew) return null;
  return {
    beds: String(top(anew[1], anew[2])),
    baths: bathsOf(top(anew[3], anew[4]), anew[5] != null ? Number(anew[5]) : null)!,
    garages: anew[6].replace(/\s+/g, " "),
  };
}

/**
 * The larger end of a range: "3-4" is "4", "2.5 - 3.5" is "3.5", "3 to 4"
 * is "4". A single number, "3+", or text without two numbers is kept as it
 * came; blank stays blank.
 */
export function largestInRange(text: string | null | undefined): string {
  const s = (text ?? "").trim();
  if (!s) return "";
  const numbers = s.match(/\d+(?:\.\d+)?/g);
  if (!numbers || numbers.length < 2) return s;
  return String(Math.max(...numbers.map(Number)));
}

const FULL_AND_HALF = /(\d+)\s*full(?:\s*baths?)?\s*(?:and|&|\+|,|\/)\s*(\d+)\s*half\b/i;

/**
 * Bathrooms where the words give full and half baths: Kolter's "3 Full and
 * 1 Half Bath" is "3.5" (bathsOf). Read from the words, not from Claude's
 * count of them, which came back "3" one night and "3.5" the next and put
 * the change in the queue both ways (Jeff, 2026-09-26). Null where the
 * words give no such pair. Pure.
 */
export function fullAndHalfBaths(text: string | null | undefined): string | null {
  const pair = FULL_AND_HALF.exec(String(text ?? ""));
  return pair ? bathsOf(Number(pair[1]), Number(pair[2])) : null;
}

/**
 * A count of bedrooms or bathrooms as the sites show one: a number. Homes
 * by Towne gives bedrooms as "4 + Den + Bonus Room" and "3 + Study" (Jeff,
 * 2026-09-26); the rooms besides the bedrooms are not bedrooms, so the
 * count is the number. "4 Bedrooms" is "4", full and half baths are
 * written as bathsOf writes them, a range is its larger end
 * (largestInRange), and a bare "5+" is kept as it came. Pure; exported
 * for tests.
 */
export function roomCount(text: string | null | undefined): string {
  const s = (text ?? "").trim();
  if (!s) return "";
  const split = fullAndHalfBaths(s);
  if (split) return split;
  const count = largestInRange(s.replace(/\s*\+\s*[a-z].*$/i, ""));
  const number = count.match(/^\d+(?:\.\d+)?/)?.[0];
  return number && /[a-z]/i.test(count) ? number : count;
}

/** The numbers builders spell out: "Three Car Garage", "Two 2-Car Garage", "Double Garage". */
const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  single: 1,
  two: 2,
  double: 2,
  three: 3,
  triple: 3,
  four: 4,
  quad: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const WORDS = Object.keys(WORD_NUMBERS).join("|");
const NUMBER_WORD = new RegExp(`\\b(${WORDS})\\b`, "gi");

/** So many garages of so many cars each: Stock's "Two 2-Car Garage" is four bays, not two. */
const MULTIPLIED = new RegExp(`\\b(${WORDS})\\s+(\\d+(?:\\.\\d+)?)\\s*-?\\s*car\\b`, "i");

/** The number a token stands for, spelled or written; null when it stands for none. */
function countOf(token: string): number | null {
  const n = /^\d/.test(token) ? Number(token) : WORD_NUMBERS[token.toLowerCase()];
  return Number.isFinite(n) ? n : null;
}

/**
 * Garages as the sites show them: the builder's number of cars, kept as it
 * is, "2.5 car" (Jeff, 2026-09-21: never rounded), the larger end of a
 * range as with beds and baths. A number the builder spelled out counts
 * ("Three Car Garage" is 3), and a label that counts garages rather than
 * cars is multiplied out — Stock writes "Two 2-Car Garage" for the four
 * bays its own icon row shows (Jeff, 2026-09-22). Nothing for nothing, and
 * a label with no number in it ("Yes") is kept as it is for a person to fix.
 */
export function standardGarages(text: string | null | undefined): string | null {
  const s = (text ?? "").trim();
  if (!s) return null;
  const multiplied = s.match(MULTIPLIED);
  const garages = multiplied ? countOf(multiplied[1]) : null;
  const each = multiplied ? Number(multiplied[2]) : 0;
  if (garages && each > 0) return `${Math.round(garages * each * 10) / 10} car`;
  const spelled = s.replace(NUMBER_WORD, (word) => String(WORD_NUMBERS[word.toLowerCase()]));
  const numbers = spelled.match(/\d+(?:\.\d+)?/g);
  if (!numbers) return s;
  return `${Math.max(...numbers.map(Number))} car`;
}

/**
 * What a plan is where the builder's own pages do not say. Stock Luxury
 * Homes builds single-family homes and nothing else (Jeff, 2026-09-22), and
 * its pages name no type at all, so a setting says it once rather than a
 * person saying it on every plan. Set for one community (Builder
 * Connections, migration 081) or for the builder (Jeff, 2026-10-14).
 */
export interface BuilderDefaults {
  /** The home type of a plan whose pages name none: the community's setting, else the builder's. */
  homeType?: HomeType | null;
}

/**
 * The word a builder's plans are named with, where its pages leave it off
 * some of them. Adams Homes lists "Plan 1820", but a plan kept from its
 * homes is named as the homes print it, "1970" (Jeff, 2026-10-02): every
 * Adams plan reads "Plan …", and so does the base plan each home names.
 */
const PLAN_NAME_PREFIX: Record<string, string> = { "Adams Homes": "Plan" };

/**
 * Every plan named the builder's way (PLAN_NAME_PREFIX): a plan named by
 * its number alone takes the word in front, and a home's base plan the
 * same. Plan keys are left as they are (withFiledPlanKeys settles them), so a plan keeps its row on the
 * site and only its name changes. Pure; exported for tests.
 */
export function withPlanNamePrefix(plans: NormalizedPlan[], builderName: string): NormalizedPlan[] {
  const prefix = PLAN_NAME_PREFIX[builderName];
  if (!prefix) return plans;
  const named = (name: string | null | undefined) => {
    const bare = (name ?? "").trim();
    return /^\d/.test(bare) ? `${prefix} ${bare}` : name;
  };
  return plans.map((p) =>
    p.quickMoveIn
      ? p.relatedPlanName ? { ...p, relatedPlanName: named(p.relatedPlanName) } : p
      : { ...p, name: named(p.name) ?? p.name }
  );
}

/**
 * One key for a plan however the page names it that night. The key is
 * made from the name the engine reads, and Adams' page is read as "Plan
 * 1512" one night and "1512" another, so one plan took two rows, "plan-1512"
 * and "1512". Each was in Wix, and whichever the night missed came up for
 * removal while the plan was still listed (Aviary at Rutland Ranch,
 * 2026-11-02). A plan whose name is a number, with or without the builder's
 * word in front, takes the key it is filed under (`taken`: the
 * connection's rows and its stand-in rules). It takes the key with the word
 * where both are filed, so the extra row comes up for removal. A plan with
 * neither filed takes the key with the word too. No key that another plan
 * of the run was read under is taken. Pure; exported for tests.
 */
export function withFiledPlanKeys(plans: NormalizedPlan[], builderName: string, taken: Set<string>): NormalizedPlan[] {
  const prefix = PLAN_NAME_PREFIX[builderName];
  if (!prefix) return plans;
  const lead = new RegExp(`^\\s*${prefix}\\b\\s*`, "i");
  const read = new Set(plans.map((p) => p.planKey));
  return plans.map((p) => {
    if (p.quickMoveIn) return p;
    const bare = (p.name ?? "").replace(lead, "").trim();
    if (!/^\d/.test(bare)) return p;
    const plain = normKey(bare);
    const named = normKey(`${prefix} ${bare}`);
    if (p.planKey !== plain && p.planKey !== named) return p;
    const key = [named, plain].find((k) => taken.has(k)) ?? named;
    return key === p.planKey || read.has(key) ? p : { ...p, planKey: key };
  });
}

/**
 * The settings, as far as standardizing cares: the community's home type
 * (its connection's) before the builder's; anything unrecognized is ignored.
 */
export function builderDefaults(config: Record<string, unknown> | null | undefined, communityHomeType?: unknown): BuilderDefaults {
  if (isHomeType(communityHomeType)) return { homeType: communityHomeType };
  const homeType = config?.homeType;
  return { homeType: isHomeType(homeType) ? homeType : null };
}

/**
 * What a builder labels as a tour that is not one: an interactive floor
 * plan — a drawing to click around, not a walkthrough of the house.
 * Perry's "3D Tour" button opens one at blu-plan.com (Jeff, 2026-09-22);
 * Neal Communities' at ifp.thebdxinteractive.com, ML3DS's at
 * rifp.ml3ds-iconstage.com and CPS's at planviewer.cpsusa.com (Jeff,
 * 2026-09-25). Here rather than in one engine, because the label is the
 * builder's and any engine can be taken in by it.
 */
const INTERACTIVE_PLAN = /(?:^|\/\/|\.)(?:blu-plan\.com|thebdxinteractive\.com|ml3ds-iconstage\.com|planviewer\.cpsusa\.com)(?:[/:?#]|$)/i;

/**
 * Lennar's own tour links, which its feeds began giving in place of the
 * modsy ones on 2026-09-25: hd.lennar.com/tours/3914/ shows a broken tour,
 * where the modsy link it replaced still works (Jeff, 2026-09-25). One of
 * these is never a plan's tour; the modsy tour it stands for is found by
 * its number where one is known (tours.ts).
 */
const LENNAR_TOUR = /^https?:\/\/hd\.lennar\.com\//i;

/**
 * Addresses that are never a tour, whatever a page calls them: KB's
 * "kb-vu.com/reservu/…" is its reservation app, and a picture or a
 * document is a picture or a document — KB's Plan 1707 at Creekside came
 * back with its front elevation (".../exterior-images-front/…-exterior_4050-1.jpg")
 * as its tour (Jeff, 2026-09-25). And 149.photos, which David Weekley links
 * under "Virtual Tour", plays a slideshow of photographs: The Truman at
 * North River Ranch was offered one of a house at Waterset (Jeff,
 * 2026-12-08). displays.obeo.com is the same thing, the gallery played as
 * a slideshow: The Kimblewick and The Kingsbridge at Vistera of Venice were
 * each offered one (Jeff, 2026-12-08).
 */
const NOT_A_TOUR = /(?:^|\/\/|\.)(?:kb-vu\.com|149\.photos|displays\.obeo\.com)(?:[/:?#]|$)|\.(?:jpe?g|png|webp|avif|gif|svg|pdf)(?:[?#]|$)/i;

/** The address if it is a tour at all, and nothing if it only says it is. Exported for tests. */
export function asTour(url: string | null | undefined): string | null {
  const address = url?.trim();
  if (!address) return null;
  if (INTERACTIVE_PLAN.test(address) || NOT_A_TOUR.test(address)) return null;
  // Lennar's viewer link names the same tour modsy's does, by the same number.
  const viewer = address.match(/^https?:\/\/hd\.lennar\.com\/apps\/home-viewer\?vtid=(\d+)/i);
  if (viewer) return `https://hd.modsy.com/apps/home-viewer?vtid=${viewer[1]}`;
  return LENNAR_TOUR.test(address) ? null : address;
}

/** Whether an address is an interactive floor plan rather than a tour. Exported for tests. */
export function isInteractivePlan(url: string | null | undefined): boolean {
  return Boolean(url && INTERACTIVE_PLAN.test(url.trim()));
}

/** Words kept in capitals: Roman numerals ("Gateway II", "Cambria IV") and compass points ("NE 12th St"). */
const KEPT_CAPITALS = /^(?:I{1,3}|IV|VI{0,3}|IX|XI{0,3}|N|S|E|W|NE|NW|SE|SW)$/;
/** Words a title keeps small, but for its first. */
const SMALL_WORDS = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to"]);

/**
 * A plan's or a home's name with no word in capitals, in title case: the
 * builders' feeds give homes as "18355 ARBOR VISTA DR", "12785 JADE
 * EMPRESS LOOP, Unit 202" and "7910 Lake Powell PL", and the sites show
 * none in capitals (Jeff, 2026-09-24). Only a word all in capitals is
 * changed; a Roman numeral, a compass point, a single letter ("Elevation
 * A") and anything with a digit in it ("2546F", "#303") are left as they
 * are. Exported for tests.
 */
export function readableName(name: string): string {
  let first = true;
  return name.replace(/[A-Za-z0-9'’#.&/-]+/g, (word) => {
    const isFirst = first;
    first = false;
    if (/\d/.test(word) || !/[A-Z]{2}/.test(word) || /[a-z]/.test(word)) return word;
    const letters = word.replace(/[^A-Za-z]/g, "");
    if (KEPT_CAPITALS.test(letters)) return word;
    const lower = word.toLowerCase();
    if (!isFirst && SMALL_WORDS.has(lower)) return lower;
    // Each part of "SEA-VIEW" and "O'NEIL" begins with a capital; "BUILDER'S" does not grow one.
    return lower
      .replace(/(^|[-/&])([a-z])/g, (_, before: string, letter: string) => before + letter.toUpperCase())
      .replace(/\b([a-z])(['’])([a-z])/gi, (_, a: string, mark: string, b: string) => a.toUpperCase() + mark + b.toUpperCase());
  });
}

/** The last word of a street's name, spelled out or cut short. */
const STREET_WORD =
  "(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|way|court|ct|circle|cir|place|pl|terrace|ter|trail|trl|boulevard|blvd|loop|run|cove|cv|path|pass|parkway|pkwy|point|pt|row|glen|bend|crossing|xing|highway|hwy|square|sq|landing|trace|walk)";
const STREET_ADDRESS = new RegExp(`^\\d{1,6}[a-z]?\\s+(?:[a-z0-9'’.&-]+\\s+){0,4}${STREET_WORD}\\.?(?=$|[\\s,#])`, "i");

/**
 * Whether a name is a street address — "12422 Stonegate Trail", "4931
 * Carova Way", "12785 JADE EMPRESS LOOP, Unit 202" — which only a home
 * for sale is named by: a floor plan never is. Medallion's River Preserve
 * Estates lists its plans and its homes on one page, and a run that read
 * two of its homes as plans proposed turning them into base plans (Jeff,
 * 2026-09-26). Exported for tests.
 */
export function namesAnAddress(name: string | null | undefined): boolean {
  return STREET_ADDRESS.test(String(name ?? "").trim());
}

const STATE_AND_ZIP = /^(.*?)[,\s]\s*(?:FL|Florida)\b\.?(?:,?\s+\d{5}(?:-\d{4})?)?$/i;
const UNIT = /^(?:unit|apt|apartment|suite|ste|bldg|building|lot|homesite)\b|^#/i;

/**
 * A home's street address alone, without the city, state and zip a page
 * may print after it: "6812 Chloe Court, Sarasota, FL 34241" is "6812
 * Chloe Court". David Weekley's list was read with them one night and
 * without them the next, and each reading proposed renaming the home to
 * the other — Lakeview Crossing's three were renamed on 2026-12-01 and
 * offered back the day after (Jeff, 2026-12-02). A unit stays ("12785 Jade
 * Empress Loop, Unit 202"), and a name that is no address is left as it
 * is. Exported for tests.
 */
export function streetAlone(name: string): string {
  const full = name.trim().replace(/\s+/g, " ");
  if (!namesAnAddress(full)) return name;
  const head = full.match(STATE_AND_ZIP)?.[1].replace(/[,\s]+$/, "");
  if (!head || !namesAnAddress(head)) return full;
  const parts = head.split(/\s*,\s*/);
  // "…, Sarasota, FL": the city is the last part. "… Ave Parrish, FL": it follows the street unmarked.
  if (parts.length > 1) return (UNIT.test(parts[parts.length - 1]) ? parts : parts.slice(0, -1)).join(", ");
  return head.match(STREET_ADDRESS)?.[0].trim() ?? head;
}

const HOME_LABEL =
  /^(.+?)\s*[-–—|:]\s*(?:move[\s-]*in[\s-]*ready|quick[\s-]*move[\s-]*in|ready\s+now|available\s+now|under\s+construction)\b/i;

/**
 * The plan a home's list label names, where the label is a plan and what
 * state the home is in rather than an address: Kolter's Cresswind cards
 * read "Casey - Move-In Ready" above "18366 Rockport Place", and a run
 * that took the label for the name offered the home again as a new one
 * (Jeff, 2026-09-26). Null where the name says nothing of the kind.
 * Exported for tests.
 */
export function planInHomeLabel(name: string | null | undefined): string | null {
  return String(name ?? "").trim().match(HOME_LABEL)?.[1]?.trim() || null;
}

/** A builder's stand-in for a picture it does not have yet, by its file's name. */
const STAND_IN_PICTURE = /(?:coming[-_ ]?soon|no[-_ ]?image|image[-_ ]?not[-_ ]?available|placeholder)(?=[-_.]|$)/i;

/**
 * Whether a picture is one the site can show: a whole web address, and not
 * a builder's stand-in for a photo it does not have yet. Lennar gives a
 * home with no photos of its own "/images/com/images/version10/default/qmi/
 * ComingSoon.jpg", an address on no host at all, and five homes led with
 * it into the queue as a broken picture (Jeff, 2026-09-24). Exported for
 * tests.
 */
export function showablePicture(url: string | null | undefined): boolean {
  const address = (url ?? "").trim();
  if (!/^https?:\/\/[^\s/]+\/\S*$/i.test(address)) return false;
  let file = address.replace(/[?#].*$/, "");
  file = file.slice(file.lastIndexOf("/") + 1);
  try {
    file = decodeURIComponent(file);
  } catch {
    // left as written
  }
  return !STAND_IN_PICTURE.test(file);
}

/**
 * The plan as the site files it: its name in title case (readableName),
 * standard home type, one number for beds, baths and garages, and only
 * pictures the site can show. The home type is the builder's own label;
 * where its pages give none, a floor plan takes the setting (defaults) and
 * a quick move-in is left for its floor plan's (withPlanTypesOnHomes), and
 * neither is guessed. The builder's own labels are kept in raw.
 */
export function standardizePlan(plan: NormalizedPlan, defaults: BuilderDefaults = {}): NormalizedPlan {
  const homeType = standardHomeType(plan.homeType) ?? (plan.quickMoveIn ? null : (defaults.homeType ?? null));
  const garages = standardGarages(plan.garages);
  const tour = asTour(plan.virtualTourUrl);
  const galleryImages = (plan.galleryImages ?? []).filter(showablePicture);
  const shown = new Set(galleryImages);
  const galleryMeta = plan.galleryMeta
    ? Object.fromEntries(Object.entries(plan.galleryMeta).filter(([url]) => shown.has(url)))
    : plan.galleryMeta;
  return {
    ...plan,
    name: readableName(plan.name),
    ...(plan.relatedPlanName ? { relatedPlanName: readableName(plan.relatedPlanName) } : {}),
    galleryImages,
    galleryMeta,
    blueprintImages: (plan.blueprintImages ?? []).filter(showablePicture),
    homeType,
    beds: roomCount(plan.beds),
    baths: roomCount(plan.baths),
    garages,
    virtualTourUrl: tour,
    // A plan whose tour turned out to be an interactive drawing has no
    // still for it either; a plan that never had one is left alone.
    ...(plan.virtualTourUrl && !tour ? { virtualTourImage: null } : {}),
    raw: {
      ...(plan.raw ?? {}),
      ...(plan.homeType && homeType !== plan.homeType ? { homeTypeRaw: plan.homeType } : {}),
      // What the builder said beside the count ("4 + Den + Bonus Room").
      ...(/[a-z]/i.test(plan.beds ?? "") ? { bedsRaw: plan.beds } : {}),
      ...(plan.garages && garages !== plan.garages ? { garagesRaw: plan.garages } : {}),
      ...(plan.virtualTourUrl && !tour
        ? isInteractivePlan(plan.virtualTourUrl)
          ? { interactivePlanUrl: plan.virtualTourUrl }
          : { droppedTourUrl: plan.virtualTourUrl }
        : {}),
    },
  };
}

/**
 * Homes a builder lists before they have a street address, each named for
 * its plan and its lot: "The Summerville (Lot 0457)", and where the builder
 * says the home is coming soon, "The Summerville (Lot 0457 - Coming Soon)",
 * so nobody takes it for one ready to move into (Jeff, 2026-11-18).
 * Lennar's Calusa Country Club listed four such lots, and they went to the
 * site under Lennar's own number for them, "The Princeton (Quick Move-In
 * h_794075)". One the builder gives no lot is counted instead: "(Quick
 * Move-In 1)", "(Quick Move-In 2)", in the order of the builder's numbers,
 * so two runs count alike. Either is a name only: a home's key is the
 * builder's number for it (raw.unaddressed), so it stays one row, and its
 * own page ties it to that row when it gets its address (home-identity.ts).
 * Pure; exported for tests.
 */
export function unaddressedHomesNamed(plans: NormalizedPlan[]): NormalizedPlan[] {
  const idOf = (p: NormalizedPlan) => (p.quickMoveIn && p.raw?.unaddressed ? String(p.raw.unaddressed) : "");
  const lotOf = (p: NormalizedPlan) => String(p.raw?.lot ?? "").trim();
  const planOf = (p: NormalizedPlan) => String(p.raw?.relatedPlan ?? p.relatedPlanName ?? "").trim() || "Home";
  const ids = new Map<string, string[]>();
  for (const p of plans) {
    const id = idOf(p);
    if (!id || lotOf(p)) continue;
    const of = ids.get(normKey(planOf(p))) ?? [];
    if (!of.includes(id)) of.push(id);
    ids.set(normKey(planOf(p)), of);
  }
  for (const of of ids.values()) of.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return plans.map((p) => {
    const id = idOf(p);
    if (!id) return p;
    if (lotOf(p)) return { ...p, name: `${planOf(p)} (Lot ${lotOf(p)}${p.raw?.lotComingSoon === true ? " - Coming Soon" : ""})` };
    return { ...p, name: `${planOf(p)} (Quick Move-In ${ids.get(normKey(planOf(p)))!.indexOf(id) + 1})` };
  });
}
