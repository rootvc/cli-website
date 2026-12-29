// build-apply.js — Renders the job application pages from config/apply.js.
//
// Unlike the rest of the site these are real HTML pages: a form has to work
// with autofill, file pickers, phone keyboards and screen readers, which a
// terminal can't offer. They borrow the terminal's look and keep to its rule of
// one indexed URL (noindex, like welcome.htm and tui.html).
//
//   /apply/          the open role, or a list when there is more than one
//   /apply/<slug>/   one role: the form. `fg` in the terminal has the description
//
// No analytics on these pages: people type personal details here.

const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist");
const { roles: allRoles } = require("../config/apply.js");
const { firm } = require("../config/firm.js");

const ORIGIN = "https://root.vc";
const url = (role) => `/apply/${role.slug}/`;

const esc = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// The banner js/terminal-ext.js prints.
const BANNER = String.raw` _____
|  __ \            _
| |__) |___   ___ | |_
|  _  // _ \ / _ \| __|
| | \ | (_) | (_) | |_
|_|  \_\___/ \___/_\__|
__    __         _
\ \  / /__ _ __ | |_ _   _ _ __ ___ ___
 \ \/ / _ | '_ \| __| | | | '__/ _ / __|
  \  |  __| | | | |_| |_| | | |  __\__ \
   \/ \___|_| |_|\__|\__,_|_|  \___|___/`;

const prompt = (command) =>
  `<p class="prompt" aria-hidden="true"><b class="user">guest</b>:rootpc <b class="path">~</b> <b class="sign">$</b> ${esc(command)}</p>`;

function renderField({ id, label, hint, optional, control }) {
  const described = [hint && `${id}-hint`, `${id}-error`].filter(Boolean).join(" ");
  return `
          <div class="field" data-field="${id}">
            <label for="${id}">${esc(label)}${optional ? ' <span class="optional">(optional)</span>' : ""}</label>
            ${hint ? `<p class="hint" id="${id}-hint">${esc(hint)}</p>` : ""}
            ${control(`id="${id}" name="${id}" aria-describedby="${described}"`)}
            <p class="error" id="${id}-error" hidden></p>
          </div>`;
}

// A browser sends nothing at all for an empty box. The hidden field in front of
// each one says the question was asked.
function renderChecks(checks) {
  if (!checks?.length) return "";
  return `
          <fieldset class="field checks">
            <legend>Check what's true for you</legend>${checks
              .map(
                ({ id, label }) => `
            <input type="hidden" name="${id}" value="no">
            <div class="check">
              <input type="checkbox" id="${id}" name="${id}" value="yes">
              <label for="${id}">${esc(label)}</label>
            </div>`
              )
              .join("")}
          </fieldset>`;
}

function renderForm(role) {
  const input = (attributes) => (common) => `<input ${common} ${attributes}>`;
  return `<form class="apply" action="/api/apply" method="post" enctype="multipart/form-data" data-email="${esc(firm.email)}">
          <input type="hidden" name="role" value="${esc(role.slug)}">
          <input type="hidden" name="submissionId" value="">
          <input type="hidden" name="v" value="">
          <div class="trap" aria-hidden="true">
            <label for="website">Leave this empty</label>
            <input id="website" name="website" tabindex="-1" autocomplete="off">
          </div>${[
            {
              id: "name",
              label: "Your name",
              control: input('type="text" autocomplete="name" maxlength="200" required'),
            },
            {
              id: "email",
              label: "Email",
              control: input('type="email" autocomplete="email" inputmode="email" maxlength="254" required'),
            },
            {
              id: "resume",
              label: "Resume",
              hint: "PDF or Word, up to 4 MB. No resume handy? Your LinkedIn below is enough.",
              control: input('type="file" accept=".pdf,.doc,.docx"'),
            },
            {
              id: "linkedin",
              label: "LinkedIn",
              optional: true,
              control: input('type="text" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" maxlength="500" placeholder="linkedin.com/in/you"'),
            },
            {
              id: "story",
              label: role.story.label,
              hint: role.story.hint,
              control: (common) => `<textarea ${common} rows="7" maxlength="5000"></textarea>`,
            },
            {
              id: "screenshot",
              label: "A screenshot of it",
              optional: true,
              hint: "PNG, JPG or WebP. 4 MB in total with your resume.",
              control: input('type="file" accept=".png,.jpg,.jpeg,.webp"'),
            },
            {
              id: "storyLink",
              label: "A link to a video or anything else",
              optional: true,
              control: input('type="text" inputmode="url" autocapitalize="none" spellcheck="false" maxlength="1000" placeholder="https://"'),
            },
          ]
            .map(renderField)
            .join("")}${renderChecks(role.checks)}
          <p class="privacy">We use what you send only to consider you for a job at ${esc(firm.name)}. It's kept in our private recruiting records. To have it removed, email <a href="mailto:${esc(firm.email)}">${esc(firm.email)}</a>.</p>
          <button type="submit">Send application</button>
          <p class="bar" aria-hidden="true" hidden></p>
          <p class="status" role="status"></p>
        </form>`;
}

function page({ title, canonical, body, script = true }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, follow">
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(title)}. Apply in a few minutes, no cover letter.">
    <link rel="canonical" href="${ORIGIN}${canonical}">
    <link rel="icon" href="/favicon.png">
    <meta property="og:site_name" content="${esc(firm.name)}">
    <meta property="og:title" content="${esc(title)}">
    <meta property="og:url" content="${ORIGIN}${canonical}">
    <meta property="og:image" content="${ORIGIN}/images/og-image.png">
    <meta name="twitter:card" content="summary_large_image">
    <link rel="stylesheet" href="/css/apply.css">${script ? '\n    <script defer src="/js/apply.js"></script>' : ""}
  </head>
  <body>
    <div class="screen">
      <header><a class="home" href="/" aria-label="${esc(firm.name)} home"><pre aria-hidden="true">${esc(BANNER)}</pre></a></header>
      <main>
        ${body}
      </main>
    </div>
  </body>
</html>
`;
}

function renderRole(role) {
  return page({
    title: `${role.title} at ${firm.name}`,
    canonical: url(role),
    body: `<section id="apply" tabindex="-1" aria-labelledby="apply-title">
        ${prompt(`apply ${role.jobId}`)}
        <h1 id="apply-title">${esc(role.title)}</h1>
        <p class="meta">${esc(role.meta)}</p>
        <div class="intro">
          <p>${esc(role.howTo)}</p>
          <p><a href="/#fg-${esc(role.jobId)}">Read the full description</a></p>
        </div>
        ${renderForm(role)}
        <p class="statement">${esc(role.statement)}</p>
        </section>`,
  });
}

function renderList(open) {
  return page({
    title: `Jobs at ${firm.name}`,
    canonical: "/apply/",
    script: false,
    body: `${prompt("jobs")}
        <h1>${open.length ? "Open positions" : "No applications open here right now"}</h1>
        ${
          open.length
            ? `<ol class="roles">${open.map((r) => `<li><a href="${url(r)}">${esc(r.title)}</a> <span class="meta">${esc(r.meta)}</span></li>`).join("")}</ol>`
            : `<p>See <a href="/#jobs">our other jobs</a>, or say hello at <a href="mailto:${esc(firm.email)}">${esc(firm.email)}</a>.</p>`
        }`,
  });
}

function buildApplyPages(roles = allRoles) {
  const open = roles.filter((role) => role.open);
  return [
    ...open.map((role) => ({ path: `apply/${role.slug}/index.html`, content: renderRole(role) })),
    { path: "apply/index.html", content: open.length === 1 ? renderRole(open[0]) : renderList(open) },
  ];
}

function writeApplyPages() {
  const pages = buildApplyPages();
  for (const { path: file, content } of pages) {
    fs.mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
    fs.writeFileSync(path.join(outDir, file), content);
  }
  for (const asset of ["css/apply.css", "js/apply.js"]) {
    fs.mkdirSync(path.dirname(path.join(outDir, asset)), { recursive: true });
    fs.copyFileSync(path.join(rootDir, asset), path.join(outDir, asset));
  }
  console.log(`apply pages: ${pages.map((p) => p.path).join(", ")}`);
}

module.exports = { buildApplyPages, writeApplyPages };

if (require.main === module) writeApplyPages();
