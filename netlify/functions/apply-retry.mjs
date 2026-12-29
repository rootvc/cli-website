// Every ten minutes, sends Attio any application it doesn't have yet.

import { retryPending } from "../apply/deliver.mjs";
import { alert, attioFromEnv, roles, storeFor } from "../apply/runtime.mjs";

export default async function handler(_request, context) {
  const result = await retryPending(storeFor(context), attioFromEnv(), { roles, env: process.env, alert });
  if (result.delivered || result.stuck) console.log(`apply-retry: ${JSON.stringify(result)}`);
  return new Response(null, { status: 204 });
}

export const config = { schedule: "*/10 * * * *" };
