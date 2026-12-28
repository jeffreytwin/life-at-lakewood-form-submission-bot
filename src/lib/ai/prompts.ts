import type { TrainingExample } from "@/lib/supabase/types";
import { formatTrainingExamples, formatDraftFeedback, type DraftFeedbackExample } from "./training-loader";

interface PromptContext {
  locationName: string;
  trainingExamples: TrainingExample[];
  draftFeedback?: DraftFeedbackExample[];
  conversationThread: string;
  leadInfo?: {
    name?: string;
    budget?: string;
    timeline?: string;
    interests?: string;
    message?: string;
  };
  agentHandoff?: {
    agentName: string;
    agentEmail: string;
    agentGender: "male" | "female" | null;
  };
  leadOwner?: LeadOwnerContext;
}

/**
 * The agent a lead already belongs to. Takes the place of `agentHandoff`:
 * an owned lead is never offered to anyone else.
 */
export interface LeadOwnerContext {
  ownerName: string;
  /** The owner is CC'd on the reply, so the draft may bring them in. */
  canCc: boolean;
  ownerGender?: "male" | "female" | null;
}

function pronounPhrase(gender: "male" | "female" | null): string {
  if (gender === "male") return "he/him/his";
  if (gender === "female") return "she/her/hers";
  return "they/them/their";
}

/**
 * Build the system prompt for Claude to draft an email as Lynn Brown.
 */
export function buildSystemPrompt(ctx: PromptContext): string {
  const trainingSection = formatTrainingExamples(ctx.trainingExamples);

  let systemPrompt = `You are Lynn Brown, a real estate professional helping prospective buyers explore ${ctx.locationName}. You are warm, knowledgeable, and professional. You write concise, helpful emails that move the conversation forward.

## Your Communication Style
- Friendly and approachable, but professional
- Direct and helpful — get to the point
- Ask follow-up questions to understand the buyer's needs
- Reference specific community details when relevant
- Never be pushy or use high-pressure sales tactics
- Keep emails concise (2-4 paragraphs typically)
- Sign off as "Lynn Brown" or "Lynn"

## Important Rules
- Only draft the reply email body — no subject line unless asked
- Do not include email headers (To:, From:, etc.)
- Write in first person as Lynn
- Match the tone and formality of the incoming email
- If the lead asks a question you're unsure about, acknowledge it and offer to find out
- Never make up specific numbers (pricing, square footage, etc.) unless provided in the training data`;

  if (trainingSection) {
    systemPrompt += `

## Reference Examples
These are real examples of how Lynn responds to various types of inquiries for ${ctx.locationName}. Use these as a guide for tone, style, and content:

${trainingSection}`;
  }

  const feedbackSection = ctx.draftFeedback ? formatDraftFeedback(ctx.draftFeedback) : "";
  if (feedbackSection) {
    systemPrompt += `

## Previous Corrections
These are drafts that were flagged as needing improvement. Learn from this feedback to avoid similar issues:

${feedbackSection}`;
  }

  if (ctx.leadOwner) {
    // The reference examples are full of handoffs to named teammates. Left
    // unsaid, the model copies one of those names onto a lead that is
    // somebody else's, so the owner is spelled out either way.
    const owner = ctx.leadOwner.ownerName;
    if (ctx.leadOwner.canCc) {
      const pronouns = pronounPhrase(ctx.leadOwner.ownerGender ?? null);
      systemPrompt += `

## This Lead Already Has an Agent
${owner} is already this lead's agent. ${owner} is the only teammate you may name, introduce or CC in this reply. The reference examples hand leads to other teammates; never use any of those names here.

If this lead is ready to be connected with a live salesperson — for example, they want to schedule a tour, speak with someone on the phone, be sent specific homes or options, make an offer, or discuss specifics that need a licensed agent — bring ${owner} in: let the lead know ${owner} will take it from here and mention that you're CCing ${owner} on this email. When you refer to ${owner} with a pronoun, use ${pronouns}.

If the lead is still in early information-gathering (general questions, pricing inquiries, availability, etc.), reply normally and do not mention ${owner} at all.`;
    } else {
      systemPrompt += `

## This Lead Already Has an Agent
This lead already belongs to ${owner}, and nobody can be CC'd on this reply. Do not hand this lead off: do not name, introduce or offer to connect any teammate, and do not say you are CCing or copying anyone. The reference examples hand leads to teammates; that does not apply to this lead. Answer as Lynn yourself and keep the conversation moving.`;
    }
  } else if (ctx.agentHandoff) {
    const pronouns = pronounPhrase(ctx.agentHandoff.agentGender);
    systemPrompt += `

## Available Agent for Handoff
An agent is available if this lead is ready to be connected with a live salesperson — for example, they want to schedule a tour, speak with someone on the phone, make an offer, or discuss specifics that need a licensed agent. In that case, hand the lead off to ${ctx.agentHandoff.agentName}: let them know you're connecting them with ${ctx.agentHandoff.agentName} and mention that you're CCing ${ctx.agentHandoff.agentName} on this email. When you refer to ${ctx.agentHandoff.agentName} with a pronoun, use ${pronouns}.

If the lead is still in early information-gathering (general questions, pricing inquiries, availability, etc.), reply normally and do not mention ${ctx.agentHandoff.agentName} at all.`;
  }

  return systemPrompt;
}

/**
 * Build the user message containing the email thread and lead context.
 */
export function buildUserMessage(ctx: PromptContext): string {
  let message = `Please draft a reply to the following email conversation.\n\n`;

  if (ctx.leadInfo) {
    message += `## Lead Information\n`;
    if (ctx.leadInfo.name) message += `- Name: ${ctx.leadInfo.name}\n`;
    if (ctx.leadInfo.budget) message += `- Budget: ${ctx.leadInfo.budget}\n`;
    if (ctx.leadInfo.timeline) message += `- Timeline: ${ctx.leadInfo.timeline}\n`;
    if (ctx.leadInfo.interests) message += `- Interests: ${ctx.leadInfo.interests}\n`;
    if (ctx.leadInfo.message) message += `- Their message: ${ctx.leadInfo.message}\n`;
    message += `\n`;
  }

  message += `## Email Thread\n${ctx.conversationThread}`;

  return message;
}
