// Shared wiring for the two functions: the store, the Attio client, the roles.

import { getStore } from "@netlify/blobs";
import applyConfig from "../../config/apply.js";
import { createAttio } from "./attio.mjs";
import { reference } from "./validate.mjs";

export const { roles } = applyConfig;

// Deploy previews get a store of their own, so a test application on a preview
// is never picked up and delivered by the live site.
export function storeFor(context) {
  const live = context?.deploy?.context === "production";
  return getStore({ name: live ? "applications" : "applications-preview", consistency: "strong" });
}

export const attioFromEnv = () =>
  createAttio({
    apiKey: process.env.ATTIO_API_KEY,
    ...(process.env.ATTIO_API_BASE ? { base: process.env.ATTIO_API_BASE } : {}),
  });

// Optional. A chat webhook that is told when an application has waited over an
// hour. It gets the reference only, never anything about the applicant.
export async function alert(record) {
  const url = process.env.APPLY_ALERT_WEBHOOK_URL;
  if (!url) return false;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `Job application ${reference(record.id)} is saved but has not reached Attio after ${record.attempts} tries. The reason is in the Netlify log for apply-retry.`,
      }),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
