// Richmond American's plan pages, whose tours are videos (Jeff, 2026-10-10:
// "there are virtual tours - just in video form. I'd like to use the
// Youtube link if provided"). A plan page's gallery has three tabs:
// "Interactive Tours", ML3DS's interactive floor plans
// (secure.ml3ds-cloud.com/#/floorplan/560074), which are not tours;
// "Video", a YouTube walk-through of the model (The Ammolite at Estates at
// River's Edge: youtube.com/embed/PNbfr1zcjlg); and "Renderings". The
// video is drawn only once its tab is pressed, so the browser presses it
// and keeps what it showed (render.ts, keepVideos). A home's page has no
// tabs: its photo gallery ends with its plan's videos (14518 Banks Court,
// a Slate, shows the Slate's two), and the first is its tour, as on the
// plan's page. Every one is a walk-through of the plan ("The Slate Floor
// Plan by Richmond American"). Only Richmond's pages: a YouTube video is
// taken for a tour here and on Medallion's (medallion.ts), nowhere else.
//
// And then not the videos either (Jeff, 2026-12-08: "essentially a
// slideshow and then they put their contact info at the end. Let's remove
// these as virtual tours"). A Richmond page's tour is one on a host that
// serves tours, where it shows one, and otherwise it has none: said
// outright (tourStated), so a video already on a record is proposed off
// it and the general reader does not take the video up again. Pure.

/** Whether a page is Richmond American's. */
export function isRichmondPage(url: string | null | undefined): boolean {
  try {
    return /(^|\.)richmondamerican\.com$/i.test(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
}

/**
 * The plan's tour: a tour on a host that serves tours where the page has
 * one (`tour3d`, found by the general reader), and none otherwise — never
 * the YouTube video its "Video" tab plays, nor the interactive floor plan.
 * Exported for tests.
 */
export function richmondTour(_html: string, tour3d: string | null): { tour: string | null } {
  return { tour: tour3d };
}
