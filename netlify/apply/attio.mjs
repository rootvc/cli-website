// The few Attio calls an application needs. The key comes from the
// environment and is only ever sent to Attio's API.

const DEFAULT_BASE = "https://api.attio.com/v2";
const TIMEOUT_MS = 10000;

export class AttioError extends Error {
  constructor(step, status, code) {
    super(`Attio ${step} failed: ${status || "no response"}${code ? ` (${code})` : ""}`);
    this.step = step;
    this.status = status;
    this.code = code;
  }
}

export function createAttio({ apiKey, base = DEFAULT_BASE, fetchImpl = fetch, sleep } = {}) {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  async function call(step, method, path, body, { retried = false } = {}) {
    const isForm = body instanceof FormData;
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          ...(body && !isForm ? { "Content-Type": "application/json" } : {}),
        },
        body: isForm ? body : body && JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new AttioError(step, 0);
    }
    // A rate-limited call was not processed, so it is always safe to repeat.
    if (response.status === 429 && !retried) {
      await wait(1100);
      return call(step, method, path, body, { retried: true });
    }
    const data = await response.json().catch(() => ({}));
    // Only the status and Attio's error code are kept. Its messages can quote
    // the submitted values, which don't belong in a log.
    if (!response.ok) throw new AttioError(step, response.status, data.code);
    return data.data;
  }

  async function findPerson(email) {
    const found = await call("person lookup", "POST", "/objects/people/records/query", {
      filter: { email_addresses: email },
      limit: 1,
    });
    return found?.[0]?.id?.record_id || null;
  }

  // An existing person is used as they are. This is a public form, so it must
  // not be able to rename someone who is already in the CRM.
  async function personFor(app) {
    const existing = await findPerson(app.email);
    if (existing) return existing;
    const parts = app.name.split(/\s+/);
    const values = {
      name: [{ first_name: parts[0], last_name: parts.slice(1).join(" "), full_name: app.name }],
      email_addresses: [app.email],
      ...(app.linkedin ? { linkedin: app.linkedin } : {}),
    };
    try {
      const created = await call("person create", "POST", "/objects/people/records", { data: { values } });
      return created.id.record_id;
    } catch (error) {
      // Emails are unique, so a clash means someone created them just now.
      const raced = error.status === 409 || error.status === 400 ? await findPerson(app.email) : null;
      if (raced) return raced;
      throw error;
    }
  }

  async function addToList(list, personId, values) {
    const add = (entry_values) =>
      call("list entry", "POST", `/lists/${encodeURIComponent(list)}/entries`, {
        data: { parent_record_id: personId, parent_object: "people", entry_values },
      });
    try {
      return (await add(values)).id.entry_id;
    } catch (error) {
      // If someone renames a stage or an option in Attio, the fields stop
      // matching. The person still belongs on the list, so add them bare; the
      // note carries everything anyway.
      if (error.status !== 400) throw error;
      return (await add({})).id.entry_id;
    }
  }

  async function addNote(personId, title, content) {
    // Plain text, so nothing an applicant types is read as formatting.
    const note = await call("note", "POST", "/notes", {
      data: { parent_object: "people", parent_record_id: personId, title, format: "plaintext", content },
    });
    return note.id.note_id;
  }

  async function uploadFile(personId, { bytes, mime, name }) {
    const form = new FormData();
    form.set("object", "people");
    form.set("record_id", personId);
    form.set("file", new Blob([bytes], { type: mime }), name);
    return (await call("file upload", "POST", "/files/upload", form)).id.file_id;
  }

  return { personFor, addToList, addNote, uploadFile, wait };
}
