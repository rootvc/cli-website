// Turns a submitted form into a clean application, or a list of problems the
// applicant can fix. Nothing here talks to the network.

export const MB = 1024 * 1024;
// Netlify caps a binary request at about 4.5 MB, so both files together have to
// fit under this with room for the text fields.
export const MAX_FILES_BYTES = 4 * MB;
export const MAX_REQUEST_BYTES = 4.4 * MB;

export const LIMITS = {
  name: 200,
  email: 254,
  linkedin: 500,
  story: 5000,
  storyLink: 1000,
};

// Where an application came from: the `v` in a link we posted, and the option it
// becomes in Attio's "Source" field. The codes are short on purpose, so the
// address doesn't announce it. Visitors can edit the address, so anything not
// listed here counts as the website. Arriving with a code makes the LinkedIn
// profile required; js/apply.js asks for it on the page.
const SOURCES = new Map([["k7", "LinkedIn"]]);
export const DEFAULT_SOURCE = "Website";

const startsWith = (bytes, signature) =>
  signature.every((byte, i) => bytes[i] === byte);
const PDF = [0x25, 0x50, 0x44, 0x46];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0];

// The extension picks the type and the first bytes have to agree with it, so a
// renamed file is caught. The browser's own content type is ignored.
const FILE_TYPES = {
  pdf: { mime: "application/pdf", ok: (b) => startsWith(b, PDF) },
  docx: {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    // A .docx is a zip whose entries include word/…
    ok: (b) => startsWith(b, ZIP) && Buffer.from(b).includes("word/"),
  },
  doc: { mime: "application/msword", ok: (b) => startsWith(b, OLE) },
  png: { mime: "image/png", ok: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47]) },
  jpg: { mime: "image/jpeg", ok: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  webp: {
    mime: "image/webp",
    ok: (b) =>
      startsWith(b, [0x52, 0x49, 0x46, 0x46]) &&
      Buffer.from(b.slice(8, 12)).toString("latin1") === "WEBP",
  },
};
FILE_TYPES.jpeg = FILE_TYPES.jpg;

const RESUME_TYPES = ["pdf", "docx", "doc"];
const SCREENSHOT_TYPES = ["png", "jpg", "jpeg", "webp"];

const EMAIL = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@.<>(),;:"[\]\\]{2,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Control characters would only ever be noise or mischief; newlines are kept
// in the long answer and flattened everywhere else.
function text(form, field, { multiline = false } = {}) {
  const value = form.get(field);
  if (typeof value !== "string") return "";
  const clean = value
    .replace(/\r\n?/g, "\n")
    .replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]+/g, " ");
  return clean.trim();
}

// Accepts "linkedin.com/in/ada" as readily as the full URL.
function webUrl(value, hostTest = () => true) {
  if (!value) return "";
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return url.hostname.includes(".") && hostTest(url.hostname.toLowerCase()) ? url.href : null;
  } catch {
    return null;
  }
}

const isLinkedIn = (host) => host === "linkedin.com" || host.endsWith(".linkedin.com");
// A person's page, rather than the home page or a company.
const isProfile = (href) => /^\/(in|pub)\/[^/]/i.test(new URL(href).pathname);

// Browsers send an empty, nameless file for a file input left blank.
const chosen = (value) =>
  value && typeof value === "object" && typeof value.arrayBuffer === "function" && value.size > 0
    ? value
    : null;

async function readFile(file, allowed) {
  const ext = (/\.([a-z0-9]+)$/i.exec(file.name || "") || [])[1]?.toLowerCase();
  const type = allowed.includes(ext) ? FILE_TYPES[ext] : null;
  if (!type) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  return type.ok(bytes) ? { bytes, mime: type.mime, ext: ext === "jpeg" ? "jpg" : ext } : null;
}

// True or false for each box on the page they used. A box that page didn't have
// is left out, so "wasn't asked" never looks like "left empty".
function readChecks(form, checks = []) {
  const asked = checks.filter(({ id }) => form.has(id));
  return Object.fromEntries(asked.map(({ id }) => [id, form.getAll(id).includes("yes")]));
}

export async function readApplication(form, roles) {
  const errors = {};
  const role = roles.find((r) => r.slug === text(form, "role") && r.open);
  if (!role) return { errors: { form: "That role isn't open for applications." } };

  const app = {
    role: role.slug,
    source: SOURCES.get(text(form, "v").toLowerCase()) ?? DEFAULT_SOURCE,
    name: text(form, "name"),
    email: text(form, "email").toLowerCase(),
    linkedin: text(form, "linkedin"),
    story: text(form, "story", { multiline: true }),
    storyLink: text(form, "storyLink"),
    checks: readChecks(form, role.checks),
  };

  // Too long is an error rather than a silent cut: the applicant should know if
  // we would not get all of it.
  for (const [field, max] of Object.entries(LIMITS)) {
    if (app[field].length > max) {
      errors[field] = `That's longer than we can take. Please keep it under ${max.toLocaleString("en-US")} characters.`;
    }
  }

  if (!app.name) errors.name = "Please tell us your name.";
  if (!app.email) errors.email = "Please add your email so we can reply.";
  else if (!errors.email && !EMAIL.test(app.email)) errors.email = "That email doesn't look right. Mind checking it?";

  const linkedin = webUrl(app.linkedin, isLinkedIn);
  const needsProfile = app.source !== DEFAULT_SOURCE;
  if (needsProfile && !app.linkedin) errors.linkedin = "Please add your LinkedIn profile.";
  else if (linkedin === null || (needsProfile && !isProfile(linkedin))) errors.linkedin ??= "That doesn't look like a LinkedIn link. Try linkedin.com/in/your-name.";
  else app.linkedin = linkedin;

  const storyLink = webUrl(app.storyLink);
  if (storyLink === null) errors.storyLink ??= "That doesn't look like a web link.";
  else app.storyLink = storyLink;

  const resume = chosen(form.get("resume"));
  const screenshot = chosen(form.get("screenshot"));
  const files = [];

  if ((resume?.size || 0) + (screenshot?.size || 0) > MAX_FILES_BYTES) {
    errors[resume && resume.size > MAX_FILES_BYTES / 2 ? "resume" : "screenshot"] =
      "Your files are over 4 MB together. A smaller version will go through.";
  } else {
    if (resume) {
      const file = await readFile(resume, RESUME_TYPES);
      if (file) files.push({ kind: "resume", ...file });
      else errors.resume = "We can read a PDF or Word file here. Mind trying one of those?";
    }
    if (screenshot) {
      const file = await readFile(screenshot, SCREENSHOT_TYPES);
      if (file) files.push({ kind: "screenshot", ...file });
      else errors.screenshot = "We can read a PNG, JPG or WebP picture here.";
    }
  }

  if (!resume && !app.linkedin && !errors.linkedin) {
    errors.resume = "Please add a resume, or your LinkedIn profile below.";
  }
  if (!app.story && !screenshot && !app.storyLink) {
    errors.story = "Please share one example. A few sentences is plenty.";
  }

  return Object.keys(errors).length ? { errors } : { application: app, files, role };
}

// The page makes the ID, so pressing the button twice, or again after a dropped
// connection, is recognised as the same application.
export function submissionId(form) {
  const id = text(form, "submissionId").toLowerCase();
  return UUID.test(id) ? id : crypto.randomUUID();
}

export const reference = (id) => `ROOT-${id.slice(0, 8).toUpperCase()}`;
