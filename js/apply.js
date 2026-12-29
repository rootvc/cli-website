// apply.js — Makes the application form friendlier: checks answers before
// sending, shows upload progress, and keeps everything typed if a send fails.
// The form still works without this script; the browser posts it itself.
(() => {
  const form = document.querySelector("form.apply");
  if (!form) return;

  const MAX_BYTES = 4 * 1024 * 1024;
  const status = form.querySelector(".status");
  const bar = form.querySelector(".bar");
  const button = form.querySelector("button");
  const field = (name) => form.elements[name];
  let sending = false;

  // One ID per application, so a second press or a retry after a dropped
  // connection never files it twice.
  const newId = () =>
    crypto.randomUUID
      ? crypto.randomUUID()
      : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
          (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)
        );
  field("submissionId").value = newId();

  // Kept for this tab, so it survives reading the description and coming back.
  let v = new URLSearchParams(window.location.search).get("v");
  try {
    if (v) sessionStorage.setItem("v", v);
    else v = sessionStorage.getItem("v");
  } catch {
    // Storage is blocked. The address alone still works.
  }
  field("v").value = v || "";
  const needsProfile = Boolean(v);
  if (needsProfile) {
    field("linkedin").required = true;
    form.querySelector('label[for="linkedin"] .optional')?.remove();
  }

  // Our own messages replace the browser's pop-ups, which vanish and are read
  // out inconsistently. Set here so the browser still checks without scripts.
  form.noValidate = true;

  const say = (text, bad = false) => {
    status.textContent = text;
    status.classList.toggle("bad", bad);
  };

  function setError(name, message) {
    const input = field(name);
    const slot = document.getElementById(`${name}-error`);
    if (!input || !slot) return;
    slot.textContent = message || "";
    slot.hidden = !message;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  function showErrors(errors) {
    const names = ["name", "email", "resume", "linkedin", "story", "screenshot", "storyLink"];
    names.forEach((name) => setError(name, errors[name]));
    const first = names.find((name) => errors[name]);
    if (first) {
      const count = names.filter((name) => errors[name]).length;
      say(count === 1 ? "One thing to fix above." : `${count} things to fix above.`, true);
      field(first).focus();
    }
  }

  const file = (name) => field(name).files[0];
  const value = (name) => field(name).value.trim();

  // The server checks all of this again, and more.
  function check() {
    const errors = {};
    if (!value("name")) errors.name = "Please tell us your name.";
    if (!value("email")) errors.email = "Please add your email so we can reply.";
    else if (!/^\S+@\S+\.\S{2,}$/.test(value("email"))) errors.email = "That email doesn't look right. Mind checking it?";
    if (needsProfile && !value("linkedin")) errors.linkedin = "Please add your LinkedIn profile.";
    else if (needsProfile && !/linkedin\.com\/(in|pub)\/[^/\s]/i.test(value("linkedin"))) errors.linkedin = "That doesn't look like a LinkedIn link. Try linkedin.com/in/your-name.";
    if (!file("resume") && !value("linkedin") && !needsProfile) errors.resume = "Please add a resume, or your LinkedIn profile below.";
    if (file("resume") && !/\.(pdf|docx?)$/i.test(file("resume").name)) errors.resume = "We can read a PDF or Word file here. Mind trying one of those?";
    if (file("screenshot") && !/\.(png|jpe?g|webp)$/i.test(file("screenshot").name)) errors.screenshot = "We can read a PNG, JPG or WebP picture here.";
    const resumeSize = file("resume")?.size || 0;
    if (resumeSize + (file("screenshot")?.size || 0) > MAX_BYTES) {
      errors[resumeSize > MAX_BYTES / 2 ? "resume" : "screenshot"] = "Your files are over 4 MB together. A smaller version will go through.";
    }
    if (!value("story") && !file("screenshot") && !value("storyLink")) errors.story = "Please share one example. A few sentences is plenty.";
    return errors;
  }

  // The same bar `upgrade` draws in the terminal.
  function progress(fraction) {
    const width = 30;
    const full = Math.round(fraction * width);
    bar.hidden = false;
    bar.textContent = `[${"█".repeat(full)}${" ".repeat(width - full)}]`;
  }

  function finish(reference) {
    const done = document.createElement("div");
    done.className = "received";
    done.innerHTML =
      '<h2 tabindex="-1">We\'ve got your application.</h2><p>Thanks for applying! We\'ll review your application and get back to you soon.</p><p>Your reference is <b class="user"></b>.</p><p>While you\'re here, <a href="/#tldr">meet our portfolio</a> or <a href="/#whois">the team</a>.</p><p class="prompt" aria-hidden="true"><b class="user">guest</b>:rootpc <b class="path">~</b> <b class="sign">$</b> <span class="cursor"></span></p>';
    done.querySelector("b").textContent = reference;
    document.querySelector(".intro")?.remove();
    form.replaceWith(done);
    done.querySelector("h2").focus();
  }

  function failed(message) {
    sending = false;
    button.disabled = false;
    button.textContent = "Send application";
    bar.hidden = true;
    if (message) say(message, true);
  }

  form.addEventListener("input", (event) => {
    if (event.target.getAttribute("aria-invalid")) setError(event.target.name, "");
    if (["resume", "linkedin"].includes(event.target.name)) setError("resume", "");
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (sending) return;
    say("");
    const errors = check();
    showErrors(errors);
    if (Object.keys(errors).length) return;

    sending = true;
    button.disabled = true;
    button.textContent = "Sending…";
    say("Sending your application.");
    progress(0);

    // XMLHttpRequest because fetch can't report upload progress.
    const request = new XMLHttpRequest();
    const lost = `Your application didn't reach us. Your answers are still here, so please try again, or email ${form.dataset.email}.`;
    request.open("POST", form.action);
    request.setRequestHeader("Accept", "application/json");
    request.timeout = 60000;
    request.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total);
    request.onerror = request.ontimeout = () => failed(lost);
    request.onload = () => {
      let body = {};
      try {
        body = JSON.parse(request.responseText);
      } catch {
        // Not our function's answer, such as a rate limit or an outage.
      }
      if (request.status === 200 && body.ok) return finish(body.reference);
      if (request.status === 429) return failed("That's a lot of tries in a row. Please wait a minute, then send it again.");
      failed(body.errors?.form || (body.errors ? "" : lost));
      if (body.errors && !body.errors.form) showErrors(body.errors);
    };
    request.send(new FormData(form));
  });
})();
