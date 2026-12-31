/* PlugWork live support widget.
   Instant FAQ answers first; if that does not solve it, the visitor can
   escalate to a person (owner) by email ticket, or WhatsApp support when
   SUPPORT_WHATSAPP_NUMBER is configured server-side.
   No documents here: never collect NIN, ID, selfie or bank details in chat. */
(function () {
  if (window.__plugworkSupport) return;
  window.__plugworkSupport = true;

  var SUPPORT_EMAIL = "plugworkhq.ng@gmail.com";
  var whatsapp = null;

  var FAQS = [
    { q: "How do I join as a worker?", k: ["join", "sign up", "signup", "register", "worker", "find work", "looking for work", "get shifts"],
      a: "Sign up free on this website, verify your NIN + selfie privately in the Verify section, then add your payout bank. After approval you can pick shifts in any of the 36 states + FCT.",
      link: ["/#worker", "Join as a worker"] },
    { q: "How do businesses hire?", k: ["hire", "business", "book", "staff", "owambe", "need workers", "employer"],
      a: "Use the Business / Owambe booking form with role, number of people, area, date and hours. Businesses verify first (responsible-person ID + selfie, CAC or address proof, exact workplace and supervisor). We confirm availability and the full cost before any shift is locked.",
      link: ["/#business", "Book workers"] },
    { q: "When and how do I get paid?", k: ["pay", "paid", "salary", "money", "bank", "same day", "payout"],
      a: "Same day after your completed shift, to the bank account you added on this website. Your account name must match your NIN name. Never send bank details on WhatsApp or in this chat." },
    { q: "Is PlugWork free?", k: ["free", "cost", "fee", "charge", "price", "pricing", "how much"],
      a: "Workers join, verify and pick shifts free. Businesses pay the worker pay plus a service fee of 10%, capped at \u20A610,000, confirmed in full before the shift.",
      link: ["/pricing.html", "See pricing"] },
    { q: "Why NIN + selfie? Can I send on WhatsApp?", k: ["nin", "selfie", "document", "id", "verify", "verification", "whatsapp"],
      a: "NIN + selfie confirm you are real and match your payout bank name. Upload only in the Verify section on plugwork.ng \u2014 only PlugWork admin reviews them privately. WhatsApp and this chat are for support questions only: never send NIN, ID, selfie or bank details here.",
      link: ["/#verify", "Verify on the website"] },
    { q: "I don't have NIN yet", k: ["no nin", "without nin", "not yet", "get nin"],
      a: "You can sign up now, but verified shifts and payout unlock after NIN verification on the website." },
    { q: "Which states and jobs?", k: ["state", "lagos", "abuja", "area", "location", "jobs", "categories", "nationwide"],
      a: "All 36 states + FCT (Abuja), for workers and businesses: owambe/events, construction and trades, beauty, hospitality, home and care, security, drivers, cleaners, creators and more. Choose your state when you sign up." },
    { q: "What if a shift is cancelled?", k: ["cancel", "late", "no-show", "no show", "reschedule"],
      a: "Tell support as early as possible. Worker and business cancellation, late and no-show rules, timelines and any compensation are in the Cancellation Policy. We also work on backup cover from the verified bench where available.",
      link: ["/cancellation-policy.html", "Cancellation policy"] },
    { q: "How are workers kept safe?", k: ["safe", "safety", "unsafe", "harassment", "injury", "danger", "emergency"],
      a: "Only approved businesses/hosts receive workers. Shift address and supervisor are confirmed before travel, and workers can check in, confirm safe, and report unsafe work from the website. If you are in immediate danger, call 112 first, then tell us.",
      link: ["/safety-policy.html", "Safety policy"] },
    { q: "Plug & Earn referral", k: ["refer", "referral", "plug and earn", "earn", "invite", "bonus"],
      a: "Sign up, verify your NIN, and complete your first shift to earn \u20A61,000. If someone you referred completes 10 paid, rated shifts within 90 days, you earn \u20A620,000. One reward per person; bank name must match NIN." },
    { q: "Someone asked me to pay to join", k: ["scam", "pay to join", "fraud", "fake", "asked for money"],
      a: "That is not PlugWork. Never pay anyone to join, and never send documents or bank details on WhatsApp, email or this chat. Only use plugwork.ng and report it to us here or by email.",
      link: ["/anti-scam.html", "Anti-scam policy"] },
    { q: "Talk to a person", k: ["agent", "human", "person", "talk", "call", "owner", "real"],
      a: "Of course \u2014 use the form below and a person will reply. Please do not include NIN, ID or bank details.", escalate: true }
  ];

  var css = [
    ":host{all:initial;display:block;font:400 15px/1.45 Inter,system-ui,sans-serif;color:#0b1f3a}",
    "#pw-support-btn,#pw-support-panel,#pw-support-panel *{box-sizing:border-box;margin:0}",
    "#pw-support-btn,#pw-support-panel button,#pw-support-panel input,#pw-support-panel select,#pw-support-panel textarea{width:auto;font-family:Inter,system-ui,sans-serif}",
    "#pw-support-panel form{margin:0;padding:0}",
    "#pw-support-btn{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:96px;z-index:90;display:flex;align-items:center;justify-content:center;width:56px;height:56px;min-width:56px;min-height:56px;max-width:56px;background:linear-gradient(145deg,#0b8a4b,#075c33);color:#fff;border:2px solid #fff;border-radius:50%;padding:0;overflow:hidden;box-shadow:0 12px 30px rgba(11,31,58,.32);cursor:pointer}",
    "#pw-support-btn svg{display:block;width:54px;height:54px;flex:0 0 auto;pointer-events:none}",
    "#pw-support-btn:hover{filter:brightness(1.06)}",
    "#pw-support-btn:focus-visible,#pw-support-panel button:focus-visible,#pw-support-panel a:focus-visible,#pw-support-panel input:focus-visible,#pw-support-panel textarea:focus-visible,#pw-support-panel select:focus-visible{outline:3px solid #0b1f3a;outline-offset:2px}",
    "#pw-support-panel{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:156px;z-index:91;width:min(380px,calc(100vw - 32px));max-width:calc(100vw - 32px);max-height:min(640px,calc(100dvh - 180px));display:flex;flex-direction:column;background:#fff;color:#0b1f3a;border:1px solid #dbe5dd;border-radius:20px;box-shadow:0 24px 60px rgba(11,31,58,.30);font:400 15px/1.45 Inter,system-ui,sans-serif;overflow:hidden;overscroll-behavior:contain}",
    "#pw-support-panel[hidden]{display:none}",
    ".pw-head{flex:0 0 auto;background:#0b1f3a;color:#fff;padding:14px 16px;display:flex;justify-content:space-between;align-items:flex-start;gap:10px}",
    ".pw-head>div{min-width:0}.pw-head b{font-size:17px}.pw-head small{display:block;color:#c7d7e8;margin-top:2px;overflow-wrap:break-word}",
    ".pw-close{width:auto;flex:0 0 auto;background:transparent;border:0;color:#fff;font-size:22px;line-height:1;cursor:pointer;padding:6px;min-width:44px;min-height:44px}",
    ".pw-log{flex:1 1 auto;min-height:0;padding:14px;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:10px;background:#f6faf7}",
    ".pw-msg{max-width:88%;padding:10px 12px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere}",
    ".pw-bot{background:#fff;border:1px solid #dbe5dd;align-self:flex-start;border-bottom-left-radius:4px}",
    ".pw-user{background:#0a7a42;color:#fff;align-self:flex-end;border-bottom-right-radius:4px}",
    ".pw-msg a{color:#0a7a42;font-weight:700;overflow-wrap:anywhere}",
    ".pw-chips{flex:0 0 auto;min-height:0;max-height:112px;overflow-y:auto;display:flex;flex-wrap:wrap;gap:8px;padding:0 14px 10px;background:#f6faf7}",
    ".pw-chips button{width:auto;flex:0 1 auto;max-width:100%;white-space:normal;text-align:left;background:#fff;border:1px solid #0a7a42;color:#0a7a42;border-radius:999px;padding:9px 12px;font:600 13px Inter,system-ui,sans-serif;cursor:pointer;min-height:40px}",
    ".pw-form{flex:0 0 auto;display:flex;gap:8px;padding:12px;border-top:1px solid #dbe5dd;background:#fff}",
    ".pw-form input{width:auto;flex:1 1 auto;border:1px solid #b9c8bd;border-radius:12px;padding:11px;font:inherit;min-width:0}",
    ".pw-send{width:auto;flex:0 0 auto;background:#0a7a42;color:#fff;border:0;border-radius:12px;padding:0 16px;font:700 15px Inter,system-ui,sans-serif;cursor:pointer;min-height:48px}",
    ".pw-esc{flex:0 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 14px;border-top:1px solid #dbe5dd;background:#fff;display:flex;flex-direction:column;gap:8px}",
    ".pw-esc[hidden]{display:none}",
    ".pw-esc input,.pw-esc select,.pw-esc textarea{flex:0 0 auto;border:1px solid #b9c8bd;border-radius:12px;padding:11px;font:inherit;width:100%;max-width:100%}",
    ".pw-esc textarea{min-height:76px;resize:vertical}",
    ".pw-esc button{width:100%;flex:0 0 auto;background:#0b1f3a;color:#fff;border:0;border-radius:12px;padding:13px;font:700 15px Inter,system-ui,sans-serif;cursor:pointer;min-height:48px}",
    ".pw-wa{display:block;text-align:center;background:#128c4a;color:#fff!important;text-decoration:none;border-radius:12px;padding:13px;font-weight:700}",
    ".pw-note{font-size:12.5px;color:#52657c;overflow-wrap:anywhere}",
    ".pw-warn{background:#fef3c7;border-radius:10px;padding:9px 11px;font-size:13px}",
    /* Mobile: full-width sheet pinned inside the viewport (safe areas included),
       never wider than the screen and never clipped top/bottom. The log and
       escalation form scroll internally instead of pushing Send off-screen.
       16px inputs stop iOS Safari auto-zoom, which shifted/clipped the panel. */
    "@media(max-width:760px){#pw-support-btn{bottom:calc(92px + env(safe-area-inset-bottom));right:max(12px,env(safe-area-inset-right));width:56px;height:56px;padding:0}#pw-support-panel{left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));width:auto;max-width:none;top:max(8px,env(safe-area-inset-top));bottom:max(8px,env(safe-area-inset-bottom));max-height:none;border-radius:18px}.pw-chips{flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;max-height:none;padding-bottom:12px;scrollbar-width:none}.pw-chips::-webkit-scrollbar{display:none}.pw-chips button{flex:0 0 auto;white-space:nowrap}.pw-form input,.pw-esc input,.pw-esc select,.pw-esc textarea{font-size:16px}.pw-msg{max-width:92%}.pw-head{padding:10px 12px}.pw-head small{font-size:13px}}",
    "@media(prefers-reduced-motion:reduce){#pw-support-panel{scroll-behavior:auto}}"
  ].join("\n");

  /* Isolate the widget in a Shadow DOM so homepage CSS (e.g. global
     input,select,button{width:100%}) can never distort it, and widget CSS
     can never leak into the page. Falls back to plain DOM + the explicit
     resets above where Shadow DOM is unavailable. */
  var host = document.createElement("div");
  host.id = "plugwork-support-host";
  host.style.cssText = "all:initial;position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483000";
  var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
  var style = document.createElement("style");
  style.textContent = css;
  root.appendChild(style);

  var btn = document.createElement("button");
  btn.id = "pw-support-btn";
  btn.type = "button";
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "pw-support-panel");
  btn.setAttribute("aria-label", "Live support");
  btn.title = "Live support";
  /* Customer-support picture: a friendly headset agent portrait (inline SVG
     illustration, no emoji and no external image request). */
  btn.innerHTML =
    '<svg viewBox="0 0 64 64" role="img" aria-hidden="true" focusable="false">' +
      '<circle cx="32" cy="32" r="31" fill="#e9f7ef"/>' +
      '<path d="M13 64c1.8-9.2 8.7-14 19-14s17.2 4.8 19 14z" fill="#0b1f3a"/>' +
      '<path d="M26 51.5 32 58l6-6.5-2.2-3.2h-7.6z" fill="#ffffff"/>' +
      '<path d="M28.5 43.5h7v6.2c0 2-1.5 3.3-3.5 3.3s-3.5-1.3-3.5-3.3z" fill="#8a5a34"/>' +
      '<ellipse cx="32" cy="31" rx="13.5" ry="15.5" fill="#a06a3b"/>' +
      '<path d="M18.8 29.5c-.7-9.7 4.7-16 13.2-16s13.9 6.3 13.2 16c-1.7-6.2-5.8-9-13.2-9s-11.5 2.8-13.2 9z" fill="#171717"/>' +
      '<circle cx="26.8" cy="31.5" r="1.45" fill="#171717"/>' +
      '<circle cx="37.2" cy="31.5" r="1.45" fill="#171717"/>' +
      '<path d="M27.8 38.2c2.5 2.3 5.9 2.3 8.4 0" fill="none" stroke="#5d341d" stroke-width="1.8" stroke-linecap="round"/>' +
      '<path d="M17.5 31.5c0-10.4 6.2-17.5 14.5-17.5s14.5 7.1 14.5 17.5" fill="none" stroke="#0b1f3a" stroke-width="4" stroke-linecap="round"/>' +
      '<rect x="13.8" y="29" width="7.4" height="13" rx="3.7" fill="#0b1f3a"/>' +
      '<rect x="42.8" y="29" width="7.4" height="13" rx="3.7" fill="#0b1f3a"/>' +
      '<rect x="16.1" y="31.4" width="2.8" height="8.2" rx="1.4" fill="#22c55e"/>' +
      '<rect x="45.1" y="31.4" width="2.8" height="8.2" rx="1.4" fill="#22c55e"/>' +
      '<path d="M46.5 41.5c-.4 4.7-3.7 7.3-9.2 7.8" fill="none" stroke="#0b1f3a" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="35.8" cy="49.4" r="2.7" fill="#0a7a42" stroke="#ffffff" stroke-width="1.2"/>' +
    '</svg>';
  root.appendChild(btn);

  var panel = document.createElement("section");
  panel.id = "pw-support-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "PlugWork live support");
  panel.innerHTML =
    '<div class="pw-head"><div><b>PlugWork support</b><small>Instant answers first. A person if you need one.</small></div>' +
    '<button type="button" class="pw-close" aria-label="Close support">&times;</button></div>' +
    '<div class="pw-log" aria-live="polite"></div>' +
    '<div class="pw-chips" aria-label="Common questions"></div>' +
    '<form class="pw-form"><input type="text" maxlength="300" placeholder="Type your question" aria-label="Type your question" autocomplete="off">' +
    '<button type="submit" class="pw-send">Send</button></form>' +
    '<form class="pw-esc" hidden><b>Talk to a person</b>' +
    '<div class="pw-warn">Do not send NIN, ID, selfie or bank details here. Verification and bank details happen only in the Verify section on this website.</div>' +
    '<input name="name" required maxlength="120" placeholder="Your name" aria-label="Your name" autocomplete="name">' +
    '<input name="contact" required maxlength="160" placeholder="Email or phone for reply" aria-label="Email or phone for reply" autocomplete="email">' +
    '<select name="topic" aria-label="Topic"><option>General question</option><option>Worker / shifts</option><option>Business / booking</option><option>Verification</option><option>Pay</option><option>Safety report</option><option>Report a scam</option></select>' +
    '<textarea name="message" required maxlength="1500" placeholder="How can we help? Include your state/city and shift date if relevant." aria-label="How can we help"></textarea>' +
    '<input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">' +
    '<button type="submit">Send to PlugWork team</button>' +
    '<span class="pw-wa-slot"></span>' +
    '<span class="pw-note">Prefer email? <a href="mailto:' + SUPPORT_EMAIL + '">' + SUPPORT_EMAIL + '</a>. In an emergency call 112 first.</span>' +
    '<span class="pw-esc-msg" role="status" aria-live="polite" style="font-weight:700"></span></form>';
  root.appendChild(panel);
  document.body.appendChild(host);

  var log = panel.querySelector(".pw-log");
  var chips = panel.querySelector(".pw-chips");
  var form = panel.querySelector(".pw-form");
  var input = form.querySelector("input");
  var esc = panel.querySelector(".pw-esc");
  var escMsg = panel.querySelector(".pw-esc-msg");
  var greeted = false;
  var unknowns = 0;
  var lastQuestion = "";

  function addMsg(text, who, link) {
    var d = document.createElement("div");
    d.className = "pw-msg " + (who === "user" ? "pw-user" : "pw-bot");
    d.textContent = text;
    if (link) {
      d.appendChild(document.createElement("br"));
      var a = document.createElement("a");
      a.href = link[0];
      a.textContent = link[1];
      d.appendChild(a);
    }
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  }

  function showEscalation(prefill) {
    esc.hidden = false;
    if (prefill && !esc.elements.message.value) esc.elements.message.value = prefill;
    var slot = panel.querySelector(".pw-wa-slot");
    if (whatsapp && !slot.firstChild) {
      var a = document.createElement("a");
      a.className = "pw-wa";
      a.target = "_blank";
      a.rel = "noopener";
      a.href = "https://wa.me/" + whatsapp + "?text=" + encodeURIComponent("Hi PlugWork support, I need help. (I will not send NIN, ID or bank details here.)");
      a.textContent = "WhatsApp support instead";
      slot.appendChild(a);
    }
    log.scrollTop = log.scrollHeight;
  }

  function answer(faq) {
    addMsg(faq.a, "bot", faq.link);
    if (faq.escalate) showEscalation(lastQuestion);
    else addMsg("Did that solve it? Ask another question, or tap Talk to a person below.", "bot");
  }

  FAQS.slice(0, 6).concat(FAQS[FAQS.length - 1]).forEach(function (faq) {
    var c = document.createElement("button");
    c.type = "button";
    c.textContent = faq.q;
    c.addEventListener("click", function () {
      addMsg(faq.q, "user");
      lastQuestion = faq.q;
      answer(faq);
    });
    chips.appendChild(c);
  });

  function sensitive(text) {
    return /\d[\d\s-]{8,}\d/.test(text);
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = "";
    if (sensitive(text)) {
      addMsg("For your safety, please do not type NIN, bank account or other long ID numbers in chat. Verification and bank details go only in the Verify section on this website.", "bot", ["/#verify", "Go to Verify"]);
      return;
    }
    addMsg(text, "user");
    lastQuestion = text;
    var low = text.toLowerCase();
    var best = null, bestScore = 0;
    FAQS.forEach(function (faq) {
      var score = 0;
      faq.k.forEach(function (k) { if (low.indexOf(k) !== -1) score += k.length; });
      if (score > bestScore) { bestScore = score; best = faq; }
    });
    if (best && bestScore >= 3) { unknowns = 0; answer(best); return; }
    unknowns++;
    if (unknowns >= 1) {
      addMsg("I do not want to guess on that one. Send it to a person below and the PlugWork team will reply to your email or phone.", "bot");
      showEscalation(text);
    }
  });

  esc.addEventListener("submit", function (e) {
    e.preventDefault();
    var data = {
      name: esc.elements.name.value.trim(),
      contact: esc.elements.contact.value.trim(),
      topic: esc.elements.topic.value,
      message: esc.elements.message.value.trim(),
      website: esc.elements.website.value,
      page: location.pathname
    };
    if (sensitive(data.message)) {
      escMsg.textContent = "Please remove any NIN, bank account or long ID number from your message, then send again.";
      return;
    }
    var submitBtn = esc.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = "Sending...";
    fetch("/api/support", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j.ok) throw new Error(j.error || "Could not send. Please email " + SUPPORT_EMAIL + ".");
        escMsg.textContent = "Sent. The PlugWork team will reply to " + data.contact + " as fast as possible.";
        addMsg("Your message is with the PlugWork team. We will reply to " + data.contact + ". Remember: never send documents or bank details on WhatsApp or email.", "bot");
        esc.reset();
      });
    }).catch(function (err) {
      escMsg.textContent = err.message;
    }).finally(function () {
      submitBtn.disabled = false;
      submitBtn.textContent = "Send to PlugWork team";
    });
  });

  /* Keep the mobile sheet inside the *visual* viewport so the on-screen
     keyboard cannot cover the message box / Send button or clip the top. */
  function fitMobile() {
    if (panel.hidden || !window.visualViewport || !window.matchMedia("(max-width:760px)").matches) {
      panel.style.top = ""; panel.style.height = ""; panel.style.bottom = "";
      return;
    }
    var vv = window.visualViewport;
    panel.style.top = (vv.offsetTop + 8) + "px";
    panel.style.height = Math.max(280, vv.height - 16) + "px";
    panel.style.bottom = "auto";
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fitMobile);
    window.visualViewport.addEventListener("scroll", fitMobile);
  }
  window.addEventListener("resize", fitMobile);
  window.addEventListener("orientationchange", fitMobile);

  function toggle(open) {
    panel.hidden = !open;
    fitMobile();
    btn.setAttribute("aria-expanded", String(open));
    if (open && !greeted) {
      greeted = true;
      addMsg("Hi, welcome to PlugWork support. Ask me anything about joining, hiring, pay, verification or safety \u2014 or tap a question below. Please never send NIN, ID or bank details in chat.", "bot");
    }
    if (open) input.focus();
  }

  btn.addEventListener("click", function () { toggle(panel.hidden); });
  panel.querySelector(".pw-close").addEventListener("click", function () { toggle(false); btn.focus(); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !panel.hidden) { toggle(false); btn.focus(); }
  });

  fetch("/api/support").then(function (r) { return r.json(); }).then(function (j) {
    if (j && j.whatsapp) whatsapp = String(j.whatsapp).replace(/\D/g, "") || null;
  }).catch(function () {});
})();
