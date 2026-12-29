// apply.js — Roles that can be applied for on the web form at /apply.
//
// Pure data, read by scripts/build-apply.js (which renders the pages) and by
// netlify/functions/apply.mjs (which only accepts roles listed here). Adding a
// role means adding one entry; the page, its URL and the form all follow.
//
//   slug     the URL: /apply/<slug>/
//   title    shown on the page and written to Attio's "Applying for" field
//   meta     one line under the title
//   posting  lines in the same format as config/jobs.js: "" separates
//            paragraphs, "  • " is a bullet, and an ALL CAPS line is a heading
//   story    the one question every applicant answers
//   listEnv  name of the environment variable holding the ID of the Attio list
//            that applications for this role are added to
//   open     false takes the page down and refuses new applications

const roles = [
  {
    slug: "chief-of-staff",
    title: "Chief of Staff",
    meta: "San Francisco · Full time",
    posting: [
      "PLACEHOLDER TEXT. The real posting goes here once it is approved.",
      "",
      "WHAT YOU'LL DO",
      "",
      "Two or three short paragraphs about the job sit here, set just like this one, so you can judge the length and the look before the real words arrive.",
      "",
      "  • A bullet about the first part of the job",
      "  • A bullet about the second part",
      "  • A bullet about the third part",
      "",
      "YOU MIGHT LOVE THIS IF",
      "",
      "  • A line about the person who would enjoy it",
      "  • Another line about them",
    ],
    story: {
      label: "Show us one thing you had an AI agent do",
      hint: "What did you ask for, what did it get wrong, and what did you change? A few sentences is plenty. Please leave out anything confidential.",
    },
    listEnv: "ATTIO_LIST_CHIEF_OF_STAFF",
    // Opens once the posting is approved and the Attio settings are in place.
    open: false,
  },
];

// Dual-mode; see the note in config/firm.js. Inert in a browser.
if (typeof module !== "undefined") module.exports = { roles };
