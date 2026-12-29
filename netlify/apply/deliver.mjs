// Saves applications, then delivers them to Attio.
//
// The order is the point: an application is written to a private Netlify Blobs
// store before the applicant is told it arrived, and is only removed once Attio
// has every part of it. If Attio is down, the scheduled function in
// netlify/functions/apply-retry.mjs picks up where this left off.
//
//   pending/<id>/application   the answers, plus which Attio steps are done
//   pending/<id>/file/<n>      the uploaded files
//   done/<id>                  when it was delivered, and nothing personal

import { DEFAULT_SOURCE, reference } from "./validate.mjs";

const appKey = (id) => `pending/${id}/application`;
const fileKey = (id, n) => `pending/${id}/file/${n}`;
const doneKey = (id) => `done/${id}`;

export async function alreadyReceived(store, id) {
  return Boolean((await store.get(doneKey(id))) || (await store.get(appKey(id))));
}

export async function save(store, id, { application, files }, now = new Date()) {
  // Files first, so an application that can be seen always has its files.
  for (const [n, file] of files.entries()) {
    await store.set(fileKey(id, n), new Blob([file.bytes], { type: file.mime }));
  }
  const record = {
    id,
    application,
    files: files.map(({ kind, mime, ext }) => ({ kind, mime, ext })),
    receivedAt: now.toISOString(),
    attempts: 0,
    done: {},
  };
  // Null when another request saved the same application a moment earlier.
  const { modified } = await store.setJSON(appKey(id), record, { onlyIfNew: true });
  return modified ? record : null;
}

// Attio dates have no time zone, so use the day it was at the office.
const pacificDay = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

// Applications saved before the form recorded a source don't have one.
const sourceOf = (app) => app.source || DEFAULT_SOURCE;

// The boxes this applicant was shown, each with its answer as Attio has it.
// Applications saved before the form had boxes were shown none.
const answeredChecks = (app, role) =>
  (role.checks || [])
    .filter(({ id }) => typeof app.checks?.[id] === "boolean")
    .map((check) => ({ ...check, answer: app.checks[check.id] ? "Yes" : "Not checked" }));

const fileName = (app, file) => {
  const person = app.name.replace(/[^\p{L}\p{N} .'-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${person || "Applicant"} - ${file.kind}.${file.ext}`;
};

function noteText(record, role) {
  const { application: app, files } = record;
  const kinds = files.map((f) => f.kind);
  return [
    `Applied for: ${role.title}`,
    `Received: ${record.receivedAt.replace("T", " ").slice(0, 16)} UTC`,
    `Reference: ${reference(record.id)}`,
    `Source: ${sourceOf(app)}`,
    "",
    `Name: ${app.name}`,
    `Email: ${app.email}`,
    `LinkedIn: ${app.linkedin || "not given"}`,
    `Resume: ${kinds.includes("resume") ? "in the Files tab" : "not given"}`,
    "",
    `${role.story.label}:`,
    app.story || "(no written answer)",
    ...(app.storyLink ? ["", `Link: ${app.storyLink}`] : []),
    ...(kinds.includes("screenshot") ? ["", "Screenshot: in the Files tab"] : []),
    ...answeredChecks(app, role).flatMap(({ label, answer }) => ["", label, answer]),
  ].join("\n");
}

// Runs whatever Attio steps are left. Each finished step is saved straight
// away, so a retry never adds the same person, note or file twice.
export async function deliver(store, attio, record, role, list) {
  const { id, application: app, done } = record;
  const step = async (name, run) => {
    if (done[name]) return done[name];
    done[name] = await run();
    await store.setJSON(appKey(id), record);
    return done[name];
  };

  record.attempts += 1;
  record.lastTriedAt = new Date().toISOString();
  try {
    if (!list) throw new Error(`No Attio list is set for ${role.slug} (${role.listEnv})`);
    const person = await step("person", () => attio.personFor(app));
    await step("entry", () =>
      attio.addToList(list, person, {
        stage: "New",
        source: sourceOf(app),
        applying_for: role.title,
        date_applied: pacificDay(record.receivedAt),
        ...(app.story && { ai_agent_example: app.story }),
        ...(app.storyLink && { example_link: app.storyLink }),
        ...Object.fromEntries(answeredChecks(app, role).map(({ attio: field, answer }) => [field, answer])),
      })
    );
    await step("note", () => attio.addNote(person, `Application: ${role.title}`, noteText(record, role)));
    for (const [n, file] of record.files.entries()) {
      await step(`file${n}`, async () => {
        if (n > 0) await attio.wait(1100); // Attio takes one upload a second
        const bytes = await store.get(fileKey(id, n), { type: "arrayBuffer" });
        return attio.uploadFile(person, { bytes, mime: file.mime, name: fileName(app, file) });
      });
    }
  } catch (error) {
    record.lastError = error.message;
    await store.setJSON(appKey(id), record);
    console.error(`${reference(id)} not in Attio yet, attempt ${record.attempts}: ${error.message}`);
    return false;
  }

  await store.setJSON(doneKey(id), { deliveredAt: new Date().toISOString() });
  for (const n of record.files.keys()) await store.delete(fileKey(id, n));
  await store.delete(appKey(id));
  return true;
}

const MINUTE = 60 * 1000;

// Called on a schedule. Leaves fresh applications alone, since the request that
// received them may still be delivering.
export async function retryPending(store, attio, { roles, env, alert, now = Date.now(), budgetMs = 20000 }) {
  const started = Date.now();
  const { blobs } = await store.list({ prefix: "pending/" });
  const waiting = [];
  for (const { key } of blobs.filter((b) => b.key.endsWith("/application"))) {
    const record = await store.get(key, { type: "json" });
    const last = Date.parse(record?.lastTriedAt || record?.receivedAt);
    if (record && now - last > 5 * MINUTE) waiting.push(record);
  }
  // Least recently tried first, so one that keeps failing can't block the rest.
  waiting.sort((a, b) => (a.lastTriedAt || a.receivedAt).localeCompare(b.lastTriedAt || b.receivedAt));

  const result = { delivered: 0, stuck: 0 };
  for (const record of waiting) {
    if (Date.now() - started > budgetMs) break;
    const role = roles.find((r) => r.slug === record.application.role);
    if (role && (await deliver(store, attio, record, role, env[role.listEnv]))) {
      result.delivered += 1;
      continue;
    }
    if (now - Date.parse(record.receivedAt) > 60 * MINUTE) {
      result.stuck += 1;
      if (!record.alertedAt && alert && (await alert(record))) {
        record.alertedAt = new Date().toISOString();
        await store.setJSON(appKey(record.id), record);
      }
    }
  }
  return result;
}
