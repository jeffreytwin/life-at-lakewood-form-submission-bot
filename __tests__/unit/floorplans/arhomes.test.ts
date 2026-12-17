import { describe, expect, it } from "vitest";
import {
  designPage,
  homeCardsIn,
  homeIsIn,
  listedPrices,
  normalizeArHome,
  normalizeArPlan,
  planTour,
  readArPage,
  whereWeBuildPage,
} from "@/lib/floorplans/extractors/arhomes";

// Lakewood Ranch's home finder, AR only (build[]=34701): a card per plan, and one per home built.
const card = (name: string, price: string, village: string, kinds = "Custom, Single-Family Home") => `
  <div class="hotel ">
    <div class="hotel-photo relative" style="background-image:url(https://lakewoodranch.com/wp-content/uploads/2025/01/${name.replace(/\W+/g, "-")}.jpg);">
      <a class="full-link" href="https://lakewoodranch.com/homes/${name.toLowerCase().replace(/\W+/g, "-")}/"></a>
      <div class="bedbathoverlay"><li class="bed">4 Bed //</li><li class="bath">4.5 Bath //</li><li class="garages">3 Car // </li><li class="sf">4,254 SF</li></div>
    </div>
    <p class="subhead mb-10"><em>${kinds}</em></p>
    <h4 class="coral bold no-btm">${name}</h4>
    <h4 class="dark-grey mb-10">${price}</h4>
    <p class="no-btm"><strong>Village: </strong>${village}</p>
    <p><strong>Builder: </strong>Arthur Rutenberg Homes</p>
  </div>`;
const finder = `<div class="flex-grid hotels home-finder">
  ${card("The Talise II 1746", "Homes From $2,773,800", "Waterside &#8211; Wild Blue")}
  ${card("Avila", "Homes From $2,255,300", "Waterside &#8211; Wild Blue")}
  ${card("123 Crystal Waters Drive", "$3,178,655", "Waterside &#8211; Wild Blue", "Move-In Ready, Single-Family Home")}
  ${card("Talise", "Homes From $1,900,000", "Star Farms")}
</div><footer></footer>`;

const uploads = "https://www.arhomes.com/wp-content/uploads";
const lazy = (address: string, more = "") =>
  `<img width="1920" height="1080" src="data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E" alt="" class="size-full object-cover" ${more} data-lazy-src="${address}" /><noscript><img src="${address}" alt="" /></noscript>`;
const features = `
  <div class="arh-design-features section-padding-xl pt-0"><div class="container"><h2>Design Features</h2>
    <ul class="grid">
      <li><svg viewBox="0 0 38 38"><path d="M36 21H1"/></svg><div class="paragraph-md flex flex-col"><span>3,726 Living Sq. Ft.</span></div></li>
      <li><div class="paragraph-md flex flex-col"><span>3 Bedrooms</span></div></li>
      <li><div class="paragraph-md flex flex-col"><span>3 Bathrooms</span> <span>1 Half-Bathrooms</span></div></li>
      <li><div class="paragraph-md flex flex-col"><span>1 Story</span></div></li>
      <li><div class="paragraph-md flex flex-col"><span>3 Car Garage</span></div></li>
    </ul>
  </div></div>`;
const dialogs = (drawing: string, tour: string) => `
  <dialog id="floorPlan" class="js-gallery-carousel-lightbox" aria-label="Floor plan">${lazy(drawing, 'alt="First Floor Plan"')}</dialog>
  <dialog id="virtualTour" aria-label="Virtual tour"><iframe class="absolute inset-0" data-src="${tour}" title="Virtual Tour"></iframe></dialog>`;
const furniture = `
  <div class="arh-banner-image relative">${lazy(`${uploads}/2024/08/3.-Atwater-1844B-Elevation-B_FrontDusk.webp`)}${lazy("https://www.arhomes.com/wp-content/themes/arhomes-corp/assets/images/marble-background.jpg")}</div>`;
const intro = `<div class="arh-intro section-padding-xxl">${lazy("https://www.arhomes.com/wp-content/themes/arhomes-corp/assets/images/marble-background-dark.jpg")}<h1>Personalize Your Home</h1></div>`;

// A design's page as arhomes.com draws the Atwater's (2026-12-17): a slider at the top.
const atwater = `<html><head><title>Atwater - AR Homes®</title><meta property="og:title" content="Atwater - AR Homes®" /></head><body>
<header><img src="https://www.arhomes.com/wp-content/uploads/2026/12/logo.svg" alt="AR Homes logo"></header>
<main class="single-model plan type-plan">
  <div class="arh-slider relative">
    ${lazy(`${uploads}/2024/08/3.-Atwater-1844B-Elevation-B_FrontDusk.webp`)}
    ${lazy(`${uploads}/2023/06/Atwater_1844B_Elev_A.webp`)}
    <img width="1024" height="683" src="${uploads}/2023/06/Atwater_Great_Room-copy.webp" class="size-full object-cover" alt="" srcset="${uploads}/2023/06/Atwater_Great_Room-copy.webp 1024w, ${uploads}/2023/06/Atwater_Great_Room-copy-300x200.webp 300w" />
    <img width="1024" height="683" src="data:image/svg+xml,%3Csvg%3E%3C/svg%3E" class="size-full object-cover" alt="" data-lazy-srcset="${uploads}/2023/06/Atwater_Kitchen2-1024x683.webp 1024w, ${uploads}/2023/06/Atwater_Kitchen2-scaled.webp 2560w, ${uploads}/2023/06/Atwater_Kitchen2-768x512.webp 768w" data-lazy-src="${uploads}/2023/06/Atwater_Kitchen2-1024x683.webp" />
    <div class="arh-slider__thumbs">
      <img src="${uploads}/2023/06/Atwater_Great_Room-copy.webp" alt="" />
      <img src="${uploads}/2023/06/Atwater_Kitchen2-768x512.webp" alt="" />
    </div>
  </div>
  ${dialogs(`${uploads}/2026/10/Atwater1844B_ElevB-FloorPlan.webp`, "https://my.matterport.com/show/?m=1E2D6rp94E1")}
  ${features}
  ${furniture}
  <div class="arh-slider relative"><h1>Architectural Styles</h1>
    ${lazy(`${uploads}/2023/06/Atwater_1844B_Elev_A.webp`)}
    ${lazy(`${uploads}/2023/06/Atwater_FrontDusk-copy-e1722282549783.webp`)}
  </div>
  ${intro}
</main>
<footer><img src="https://www.arhomes.com/wp-content/uploads/2026/12/footer.webp" alt=""></footer></body></html>`;

// And the Eventide's: one picture with a strip under it, and a tour kept off the site.
const eventide = `<html><head><meta property="og:title" content="The Eventide Plan - AR Homes®" /></head><body><main>
  <div class="arh-hero-image bg-truffle flex flex-col">
    <img src="${uploads}/2025/03/Eventide_Front-Dusk-webhero.webp" alt="" class="size-full object-cover" loading="eager">
    <img src="${uploads}/2025/03/Eventide_Kitchen1-300x200.webp" alt="" srcset="${uploads}/2025/03/Eventide_Kitchen1-300x200.webp 300w, ${uploads}/2025/03/Eventide_Kitchen1.webp 1920w">
    <img src="${uploads}/2025/03/Eventide_Bedroom-2.jpg" alt="">
  </div>
  <dialog id="gallery-carousel-1-lightbox"><img class="js-gallery-carousel-lightbox-image" src="" alt="" /></dialog>
  <dialog id="floorPlan">${lazy(`${uploads}/2025/03/Eventide1823B_ElevD_FirstFloor.webp`)}${lazy(`${uploads}/2025/03/Eventide1823B_ElevD_SecondFloor.webp`)}</dialog>
  <dialog id="virtualTour"><iframe data-src="https://kuula.co/share/collection/712j1?logo=1&#038;info=1&#038;fs=1"></iframe></dialog>
  <div class="arh-design-features"><ul><li><span>3,462 Living Sq. Ft.</span></li><li><span>3 Bedrooms</span></li><li><span>4 Bathrooms</span></li><li><span>2 Car Garage</span></li></ul></div>
  ${furniture}${intro}
</main></body></html>`;

describe("Arthur Rutenberg's plans, listed by Lakewood Ranch and read off arhomes.com's new site (Jeff, 2026-12-17)", () => {
  it("reads the prices Lakewood Ranch advertises for the village's plans, and no home already built", () => {
    expect(listedPrices(finder, "Waterside - Wild Blue")).toEqual([
      { name: "The Talise II 1746", price: 2773800, page: "https://lakewoodranch.com/homes/the-talise-ii-1746/" },
      { name: "Avila", price: 2255300, page: "https://lakewoodranch.com/homes/avila/" },
    ]);
    expect(listedPrices(finder, "Star Farms")).toEqual([{ name: "Talise", price: 1900000, page: "https://lakewoodranch.com/homes/talise/" }]);
    expect(listedPrices(finder, "Waterside - Kingfisher Estates")).toEqual([]);
  });

  it("reads the village's prices under the name the finder gave it overnight (Jeff, 2026-11-19)", () => {
    const renamed = finder.replace(/Waterside (?:&#8211;|–|-) Wild Blue/g, "New Homes of Wildblue at Waterside").replace(/>(\s*)Star Farms</g, ">$1Star Farms Homes<");
    expect(listedPrices(renamed, "Waterside - Wild Blue")).toEqual(listedPrices(finder, "Waterside - Wild Blue"));
    expect(listedPrices(renamed, "Star Farms")).toEqual(listedPrices(finder, "Star Farms"));
    expect(listedPrices(renamed, "Waterside - Kingfisher Estates")).toEqual([]);
  });

  it("finds AR's page for a design from the name it is listed by, at either address of the community", () => {
    const old = "https://www.arhomes.com/builder/nelson-homes-inc/communities/wild-blue-in-waterside/";
    expect(designPage(old, "Atwater")).toBe("https://www.arhomes.com/home-designs/atwater/");
    expect(designPage(old, "The Talise II 1746")).toBe("https://www.arhomes.com/home-designs/talise-ii/");
    expect(designPage("https://www.arhomes.com/custom-homes/florida/lakewood-ranch/communities/wild-blue-in-waterside/", "Shearwater II")).toBe(
      "https://www.arhomes.com/home-designs/shearwater-ii/"
    );
    // A home listed among the plans has a page of its own name, which AR does not keep.
    expect(designPage(old, "Lago Showcase Home &#8211; Lot #435")).toBe("https://www.arhomes.com/home-designs/lago-showcase-home-lot-435/");
    expect(designPage(old, "  ")).toBeNull();
  });

  it("reads a design's counts, photographs, drawing and tour off its page", () => {
    const page = readArPage(atwater);
    expect(page).toMatchObject({ name: "Atwater", sqft: 3726, beds: 3, baths: "3.5", garages: 3, tour: "https://my.matterport.com/show/?m=1E2D6rp94E1" });
    // The sliders' pictures, each once and at its largest; not the banner, the marble, the logo or the footer.
    expect(page.photos).toEqual([
      `${uploads}/2024/08/3.-Atwater-1844B-Elevation-B_FrontDusk.webp`,
      `${uploads}/2023/06/Atwater_1844B_Elev_A.webp`,
      `${uploads}/2023/06/Atwater_Great_Room-copy.webp`,
      `${uploads}/2023/06/Atwater_Kitchen2-scaled.webp`,
      `${uploads}/2023/06/Atwater_FrontDusk-copy-e1722282549783.webp`,
    ]);
    expect(page.drawings).toEqual([`${uploads}/2026/10/Atwater1844B_ElevB-FloorPlan.webp`]);
  });

  it("reads the page that shows one picture with a strip under it (Eventide)", () => {
    const page = readArPage(eventide);
    expect(page).toMatchObject({ name: "The Eventide Plan", sqft: 3462, beds: 3, baths: "4", garages: 2 });
    expect(page.photos).toEqual([`${uploads}/2025/03/Eventide_Front-Dusk-webhero.webp`, `${uploads}/2025/03/Eventide_Kitchen1.webp`, `${uploads}/2025/03/Eventide_Bedroom-2.jpg`]);
    expect(page.drawings).toEqual([`${uploads}/2025/03/Eventide1823B_ElevD_FirstFloor.webp`, `${uploads}/2025/03/Eventide1823B_ElevD_SecondFloor.webp`]);
    expect(page.tour).toBe("https://kuula.co/share/collection/712j1?logo=1&info=1&fs=1");
  });

  it("counts one picture once under two kinds of file (Talise's Elev_S)", () => {
    const html = `<main><div class="arh-slider"><img src="${uploads}/2023/06/Talise_1746B_Elev_S.jpg"><img src="${uploads}/2023/06/Talise_1746B_Elev_S.webp"></div></main>`;
    expect(readArPage(html).photos).toEqual([`${uploads}/2023/06/Talise_1746B_Elev_S.jpg`]);
  });

  it("makes a plan of its page, named and priced as Lakewood Ranch lists it", () => {
    const [listed] = listedPrices(finder, "Waterside - Wild Blue");
    const pageUrl = designPage("https://www.arhomes.com/", listed.name)!;
    const plan = normalizeArPlan(listed, readArPage(atwater), pageUrl)!;
    expect(plan).toMatchObject({
      planKey: "talise-ii",
      name: "Talise II",
      price: 2773800,
      priceDisplay: "$2,773,800",
      beds: "3",
      baths: "3.5",
      sqft: 3726,
      garages: "3 car",
      homeType: null,
      quickMoveIn: false,
      description: null,
      sourceUrl: "https://www.arhomes.com/home-designs/talise-ii/",
      virtualTourUrl: "https://my.matterport.com/show/?m=1E2D6rp94E1",
      raw: { listedPage: "https://lakewoodranch.com/homes/the-talise-ii-1746/" },
    });
    expect(plan.galleryImages).toHaveLength(5);
    expect(plan.blueprintImages).toEqual([`${uploads}/2026/10/Atwater1844B_ElevB-FloorPlan.webp`]);
  });

  it("leaves a plan Lakewood Ranch lists without a price unpriced, and keeps the name it is listed by", () => {
    const plan = normalizeArPlan({ name: "Eventide", price: null, page: null }, readArPage(eventide), "https://www.arhomes.com/home-designs/eventide/")!;
    expect(plan).toMatchObject({ planKey: "eventide", name: "Eventide", price: null, priceDisplay: null });
    expect(plan.raw).toBeUndefined();
  });
});

describe("a plan's virtual tour (Eventide, Jeff 2026-09-28)", () => {
  const matterport = "https://my.matterport.com/show/?m=TKipoYvkC4W&play=1";

  it("reads the tour off a page: embedded, linked, or behind a page of the builder's", async () => {
    const pages: Record<string, string> = {
      "https://www.arhomes.com/plan/lago/": `<iframe src="${matterport}"></iframe>`,
      "https://www.arhomes.com/plan/eventide/": '<a class="btn" href="https://my.matterport.com/show/?m=EvEnTiDe1"><span>Virtual Tour</span></a>',
      "https://www.arhomes.com/plan/talise/": '<a href="https://www.arhomes.com/tours/talise/">VIRTUAL TOUR</a>',
      "https://www.arhomes.com/tours/talise/": '<iframe src="https://my.matterport.com/show/?m=TaLiSe22"></iframe>',
      "https://www.arhomes.com/plan/atwater/": '<a href="#">Request information</a>',
    };
    const read = async (url: string) => {
      if (!(url in pages)) throw new Error(`fetch ${url}: 404`);
      return pages[url];
    };
    expect(await planTour("https://www.arhomes.com/plan/lago/", read)).toBe("https://my.matterport.com/show/?m=TKipoYvkC4W");
    expect(await planTour("https://www.arhomes.com/plan/eventide/", read)).toBe("https://my.matterport.com/show/?m=EvEnTiDe1");
    expect(await planTour("https://www.arhomes.com/plan/talise/", read)).toBe("https://my.matterport.com/show/?m=TaLiSe22");
    expect(await planTour("https://www.arhomes.com/plan/atwater/", read)).toBeNull();
  });

  it("keeps the plan's page on Lakewood Ranch's site, read for a tour where AR's page has none", async () => {
    const [listed] = listedPrices(finder, "Waterside - Wild Blue");
    const silent = readArPage(atwater.replace(/<dialog id="virtualTour"[\s\S]*?<\/dialog>/, ""));
    expect(silent.tour).toBeNull();
    const plan = normalizeArPlan(listed, silent, "https://www.arhomes.com/home-designs/talise-ii/")!;
    expect(plan.virtualTourUrl).toBeNull();
    const pages: Record<string, string> = {
      "https://lakewoodranch.com/homes/the-talise-ii-1746/": '<iframe src="https://my.matterport.com/show/?m=LwRtAl1se"></iframe>',
    };
    expect(await planTour(String(plan.raw?.listedPage), async (url) => pages[url] ?? "")).toBe("https://my.matterport.com/show/?m=LwRtAl1se");
  });
});

describe("Arthur Rutenberg's quick move-ins from its builder's Where We Build page (Wild Blue, Jeff 2026-10-09 and 2026-12-17)", () => {
  const geoCard = (id: number, title: string, link: string, address: string, price = "") => `
    <div id="gmw-single-post-${id}" class="gmw-single-item gmw-single-post gmw-object-${id}">
      <span class="arh-card-geo-data" data-address="${address}" data-city="Sarasota" style="display:none"></span>
      <div class="arh-geo-card arh-arrow-fx">
        <img class="arh-geo-card__image" src="${uploads}/2024/08/Lago-1951B_Elevation-B-FrontDusk02-1024x683.webp" alt="${title}" />
        <div class="arh-geo-card__overlay"><div class="arh-geo-card__copy">
          <h3 class="arh-geo-card__title"> ${title} </h3>
          <div class="arh-geo-card__meta">${price ? `<p class="arh-geo-card__price">${price}</p>` : ""}<p class="arh-geo-card__address">${address}</p></div>
          <div class="arh-geo-card__specs"><span class="arh-geo-card__spec-label">3 Beds</span><span class="arh-geo-card__spec-label">3 Baths</span></div>
        </div></div>
        <a class="arh-geo-card__link" href="${link}" aria-label="View ${title}"></a>
      </div>
    </div>`;
  const builder = "https://www.arhomes.com/custom-homes/florida/sarasota/91";
  // Nelson Homes' page (2026-12-17): its community, a home on offer, its model, and its lots.
  const where = `<main>
    <div id="geo-panel-0">${geoCard(32027, "Wild Blue at Waterside in Lakewood Ranch", `${builder}/communities/wild-blue-in-waterside/`, "263 Crystal Waters Drive, Lakewood Ranch, FL 34240")}</div>
    <div id="geo-panel-1">${geoCard(41816, "Custom Lago", `${builder}/available-homes/custom-lago-at-wild-blue/`, "1019 Blue Shell Loop, Sarasota, FL 34240", "$3,479,875")}</div>
    <div id="geo-panel-2">${geoCard(40624, "Custom Lago", `${builder}/model-homes/custom-lago/`, "263 Crystal Water Drive, Sarasota, FL, USA, Sarasota, FL 34240")}</div>
    <div id="geo-panel-3">${geoCard(36237, "Wild Blue | Lot 093", `${builder}/available-lots/wild-blue-lot-093/`, "1225 Blue Shell Loop, Sarasota, FL 34240")}</div>
  </main>`;
  const homePage = `<html><head><meta property="og:title" content="Custom Lago - AR Homes®" /></head><body><main class="single-available-home">
    <div class="arh-hero-image"><img src="${uploads}/2024/08/Lago-1951B_Elevation-B-FrontDusk02-scaled.webp" alt=""><img src="${uploads}/2025/02/Lago1951_Kitchen05.webp" alt=""></div>
    <p>Embrace the best of Florida living Wild Blue, a lakefront community with endless ways to enjoy the Florida sunshine.</p>
    <dialog id="floorPlan">${lazy(`${uploads}/2025/04/91_AvailableHome_CustomLago1951B_FirstFloor.webp`)}</dialog>
    <div class="arh-design-features"><ul><li><span>3,632 Living Sq. Ft.</span></li><li><span>3 Bedrooms</span></li><li><span>3 Bathrooms</span> <span>1 Half-Bathrooms</span></li><li><span>2 Car Garage</span></li></ul></div>
  </main></body></html>`;

  it("finds the builder's Where We Build page from the community's link to its builder", () => {
    const community = `<a class="btn" href="https://www.arhomes.com/custom-homes/florida/sarasota/91/?from_property=32027&#038;property_type=community">Meet The Builder</a>`;
    expect(whereWeBuildPage(community, "https://www.arhomes.com/builder/nelson-homes-inc/communities/wild-blue-in-waterside/")).toBe(
      "https://www.arhomes.com/custom-homes/florida/sarasota/91/where-we-build/"
    );
    expect(whereWeBuildPage(`<a href="/custom-homes/florida/sarasota/91/">Meet The Builder</a>`, "https://www.arhomes.com/custom-homes/florida/lakewood-ranch/communities/wild-blue-in-waterside/")).toBe(
      "https://www.arhomes.com/custom-homes/florida/sarasota/91/where-we-build/"
    );
    // A community's own address is not its builder's.
    expect(whereWeBuildPage(`<a href="https://www.arhomes.com/custom-homes/florida/lakewood-ranch/communities/wild-blue-in-waterside/">Wild Blue</a>`, "https://www.arhomes.com/")).toBeNull();
  });

  it("lists the homes the page carries, and not its communities or lots", () => {
    expect(homeCardsIn(where)).toEqual([
      { title: "Custom Lago", price: 3479875, address: "1019 Blue Shell Loop, Sarasota, FL 34240", link: `${builder}/available-homes/custom-lago-at-wild-blue/` },
      { title: "Custom Lago", price: null, address: "263 Crystal Water Drive, Sarasota, FL, USA, Sarasota, FL 34240", link: `${builder}/model-homes/custom-lago/` },
    ]);
    expect(homeCardsIn("<main></main>")).toEqual([]);
  });

  it("knows a home as the village's by its address on the site, or by its page's own words", () => {
    const page = readArPage(homePage);
    expect(homeIsIn(`${builder}/available-homes/custom-lago-at-wild-blue/`, "", "Waterside - Wild Blue")).toBe(true);
    expect(homeIsIn(`${builder}/model-homes/custom-lago/`, page.text, "Waterside - Wild Blue")).toBe(true);
    expect(homeIsIn(`${builder}/model-homes/custom-lago/`, "The home sits in The Lake Club.", "Waterside - Wild Blue")).toBe(false);
    expect(homeIsIn(`${builder}/available-homes/custom-lago-at-wild-blue/`, page.text, "Star Farms")).toBe(false);
    expect(homeIsIn(`${builder}/available-homes/custom-lago-at-wild-blue/`, page.text, "")).toBe(false);
  });

  it("makes a quick move-in of a home's card and page, named by its street and tied to its plan", () => {
    const [onOffer] = homeCardsIn(where);
    expect(normalizeArHome(onOffer, readArPage(homePage))).toMatchObject({
      planKey: "1019-blue-shell-loop",
      name: "1019 Blue Shell Loop",
      price: 3479875,
      priceDisplay: "$3,479,875",
      beds: "3",
      baths: "3.5",
      sqft: 3632,
      garages: "2 car",
      quickMoveIn: true,
      relatedPlanName: "Lago",
      sourceUrl: `${builder}/available-homes/custom-lago-at-wild-blue/`,
      galleryImages: [`${uploads}/2024/08/Lago-1951B_Elevation-B-FrontDusk02-scaled.webp`, `${uploads}/2025/02/Lago1951_Kitchen05.webp`],
      blueprintImages: [`${uploads}/2025/04/91_AvailableHome_CustomLago1951B_FirstFloor.webp`],
    });
  });

  it("leaves out a home shown without a price: the model", () => {
    const [, model] = homeCardsIn(where);
    expect(normalizeArHome(model, readArPage(homePage))).toBeNull();
    expect(normalizeArHome({ title: "Custom Lago", price: 3479875, address: "", link: "x" }, readArPage(homePage))).toBeNull();
  });
});
