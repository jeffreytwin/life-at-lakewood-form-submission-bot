import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabase } from "@/lib/supabase/client";
import { logger } from "@/lib/shared/logger";
import { parseCloseRateReport } from "@/lib/salesforce/parse-close-rate-report";
import { markCloseRateReport } from "@/lib/war-room/store";

// Format 1: Pre-formatted agent array (original format)
const preformattedPayloadSchema = z.object({
  webhook_secret: z.string(),
  agents: z.array(
    z.object({
      salesforce_user_id: z.string(),
      name: z.string(),
      close_rate_trailing_12m: z.number().min(0).max(1),
      close_rate_all_time: z.number().min(0).max(1).optional(),
    })
  ),
});

// Format 2: Raw Salesforce Analytics API report response
const salesforceReportPayloadSchema = z.object({
  webhook_secret: z.string(),
  report: z.object({
    groupingsDown: z.object({
      groupings: z.array(z.unknown()),
    }),
    factMap: z.record(z.string(), z.unknown()),
  }),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // Authenticate (trim to handle whitespace in env vars)
    const secret = String(body?.webhook_secret || "").trim();
    const envSecret = String(process.env.ZAPIER_CLOSE_RATES_WEBHOOK_SECRET || "").trim();
    if (!secret || secret !== envSecret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Detect format: does the payload have a "report" key or an "agents" key?
    let agentUpdates: {
      salesforce_user_id: string;
      name: string;
      close_rate_trailing_12m: number;
      close_rate_all_time?: number;
    }[];

    if ("report" in body) {
      // Format 2: Raw Salesforce report
      const reportValidation = salesforceReportPayloadSchema.safeParse(body);
      if (!reportValidation.success) {
        return NextResponse.json(
          { error: "Invalid Salesforce report payload", details: reportValidation.error.flatten() },
          { status: 400 }
        );
      }

      try {
        agentUpdates = parseCloseRateReport(reportValidation.data.report);
      } catch (parseError) {
        logger.error("Failed to parse Salesforce report", {
          error: parseError instanceof Error ? parseError.message : String(parseError),
        });
        return NextResponse.json(
          { error: "Failed to parse Salesforce report", details: parseError instanceof Error ? parseError.message : String(parseError) },
          { status: 400 }
        );
      }

      logger.info("Parsed Salesforce close rate report", {
        agentCount: agentUpdates.length,
        agents: agentUpdates.map((a) => ({
          name: a.name,
          rate: a.close_rate_trailing_12m,
        })),
      });
    } else if ("agents" in body) {
      // Format 1: Pre-formatted array
      const parsed = preformattedPayloadSchema.safeParse(body);
      if (!parsed.success) {
        const firstAgent = Array.isArray(body.agents) ? body.agents[0] : body.agents;
        return NextResponse.json(
          {
            error: "Invalid payload",
            details: parsed.error.flatten(),
            debug: {
              agents_type: typeof body.agents,
              agents_is_array: Array.isArray(body.agents),
              agents_length: Array.isArray(body.agents) ? body.agents.length : null,
              first_agent: firstAgent,
              first_agent_keys: firstAgent ? Object.keys(firstAgent) : null,
              first_agent_rate_type: firstAgent ? typeof firstAgent.close_rate_trailing_12m : null,
              first_agent_rate_value: firstAgent ? firstAgent.close_rate_trailing_12m : null,
              body_keys: Object.keys(body),
            },
          },
          { status: 400 }
        );
      }
      agentUpdates = parsed.data.agents;
    } else {
      return NextResponse.json(
        { error: "Invalid payload: must contain either 'agents' array or 'report' object" },
        { status: 400 }
      );
    }

    // Upsert each agent's close rate in the database
    let updated = 0;
    let created = 0;
    let skipped = 0;

    for (const agentData of agentUpdates) {
      // Check if agent exists by salesforce_user_id
      const { data: existingAgent, error: lookupError } = await supabase
        .from("agents")
        .select("id")
        .eq("salesforce_user_id", agentData.salesforce_user_id)
        .maybeSingle();

      if (lookupError) {
        logger.warn("Failed to look up agent", {
          agent: agentData.name,
          salesforce_user_id: agentData.salesforce_user_id,
          error: lookupError.message,
        });
        skipped++;
        continue;
      }

      if (existingAgent) {
        // Update existing agent's close rates
        const updateFields: Record<string, number> = {
          close_rate_trailing_12m: agentData.close_rate_trailing_12m,
        };
        if (agentData.close_rate_all_time !== undefined) {
          updateFields.close_rate_all_time = agentData.close_rate_all_time;
        }

        const { error: updateError } = await supabase
          .from("agents")
          .update(updateFields)
          .eq("id", existingAgent.id);

        if (updateError) {
          logger.warn("Failed to update close rate", {
            agent: agentData.name,
            salesforce_user_id: agentData.salesforce_user_id,
            error: updateError.message,
          });
          skipped++;
        } else {
          updated++;
        }
      } else {
        // Create new agent
        const newAgent: Record<string, string | number> = {
          salesforce_user_id: agentData.salesforce_user_id,
          name: agentData.name,
          close_rate_trailing_12m: agentData.close_rate_trailing_12m,
        };
        if (agentData.close_rate_all_time !== undefined) {
          newAgent.close_rate_all_time = agentData.close_rate_all_time;
        }

        const { error: insertError } = await supabase
          .from("agents")
          .insert(newAgent);

        if (insertError) {
          logger.warn("Failed to create new agent", {
            agent: agentData.name,
            salesforce_user_id: agentData.salesforce_user_id,
            error: insertError.message,
          });
          skipped++;
        } else {
          logger.info("Auto-created new agent from close rate data", {
            agent: agentData.name,
            salesforce_user_id: agentData.salesforce_user_id,
            close_rate_trailing_12m: agentData.close_rate_trailing_12m,
          });
          created++;
        }
      }
    }

    // Who is on the report and who has dropped off it, for the War Room's Agent Performance table (Jeff,
    // 2026-12-29: "If they're not on the report, they don't show up"). Not being able to mark it doesn't undo the rates.
    try {
      const marked = await markCloseRateReport(agentUpdates.map((a) => a.salesforce_user_id));
      if (marked.on > 0 || marked.off > 0) logger.info("Close rate report: who is on it changed", marked);
    } catch (markError) {
      logger.warn("Marking who is on the close rate report failed", {
        error: markError instanceof Error ? markError.message : String(markError),
      });
    }

    logger.info("Close rates synced", { updated, created, skipped, total: agentUpdates.length });

    return NextResponse.json({ updated, created, skipped });
  } catch (error) {
    logger.error("Close rates webhook error", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
