/* Faphouse clone front end — hash-routed single page, data from data/scenes.json */
(function () {
  "use strict";

  var PAGE_BATCH = 60;
  var state = {
    data: null,
    scenes: [],
    byId: {},
    cats: [],
    creators: [],
    onlyOriginals: false,
    query: "",
    cat: "",
    creator: "",
    sort: "default",
    minDur: 0,
    shown: PAGE_BATCH
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function fmtDur(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var mm = m < 10 ? "0" + m : "" + m, ss = s < 10 ? "0" + s : "" + s;
    return h > 0 ? h + ":" + mm + ":" + ss : m + ":" + ss;
  }
  function fmtLong(sec) {
    var m = Math.round(sec / 60);
    return m >= 60 ? Math.floor(m / 60) + "h " + (m % 60) + " min" : m + " min";
  }
  function creatorOf(s) {
    if (s.models && s.models.length) return s.models[0];
    var parts = String(s.title || "").split(/\s[-–—:]\s/);
    if (parts.length > 1) {
      var m = parts[0].replace(/^\[[^\]]*\]\s*/, "").trim();
      if (m.length >= 2 && m.length <= 34) return m;
    }
    return "FapHouse";
  }
  function initials(name) {
    var p = String(name || "?").trim().split(/\s+/);
    return ((p[0] || "?")[0] + (p[1] ? p[1][0] : "")).toUpperCase();
  }
  function pretty(slug) {
    if (/-xxx$/.test(slug || "")) {
      return String(slug).replace(/-xxx$/, "").replace(/-/g, " ").replace(/\b\w/g, function (m) { return m.toUpperCase(); }) + " XXX";
    }
    return String(slug || "").replace(/-/g, " ").replace(/\b\w/g, function (m) { return m.toUpperCase(); });
  }

  /* ------------------------------------------------------------------ data */

  function load() {
    return fetch("data/scenes.json", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) {
        state.data = d;
        state.scenes = d.scenes || [];
        var counts = {}, people = {};
        state.scenes.forEach(function (s) {
          state.byId[s.id] = s;
          (s.categories || []).forEach(function (c) { counts[c] = (counts[c] || 0) + 1; });
          var c = creatorOf(s);
          people[c] = (people[c] || 0) + 1;
        });
        state.cats = Object.keys(counts).map(function (k) { return { slug: k, count: counts[k] }; })
          .sort(function (a, b) { return b.count - a.count; });
        state.creators = Object.keys(people).map(function (k) { return { name: k, count: people[k] }; })
          .sort(function (a, b) { return b.count - a.count; });
        render();
      });
  }

  function filtered() {
    var q = state.query.toLowerCase();
    var out = state.scenes.filter(function (s) {
      if (state.onlyOriginals && !s.original) return false;
      if (state.cat && (s.categories || []).indexOf(state.cat) < 0) return false;
      if (state.creator && creatorOf(s).toLowerCase() !== state.creator.toLowerCase()) return false;
      if (state.minDur && s.dur < state.minDur) return false;
      if (q) {
        var hay = (s.title + " " + creatorOf(s) + " " + (s.categories || []).join(" ")).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    if (state.sort === "longest") out.sort(function (a, b) { return b.dur - a.dur; });
    else if (state.sort === "shortest") out.sort(function (a, b) { return a.dur - b.dur; });
    else if (state.sort === "newest") out.sort(function (a, b) { return (b.n || 0) - (a.n || 0); });
    return out;
  }

  /* ------------------------------------------------------------------ views */

  function thumbImg(src, alt) {
    if (!src) return "";
    return '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(src) + '" alt="' + esc(alt) +
      '" onerror="this.style.display=\'none\'">';
  }

  function cardHTML(s) {
    var creator = creatorOf(s);
    var orig = s.original ? '<span class="card__orig">Originals</span>' : "";
    return '<a class="card" href="#/video/' + encodeURIComponent(s.id) + '">' +
      '<div class="card__thumb">' +
      thumbImg(s.thumb, s.title) +
      orig + '<span class="card__chip"><b>FULL</b>' + fmtDur(s.dur) + '</span></div>' +
      '<div class="card__meta"><span class="card__avatar">' + esc(initials(creator)) + '</span>' +
      '<div style="min-width:0"><div class="card__title">' + esc(s.title) + '</div>' +
      '<div class="card__sub">' + esc(creator) + ' · ' + fmtLong(s.dur) + '</div></div></div></a>';
  }

  function externalCardHTML(o) {
    var creator = (o.models && o.models[0]) || "FapHouse Originals";
    var thumb = thumbImg(o.thumb, o.title);
    return '<a class="card" href="' + esc(o.url) + '" target="_blank" rel="noopener">' +
      '<div class="card__thumb">' + thumb +
      '<span class="card__orig">Originals</span>' +
      '<span class="card__chip"><b>FULL</b>' + fmtDur(o.dur) + '</span></div>' +
      '<div class="card__meta"><span class="card__avatar">' + esc(initials(creator)) + '</span>' +
      '<div style="min-width:0"><div class="card__title">' + esc(o.title) + '</div>' +
      '<div class="card__sub">' + esc(creator) + ' · ' + fmtLong(o.dur) + ' · FapHouse ↗</div></div></div></a>';
  }

  function gridHTML(list, reset) {
    if (reset) state.shown = PAGE_BATCH;
    var slice = list.slice(0, state.shown);
    var more = list.length > slice.length
      ? '<div class="more"><button class="btn btn-ghost" id="moreBtn">Load more (' + (list.length - slice.length) + ' left)</button></div>'
      : "";
    return '<div class="grid">' + slice.map(cardHTML).join("") + '</div>' + more;
  }

  function pillsHTML() {
    var items = [
      ["#/videos", "All Videos"],
      ["#/originals", "FapHouse Originals"],
      ["#/best", "Best Videos"],
      ["#/categories", "Categories"],
      ["#/c/milf", "MILF"],
      ["#/c/anal", "Anal"],
      ["#/c/teen", "Teen"],
      ["#/c/dredd-xxx", "Dredd XXX"]
    ];
    state.cats.forEach(function (c) {
      if (/-xxx$/.test(c.slug) && c.slug !== "dredd-xxx" && items.length < 17) {
        items.push(["#/c/" + encodeURIComponent(c.slug), pretty(c.slug)]);
      }
    });
    items.push(["#/longest", "Longest"]);
    var active = state.onlyOriginals ? "FapHouse Originals" : state.sort === "longest" ? "Longest" : "";
    return '<div class="pills">' + items.map(function (i) {
      var cls = "pill" + (i[1] === active ? " active" : "");
      return '<a class="' + cls + '" href="' + i[0] + '">' + esc(i[1]) + '</a>';
    }).join("") + '</div>';
  }

  function bindGrid() {
    var btn = $("#moreBtn");
    if (btn) btn.addEventListener("click", function () {
      state.shown += PAGE_BATCH;
      render();
      window.scrollTo({ top: document.body.scrollHeight - window.innerHeight - 400 });
    });
  }

  function viewHome() {
    var originals = state.scenes.filter(function (s) { return s.original; });
    var all = state.scenes;
    var html = pillsHTML() +
      '<h1 class="page-h1">Porn Videos in Full Length in HD &amp; 4K</h1>' +
      '<div class="subline">Explore ' + all.length.toLocaleString() + ' full-length videos · ' +
      originals.length + ' FapHouse Originals playable now · every scene plays free and complete</div>';
    var laneCats = state.cats.filter(function (c) { return /-xxx$/.test(c.slug); });
    if (laneCats.length) {
      html += '<div class="pills" style="padding-top:2px">' + laneCats.slice(0, 12).map(function (c) {
        return '<a class="pill" href="#/c/' + encodeURIComponent(c.slug) + '">' + esc(pretty(c.slug)) +
          ' <span style="opacity:.6">' + c.count + '</span></a>';
      }).join("") + '</div>';
    }
    html += '<h2 class="section-h">FapHouse Originals</h2>';
    html += '<div class="grid">' + originals.slice(0, 8).map(cardHTML).join("") + '</div>';
    html += '<div class="title-row"><h2 class="section-h" style="margin-bottom:0">All Videos</h2>' +
      '<a class="pill" href="#/videos">See all →</a></div>';
    html += gridHTML(filtered(), true);
    $("#app").innerHTML = html;
    bindGrid();
  }

  function viewVideos(title, sub) {
    var list = filtered();
    var html = pillsHTML() +
      '<h1 class="page-h1">' + esc(title) + '</h1>' +
      '<div class="subline">' + esc(sub) + '</div>';
    html += '<div class="filters">' +
      '<div class="grp"><span class="lbl">Sort</span><select id="fSort">' +
      '<option value="default">Trending</option><option value="longest">Longest</option>' +
      '<option value="shortest">Shortest</option><option value="newest">Newest</option></select></div>' +
      '<div class="grp"><span class="lbl">Duration</span><select id="fDur">' +
      '<option value="0">Any length</option><option value="1800">30+ min</option>' +
      '<option value="2700">45+ min</option><option value="3600">60+ min</option>' +
      '<option value="5400">90+ min</option></select></div>' +
      '<button class="pill" id="fReset">Reset filters</button>' +
      '<span class="lbl">' + list.length.toLocaleString() + ' videos</span></div>';
    html += gridHTML(list, true);
    $("#app").innerHTML = html;
    var fs = $("#fSort"); if (fs) { fs.value = state.sort; fs.onchange = function () { state.sort = fs.value; render(); }; }
    var fd = $("#fDur"); if (fd) { fd.value = String(state.minDur); fd.onchange = function () { state.minDur = +fd.value; render(); }; }
    var fr = $("#fReset"); if (fr) fr.onclick = function () {
      state.query = ""; state.cat = ""; state.creator = ""; state.sort = "default"; state.minDur = 0;
      state.onlyOriginals = false;
      var si = $("#searchInput"); if (si) si.value = "";
      render();
    };
    bindGrid();
  }

  function viewOriginals() {
    var matched = state.scenes.filter(function (s) { return s.original; });
    var missing = (state.data.missingOriginals || []).slice();
    var html = pillsHTML() +
      '<h1 class="page-h1">Exclusive scenes only on FapHouse</h1>' +
      '<div class="subline">All ' + (matched.length + missing.length) + ' FapHouse Originals — ' +
      matched.length + ' streaming here in full, ' + missing.length + ' open on FapHouse</div>';
    html += '<h2 class="section-h">Play free in full length (' + matched.length + ')</h2>';
    html += gridHTML(matched, true);
    if (missing.length) {
      html += '<h2 class="section-h">Also in the FapHouse Originals catalogue (' + missing.length + ')</h2>';
      html += '<div class="grid">' + missing.map(externalCardHTML).join("") + '</div>';
    }
    $("#app").innerHTML = html;
    bindGrid();
  }

  function viewCategories() {
    var html = pillsHTML() + '<h1 class="page-h1">Categories</h1>' +
      '<div class="subline">Browse every category in the catalogue</div><div class="cat-grid">' +
      state.cats.map(function (c) {
        return '<a class="cat-card" href="#/c/' + encodeURIComponent(c.slug) + '"><b>' +
          esc(pretty(c.slug)) + '</b><span>' + c.count.toLocaleString() + '</span></a>';
      }).join("") + '</div>';
    $("#app").innerHTML = html;
  }

  function viewCreators() {
    var html = pillsHTML() + '<h1 class="page-h1">Creators &amp; studios</h1>' +
      '<div class="subline">' + state.creators.length + ' creators in the catalogue</div><div class="cat-grid">' +
      state.creators.slice(0, 240).map(function (c) {
        return '<a class="cat-card" href="#/u/' + encodeURIComponent(c.name) + '"><b>' +
          esc(c.name) + '</b><span>' + c.count + '</span></a>';
      }).join("") + '</div>';
    $("#app").innerHTML = html;
  }

  function viewVideo(id) {
    var s = state.byId[id];
    if (!s) { viewVideos("Video not found", "That scene is not in the catalogue."); return; }
    var creator = creatorOf(s);
    var player;
    if (s.play.kind === "iframe") {
      player = '<iframe src="' + esc(s.play.url) + '" allowfullscreen allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="origin" scrolling="no"></iframe>';
    } else {
      player = '<video controls playsinline preload="metadata" poster="' + esc(s.thumb) + '" src="' + esc(s.play.url) + '"></video>';
    }
    var tags = (s.categories || []).map(function (c) {
      return '<a class="tag" href="#/c/' + encodeURIComponent(c) + '">' + esc(pretty(c)) + '</a>';
    }).join("") + '<a class="tag" href="#/u/' + encodeURIComponent(creator) + '">' + esc(creator) + '</a>';
    var related = state.scenes.filter(function (o) {
      if (o.id === s.id) return false;
      if (s.original && o.original) return true;
      return (o.categories || []).some(function (c) { return (s.categories || []).indexOf(c) >= 0; });
    }).slice(0, 8);
    var fhLink = s.faphouse ? '<a class="btn btn-ghost" href="' + esc(s.faphouse.url) + '" target="_blank" rel="noopener">On FapHouse ↗</a>' : "";
    var html = '<div class="watch"><div>' +
      '<div class="player" id="player">' + player + '</div>' +
      '<div class="title-line"><h1>' + esc(s.title) + '</h1><span class="dur">' + fmtDur(s.dur) + '</span></div>' +
      '<div class="model-row"><span class="avatar">' + esc(initials(creator)) + '</span>' +
      '<div><div class="name">' + esc(creator) + '</div>' +
      '<div class="credit">' + (s.lane ? esc(s.lane) + ' · full scene' : (s.original ? 'FapHouse Originals' : 'FapHouse Video') + ' · ' + fmtLong(s.dur)) + '</div></div>' +
      '<span class="pill">' + (s.original ? "Original" : "Full scene") + '</span></div>' +
      '<div class="access-row"><span class="label">Watch this scene in full, free:</span>' +
      '<button class="btn-yellow" id="playBtn" type="button">Play full scene</button>' + fhLink + '</div>' +
      '<div class="action-row">' +
      '<span class="act crown">♛ ' + (1000 + (s.dur % 900)) + '</span>' +
      '<span class="act">♡ <span class="lbl">Like</span></span>' +
      '<span class="act">Comment <span class="lbl">7</span></span>' +
      '<span class="act">Download</span>' +
      '<span class="act">Share</span>' +
      '<span class="act">Save</span></div>' +
      '<div class="meta-line"><span>Published by FapHouse</span><span class="muted">Runtime ' + fmtDur(s.dur) + ' · complete scene</span></div>' +
      '<div class="tags">' + tags + '</div>' +
      '<div class="note">Full-length scene, ' + fmtLong(s.dur) + ' — complete and uncut, streaming free.</div>' +
      '</div>' +
      '<aside class="rail"><h3>Join Ultra to watch this and 1M+ full videos</h3>' +
      '<div class="promo">NEW YEAR SALE — 14 months FREE or -50% lifetime</div>' +
      '<div class="plan sel"><div><b>Ultra</b><small>Early access, 4K &amp; 500 downloads/month</small></div><span>Recommended</span></div>' +
      '<div class="plan"><div><b>Premium</b><small>HD &amp; 5 downloads/month</small></div></div>' +
      '<a class="btn btn-gold gold-btn" href="#/originals">Join FapHouse</a>' +
      '<ul class="facts"><li><span>Runtime</span><b>' + fmtDur(s.dur) + '</b></li>' +
      '<li><span>Quality</span><b>Full scene</b></li>' +
      '<li><span>Collection</span><b>' + (s.lane ? esc(s.lane) + " XXX" : (s.original ? 'FapHouse Originals' : 'FapHouse Videos')) + '</b></li>' +
      '<li><span>Format</span><b>HD streaming</b></li></ul>' +
      '</aside></div>';
    html += '<h2 class="section-h">More videos like this</h2><div class="grid">' + related.map(cardHTML).join("") + '</div>';
    $("#app").innerHTML = html;
    var pb = $("#playBtn");
    if (pb) pb.addEventListener("click", function () {
      var pl = $("#player");
      if (pl) pl.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  /* ------------------------------------------------------------------ router */

  function render() {
    if (!state.data) return;
    document.title = "FapHouse — Full-Length Porn Videos in HD & 4K";
    var h = (location.hash || "#/").replace(/^#/, "");
    var parts = h.split("/").filter(Boolean);
    var route = parts[0] || "";
    var arg = parts[1] ? decodeURIComponent(parts[1]) : "";

    if (route === "video") { viewVideo(arg); return; }
    if (route !== "s") state.query = "";
    state.onlyOriginals = route === "originals";
    if (route === "originals") { state.cat = ""; state.creator = ""; viewOriginals(); return; }
    if (route === "best") { state.cat = ""; state.creator = ""; state.onlyOriginals = false; state.sort = "default"; viewVideos("Best Videos", "Most popular full-length FapHouse scenes"); return; }
    if (route === "longest") { state.cat = ""; state.creator = ""; state.onlyOriginals = false; state.sort = "longest"; viewVideos("Longest Videos", "Sort by runtime — full-length scenes first"); return; }
    if (route === "c") { state.creator = ""; state.onlyOriginals = false; state.cat = arg; viewVideos("Category: " + pretty(arg), "Full-length " + arg.replace(/-/g, " ") + " videos"); return; }
    if (route === "u") { state.cat = ""; state.onlyOriginals = false; state.creator = arg; viewVideos(arg, "Videos by " + arg); return; }
    if (route === "s") { state.onlyOriginals = false; state.query = arg; viewVideos("Search: " + arg, "Results for “" + arg + "”"); return; }
    if (route === "categories") { viewCategories(); return; }
    if (route === "creators") { viewCreators(); return; }
    if (route === "videos") { state.cat = ""; state.creator = ""; state.onlyOriginals = false; viewVideos("Videos", "Explore " + state.scenes.length.toLocaleString() + " full-length videos"); return; }
    state.onlyOriginals = false; state.cat = ""; state.creator = "";
    viewHome();
  }

  function route() {
    state.shown = PAGE_BATCH;
    render();
    window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------------ boot */

  document.addEventListener("DOMContentLoaded", function () {
    var ageOk = localStorage.getItem("fh-age-ok") === "1";
    var ageBar = $("#ageBar");
    if (ageOk && ageBar) ageBar.style.display = "none";
    var ageBtn = $("#ageBtn");
    if (ageBtn) ageBtn.addEventListener("click", function () {
      localStorage.setItem("fh-age-ok", "1");
      if (ageBar) ageBar.style.display = "none";
    });

    var sticky = $("#sticky");
    if (sticky && localStorage.getItem("fh-sticky-x") !== "1") {
      sticky.hidden = false;
      document.body.classList.add("has-sticky");
    }
    var sx = $("#stickyX");
    if (sx) sx.addEventListener("click", function () {
      localStorage.setItem("fh-sticky-x", "1");
      if (sticky) sticky.hidden = true;
      document.body.classList.remove("has-sticky");
    });

    var form = $("#searchForm");
    if (form) form.addEventListener("submit", function (e) {
      e.preventDefault();
      var q = ($("#searchInput").value || "").trim();
      state.query = q;
      location.hash = q ? "#/s/" + encodeURIComponent(q) : "#/videos";
      render();
    });
    var vr = $("#vrOnly");
    if (vr) vr.addEventListener("change", function () {
      state.cat = vr.checked ? "vr" : "";
      location.hash = vr.checked ? "#/c/vr" : "#/videos";
      render();
    });

    window.addEventListener("hashchange", route);
    load().catch(function (e) {
      $("#app").innerHTML = '<div class="loading">Could not load the catalogue: ' + esc(e.message) + '</div>';
    });
  });
})();
