import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createAttio } from "../netlify/apply/attio.mjs";
import { alreadyReceived, deliver, retryPending, save } from "../netlify/apply/deliver.mjs";
import { createBrowserEnv } from "./helpers/browser-env.js";
import { MAX_FILES_BYTES, readApplication, reference, submissionId } from "../netlify/apply/validate.mjs";

const require = createRequire(import.meta.url);
const config = require("../config/apply.js");
const { jobs } = require("../config/jobs.js");
const { buildApplyPages } = require("../scripts/build-apply.js");

// Tested as if open, so closing a role in the config never breaks these.
const role = { ...config.roles[0], open: true };
const roles = [role];
const ID = "3f9a1c2b-7d4e-4f5a-8b6c-1234567890ab";
const LIST = "list-1";
const env = { [role.listEnv]: LIST };

const file = (name, bytes) => new File([Buffer.from(bytes)], name);
const pdf = (name = "cv.pdf") => file(name, "%PDF-1.7 made up");
const png = () => file("shot.png", [0x89, 0x50, 0x4e, 0x47, 1, 2]);

function form(overrides = {}) {
  const data = new FormData();
  const fields = {
    role: role.slug,
    name: "Ada Example",
    email: "Ada@Example.com",
    resume: pdf(),
    story: "I asked it to sort my notes.\r\nIt lost two.",
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) data.set(key, value);
  return data;
}

// Behaves like a Netlify Blobs store, in memory.
function memoryStore() {
  const map = new Map();
  return {
    map,
    async set(key, value) {
      map.set(key, value);
      return { modified: true };
    },
    async setJSON(key, value, { onlyIfNew } = {}) {
      if (onlyIfNew && map.has(key)) return { modified: false };
      map.set(key, JSON.stringify(value));
      return { modified: true };
    },
    async get(key, { type } = {}) {
      const value = map.get(key);
      if (value === undefined) return null;
      if (type === "json") return JSON.parse(value);
      if (type === "arrayBuffer") return value.arrayBuffer();
      return value;
    },
    async delete(key) {
      map.delete(key);
    },
    async list({ prefix }) {
      return { blobs: [...map.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) };
    },
  };
}

// A stand-in for Attio's API that records what it was sent.
function fakeAttio({ people = {}, fail = {} } = {}) {
  const calls = [];
  const fetchImpl = async (url, { method, headers, body }) => {
    const path = url.replace("https://attio.test", "");
    const sent = body instanceof FormData ? body : body && JSON.parse(body);
    calls.push({ method, path, headers, body: sent });
    const failure = fail[path]?.shift?.();
    if (failure === "down") throw new TypeError("fetch failed");
    if (failure) return Response.json({ code: "nope", message: "quotes ada@example.com" }, { status: failure });
    const reply = (data) => Response.json({ data });
    if (path === "/objects/people/records/query") {
      const id = people[sent.filter.email_addresses];
      return reply(id ? [{ id: { record_id: id } }] : []);
    }
    if (path === "/objects/people/records") return reply({ id: { record_id: "person-new" } });
    if (path.endsWith("/entries")) return reply({ id: { entry_id: "entry-1" } });
    if (path === "/notes") return reply({ id: { note_id: "note-1" } });
    if (path === "/files/upload") return reply({ id: { file_id: `file-${calls.length}` } });
    return new Response("{}", { status: 404 });
  };
  const attio = createAttio({ apiKey: "test-key", base: "https://attio.test", fetchImpl, sleep: async () => {} });
  return { attio, calls, to: (path) => calls.filter((c) => c.path === path) };
}

async function saved(store, overrides, now) {
  const result = await readApplication(form(overrides), roles);
  return save(store, ID, result, now);
}

describe("reading an application", () => {
  it("cleans the answers and keeps line breaks in the story", async () => {
    const { application, files } = await readApplication(form({ linkedin: "linkedin.com/in/ada" }), roles);
    expect(application.email).toBe("ada@example.com");
    expect(application.linkedin).toBe("https://linkedin.com/in/ada");
    expect(application.story).toBe("I asked it to sort my notes.\nIt lost two.");
    expect(files.map((f) => [f.kind, f.ext])).toEqual([["resume", "pdf"]]);
  });

  it("takes LinkedIn in place of a resume, but needs one of them", async () => {
    expect((await readApplication(form({ resume: undefined, linkedin: "linkedin.com/in/ada" }), roles)).errors).toBeUndefined();
    expect((await readApplication(form({ resume: undefined }), roles)).errors).toHaveProperty("resume");
  });

  it.each([
    "linkedin.com/in/ada",
    "www.linkedin.com/in/ada/",
    "http://linkedin.com/in/ada",
    "https://www.linkedin.com/in/ada?utm_source=share&utm_medium=member_ios",
    "https://uk.linkedin.com/in/ada-l%C3%B3pez-1b2/en#about",
  ])("takes %s as the profile a coded link requires", async (linkedin) => {
    expect((await readApplication(form({ v: "k7", linkedin }), roles)).errors).toBeUndefined();
  });

  it.each([undefined, " ", "Ada Example", "linkedin.com", "linkedin.com/in/", "linkedin.com/company/root", "example.com/in/ada"])(
    "refuses %s as the profile a coded link requires",
    async (linkedin) => {
      expect(Object.keys((await readApplication(form({ v: "k7", linkedin }), roles)).errors)).toEqual(["linkedin"]);
      expect(Object.keys((await readApplication(form({ v: "k7", linkedin, resume: undefined }), roles)).errors)).toEqual(["linkedin"]);
    }
  );

  it("leaves the profile optional without a code we know", async () => {
    expect((await readApplication(form(), roles)).errors).toBeUndefined();
    expect((await readApplication(form({ v: "other" }), roles)).errors).toBeUndefined();
    expect((await readApplication(form({ linkedin: "linkedin.com/company/root" }), roles)).errors).toBeUndefined();
  });

  it("takes a screenshot or a link in place of a written story, but needs one of them", async () => {
    expect((await readApplication(form({ story: "", screenshot: png() }), roles)).errors).toBeUndefined();
    expect((await readApplication(form({ story: "", storyLink: "example.com/video" }), roles)).errors).toBeUndefined();
    expect((await readApplication(form({ story: "" }), roles)).errors).toHaveProperty("story");
  });

  it.each([
    ["name", { name: "  " }],
    ["email", { email: "ada" }],
    ["email", { email: "ada@example.com, eve@example.com" }],
    ["linkedin", { linkedin: "https://linkedin.com.evil.example/in/ada" }],
    ["linkedin", { linkedin: "javascript:alert(1)" }],
    ["storyLink", { storyLink: "javascript:alert(1)" }],
    ["story", { story: "x".repeat(5001) }],
    ["form", { role: "ceo" }],
    ["resume", { resume: file("cv.exe", "MZ") }],
    ["resume", { resume: file("cv.pdf", "<html>") }],
    ["resume", { resume: file("cv.docx", [0x50, 0x4b, 3, 4, 9]) }],
    ["resume", { resume: file("cv.pdf", Buffer.concat([Buffer.from("%PDF"), Buffer.alloc(MAX_FILES_BYTES)])) }],
    ["screenshot", { screenshot: file("shot.svg", "<svg/>") }],
  ])("explains a problem with %s", async (field, overrides) => {
    const { errors } = await readApplication(form(overrides), roles);
    expect(Object.keys(errors)).toEqual([field]);
  });

  it.each([
    ["k7", "LinkedIn"],
    ["K7", "LinkedIn"],
    ["linkedin", "Website"],
    [undefined, "Website"],
    ["", "Website"],
    ["constructor", "Website"],
    ["Our CEO", "Website"],
  ])("reads a link's v=%s as %s", async (v, source) => {
    expect((await readApplication(form({ v, linkedin: "linkedin.com/in/ada" }), roles)).application.source).toBe(source);
  });

  it("refuses a role that has closed", async () => {
    const closed = [{ ...role, open: false }];
    expect((await readApplication(form(), closed)).errors).toHaveProperty("form");
  });

  it("keeps the page's submission ID and replaces a bad one", () => {
    expect(submissionId(form({ submissionId: ID }))).toBe(ID);
    expect(submissionId(form({ submissionId: "../../done/x" }))).toMatch(/^[0-9a-f-]{36}$/);
    expect(reference(ID)).toBe("ROOT-3F9A1C2B");
  });
});

describe("delivering to Attio", () => {
  it("adds the person, the list entry, the note and the files, then forgets them", async () => {
    const store = memoryStore();
    const { attio, to } = fakeAttio();
    const record = await saved(store, { screenshot: png(), linkedin: "linkedin.com/in/ada" });

    expect(await deliver(store, attio, record, role, LIST)).toBe(true);

    const [person] = to("/objects/people/records");
    expect(person.body.data.values.name[0]).toEqual({ first_name: "Ada", last_name: "Example", full_name: "Ada Example" });
    expect(person.headers.Authorization).toBe("Bearer test-key");
    expect(to(`/lists/${LIST}/entries`)[0].body.data.entry_values).toMatchObject({
      stage: "New",
      source: "Website",
      applying_for: role.title,
      date_applied: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      ai_agent_example: expect.stringContaining("It lost two."),
    });
    const note = to("/notes")[0].body.data;
    expect(note.format).toBe("plaintext");
    expect(note.content).toContain("It lost two.");
    expect(note.content).toContain("ROOT-3F9A1C2B");
    const uploads = to("/files/upload").map((c) => c.body);
    expect(uploads.map((f) => f.get("file").name)).toEqual(["Ada Example - resume.pdf", "Ada Example - screenshot.png"]);
    expect(uploads[0].get("record_id")).toBe("person-new");
    expect(await uploads[0].get("file").text()).toBe("%PDF-1.7 made up");

    expect([...store.map.keys()]).toEqual([`done/${ID}`]);
    expect(store.map.get(`done/${ID}`)).not.toContain("ada");
    expect(await alreadyReceived(store, ID)).toBe(true);
  });

  it("never edits someone who is already in Attio", async () => {
    const store = memoryStore();
    const { attio, calls, to } = fakeAttio({ people: { "ada@example.com": "person-old" } });
    await deliver(store, attio, await saved(store, { name: "Not Ada" }), role, LIST);
    expect(to("/objects/people/records")).toEqual([]);
    expect(calls.some((c) => ["PUT", "PATCH"].includes(c.method))).toBe(false);
    expect(to("/notes")[0].body.data.parent_record_id).toBe("person-old");
  });

  it("still lists the person when a stage or option was renamed in Attio", async () => {
    const store = memoryStore();
    const { attio, to } = fakeAttio({ fail: { [`/lists/${LIST}/entries`]: [400] } });
    expect(await deliver(store, attio, await saved(store), role, LIST)).toBe(true);
    expect(to(`/lists/${LIST}/entries`)[1].body.data.entry_values).toEqual({});
  });

  it("waits and repeats a rate-limited upload", async () => {
    const store = memoryStore();
    const { attio, to } = fakeAttio({ fail: { "/files/upload": [429] } });
    expect(await deliver(store, attio, await saved(store), role, LIST)).toBe(true);
    expect(to("/files/upload")).toHaveLength(2);
  });

  it("keeps everything when Attio fails, and a retry only does what is left", async () => {
    const store = memoryStore();
    const { attio, to } = fakeAttio({ fail: { "/files/upload": [500] } });
    const old = new Date(Date.now() - 10 * 60 * 1000);
    const record = await saved(store, {}, old);

    expect(await deliver(store, attio, record, role, LIST)).toBe(false);
    expect(store.map.has(`pending/${ID}/file/0`)).toBe(true);
    const kept = JSON.parse(store.map.get(`pending/${ID}/application`));
    expect(kept.lastError).toBe("Attio file upload failed: 500 (nope)");

    const later = Date.now() + 6 * 60 * 1000;
    expect(await retryPending(store, attio, { roles, env, now: later })).toEqual({ delivered: 1, stuck: 0 });
    expect(to("/notes")).toHaveLength(1);
    expect(to("/files/upload")).toHaveLength(2);
    expect([...store.map.keys()]).toEqual([`done/${ID}`]);
  });

  it("keeps the source through a failure and a later retry", async () => {
    const store = memoryStore();
    const { attio, to } = fakeAttio({ fail: { "/objects/people/records/query": [500] } });
    const record = await saved(store, { v: "k7", linkedin: "linkedin.com/in/ada" }, new Date(Date.now() - 10 * 60 * 1000));
    expect(await deliver(store, attio, record, role, LIST)).toBe(false);

    await retryPending(store, attio, { roles, env, now: Date.now() + 6 * 60 * 1000 });
    expect(to(`/lists/${LIST}/entries`)[0].body.data.entry_values.source).toBe("LinkedIn");
    expect(to("/notes")[0].body.data.content).toContain("Source: LinkedIn");
  });

  it("delivers an application saved before sources were recorded", async () => {
    const store = memoryStore();
    const { attio, to } = fakeAttio();
    const record = await saved(store);
    delete record.application.source;
    expect(await deliver(store, attio, record, role, LIST)).toBe(true);
    expect(to(`/lists/${LIST}/entries`)[0].body.data.entry_values.source).toBe("Website");
  });

  const checked = (...answers) => {
    const data = form();
    role.checks.forEach(({ id }, i) => {
      data.append(id, "no");
      if (answers[i]) data.append(id, "yes");
    });
    return data;
  };

  it("shows in Attio which boxes were checked, and lets an empty one through", async () => {
    const store = memoryStore();
    const { attio, to } = fakeAttio();
    const result = await readApplication(checked(true, false), roles);
    expect(result.errors).toBeUndefined();
    await deliver(store, attio, await save(store, ID, result), role, LIST);
    const values = to(`/lists/${LIST}/entries`)[0].body.data.entry_values;
    expect(role.checks.map(({ attio: field }) => values[field])).toEqual(["Yes", "Not checked"]);
    const { content } = to("/notes")[0].body.data;
    expect(content).toContain(`${role.checks[0].label}\nYes`);
    expect(content).toContain(`${role.checks[1].label}\nNot checked`);
  });

  it("leaves the boxes blank for someone who was never shown them", async () => {
    const store = memoryStore();
    const { attio, to } = fakeAttio();
    // From a page opened before the boxes existed, then from a copy saved then.
    const fromOldPage = await saved(store);
    expect(fromOldPage.application.checks).toEqual({});
    delete fromOldPage.application.checks;
    expect(await deliver(store, attio, fromOldPage, role, LIST)).toBe(true);
    const values = to(`/lists/${LIST}/entries`)[0].body.data.entry_values;
    for (const { attio: field, label } of role.checks) {
      expect(values).not.toHaveProperty(field);
      expect(to("/notes")[0].body.data.content).not.toContain(label);
    }
  });

  it("leaves a fresh application to the request that is delivering it", async () => {
    const store = memoryStore();
    const { attio, calls } = fakeAttio();
    await saved(store);
    await retryPending(store, attio, { roles, env });
    expect(calls).toEqual([]);
  });

  it("raises one alert, without personal details, after an hour of failing", async () => {
    const store = memoryStore();
    const { attio } = fakeAttio();
    const alerts = [];
    const alert = async (record) => alerts.push(reference(record.id));
    await saved(store, {}, new Date(Date.now() - 2 * 60 * 60 * 1000));
    // No list set, which is what a missing setting looks like.
    await retryPending(store, attio, { roles, env: {}, alert });
    await retryPending(store, attio, { roles, env: {}, alert, now: Date.now() + 10 * 60 * 1000 });
    expect(alerts).toEqual(["ROOT-3F9A1C2B"]);
    expect(store.map.has(`pending/${ID}/application`)).toBe(true);
  });

  it("files the same application once", async () => {
    const store = memoryStore();
    expect(await saved(store)).toBeTruthy();
    expect(await saved(store)).toBeNull();
  });
});

describe("the pages", () => {
  const pages = buildApplyPages(roles);
  const html = pages[0].content;

  it("gives each open role a page, and shows the only one at /apply/", () => {
    expect(pages.map((p) => p.path)).toEqual([`apply/${role.slug}/index.html`, "apply/index.html"]);
    expect(pages[1].content).toBe(html);
  });

  it("is where the terminal's `apply` command lands for every job with a form", () => {
    // Uses the real config: if a role closes, or a second one opens and /apply/
    // becomes a list, the job's `form` in config/jobs.js has to change too.
    const live = buildApplyPages();
    for (const job of Object.values(jobs).filter((j) => j.form)) {
      const [, path, id] = /^\/(.+\/)#(.+)$/.exec(job.form);
      const { content } = live.find((p) => p.path === `${path}index.html`);
      expect(content).toContain(`<section id="${id}"`);
      expect(content).toContain(`<h1 id="apply-title">${job[0]}</h1>`);
    }
  });

  it("lists the roles when there is more than one, and says so when there are none", () => {
    const two = buildApplyPages([role, { ...role, slug: "associate", title: "Associate" }]);
    expect(two.at(-1).content).toContain('href="/apply/associate/"');
    const none = buildApplyPages([{ ...role, open: false }]);
    expect(none).toHaveLength(1);
    expect(none[0].content).toContain("No applications open");
  });

  it("labels every control and links its hint and error", () => {
    for (const [, id] of html.matchAll(/<(?:input|textarea) id="(\w+)"/g)) {
      expect(html).toContain(`<label for="${id}">`);
      if (id !== "website") expect(html).toContain(`id="${id}-error"`);
    }
  });

  it("has a labelled check box for each statement, empty and not required", () => {
    const { document, window } = createBrowserEnv({ html });
    const sent = () => new window.FormData(document.querySelector("form.apply"));
    for (const { id, label } of role.checks) {
      const box = document.getElementById(id);
      expect(document.querySelector(`label[for="${id}"]`).textContent).toBe(label);
      expect([box.type, box.checked, box.required]).toEqual(["checkbox", false, false]);
      expect(sent().getAll(id)).toEqual(["no"]);
      box.checked = true;
      expect(sent().getAll(id)).toEqual(["no", "yes"]);
    }
    expect(buildApplyPages([{ ...role, checks: undefined }])[0].content).not.toContain("<fieldset");
  });

  it("loads nothing from another site and has no inline script or style", () => {
    expect(html).not.toMatch(/(?:src|href)="https?:\/\/(?!root\.vc)/);
    expect(html).not.toMatch(/<script(?![^>]*src=)/);
    expect(html).not.toMatch(/<style|style=/);
    expect(html).toContain('content="noindex, follow"');
  });

  it("is only the form, with the listing's how-to, a link to the rest and its statement", () => {
    const [title, , meta] = jobs[role.jobId];
    expect(html).toContain(`<h1 id="apply-title">${title}</h1>`);
    expect(html).toContain(meta);
    expect(role.howTo).toMatch(/^Skip the cover letter/);
    expect(role.statement).toMatch(/equal opportunity.*Fair Chance Ordinance/);
    const text = html.replaceAll("&#39;", "'");
    expect(text).toContain(role.howTo);
    expect(text).toContain(role.statement);
    expect(html).toContain(`<a href="/#fg-${role.jobId}">Read the full description</a>`);
    expect(text).not.toContain("LEAD A FLEET");
    expect(text).not.toContain(jobs[role.jobId][4]);
  });
});

describe("where an application came from", () => {
  const page = buildApplyPages(roles)[0].content;
  const PAGE = "https://root.vc/apply/chief-of-staff/";
  const open = (url) => {
    const env = createBrowserEnv({ url, html: page });
    env.loadScript("js/apply.js");
    return env;
  };
  const sentCode = ({ window, document }) => new window.FormData(document.querySelector("form.apply")).get("v");

  it("is sent with the form when the link says so", () => {
    expect(sentCode(open(`${PAGE}?v=k7`))).toBe("k7");
    expect(sentCode(open(PAGE))).toBe("");
  });

  it("is never named on the page or in its script", () => {
    const script = readFileSync(new URL("../js/apply.js", import.meta.url), "utf8");
    for (const text of [page, script]) expect(text).not.toMatch(/k7|\bsource\b|came from/i);
  });

  it("survives leaving to read the description and coming back without it", () => {
    const env = open(`${PAGE}?v=k7`);
    env.window.history.replaceState(null, "", "/apply/#apply");
    env.document.querySelector("[name=v]").value = "";
    env.loadScript("js/apply.js");
    expect(sentCode(env)).toBe("k7");
  });

  it("makes the LinkedIn profile required on the page, without saying why", () => {
    const labelled = ({ document }) => document.querySelector('label[for="linkedin"]').textContent.trim();
    const errorsAfterSend = (env, answers) => {
      const { document, window } = env;
      const f = document.querySelector("form.apply");
      for (const [name, value] of Object.entries({ name: "Ada", email: "ada@example.com", story: "s", ...answers })) f.elements[name].value = value;
      window.XMLHttpRequest = class {
        upload = {};
        open() {}
        setRequestHeader() {}
        send() {
          env.sent = true;
        }
      };
      f.dispatchEvent(new window.Event("submit", { cancelable: true }));
      return [...document.querySelectorAll(".error:not([hidden])")].map((e) => e.id);
    };

    const coded = open(`${PAGE}?v=k7`);
    expect(labelled(coded)).toBe("LinkedIn");
    expect(coded.document.querySelector("#linkedin").required).toBe(true);
    expect(errorsAfterSend(coded, {})).toEqual(["linkedin-error"]);
    expect(errorsAfterSend(coded, { linkedin: "linkedin.com" })).toEqual(["linkedin-error"]);
    expect(coded.sent).toBeUndefined();
    expect(errorsAfterSend(coded, { linkedin: "www.linkedin.com/in/ada?trk=x" })).toEqual([]);
    expect(coded.sent).toBe(true);

    const plain = open(PAGE);
    expect(labelled(plain)).toBe("LinkedIn (optional)");
    expect(errorsAfterSend(plain, {})).toEqual(["resume-error"]);
  });

  it("still works when the browser blocks storage", () => {
    const env = createBrowserEnv({ url: `${PAGE}?v=k7`, html: page });
    Object.defineProperty(env.window, "sessionStorage", {
      get() {
        throw new Error("blocked");
      },
    });
    env.loadScript("js/apply.js");
    expect(sentCode(env)).toBe("k7");
  });
});
