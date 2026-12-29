// apply.js — Roles that can be applied for on the web form at /apply.
//
// Read by scripts/build-apply.js (which renders the pages) and by
// netlify/functions/apply.mjs (which only accepts roles listed here). Adding a
// role means adding one entry; the page, its URL and the form all follow.
//
//   slug     the URL: /apply/<slug>/
//   listing  the job's id in config/jobs.js, which holds the full description
//            that `fg` prints. The page is only the form, so it takes from there
//            the title (also written to Attio's "Applying for" field), the meta
//            line and the texts under two headings: how to apply, and the
//            equal opportunity statement
//   story    the one question every applicant answers
//   checks   boxes to check, none of them required: `id` names the field on the
//            form, `attio` the slug of a select on the Attio list with the
//            options "Yes" and "Not checked"
//   listEnv  name of the environment variable holding the ID of the Attio list
//            that applications for this role are added to
//   open     false takes the page down and refuses new applications

const { jobs } = require("./jobs.js");

const listing = (id) => {
  const lines = jobs[id];
  // Every heading, paragraph and the meta line has a blank line after it.
  const under = (heading) => lines[lines.indexOf(heading) + 2];
  return {
    jobId: id,
    title: lines[0],
    meta: lines[2],
    howTo: under("HOW TO APPLY"),
    statement: under("DISCLAIMERS AND STUFF"),
  };
};

const roles = [
  {
    slug: "chief-of-staff",
    ...listing(2),
    story: {
      label: "Show us one thing you had an AI agent do",
      hint: "What did you ask for, what did it get wrong, and what did you change? A few sentences is plenty. Please leave out anything confidential.",
    },
    checks: [
      {
        id: "onsite",
        label: "I'm comfortable commuting to and working on-site at your San Francisco office.",
        attio: "on_site_in_sf",
      },
      {
        id: "authorized",
        label: "I'm legally authorized to work in the United States.",
        attio: "us_work_authorization",
      },
    ],
    listEnv: "ATTIO_LIST_CHIEF_OF_STAFF",
    open: true,
  },
];

// Dual-mode; see the note in config/firm.js. No browser loads this one.
if (typeof module !== "undefined") module.exports = { roles };
