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
    meta: "San Francisco · Full time · In person",
    posting: [
      "We're hiring a Chief of Staff to build two things: a fleet of AI agents that helps run our firm, and a community people love being part of.",
      "",
      "Root Ventures leads the first round for founders building hard technical things. We're a small team of engineers and tinkerers. We build our own espresso gear, and we have bagels mailed in from around the country for our coffee mornings.",
      "",
      "LEAD A FLEET OF AI AGENTS",
      "",
      "You'll design, deploy and oversee agents that do much of the routine work of a venture firm. You'll look at how something gets done today, decide what an agent should take on, build it and nudge it until it's good. Then you'll check the work, own the result and start on the next one. That's how one person can wear this many hats without being buried by them.",
      "",
      "You'll also keep our data accurate, because agents are only as good as what they read.",
      "",
      "BUILD OUR COMMUNITY",
      "",
      "You'll host, not just plan. Founder off-sites, dinners, movie screenings, coffee and bagel mornings and our annual meeting will be yours, so that founders, investors and friends of Root get to know each other. You'll dream up the next one, greet people at the door, introduce two people who should meet and help stack the chairs. Some of this happens in the evening.",
      "",
      "You'll welcome every new founder too, and dream up Root swag they'll want to wear. And we have a newly remodeled office, so you get to put your stamp on it.",
      "",
      "KEEP THE FIRM RUNNING",
      "",
      "With your agents' help, you'll also look after:",
      "",
      "  • Our investors: the LP letter and company reports, their questions, new SPVs and support when we raise our next fund",
      "  • Our outside partners: making sure the firms that do our accounting, audits and taxes have what they need from us, and asking good questions about what comes back",
      "  • Our dates: an eye on a few compliance deadlines, while outside experts do the filings",
      "",
      "WHAT THIS JOB ISN'T",
      "",
      "You won't be an assistant. A teammate handles scheduling, ordering supplies and keeping the office stocked.",
      "",
      "You won't be our CFO either. Outside firms handle tax preparation, audits, financial reporting and the other work that carries real financial liability.",
      "",
      "You can lean on all of them, which leaves you free to build agents and bring people together.",
      "",
      "YOU MIGHT LOVE THIS IF",
      "",
      "  • You've built agents or automations that you really use, and you know where they get things wrong.",
      "  • You love bringing people together, and you notice who's standing alone.",
      "  • You've done one of these jobs well, and you can see the work changing. You'd like to help shape what it becomes.",
      "  • You run into something you've never done and get curious.",
      "  • You can keep ten things moving, and you speak up early when one is slipping.",
      "",
      "We don't have a number of years or a past job title in mind. If you like learning, we'll teach you venture.",
      "",
      "WHAT WE'LL COUNT ON",
      "",
      "You'll see confidential information, and people will plan around your deadlines. We need someone who double-checks, asks before guessing and keeps private things private.",
      "",
      "In short: above no job, and below no job. Some days you're redesigning how we report to investors. Some days you're slicing bagels for a room full of founders.",
      "",
      "HOW TO APPLY",
      "",
      "Skip the cover letter. Send your resume or LinkedIn profile, and show us one thing you had an AI agent do. Tell us what you asked for, what it got wrong and what you changed. A few sentences, a screenshot or a short video all work. Please leave out anything confidential.",
      "",
      "DISCLAIMERS AND STUFF",
      "",
      "Root Ventures is an equal opportunity employer. We welcome applicants of every background, and we'll provide reasonable accommodations during hiring for anyone who asks. Pursuant to the San Francisco Fair Chance Ordinance, we will consider for employment qualified applicants with arrest and conviction records.",
    ],
    story: {
      label: "Show us one thing you had an AI agent do",
      hint: "What did you ask for, what did it get wrong, and what did you change? A few sentences is plenty. Please leave out anything confidential.",
    },
    listEnv: "ATTIO_LIST_CHIEF_OF_STAFF",
    open: true,
  },
];

// Dual-mode; see the note in config/firm.js. Inert in a browser.
if (typeof module !== "undefined") module.exports = { roles };
