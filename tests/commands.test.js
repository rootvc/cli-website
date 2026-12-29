import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const commandSource = readFileSync("config/commands.js", "utf8");
const jobsContext = vm.createContext({ module: { exports: {} } });
vm.runInContext(`${readFileSync("config/jobs.js", "utf8")}\nthis.productionJobs = jobs;`, jobsContext);
const productionJobs = jobsContext.productionJobs;
const testJobs = { ...productionJobs, 2: ["Platform Engineer"] };

function loadApply({ inputs = [], jobs = testJobs, response } = {}) {
  const term = {
    locked: false,
    stylePrint: vi.fn(),
    prompt: vi.fn(),
    clearCurrentLine: vi.fn(),
    collectInput: vi.fn(),
  };
  inputs.forEach((input) => term.collectInput.mockResolvedValueOnce(input));
  const fetch = vi.fn().mockResolvedValue(
    response || { ok: true, json: vi.fn().mockResolvedValue({}) }
  );
  const context = vm.createContext({
    term,
    jobs,
    firm: { blurb: "", email: "hello@example.com" },
    team: {},
    help: {},
    portfolio: {},
    colorText: (text) => text,
    fetch,
  });
  vm.runInContext(commandSource, context);
  return { apply: vm.runInContext("commands.apply", context), term, fetch };
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("Timed out waiting for apply to settle");
}

describe("apply", () => {
  it("submits each selected registry title for jobs 1 and 2 without a live request", async () => {
    for (const [id, jobs] of [["1", productionJobs], ["2", testJobs]]) {
      const { apply, fetch } = loadApply({ jobs, inputs: ["Ada", "ada@example.com", "", "", ""] });
      expect(apply([id])).toBe(1);
      await waitFor(() => fetch.mock.calls.length === 1);
      expect(fetch).toHaveBeenCalledWith(
        "/.netlify/functions/submit-application",
        expect.objectContaining({ body: expect.stringContaining(`"position":"${jobs[id][0]}"`) })
      );
    }
  });

  it("preserves missing and unknown job errors without collecting or fetching", () => {
    const missing = loadApply();
    missing.apply([]);
    expect(missing.term.stylePrint).toHaveBeenCalledWith("Please provide a job id. Use %jobs% to list all current jobs.");
    expect(missing.term.collectInput).not.toHaveBeenCalled();
    expect(missing.fetch).not.toHaveBeenCalled();

    const unknown = loadApply();
    unknown.apply(["99"]);
    expect(unknown.term.stylePrint).toHaveBeenCalledWith("Job id 99 not found. Use %jobs% to list all current jobs.");
    expect(unknown.term.collectInput).not.toHaveBeenCalled();
    expect(unknown.fetch).not.toHaveBeenCalled();
  });

  it("rejects prototype-inherited ids without collecting or fetching", () => {
    const unknown = loadApply();
    unknown.apply(["toString"]);
    expect(unknown.term.stylePrint).toHaveBeenCalledWith("Job id toString not found. Use %jobs% to list all current jobs.");
    expect(unknown.term.collectInput).not.toHaveBeenCalled();
    expect(unknown.fetch).not.toHaveBeenCalled();
  });

  it("cancels without fetching and restores the terminal", async () => {
    const { apply, term, fetch } = loadApply({ inputs: [null] });
    expect(apply(["1"])).toBe(1);
    await waitFor(() => term.prompt.mock.calls.length === 1);
    expect(term.stylePrint).toHaveBeenCalledWith("\r\nApplication cancelled.");
    expect(term.prompt).toHaveBeenCalled();
    expect(term.clearCurrentLine).toHaveBeenCalledWith(true);
    expect(term.locked).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("restores the terminal after successful and failed server submissions", async () => {
    for (const [response, output] of [
      [
        { ok: true, json: vi.fn().mockResolvedValue({}) },
        "\r\n✓ Application submitted successfully!",
      ],
      [
        { ok: false, json: vi.fn().mockResolvedValue({ error: "Server failed" }) },
        "\r\n✗ Error submitting application: Server failed",
      ],
    ]) {
      const { apply, term, fetch } = loadApply({ inputs: ["Ada", "ada@example.com", "", "", ""], response });
      expect(apply(["1"])).toBe(1);
      await waitFor(() => fetch.mock.calls.length === 1);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(term.stylePrint).toHaveBeenCalledWith(output);
      expect(term.prompt).toHaveBeenCalled();
      expect(term.clearCurrentLine).toHaveBeenCalledWith(true);
      expect(term.locked).toBe(false);
    }
  });
});

// Loads the full command set with a fake terminal. `cd` is the one command with
// real branching logic — a switch over ~, .., /home, /bin and team member names
// — and it drives term.cwd, which the prompt renders on every keystroke.
function loadCommands({ cwd = "~", user = "guest", team = { avidan: {} }, jobs = productionJobs } = {}) {
  const term = {
    cwd,
    user,
    stylePrint: vi.fn(),
    writeln: vi.fn(),
    printArt: vi.fn(),
    openURL: vi.fn(),
    displayURL: vi.fn(),
    cols: 100,
  };
  const context = vm.createContext({
    term,
    jobs,
    firm: { blurb: "", email: "hello@example.com" },
    team,
    help: {},
    portfolio: {},
    colorText: (text) => text,
    window: {},
  });
  vm.runInContext(commandSource, context);
  const commands = vm.runInContext("commands", context);
  // cd recurses through term.command for the paths that resolve via another cd.
  term.command = (line) => {
    const [name, ...args] = line.split(" ");
    return commands[name](args);
  };
  return { commands, term };
}

describe("the Chief of Staff job, which has a form page", () => {
  const lines = (term) => term.stylePrint.mock.calls.map(([line]) => line);

  it("is listed by `jobs` next to the associate job", () => {
    const { commands, term } = loadCommands();
    commands.jobs([]);
    expect(lines(term)).toEqual(expect.arrayContaining(["[1] Associate", "[2] Chief of Staff"]));
  });

  it.each([[["2"]], [["chief-of-staff"]], [["Chief", "of", "Staff"]]])(
    "fg %j prints the listing and how to apply",
    (args) => {
      const { commands, term } = loadCommands();
      commands.fg(args);
      expect(lines(term)).toEqual([...productionJobs[2], "\r\n%apply% 2 to apply!"]);
      expect(term.openURL).not.toHaveBeenCalled();
    }
  );

  it.each([[["2"]], [["chief-of-staff"]]])("apply %j opens the form in the same tab", (args) => {
    const { commands, term } = loadCommands();
    // Not 1, so the terminal draws its prompt again as usual.
    expect(commands.apply(args)).toBeUndefined();
    expect(term.openURL.mock.calls).toEqual([["/apply/#apply", false]]);
    expect(term.locked).toBeFalsy();
  });

  it("leaves the associate job as it was", () => {
    const { commands, term } = loadCommands();
    commands.fg(["1"]);
    expect(lines(term)).toEqual([...productionJobs[1], "\r\n%apply% 1 to apply!"]);
    commands.fg(["99"]);
    expect(term.stylePrint).toHaveBeenLastCalledWith("job id 99 not found.");
    expect(term.openURL).not.toHaveBeenCalled();
  });
});

describe("cd", () => {
  // Table ported from #51 (@astonm, 2021), which never landed. The cases still
  // describe the intended behaviour; only the harness has changed.
  it.each([
    ["anywhere", "/", "/"],
    ["anywhere", "~", "~"],
    ["anywhere", "~/", "~"],
    ["~", "..", "home"],
    ["~", "../", "home"],
    ["anywhere", "../../", "/"],
    ["anywhere", "../..", "/"],
    ["anywhere", "../../../", "/"],
    ["anywhere", "../../../../", "/"],
    ["/", "home", "home"],
    ["anywhere", "/home", "home"],
    ["/", "bin", "bin"],
    ["anywhere", ".", "anywhere"],
    ["anywhere", "./", "anywhere"],
    ["anywhere", "", "~"],
    ["anywhere", "/bin", "bin"],
  ])("from %s, cd %s -> %s", (cwd, arg, expected) => {
    const { commands, term } = loadCommands({ cwd });
    commands.cd(arg === "" ? [] : [arg]);
    expect(term.cwd).toBe(expected);
  });

  it("refuses a team member's home directory without moving", () => {
    const { commands, term } = loadCommands({ cwd: "home" });
    commands.cd(["avidan"]);
    expect(term.cwd).toBe("home");
    expect(term.stylePrint).toHaveBeenCalledWith(
      "You do not have permission to access this directory"
    );
  });

  it("lets a user into their own home but not someone else's", () => {
    const mine = loadCommands({ cwd: "home", user: "guest" });
    mine.commands.cd(["guest"]);
    expect(mine.term.cwd).toBe("~");

    const theirs = loadCommands({ cwd: "home", user: "guest" });
    theirs.commands.cd(["root"]);
    expect(theirs.term.cwd).toBe("home");
    expect(theirs.term.stylePrint).toHaveBeenCalledWith(
      "You do not have permission to access this directory"
    );
  });

  it("reports unknown directories without moving", () => {
    const { commands, term } = loadCommands({ cwd: "~" });
    commands.cd(["nope"]);
    expect(term.cwd).toBe("~");
    expect(term.stylePrint).toHaveBeenCalledWith("No such directory: nope");
  });
});

describe("eval is gone", () => {
  // The URL fragment runs as a command on load, so `/#eval-<js>` was a
  // reflected XSS on the origin: the command ran its argument through eval.
  it("is not a command, so a crafted deep link gets 'Command not found'", () => {
    const { commands } = loadCommands();
    expect(commands.eval).toBeUndefined();
    expect(Object.keys(commands).some((name) => /eval/i.test(name))).toBe(false);
  });
});

describe("help stays in sync with commands", () => {
  // config/help.js is what `help` prints. Nothing links the two files, so a
  // command can be listed without existing — which is exactly what happened
  // when a bad merge dropped `swag` from commands.js while help.js kept
  // advertising it, leaving `help` pointing at a command that did nothing.
  const helpContext = vm.createContext({ module: { exports: {} } });
  vm.runInContext(
    `${readFileSync("config/help.js", "utf8")}\nthis.helpEntries = help;`,
    helpContext
  );

  it("advertises no command that does not exist", () => {
    const { commands } = loadCommands();
    const advertised = Object.keys(helpContext.helpEntries)
      .map((entry) => entry.match(/^%([a-z_]+)%/))
      .filter(Boolean)
      .map((match) => match[1]);

    expect(advertised.length).toBeGreaterThan(0);
    const missing = advertised.filter(
      (name) => typeof commands[name] !== "function"
    );
    expect(missing).toEqual([]);
  });
});

// `claude` looks like the Claude Code CLI starting up, then declines to be
// one. It never loads anything and hands the prompt straight back.
describe("claude", () => {
  function loadClaudeTerm() {
    const { commands, term } = loadCommands();
    term._initialized = true;
    const printed = () =>
      [...term.stylePrint.mock.calls, ...term.writeln.mock.calls]
        .map((c) => c[0])
        .join("\n")
        .replace(/\x1b\[[0-9;]*m/g, "");
    return { claude: commands.claude, term, printed };
  }

  it("draws the welcome box, delivers the tip, and exits", () => {
    const { claude, term, printed } = loadClaudeTerm();
    expect(claude([])).toBeUndefined(); // terminal.js renders the prompt as usual
    expect(printed()).toContain('Welcome to Claude Code!');
    expect(printed()).toContain("cwd: /home/guest");
    expect(printed()).toContain('※ Tip: We\'re not paying for your Claude tokens!');
    expect(term.locked).toBeFalsy();
  });

  it("keeps the box edges aligned", () => {
    const { claude, printed } = loadClaudeTerm();
    claude([]);
    const box = printed().split("\n").filter((l) => /^[╭│╰]/.test(l));
    expect(box.length).toBeGreaterThan(2);
    const widths = new Set(box.map((l) => l.length));
    expect(widths.size).toBe(1);
  });
});

// `make associate` is an easter egg that leads to the associate listing. It is
// left out of help.js on purpose, so these tests are what notices if it breaks.
describe("make", () => {
  function run(args, jobs) {
    const { commands, term } = loadCommands(jobs ? { jobs } : {});
    const result = commands.make(args);
    return { result, term, printed: term.stylePrint.mock.calls.map((c) => c[0]).join("\n") };
  }

  it.each([
    [["associate"]],
    [["Associate"]],
    [["associates"]],
    [["-j4", "associate"]],
    [["me", "an", "associate"]],
  ])("make %j shows the listing, fails the build, then says how to apply", (args) => {
    const { result, printed } = run(args);
    expect(result).toBeUndefined(); // terminal.js renders the prompt as usual
    expect(printed).toContain("ld: undefined symbol: _you");
    expect(printed).toContain(productionJobs[1].join("\n"));
    expect(printed).toContain("%apply% 1 to apply!");
    // The listing is several screens long, so the punchline has to come last.
    expect(printed.indexOf("HOW TO APPLY")).toBeLessThan(printed.indexOf("_you"));
  });

  it("finds the associate job by title, not by id", () => {
    const { printed } = run(["associate"], { 1: ["Welder"], 7: ["Associate", "", "Hi"] });
    expect(printed).toContain("%apply% 7 to apply!");
    expect(printed).not.toContain("Welder");
  });

  it("is up to date once the job is filled", () => {
    const { printed } = run(["associate"], {});
    expect(printed).toBe("make: 'associate' is up to date.");
  });

  it.each([
    [[], "No targets specified"],
    [["-B"], "No targets specified"],
    [["coffee"], "always up to date"],
    [["partner"], "Nice try"],
    [["clean"], "No rule to make target 'clean'"],
  ])("make %j does not show the listing", (args, expected) => {
    const { printed } = run(args);
    expect(printed).toContain(expected);
    expect(printed).not.toContain("to apply!");
  });

  it("is not advertised in help", () => {
    expect(readFileSync("config/help.js", "utf8")).not.toMatch(/%make%/);
  });
});
