// Receives the form at /apply/<role>/. See netlify/apply/deliver.mjs for how an
// application is kept safe and delivered.

import { alreadyReceived, deliver, save } from "../apply/deliver.mjs";
import { attioFromEnv, roles, storeFor } from "../apply/runtime.mjs";
import { MAX_REQUEST_BYTES, readApplication, reference, submissionId } from "../apply/validate.mjs";

const HONEYPOT = "website";
const EMAIL = "hello@root.vc";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The page submits with JavaScript and reads JSON. Without JavaScript the
// browser posts the same form itself and gets a small page back.
function respond(request, status, body) {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if ((request.headers.get("accept") || "").includes("application/json")) {
    return Response.json(body, { status, headers });
  }
  const message = body.ok
    ? `<h1>We've got your application.</h1><p>Your reference is ${esc(body.reference)}.</p>`
    : `<h1>That didn't go through yet.</h1><ul>${Object.values(body.errors).map((e) => `<li>${esc(e)}</li>`).join("")}</ul><p>Use your browser's Back button to fix it. Your answers should still be there.</p>`;
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Root Ventures</title><link rel="stylesheet" href="/css/apply.css"><main class="screen">${message}</main></html>`,
    { status, headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } }
  );
}

const refuse = (request, status, errors) => respond(request, status, { ok: false, errors });

// Browsers always say where a form post came from. Another site's page can't
// use visitors' browsers to post here.
function crossSite(request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== new URL(request.url).host;
  } catch {
    return true;
  }
}

export default async function handler(request, context = {}) {
  if (crossSite(request)) return refuse(request, 403, { form: "Please apply from the page on root.vc." });

  const tooLarge = { form: "Your files are too large to send. Please keep them under 4 MB together." };
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) return refuse(request, 413, tooLarge);

  let form;
  try {
    form = await request.formData();
  } catch {
    return refuse(request, 400, { form: "We couldn't read that. Please try again." });
  }

  const id = submissionId(form);
  const ok = () => respond(request, 200, { ok: true, reference: reference(id) });

  // No person sees this field, so a value in it means a bot. It gets a
  // success and nothing is kept.
  if (form.get(HONEYPOT)) return ok();

  const result = await readApplication(form, roles);
  if (result.errors) return refuse(request, 422, result.errors);

  const store = storeFor(context);
  let record;
  try {
    if (await alreadyReceived(store, id)) return ok();
    record = await save(store, id, result);
    if (!record) return ok();
  } catch (error) {
    // Not saved means not received, and the applicant has to know that.
    console.error(`Application not saved: ${error.message}`);
    return refuse(request, 503, {
      form: `Something broke on our side and your application hasn't arrived. Please try again in a minute, or email it to ${EMAIL}.`,
    });
  }

  const delivery = deliver(store, attioFromEnv(), record, result.role, process.env[result.role.listEnv]).catch(
    (error) => console.error(`${reference(id)} delivery stopped: ${error.message}`)
  );
  if (context.waitUntil) context.waitUntil(delivery);
  else await delivery;

  return ok();
}

export const config = {
  path: "/api/apply",
  method: "POST",
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
