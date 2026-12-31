(function () {
  var OPTIONS = ["Google Search", "Instagram", "TikTok", "Facebook", "X (Twitter)", "WhatsApp", "Friend / Word of mouth", "Job board / Website", "Other"];
  function makeField() {
    var wrap = document.createElement("div");
    wrap.className = "how-heard-field";
    wrap.style.cssText = "margin:12px 0;text-align:left";
    var label = document.createElement("label");
    label.textContent = "How did you hear about PlugWork? *";
    label.style.cssText = "display:block;font-weight:600;margin-bottom:6px";
    var select = document.createElement("select");
    select.name = "how_heard";
    select.required = true;
    select.setAttribute("aria-label", "How did you hear about PlugWork?");
    select.style.cssText = "width:100%;padding:12px;border:1px solid #ccc;border-radius:8px;background:#fff;color:#111";
    var first = document.createElement("option");
    first.value = "";
    first.textContent = "Select one";
    select.appendChild(first);
    OPTIONS.forEach(function (o) {
      var opt = document.createElement("option");
      opt.value = o;
      opt.textContent = o;
      select.appendChild(opt);
    });
    wrap.appendChild(label);
    wrap.appendChild(select);
    return wrap;
  }
  function inject() {
    document.querySelectorAll("button").forEach(function (b) {
      var t = (b.textContent || "").trim();
      if (/^(Join now|Book workers now|Create Worker Account|Create Business Account|Complete profile|Finish signup)/.test(t) && !b.dataset.howHeard) {
        b.dataset.howHeard = "1";
        if (b.parentNode) b.parentNode.insertBefore(makeField(), b);
      }
    });
  }
  function getValue() {
    var selects = Array.prototype.slice.call(document.querySelectorAll('select[name="how_heard"]'));
    var visible = selects.filter(function (s) { return s.offsetParent !== null && s.value; });
    if (visible.length) return visible[0].value;
    var filled = selects.filter(function (s) { return s.value; });
    return filled.length ? filled[0].value : "";
  }
  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    init = init || {};
    var url = typeof input === "string" ? input : (input && input.url) || "";
    var isSignup = url.indexOf("/api/signup") !== -1;
    var isAccount = url.indexOf("/api/account") !== -1 || url.indexOf("/api/google-signup") !== -1;
    if ((isSignup || isAccount) && init.body && typeof init.body === "string") {
      try {
        var body = JSON.parse(init.body);
        var mode = String(body.mode || body.action || "").toLowerCase();
        var isLogin = mode.indexOf("login") !== -1 || mode.indexOf("signin") !== -1;
        if (!isLogin) {
          var value = body.how_heard || getValue();
          if (!value) {
            inject();
            var s = document.querySelector('select[name="how_heard"]');
            if (s) { s.scrollIntoView({ behavior: "smooth", block: "center" }); s.focus(); }
            alert("Please tell us how you heard about PlugWork.");
            return Promise.resolve(new Response(JSON.stringify({ error: "Please tell us how you heard about PlugWork." }), { status: 400, headers: { "Content-Type": "application/json" } }));
          }
          body.how_heard = value;
          init = Object.assign({}, init, { body: JSON.stringify(body) });
          var result = origFetch.call(this, input, init);
          if (isAccount) {
            result.then(function (res) {
              if (res && res.ok) {
                origFetch.call(window, "/api/how-heard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ how_heard: value, name: body.name || "", phone: body.phone || "", email: body.email || "", role: body.role || "", source: url }) }).catch(function () {});
              }
            }).catch(function () {});
          }
          return result;
        }
      } catch (e) {}
    }
    return origFetch.call(this, input, init);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", inject); else inject();
  new MutationObserver(inject).observe(document.documentElement, { childList: true, subtree: true });
})();
