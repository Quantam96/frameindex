/* FrameIndex AI — frontend for the GitHub Pages site.
 *
 * Dedicated page (#/ai) + floating assistant, one shared conversation.
 * The AI option sits in the middle of the platform switcher:
 * PC Gaming | AI | Mobile Gaming.
 *
 * SECURITY: no API key ever belongs in this file. The key lives only in the
 * Cloudflare Worker secret (see DEPLOYMENT.md). This file only knows the
 * Worker's public URL, set in the single config constant below.
 */
(function () {
  "use strict";

  /* ================================================================
   * CONFIG — after deploying the Cloudflare Worker, paste its URL
   * here (example: "https://frameindex-ai.YOUR-NAME.workers.dev").
   * Until then the AI shows an honest "not connected yet" state.
   * ================================================================ */
  var FRAMEINDEX_AI_ENDPOINT = "https://frameindex-ai.arannya-mondol.workers.dev";

  var MAX_INPUT = 4000;
  var STORAGE_KEY = "frameindex-ai-v1";
  var SUGGESTIONS = [
    "Can my PC run this game?",
    "Compare two graphics cards",
    "Find the best GPU for my budget",
    "Which CPU should I upgrade to?",
    "Explain GPU bottlenecks",
    "Find the best graphics settings",
    "Compare mobile processors",
    "Build a gaming PC for my budget"
  ];
  var SPARKLE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/><path d="M19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></svg>';

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  /* Safe markdown: everything is HTML-escaped first; only our own tags are
     inserted afterwards, so model output can never inject markup/scripts. */
  function inline(text) {
    return esc(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^\n*]+)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+|#\/[^\s)]*)\)/g,
        function (m, t, u) {
          return '<a href="' + u.replace(/"/g, "") + '"' +
            (u.charAt(0) === "#" ? "" : ' target="_blank" rel="noopener noreferrer"') + ">" + t + "</a>";
        });
  }
  function markdown(text) {
    var lines = String(text).split("\n"), out = [], i = 0;
    while (i < lines.length) {
      var line = lines[i].trim();
      if (!line) { i++; continue; }
      if (/^\|.*\|$/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
        var header = line.slice(1, -1).split("|").map(function (c) { return c.trim(); });
        i += 2;
        var rows = [];
        while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
          rows.push(lines[i].trim().slice(1, -1).split("|").map(function (c) { return c.trim(); }));
          i++;
        }
        out.push('<div class="fi-ai-tablewrap"><table><thead><tr>' +
          header.map(function (h) { return "<th>" + inline(h) + "</th>"; }).join("") +
          "</tr></thead><tbody>" +
          rows.map(function (r) {
            return "<tr>" + r.map(function (c) { return "<td>" + inline(c) + "</td>"; }).join("") + "</tr>";
          }).join("") + "</tbody></table></div>");
        continue;
      }
      var heading = /^#{1,4}\s+(.*)$/.exec(line);
      if (heading) { out.push("<h3>" + inline(heading[1]) + "</h3>"); i++; continue; }
      if (/^[-*•]\s+/.test(line)) {
        var items = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*•]\s+/, "")); i++;
        }
        out.push("<ul>" + items.map(function (x) { return "<li>" + inline(x) + "</li>"; }).join("") + "</ul>");
        continue;
      }
      if (/^\d+[.)]\s+/.test(line)) {
        var nums = [];
        while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
          nums.push(lines[i].trim().replace(/^\d+[.)]\s+/, "")); i++;
        }
        out.push("<ol>" + nums.map(function (x) { return "<li>" + inline(x) + "</li>"; }).join("") + "</ol>");
        continue;
      }
      var para = [line]; i++;
      while (i < lines.length && lines[i].trim() &&
             !/^#{1,4}\s+/.test(lines[i].trim()) && !/^[-*•]\s+/.test(lines[i].trim()) &&
             !/^\d+[.)]\s+/.test(lines[i].trim()) && !/^\|.*\|$/.test(lines[i].trim())) {
        para.push(lines[i].trim()); i++;
      }
      out.push("<p>" + inline(para.join(" ")) + "</p>");
    }
    return out.join("");
  }

  /* ---------------- Shared conversation state ---------------- */
  var messages = [];
  try {
    var saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]");
    if (Array.isArray(saved)) {
      messages = saved.filter(function (m) {
        /* Drop empty bubbles saved by the old reply-field bug so they
           never render as a lone Copy button again. */
        return m && (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" && m.content.trim();
      }).slice(-50);
    }
  } catch (e) { messages = []; }
  var busy = false;
  var connected = !!FRAMEINDEX_AI_ENDPOINT;
  /* The composer draft lives in state, not in the DOM. renderAll() rebuilds
     both composers on every message, so reading the old textarea at render
     time could resurrect text that was already sent (or lose a real draft
     typed in the other composer). State is the single source of truth:
     typing updates it, sending clears it, renders restore from it. */
  var draft = "";

  function persist() {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-50))); } catch (e) {}
  }
  function selectedIds() {
    /* Read the calculator's current selection from the hash when present;
       the Worker resolves IDs against its own data — specs are never sent. */
    var out = {};
    var hash = window.location.hash || "";
    var qAt = hash.indexOf("?");
    if (qAt >= 0) {
      var q = new URLSearchParams(hash.slice(qAt + 1));
      if (q.get("gpu")) out.gpuId = q.get("gpu");
      if (q.get("cpu")) out.cpuId = q.get("cpu");
      if (q.get("game")) out.gameId = q.get("game");
      if (q.get("phone")) out.phoneId = q.get("phone");
    }
    return out;
  }

  /* Clear every AI composer (page + panel share one conversation) and
     reset the character counters. This must happen BEFORE renderAll():
     renderAll preserves each box's draft across re-renders, so clearing
     after send() only emptied the detached old textarea and the sent
     text reappeared in the new one. */
  function clearInputs() {
    draft = "";
    document.querySelectorAll("[data-fi-ai-input]").forEach(function (input) {
      input.value = "";
    });
    document.querySelectorAll("[data-fi-ai-count]").forEach(function (count) {
      count.textContent = "0";
    });
  }

  function send(text, clearComposer) {
    var question = String(text || "").trim().slice(0, MAX_INPUT);
    if (!question || busy || !connected) return;
    if (clearComposer) clearInputs();
    messages.push({ role: "user", content: question });
    persist(); renderAll();
    busy = true; renderAll();
    if (clearComposer) clearInputs(); /* the render above built fresh textareas */
    var history = messages.slice(0, -1).slice(-12).map(function (m) {
      return { role: m.role, content: m.content.slice(0, MAX_INPUT) };
    });
    var controller = ("AbortController" in window) ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 60000) : null;
    fetch(FRAMEINDEX_AI_ENDPOINT.replace(/\/$/, "") + "/api/ai/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller ? controller.signal : undefined,
      body: JSON.stringify({
        message: question,
        history: history,
        context: selectedIds(),
        requestId: "fi-" + Date.now().toString(36)
      })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        var serverMsg = json.message ||
          (json.error && typeof json.error.message === "string" ? json.error.message : "");
        if (!res.ok) throw new Error(serverMsg || "FrameIndex AI is unavailable right now.");
        return json;
      });
    }).then(function (json) {
      /* The Worker returns the answer in "reply" (older builds used
         "answer"). An empty answer is an error, never an empty bubble. */
      var replyText = String(json.reply || json.answer || "").trim();
      if (!replyText) throw new Error("FrameIndex AI returned an empty answer.");
      messages.push({ role: "assistant", content: replyText, sources: json.sources || [] });
    }).catch(function (err) {
      messages.push({
        role: "assistant", error: true,
        content: "FrameIndex AI could not answer just now. " +
          (err && err.name === "AbortError"
            ? "That took too long and timed out. Please try again — shorter questions answer faster."
            : (err && err.message ? err.message : "Please check your connection.")) +
          " Your question is kept above — tap Retry to try again."
      });
    }).then(function () {
      if (timer) clearTimeout(timer);
      busy = false; persist(); renderAll();
      /* Belt and braces: if the box somehow still holds the sent question
         (browser form restoration, a render race), clear it now. A new
         draft typed while waiting is different text and is kept. */
      if (clearComposer && draft.trim() === question) clearInputs();
    });
  }
  function regenerate() {
    if (busy || !connected) return;
    for (var i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        var question = messages[i].content;
        messages = messages.slice(0, i);
        persist(); send(question);
        return;
      }
    }
  }
  function clearChat() {
    if (busy) return;
    messages = []; persist(); renderAll();
  }

  /* ---------------- Chat view (used by page + panel) ---------------- */
  /* Source links must land on the real database/detail route — never back
     on #/ai. The Worker returns {label, href}; older persisted chats may
     hold {kind, id} or label-only sources, so resolve those too: known
     database labels map to their view, and a hardware/game label is matched
     against the page's own catalogues (GPUS/CPUS/... are top-level consts in
     index.html, readable here). Unresolvable sources render as plain text,
     not as a dead link. */
  var SOURCE_VIEWS = {
    "gpu database": "#/gpus", "cpu database": "#/cpus", "game database": "#/games",
    "hardware comparison": "#/compare", "phone comparison": "#/phone-compare",
    "smartphone database": "#/phones", "mobile processor database": "#/socs",
    "mobile gpu database": "#/mgpus", "mobile game database": "#/mgames",
    "measured benchmarks": "#/benchmarks", "mobile benchmarks": "#/mobile-benchmarks",
    "fps calculator": "#/calculator", "mobile fps calculator": "#/mobile-calc"
  };
  function normLabel(t) {
    return String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }
  function sourceHref(s) {
    if (!s) return null;
    if (typeof s.href === "string" && /^#\//.test(s.href) && s.href !== "#/ai") return s.href;
    var kind = { gpu: "gpu", cpu: "cpu", game: "game", phone: "phone", soc: "soc", mgpu: "mgpu", mgame: "mgame" }[s.kind];
    if (kind && s.id) return "#/" + kind + "/" + encodeURIComponent(s.id);
    var label = String(s.label || s.id || "");
    var bare = label.replace(/^frameindex\s+/i, "").replace(/^.*?database\s*[\u2014-]\s*/i, "");
    var view = SOURCE_VIEWS[normLabel(label)] || SOURCE_VIEWS[normLabel(bare)] ||
      SOURCE_VIEWS[normLabel(s.database || "")];
    if (view) return view;
    var wanted = normLabel(bare);
    var wantedNoMaker = wanted.replace(/^(amd|nvidia|intel)\s+/, "");
    var catalogues = [];
    try {
      catalogues = [
        ["gpu", typeof GPUS !== "undefined" ? GPUS : [], "name"],
        ["cpu", typeof CPUS !== "undefined" ? CPUS : [], "name"],
        ["game", typeof GAMES !== "undefined" ? GAMES : [], "title"],
        ["phone", typeof PHONES !== "undefined" ? PHONES : [], "model"],
        ["soc", typeof SOCS !== "undefined" ? SOCS : [], "name"],
        ["mgpu", typeof MGPUS !== "undefined" ? MGPUS : [], "name"],
        ["mgame", typeof MGAMES !== "undefined" ? MGAMES : [], "title"]
      ];
    } catch (e) { catalogues = []; }
    /* Exact name wins. Otherwise the label may omit a variant suffix the
       catalogue folds into the name ("GeForce RTX 3060" for "GeForce RTX
       3060 12GB", but not "…3060 Ti"): take the first such catalogue entry,
       which is the canonical base model as authored. */
    var best = null;
    for (var c = 0; c < catalogues.length; c++) {
      var list = catalogues[c][1], field = catalogues[c][2];
      for (var i = 0; i < list.length; i++) {
        var name = normLabel(list[i][field]);
        var nameNoMaker = name.replace(/^(amd|nvidia|intel)\s+/, "");
        if (name === wanted || nameNoMaker === wantedNoMaker) {
          return "#/" + catalogues[c][0] + "/" + encodeURIComponent(list[i].id);
        }
        /* Prefix match only when the extra suffix is a memory-size variant
           ("12GB"), never a different model ("Ti", "XT", "Super"). */
        var suffix = name.indexOf(wanted + " ") === 0 ? name.slice(wanted.length + 1)
          : nameNoMaker.indexOf(wantedNoMaker + " ") === 0 ? nameNoMaker.slice(wantedNoMaker.length + 1) : null;
        if (suffix !== null && /^\d+\s*gb$/.test(suffix)) {
          if (!best) {
            best = { href: "#/" + catalogues[c][0] + "/" + encodeURIComponent(list[i].id) };
          }
        }
      }
    }
    return best ? best.href : null;
  }
  function chatHtml(idPrefix) {
    var banner = connected ? "" :
      '<div class="fi-ai-banner" role="status"><strong>AI backend not connected yet.</strong> ' +
      "FrameIndex AI is built and ready — it starts answering as soon as the free backend is deployed " +
      "and its address is added. Until then, the FPS calculators and databases work as always.</div>";
    var body;
    if (!messages.length) {
      body = '<div class="fi-ai-empty"><p>Ask about a GPU, CPU, phone or game by name — answers are grounded in the ' +
        "FrameIndex databases, with measured benchmarks and labelled FPS estimates kept separate.</p>" +
        '<div class="fi-ai-suggest">' + SUGGESTIONS.map(function (s) {
          return '<button type="button" data-fi-ai-suggest="' + esc(s) + '"' + (connected && !busy ? "" : " disabled") + ">" + esc(s) + "</button>";
        }).join("") + "</div></div>";
    } else {
      body = '<div class="fi-ai-msgs">' + messages.map(function (m, idx) {
        if (!m.content || !m.content.trim()) return ""; /* never an empty bubble */
        if (m.role === "user") {
          return '<div class="fi-ai-row user"><div class="fi-ai-bubble">' + esc(m.content) + "</div></div>";
        }
        var sources = (m.sources && m.sources.length)
          ? '<div class="fi-ai-sources"><p>Sources</p>' + m.sources.map(function (s) {
              var href = sourceHref(s);
              var text = esc(s.label || s.id || "");
              return href
                ? '<a href="' + esc(href) + '" title="' + esc(s.database || "") + '">' + text + "</a>"
                : "<span>" + text + "</span>";
            }).join("") + "</div>"
          : "";
        /* Small, subtle actions under the answer — outside the bubble. */
        var actions = m.error
          ? '<div class="fi-ai-actions"><button type="button" data-fi-ai-retry="1">Retry</button></div>'
          : '<div class="fi-ai-actions"><button type="button" data-fi-ai-copy="' + idx + '">Copy</button></div>';
        return '<div class="fi-ai-row assistant' + (m.error ? " error" : "") + '"><div class="fi-ai-bubble">' +
          (m.error ? "<p><strong>Something went wrong</strong></p>" : "") + markdown(m.content) + sources +
          "</div>" + actions + "</div>";
      }).join("") +
      (busy ? '<div class="fi-ai-row assistant"><div class="fi-ai-bubble"><div class="fi-ai-typing" role="status" aria-label="FrameIndex AI is thinking"><span class="fi-ai-dots" aria-hidden="true"><span></span><span></span><span></span></span>Thinking…</div></div></div>' : "") +
      "</div>";
    }
    var hasAssistant = messages.some(function (m) { return m.role === "assistant" && !m.error; });
    var tools = messages.length
      ? '<div class="fi-ai-tools"><button type="button" data-fi-ai-clear="1"' + (busy ? " disabled" : "") + ">New chat</button>" +
        (hasAssistant && connected ? '<button type="button" data-fi-ai-regen="1"' + (busy ? " disabled" : "") + ">Regenerate</button>" : "") +
        '<span class="fi-ai-free">Free · 10 messages/day · estimates stay labelled</span></div>'
      : "";
    return banner +
      '<div class="fi-ai-scroll" data-fi-ai-scroll="1">' + body + "</div>" +
      '<div class="fi-ai-composer">' + tools +
      '<div class="fi-ai-inputrow">' +
      '<label class="sr-only" for="' + idPrefix + '-input" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Ask FrameIndex AI</label>' +
      '<textarea id="' + idPrefix + '-input" data-fi-ai-input="1" rows="2" autocomplete="off" maxlength="' + MAX_INPUT + '" ' +
      'placeholder="' + (connected ? "Ask about hardware, FPS, settings or upgrades…" : "AI backend not connected yet") + '"' +
      (connected ? "" : " disabled") + "></textarea>" +
      '<button type="button" class="fi-ai-send" data-fi-ai-send="1" aria-label="Send message to FrameIndex AI"' +
      (connected && !busy ? "" : " disabled") + ">" +
      '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>' +
      "</button></div>" +
      '<p class="fi-ai-count"><span data-fi-ai-count="1">0</span> / ' + MAX_INPUT.toLocaleString() + " · Enter to send</p>" +
      "</div>";
  }

  /* ---------------- DOM: page, floating panel, switcher ---------------- */
  var page, panel, fabWrap, aiSwitchBtn, pageOpen = false, panelOpen = false;

  function buildDom() {
    page = document.createElement("section");
    page.className = "fi-ai-page";
    page.setAttribute("aria-label", "FrameIndex AI");
    page.innerHTML =
      '<div class="fi-ai-shell"><div class="fi-ai-head">' +
      '<p class="fi-ai-kicker">' + SPARKLE + "Ask Anything. Understand Your Performance.</p>" +
      '<h1>FRAMEINDEX <span class="fi-index">AI</span></h1>' +
      '<p class="fi-ai-sub">Your Personal Gaming Hardware Intelligence</p>' +
      '<p class="fi-ai-desc">Ask questions about gaming hardware, performance, compatibility and PC upgrades.</p>' +
      '</div><div class="fi-ai-chat" data-fi-ai-chat="page"></div></div>';
    document.body.appendChild(page);

    fabWrap = document.createElement("div");
    fabWrap.className = "fi-ai-fab-wrap";
    fabWrap.innerHTML =
      '<section class="fi-ai-panel" aria-label="FrameIndex AI assistant">' +
      '<div class="fi-ai-panel-head"><span class="fi-ai-avatar">' + SPARKLE + "</span>" +
      '<span><span class="t">FrameIndex AI</span><br><span class="s">Hardware intelligence</span></span>' +
      '<button type="button" class="fi-ai-icon-btn" data-fi-ai-min="1" aria-label="Minimize FrameIndex AI">' +
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg></button>' +
      '<button type="button" class="fi-ai-icon-btn" data-fi-ai-close="1" aria-label="Close FrameIndex AI">' +
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
      '</div><div class="fi-ai-chat" data-fi-ai-chat="panel"></div></section>' +
      '<button type="button" class="fi-ai-fab" data-fi-ai-fab="1" aria-expanded="false" aria-label="Open FrameIndex AI assistant">' +
      SPARKLE + '<span class="fi-ai-fab-label">Ask AI</span></button>';
    document.body.appendChild(fabWrap);
    panel = fabWrap.querySelector(".fi-ai-panel");

    /* AI in the middle of the platform switcher: PC Gaming | AI | Mobile Gaming */
    var sw = document.getElementById("platform-switch");
    if (sw) {
      var mobileBtn = sw.querySelector('[data-platform="mobile"]');
      aiSwitchBtn = document.createElement("button");
      aiSwitchBtn.type = "button";
      aiSwitchBtn.className = "fi-ai-switch-btn";
      aiSwitchBtn.setAttribute("aria-pressed", "false");
      aiSwitchBtn.setAttribute("aria-label", "FrameIndex AI");
      aiSwitchBtn.innerHTML = SPARKLE + "AI";
      if (mobileBtn) sw.insertBefore(aiSwitchBtn, mobileBtn);
      else sw.appendChild(aiSwitchBtn);
    }
  }

  function renderAll() {
    document.querySelectorAll("[data-fi-ai-chat]").forEach(function (el) {
      el.innerHTML = chatHtml("fi-ai-" + el.getAttribute("data-fi-ai-chat"));
      var input = el.querySelector("[data-fi-ai-input]");
      if (input && draft) {
        input.value = draft;
        var count = el.querySelector("[data-fi-ai-count]");
        if (count) count.textContent = String(draft.length);
      }
      var scroll = el.querySelector("[data-fi-ai-scroll]");
      if (scroll) scroll.scrollTop = messages.length ? scroll.scrollHeight : 0;
    });
  }

  function syncSwitcher() {
    var sw = document.getElementById("platform-switch");
    if (!sw || !aiSwitchBtn) return;
    if (pageOpen) {
      if (sw.dataset.active !== "ai") sw.dataset.active = "ai";
      sw.querySelectorAll("[data-platform]").forEach(function (b) {
        b.classList.remove("active");
        b.setAttribute("aria-pressed", "false");
      });
      aiSwitchBtn.classList.add("active");
      aiSwitchBtn.setAttribute("aria-pressed", "true");
      var nav = document.getElementById("main-nav");
      if (nav) nav.style.display = "none";
    } else {
      aiSwitchBtn.classList.remove("active");
      aiSwitchBtn.setAttribute("aria-pressed", "false");
      var nav2 = document.getElementById("main-nav");
      if (nav2) nav2.style.display = "";
      /* The main app's renderNav owns pc/mobile state; nudge it via hash
         state it already tracks by restoring data-active from its buttons. */
      var activeBtn = sw.querySelector("[data-platform].active");
      if (activeBtn && sw.dataset.active !== activeBtn.getAttribute("data-platform")) sw.dataset.active = activeBtn.getAttribute("data-platform");
    }
  }

  function positionPage() {
    var header = document.querySelector("header");
    if (header && page) {
      var rect = header.getBoundingClientRect();
      page.style.top = Math.max(0, rect.bottom + 4) + "px";
    }
  }
  function setPage(open) {
    pageOpen = open;
    if (page) page.classList.toggle("open", open);
    if (fabWrap) fabWrap.style.display = open ? "none" : "";
    /* The AI tab is its own full view: body.fi-ai-open hides the PC /
       Mobile page, footer, ambient art, sub-nav and the header's
       "Select a game" label, and locks body scroll so nothing behind
       the AI panel shows through or scrolls. Only the chat log scrolls. */
    document.body.classList.toggle("fi-ai-open", open);
    if (open) {
      panelOpen = false;
      if (panel) panel.classList.remove("open");
      document.title = "FrameIndex AI | FRAMEINDEX";
    }
    /* Sync (which hides the sub-nav and shrinks the header) BEFORE
       measuring the header, or the page top is left too low and the
       page behind shows in the gap. Re-measure next frame too, once
       the hidden main content has collapsed the scroll position. */
    syncSwitcher();
    if (open) {
      positionPage();
      if (window.requestAnimationFrame) window.requestAnimationFrame(positionPage);
    }
    renderAll();
  }
  function route() {
    var isAi = /^#\/ai(\?|$)/.test(window.location.hash || "");
    if (isAi !== pageOpen) setPage(isAi);
    else if (isAi) {
      document.body.classList.add("fi-ai-open");
      syncSwitcher(); positionPage();
    }
    else syncSwitcher();
  }

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (aiSwitchBtn && t.closest && t.closest(".fi-ai-switch-btn")) {
      e.preventDefault(); e.stopPropagation();
      if (window.location.hash !== "#/ai") window.location.hash = "#/ai";
      else setPage(true);
      return;
    }
    var plat = t.closest ? t.closest("[data-platform]") : null;
    if (plat && pageOpen) {
      /* Leaving AI via the switcher: close the page and land on that
         platform's calculator (the main handler would no-op when the
         platform was already active underneath). */
      e.preventDefault(); e.stopPropagation();
      setPage(false);
      window.location.hash = plat.getAttribute("data-platform") === "mobile" ? "#/mobile-calc" : "#/calculator";
      return;
    }
    var suggest = t.closest ? t.closest("[data-fi-ai-suggest]") : null;
    if (suggest) { send(suggest.getAttribute("data-fi-ai-suggest"), true); return; }
    if (t.closest && t.closest("[data-fi-ai-send]")) {
      var box = t.closest("[data-fi-ai-chat]");
      var input = box && box.querySelector("[data-fi-ai-input]");
      if (input) send(input.value, true);
      return;
    }
    if (t.closest && t.closest("[data-fi-ai-clear]")) { clearChat(); return; }
    if (t.closest && t.closest("[data-fi-ai-regen]")) { regenerate(); return; }
    if (t.closest && t.closest("[data-fi-ai-retry]")) { regenerate(); return; }
    var copyBtn = t.closest ? t.closest("[data-fi-ai-copy]") : null;
    if (copyBtn) {
      var m = messages[Number(copyBtn.getAttribute("data-fi-ai-copy"))];
      if (m && navigator.clipboard) {
        navigator.clipboard.writeText(m.content).then(function () {
          copyBtn.textContent = "Copied";
          setTimeout(function () { copyBtn.textContent = "Copy"; }, 1600);
        }).catch(function () {});
      }
      return;
    }
    if (t.closest && t.closest("[data-fi-ai-fab]")) {
      panelOpen = !panelOpen;
      panel.classList.toggle("open", panelOpen);
      var fab = fabWrap.querySelector("[data-fi-ai-fab]");
      fab.setAttribute("aria-expanded", String(panelOpen));
      fab.setAttribute("aria-label", panelOpen ? "Close FrameIndex AI assistant" : "Open FrameIndex AI assistant");
      if (panelOpen) renderAll();
      return;
    }
    if (t.closest && (t.closest("[data-fi-ai-min]") || t.closest("[data-fi-ai-close]"))) {
      panelOpen = false;
      panel.classList.remove("open");
      return;
    }
    var sourceLink = t.closest ? t.closest(".fi-ai-sources a") : null;
    if (sourceLink && panelOpen) {
      panelOpen = false;
      panel.classList.remove("open");
    }
  }, true);

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && panelOpen) {
      panelOpen = false;
      if (panel) panel.classList.remove("open");
      var fab = fabWrap && fabWrap.querySelector("[data-fi-ai-fab]");
      if (fab) { fab.setAttribute("aria-expanded", "false"); fab.focus(); }
      return;
    }
    var input = e.target && e.target.closest ? e.target.closest("[data-fi-ai-input]") : null;
    if (input && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(input.value, true);
    }
  });
  document.addEventListener("input", function (e) {
    var input = e.target && e.target.closest ? e.target.closest("[data-fi-ai-input]") : null;
    if (!input) return;
    draft = input.value;
    var box = input.closest("[data-fi-ai-chat]");
    var count = box && box.querySelector("[data-fi-ai-count]");
    if (count) count.textContent = String(input.value.length);
  });
  window.addEventListener("hashchange", route);
  window.addEventListener("resize", function () { if (pageOpen) positionPage(); });

  function init() {
    buildDom();
    renderAll();
    route();
    /* The main app re-renders its nav on view changes; keep the AI switcher
       state in sync without fighting it. */
    var sw = document.getElementById("platform-switch");
    if (sw && window.MutationObserver) {
      new MutationObserver(function () { if (pageOpen) syncSwitcher(); })
        .observe(sw, { attributes: true, attributeFilter: ["data-active"], subtree: true, attributeOldValue: false });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
