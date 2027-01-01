// Perry Homes' pages for its quick move-ins, whose own picture is read off
// the page's data (Jeff, 2027-01-01: "pulling the wrong quick move-in
// photos"). A home's page carries two lists of pictures: its design's, with
// every elevation the design can be built in, and the home's own, opening
// on the elevation that home is built with, or a photograph of it. 262
// Holly Bank Avenue is a 3024F in elevation 30, and its page shows that one
// at the top. Only Perry's pages. Pure.

/** Whether a page is Perry Homes'. */
export function isPerryPage(url: string | null | undefined): boolean {
  try {
    return /(^|\.)perryhomes\.com$/i.test(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
}

/** Where one script of the page's data ends and the next takes up, which can fall in the middle of a record. */
const SCRIPT_BREAK = /"\]\)<\/script>\s*<script[^>]*>\s*self\.__next_f\.push\(\[1,"/g;

/**
 * The first picture of the home's own record. The record is the one that
 * carries the section's "warehouse_id", which the design's does not; its
 * pictures follow as "images", the first list after it: where that one is
 * empty the home has none, and the next is another record's.
 */
const OWN_PICTURE =
  /\\?"warehouse_id\\?":(?:(?!secure_url|images\\?":)[\s\S]){0,3000}?\\?"images\\?":\[\{(?:(?!secure_url)[\s\S]){0,400}?\\?"secure_url\\?":\\?"(https?:(?:\\?\/){2}[^"\\]+(?:\\?\/[^"\\]+)*)\\?"/;

/** The picture a Perry home's page shows for that home, or null where its data names none. Exported for tests. */
export function perryHomePicture(html: string): string | null {
  const found = html.replace(SCRIPT_BREAK, "").match(OWN_PICTURE)?.[1];
  return found ? found.replace(/\\\//g, "/") : null;
}
