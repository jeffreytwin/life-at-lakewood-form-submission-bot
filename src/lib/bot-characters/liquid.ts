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
      return `Excellent, Colonel — ${event.leadName} routed to ${event.agentName ?? "an agent"}. The strong always find their place.`;
    case "failed":
      return `Colonel — even the best of us hit a wall. ${event.leadName} got away. We regroup.`;
    case "new":
      return "A new form submission, Colonel. Let's see what they're made of.";
    case "manual":
      return "Going in alone, Colonel? Of course you are.";
    case "routing":
      return `Colonel, ${event.agentName ?? "an agent"} is on the line. ${pronoun(g, "subject")} knows what to do.`;
    case "followup":
      return `No reply yet. Pressing ${event.agentName ?? "the agent"} again — the strong don't wait around.`;
    case "reroute":
      return `That one slipped away, Colonel. Rotating — ${event.agentName ?? "another agent"} is next. The fittest survive.`;
    case "owned_by_other":
      return `Colonel — this one's already in ${event.agentName ?? "an agent"}'s grip. I'll let ${pronoun(g, "object")} know.`;
    case "unavailable_owner":
      return event.agentName
        ? `Colonel — ${event.leadName} is ${event.agentName}'s, and ${pronoun(g, "subject")}'s gone from the ranks. I've sent it to no one. You decide.`
        : `Colonel — ${event.leadName} is claimed, but by a ghost. I've sent it to no one. You decide.`;
    case "done":
      return "A finishing blow, Colonel. Cleanly done.";
    case "text_me":
      return "Sending the file to your handheld, Colonel. Read it carefully.";
    case "bad_data":
      return `A pretender, Colonel. ${event.leadName} flagged. Not everyone is built for the field.`;
    case "email_draft_new":
      return "A new email, Colonel. The scribe has prepared a reply — read it before you sign.";
    case "email_draft_approved":
      return "Approved. I'll put it on the wire.";
    case "email_sent":
      return "Delivered, Colonel. Another mark.";
    case "listings_alert":
      return "Something has failed in the listings, Colonel. Go and look at the Listings area — it will not fix itself.";
    case "floorplan_campaign":
      return "A floor plan in the email campaign has changed, Colonel. Floor Plans → Email campaign. The marketing will not correct itself.";
    case "builder_error":
      return `${event.builderName ?? "A builder connection"} has failed, Colonel. Floor Plans → Builder Connections. It will not repair itself.`;
    case "community_sold_out":
      return `${event.communityName ?? "A neighborhood"} has sold out, Colonel. Community Alerts: the website must change with it. Check the list.`;
    case "community_new_neighborhood":
      return `${event.communityName ?? "A new neighborhood"} has homes for sale and we are not there, Colonel. Community Alerts.`;
    case "community_announcement":
      return `They have announced ${event.communityName ?? "a new neighborhood"}, Colonel. Community Alerts: decide whether we watch it.`;
    case "community_sold_out_done":
      return `${event.communityName ?? "The neighborhood"} is finished, Colonel, and the website changed with it. The strong finish what they start.`;
    case "community_new_neighborhood_done":
      return `${event.communityName ?? "The new neighborhood"} is ours now, Colonel. Another territory on the map. That is how it is done.`;
    case "community_school_zones":
      return `${event.communityName ?? "A neighborhood"}'s page names the wrong schools, Colonel. Community Alerts → School Zones.`;
    case "community_schools_done":
      return `${event.communityName ?? "The neighborhood"}'s schools are right now, Colonel. Precision is its own kind of strength.`;
    case "community_fee_check":
      return `Colonel. ${event.communityName ?? "The fee check"} is due. The fees on our pages won't verify themselves. Community Alerts → HOA/CDD Info.`;
    case "community_fee_check_done":
      return `${event.communityName ?? "The fee check"} is finished, Colonel. The numbers bow to us now.`;
    case "floorplans_cleared":
      return "The floor plan queue is empty, Colonel. The strong finish what they start.";
    case "war_room_task_done":
      return `"${event.leadName}" is finished, Colonel. The strong finish what they start.`;
    case "review_yes":
      return `${event.agentName ?? "An agent"} answered, Colonel: 5 stars for ${event.leadName}. The review request goes out.`;
    case "review_no":
      return `${event.agentName ?? "An agent"} answered on ${event.leadName}, Colonel: no review this time. An answer is an answer.`;
  }
}

export const liquid: BotCharacter = {
  id: "liquid",
  displayName: "Liquid Snake",
  welcomeMessages: [
    "Colonel. You return.",
    "Took your time, didn't you?",
    "The blood is up today, Colonel.",
    "I knew you'd come back. We're cut from the same cloth.",
    "Colonel — fate has more for us yet.",
    "Back already, Colonel? Excellent.",
    "The world doesn't run itself, Colonel.",
    "Colonel. Always punctual when it suits you.",
    "Welcome, Colonel. Let's get to work.",
    "Reporting in. The line is open.",
  ],
  // Sharing the codec opening with the others — same MGS callsign sound works.
  welcomeSound: "/sounds/codec-opening2.mp3",
  gifs: {
    standing: "/Liquid Snake - Standing.gif",
    inBox: "/characters/liquid/in-box.gif",
    getInBox: "/characters/liquid/get-in-box.gif",
    gettingOutOfBox: "/characters/liquid/getting-out-of-box.gif",
    celebrating: "/Liquid Snake - Celebration.gif",
    sneaking: "/Liquid Snake - Crawling.gif",
  },
  holidayGifs: {
    pilgrim: holidayGifs("liquid", "pilgrim"),
    santa: holidayGifs("liquid", "santa"),
    stpatrick: holidayGifs("liquid", "stpatrick"),
    unclesam: holidayGifs("liquid", "unclesam"),
  },
  // Tune size and celebration duration to taste once we see it in motion.
  gifSizeScale: 1.31,
  // Quiet-hours GIF reads small at the base scale; bumped further than
  // Ocelot's so it has comparable visual weight.
  sneakingSizeScale: 1.87,
  // Nudge Liquid ~4px right and ~3px down so he lands in the same visual
  // spot Snake renders at in the routing toggle and avatar circles.
  avatarTransform: "translate(10px, 8px)",
  celebrationDurationMs: 4680,
  getMessage,
};
