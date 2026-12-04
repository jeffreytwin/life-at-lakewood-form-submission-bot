import type { BotCharacter } from "./types";
import { holidayGifs } from "./holidays";
import type { LeadEvent } from "@/lib/lead-events";

function pronoun(gender: "male" | "female" | null | undefined, form: "subject" | "object" | "possessive"): string {
  if (gender === "female") return form === "subject" ? "she" : form === "object" ? "her" : "her";
  if (gender === "male") return form === "subject" ? "he" : form === "object" ? "him" : "his";
  return form === "subject" ? "they" : form === "object" ? "them" : "their";
}

function getMessage(event: LeadEvent): string {
  const g = event.agentGender;
  switch (event.type) {
    case "accepted":
      return `Excellent work, Colonel. ${event.leadName} routed to ${event.agentName ?? "an agent"}. Another piece falls into place.`;
    case "failed":
      return `Colonel — even my finest play hit a wall. ${event.leadName} slipped through the cracks. We'll need to regroup.`;
    case "new":
      return "A new form submission on the board, Colonel. Let's see how this hand plays out.";
    case "manual":
      return "Going in alone, Colonel? Reckless… and beautiful.";
    case "routing":
      return `Drawing from the deck, Colonel — ${event.agentName ?? "an agent"}. Let's see if ${pronoun(g, "subject")} answers the call.`;
    case "followup":
      return `Silence on the line. I'll prod ${event.agentName ?? "the agent"} again — patience is its own weapon.`;
    case "reroute":
      return `That round missed, Colonel. Spinning the cylinder — ${event.agentName ?? "another agent"} is up. Plenty of chambers left.`;
    case "owned_by_other":
      return `Colonel — this one's already in ${event.agentName ?? "an agent"}'s holster. I'll let ${pronoun(g, "object")} know we noticed.`;
    case "unavailable_owner":
      return event.agentName
        ? `Colonel — ${event.leadName} still belongs to ${event.agentName}, and ${pronoun(g, "subject")}'s left the table. I've dealt no cards. The play is yours.`
        : `Colonel — ${event.leadName} is spoken for, but the name won't surface. I've dealt no cards. The play is yours.`;
    case "done":
      return "A clean shot, Colonel. As expected from a man of your caliber.";
    case "text_me":
      return "Sending the dossier to your handheld, Colonel. The file is heavy with detail.";
    case "bad_data":
      return `An impostor, Colonel. ${event.leadName} flagged and discarded. Not every shell is loaded.`;
    case "email_draft_new":
      return "A new email, Colonel. Our scribe has drafted a reply. Words are weapons too — take a look.";
    case "email_draft_approved":
      return "Approved. I'll signal frontlines to put it in motion.";
    case "email_sent":
      return "The message has been delivered, Colonel. Beautiful.";
    case "listings_alert":
      return "Trouble on the listings side, Colonel. Take a look at the Listings area — even the finest revolver needs cleaning.";
    case "floorplan_campaign":
      return "A floor plan in the email campaign has changed, Colonel. Floor Plans → Email campaign. Do keep the marketing honest.";
    case "builder_error":
      return `${event.builderName ?? "A builder connection"} has stopped talking to us, Colonel. Floor Plans → Builder Connections — a jam is no excuse.`;
    case "community_sold_out":
      return `${event.communityName ?? "A neighborhood"} is sold out, Colonel. Community Alerts has your list. A gunslinger reloads before the next fight.`;
    case "community_new_neighborhood":
      return `A new neighborhood on the map, Colonel: ${event.communityName ?? "unknown"}. Community Alerts. Add it, or ignore it.`;
    case "community_announcement":
      return `${event.communityName ?? "A new neighborhood"} has been announced, Colonel. Community Alerts. Watch it, or let it go.`;
    case "community_sold_out_done":
      return `${event.communityName ?? "The neighborhood"}: every round accounted for, Colonel. The new builds are gone and the site knows it. Beautiful.`;
    case "community_new_neighborhood_done":
      return `${event.communityName ?? "The new neighborhood"} is in our sights now, Colonel. Pages, listings, advertising. A clean draw.`;
    case "community_school_zones":
      return `The school lines moved at ${event.communityName ?? "a neighborhood"}, Colonel. Community Alerts → School Zones. Check your sights.`;
    case "community_schools_done":
      return `${event.communityName ?? "The neighborhood"}'s schools, set straight, Colonel. A clean shot. Beautiful.`;
    case "community_fee_check":
      return `Colonel. ${event.communityName ?? "The fee check"} is due. Community Alerts → HOA/CDD Info. Every number on target.`;
    case "community_fee_check_done":
      return `${event.communityName ?? "The fee check"}, done, Colonel. Every figure dead center. Beautiful.`;
    case "floorplans_cleared":
      return "Every floor plan accounted for, Colonel. Not a single round wasted. Beautiful.";
    case "war_room_task_done":
      return `"${event.leadName}"... done. One more objective down, Colonel. Beautiful.`;
    case "review_yes":
      return `${event.agentName ?? "An agent"} has spoken, Colonel. Five stars for ${event.leadName}. Beautiful.`;
    case "review_no":
      return `${event.agentName ?? "An agent"} has spoken on ${event.leadName}, Colonel: no review this time. A straight answer. I respect that.`;
  }
}

export const ocelot: BotCharacter = {
  id: "ocelot",
  displayName: "Revolver Ocelot",
  welcomeMessages: [
    "Welcome back, Colonel. The cylinder's full.",
    "Punctual as always, Colonel.",
    "Ah — Colonel. Let's see how the cards fall today.",
    "Codec live. Try not to keep me waiting next time.",
    "Colonel. A man who appreciates a good shot.",
    "Returning to the field, Colonel. Excellent.",
    "Patience is a weapon, Colonel. Use it well.",
    "Beautiful timing, Colonel.",
    "Colonel — every shot tells a story. Let's write one.",
    "Reporting in, Colonel. The board is set.",
    "Steady hand, Colonel. The day's just beginning.",
  ],
  // Sharing the codec opening with Snake — same MGS callsign sound works for both.
  welcomeSound: "/sounds/codec-opening2.mp3",
  gifs: {
    standing: "/Revolver Ocelot - Standing V2.gif",
    inBox: "/characters/ocelot/in-box.gif",
    getInBox: "/characters/ocelot/get-in-box.gif",
    gettingOutOfBox: "/characters/ocelot/getting-out-of-box.gif",
    celebrating: "/Revolver Ocelot - Celebration.gif",
    sneaking: "/Revolver Ocelot - Crawling.gif",
  },
  holidayGifs: {
    pilgrim: holidayGifs("ocelot", "pilgrim"),
    santa: holidayGifs("ocelot", "santa"),
    stpatrick: holidayGifs("ocelot", "stpatrick"),
    unclesam: holidayGifs("ocelot", "unclesam"),
  },
  // Default 1.0 keeps Ocelot at the same render size as Snake. Bump up
  // here if his GIFs look noticeably smaller than Snake's in practice.
  gifSizeScale: 1.1875,
  // Quiet-hours GIF reads small at the base scale; bump 30% above the
  // standing scale so it has the same visual presence.
  sneakingSizeScale: 1.54375,
  // Nudge Ocelot ~4px right and ~3px down so he lands in the same visual
  // spot Snake renders at in the routing toggle and avatar circles.
  avatarTransform: "translate(4px, 3px)",
  // Ocelot's celebration animation runs longer than Snake's — give it room.
  celebrationDurationMs: 4680,
  getMessage,
};
