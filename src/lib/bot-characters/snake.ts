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
      return `Colonel! I was able to transfer ${event.leadName} to ${event.agentName ?? "an agent"}.`;
    case "failed":
      return `Colonel! Bad news. I couldn't get ${event.leadName}'s submission out. I need backup!`;
    case "new":
      return "Colonel! Just spotted a new form submission. On it!";
    case "manual":
      return "Looks like you're on it. ....You're pretty good.";
    case "routing":
      return `Colonel, I'm pinging ${event.agentName ?? "an agent"} now. Let's see if ${pronoun(g, "subject")} bites.`;
    case "followup":
      return `No response yet. Following up with ${event.agentName ?? "the agent"}. Let's see if ${pronoun(g, "subject")}'s awake.`;
    case "reroute":
      return `Didn't work out. Re-routing ${event.leadName} to ${event.agentName ?? "another agent"} now.`;
    case "owned_by_other":
      return `Colonel! This one's already assigned to ${event.agentName ?? "an agent"}. I'll ping ${pronoun(g, "object")} now.`;
    case "unavailable_owner":
      return event.agentName
        ? `Colonel! ${event.leadName} is ${event.agentName}'s contact, but ${pronoun(g, "subject")}'s off the roster. I'm holding position — your call.`
        : `Colonel! ${event.leadName} is already spoken for, but I can't ID the owner. Holding position — your call.`;
    case "done":
      return "I never doubted you for a second Colonel!";
    case "text_me":
      return "Texting you the details now Colonel. This file's pretty thick...";
    case "bad_data":
      return `Looks like a false flag operation Colonel. I marked ${event.leadName} as 'Bad Data'.`;
    case "email_draft_new":
      return "Colonel! Someone's reaching out via email. Our AI operative put together a draft. Better check it out...";
    case "email_draft_approved":
      return "Pinging the frontlines to get this message out ASAP. I'll let you know when that happens...";
    case "email_sent":
      return "Colonel! Just got word the email was sent! You're pretty good...";
    case "listings_alert":
      return "Colonel! Something's wrong over in the listings. Take a look at the Listings area when you get a chance.";
    case "floorplan_campaign":
      return "Colonel! A floor plan in the email campaign just changed. Check Floor Plans → Email campaign and get the marketing in line.";
    case "builder_error":
      return `Colonel! ${event.builderName ?? "A builder connection"} just went dark. Check Floor Plans → Builder Connections.`;
    case "community_sold_out":
      return `Colonel! ${event.communityName ?? "A neighborhood"} just sold out of new builds. Community Alerts has the to-do list for the website.`;
    case "community_new_neighborhood":
      return `Colonel! New neighborhood spotted: ${event.communityName ?? "unknown"}, with homes for sale. Community Alerts has the intel.`;
    case "community_announcement":
      return `Colonel! Intel on a new neighborhood: ${event.communityName ?? "unknown"} has been announced. Check Community Alerts → Announcements.`;
    case "community_sold_out_done":
      return `${event.communityName ?? "The neighborhood"} is squared away, Colonel! The website has moved on from new builds. Mission complete!`;
    case "community_new_neighborhood_done":
      return `${event.communityName ?? "The new neighborhood"} is on the map, Colonel! Pages up, engines running. Mission complete!`;
    case "community_school_zones":
      return `Colonel! The school zones have shifted at ${event.communityName ?? "a neighborhood"}. Community Alerts → School Zones has the details.`;
    case "community_schools_done":
      return `${event.communityName ?? "The neighborhood"}'s schools are squared away, Colonel! Families will know exactly where they're headed. Mission complete!`;
    case "community_fee_check":
      return `Colonel! ${event.communityName ?? "The HOA/CDD fee check"} is due. Community Alerts → HOA/CDD Info has the pages to sweep.`;
    case "community_fee_check_done":
      return `Fee intel confirmed, Colonel! Every page has the right numbers. ${event.communityName ?? "The fee check"}: mission complete!`;
    case "floorplans_cleared":
      return "Colonel! That was the last floor plan. The queue is clear — mission complete!";
    case "war_room_task_done":
      return `Objective secured, Colonel! "${event.leadName}" is done. On to the next one.`;
    case "review_yes":
      return `Colonel! ${event.agentName ?? "An agent"} says ${event.leadName} had a 5-star experience. The review request is a go!`;
    case "review_no":
      return `Colonel, ${event.agentName ?? "An agent"} reported in on ${event.leadName}: no review request this time. Good intel either way.`;
  }
}

export const snake: BotCharacter = {
  id: "snake",
  displayName: "Solid Snake",
  welcomeMessages: [
    "Colonel! I thought you'd gone dark for a minute...",
    "Back already Colonel?",
    "The mission isn't over yet. Welcome back.",
    "Kept you waiting, huh? Welcome back.",
    "Let's use our CQC on these hand raises.",
    "Snake here… you're back online.",
    "Snake here… took you long enough.",
    "Can love really bloom...in a marketing tool?",
    "Snake here… welcome back.",
    "You're back. Let's move.",
    "Codec link established.",
    "Snake here. Ready for the next op.",
    "This is Snake. Systems ready.",
  ],
  welcomeSound: "/sounds/codec-opening2.mp3",
  gifs: {
    standing: "/standing-there.gif",
    inBox: "/characters/snake/in-box.gif",
    getInBox: "/characters/snake/get-in-box.gif",
    gettingOutOfBox: "/characters/snake/getting-out-of-box.gif",
    celebrating: "/celebration.gif",
    sneaking: "/sneaking.gif",
  },
  holidayGifs: {
    pilgrim: holidayGifs("snake", "pilgrim"),
    santa: holidayGifs("snake", "santa"),
    stpatrick: holidayGifs("snake", "stpatrick"),
    unclesam: holidayGifs("snake", "unclesam"),
  },
  // Snake's sprites are taller than wide and the character sits in the
  // lower portion of each frame. Anchor cover-crops to the bottom so the
  // small avatars (schedule editor, modal photo, etc.) actually show him.
  avatarObjectPosition: "center bottom",
  avatarTransform: "translate(0px, -8px)",
  celebrationDurationMs: 5040,
  getMessage,
};
