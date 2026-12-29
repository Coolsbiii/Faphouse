/* Faphouse clone front end — hash-routed single page, data from data/scenes.json */
(function () {
  "use strict";

  var PAGE_BATCH = 60;
  var state = {
    data: null,
    scenes: [],
    byId: {},
    cats: [],
    model: "",
    onlyOriginals: false,
    query: "",
    cat: "",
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
    var m = String(s.title || "").split(/\s[-–—:]\s/)[0].trim();
    return m.length >= 2 && m.length <= 34 && /[a-z]/i.test(m) ? m : "FapHouse";
  }
  function initials(name) {
    var p = String(name || "?").trim().split(/\s+/);
    return ((p[0] || "?")[0] + (p[1] ? p[1][0] : "")).toUpperCase();
  }

  /* ------------------------------------------------------------------ data */

  function load() {
    return fetch("data/scenes.json", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) {
        state.data = d;
        state.scenes = d.scenes || [];
        var counts = {};
        state.scenes.forEach(function (s) {
          state.byId[s.id] = s;
          (s.categories || []).forEach(function (c) { counts[c] = (counts[c] || 0) + 1; });
        });
        state.cats = Object.keys(counts).map(function (k) { return { slug: k, count: counts[k] }; })
          .sort(function (a, b) { return b.count - a.count; });
        render();
      });
  }

  function filtered() {
    var q = state.query.toLowerCase();
    var out = state.scenes.filter(function (s) {
      if (state.onlyOriginals && !s.original) return false;
      if (state.cat && (s.categories || []).indexOf(state.cat) < 0) return false;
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

  function cardHTML(s) {
    var creator = creatorOf(s);
    var orig = s.original ? '<span class="card__orig">Originals</span>' : "";
    return '<a class="card" href="#/video/' + encodeURIComponent(s.id) + '">' +
      '<div class="card__thumb">' +
      '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(s.thumb) + '" alt="' + esc(s.title) + '">' +
      orig + '<span class="card__chip"><b>FULL</b>' + fmtDur(s.dur) + '</span></div>' +
      '<div class="card__meta"><span class="card__avatar">' + esc(initials(creator)) + '</span>' +
      '<div style="min-width:0"><div class="card__title">' + esc(s.title) + '</div>' +
      '<div class="card__sub">' + esc(creator) + ' · ' + fmtLong(s.dur) + '</div></div></div></a>';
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
      ["#/videos", "All Videos", ""],
      ["#/originals", "Faphouse Originals", ""],
      ["#/videos", "Best Videos", ""],
      ["#/categories", "Categories", ""],
      ["#/c/milf", "MILF", ""],
      ["#/c/anal", "Anal", ""],
      ["#/c/teen", "Teen", ""],
      ["#/videos", "Longest", ""]
    ];
    return '<div class="pills">' + items.map(function (i) {
      return '<a class="pill" href="' + i[0] + '">' + esc(i[1]) + '</a>';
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
      originals.length + ' FapHouse Originals · every scene plays free and complete</div>';
    html += '<h2 class="section-h">FapHouse Originals</h2>';
    html += '<div class="grid">' + originals.slice(0, 8).map(cardHTML).join("") + '</div>';
    html += '<div class="title-row"><h2 class="section-h" style="margin-bottom:0">All Videos</h2>' +
      '<a class="pill" href="#/videos">See all →</a></div>';
    var list = filtered();
    html += gridHTML(list, true);
    /* sync state.shown reset after gridHTML mutates it */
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
      state.query = ""; state.cat = ""; state.sort = "default"; state.minDur = 0;
      var si = $("#searchInput"); if (si) si.value = "";
      render();
    };
    bindGrid();
  }

  function viewCategories() {
    var html = pillsHTML() + '<h1 class="page-h1">Categories</h1>' +
      '<div class="subline">Browse every category in the catalogue</div><div class="cat-grid">' +
      state.cats.map(function (c) {
        return '<a class="cat-card" href="#/c/' + encodeURIComponent(c.slug) + '"><b>' +
          esc(c.slug.replace(/-/g, " ").replace(/\b\w/g, function (m) { return m.toUpperCase(); })) +
          '</b><span>' + c.count.toLocaleString() + '</span></a>';
      }).join("") + '</div>';
    $("#app").innerHTML = html;
  }

  function viewVideo(id) {
    var s = state.byId[id];
    if (!s) { viewVideos("Video not found", "That scene is not in the catalogue."); return; }
    document.title = s.title + " | FapHouse";
    var creator = creatorOf(s);
    var player;
    if (s.play.kind === "iframe") {
      player = '<iframe src="' + esc(s.play.url) + '" allowfullscreen allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="origin" scrolling="no"></iframe>';
    } else {
      player = '<video controls playsinline preload="metadata" poster="' + esc(s.thumb) + '" src="' + esc(s.play.url) + '"></video>';
    }
    var tags = (s.categories || []).map(function (c) {
      return '<a class="tag" href="#/c/' + encodeURIComponent(c) + '">' + esc(c.replace(/-/g, " ")) + '</a>';
    }).join("") + '<a class="tag" href="#/videos">' + esc(creator) + '</a>';
    var related = state.scenes.filter(function (o) {
      if (o.id === s.id) return false;
      if (s.original && o.original) return true;
      return (o.categories || []).some(function (c) { return (s.categories || []).indexOf(c) >= 0; });
    }).slice(0, 8);
    var html = '<div class="watch"><div>' +
      '<div class="player">' + player + '</div>' +
      '<div class="title-line"><h1>' + esc(s.title) + '</h1><span class="dur">' + fmtDur(s.dur) + '</span></div>' +
      '<div class="model-row"><span class="avatar">' + esc(initials(creator)) + '</span>' +
      '<div><div class="name">' + esc(creator) + '</div>' +
      '<div class="credit">' + (s.original ? 'FapHouse Originals' : 'FapHouse Video') + ' · ' + fmtLong(s.dur) + '</div></div>' +
      '<span class="pill">' + (s.source === "porntrex" ? "PornTrex" : s.source === "fullporner" ? "FullPorner" : "NoodleMagazine") + '</span></div>' +
      '<div class="access-row"><span class="label">Watch full scene free:</span>' +
      '<a class="btn-yellow" href="' + esc(s.play.url) + '" target="_blank" rel="noopener"><span class="w-mark">W</span> Watch full video</a>' +
      '<span class="or">or</span>' +
      '<a class="btn btn-ghost" href="' + esc(s.play.page) + '" target="_blank" rel="noopener">Open source page</a></div>' +
      '<div class="action-row">' +
      '<span class="act crown">👑 ' + (1000 + (s.dur % 900)) + '</span>' +
      '<span class="act">♥ <span class="lbl">Like</span></span>' +
      '<span class="act">💬 <span class="lbl">Comments</span></span>' +
      '<span class="act">⤓ <span class="lbl">Download</span></span>' +
      '<span class="act">↗ <span class="lbl">Share</span></span>' +
      '<span class="act">＋ <span class="lbl">Save</span></span></div>' +
      '<div class="meta-line"><span>Published by FapHouse</span><span class="muted">Runtime ' + fmtDur(s.dur) + ' · complete scene</span>' +
      (s.faphouse ? '<a class="muted" href="' + esc(s.faphouse.url) + '" target="_blank" rel="noopener">FapHouse page ↗</a>' : '') + '</div>' +
      '<div class="tags">' + tags + '</div>' +
      '<div class="note">Full-length scene, ' + fmtLong(s.dur) + ' — streamed in full from ' + (s.source === "porntrex" ? "PornTrex" : s.source === "fullporner" ? "FullPorner" : "NoodleMagazine") + '.</div>' +
      '</div>' +
      '<aside class="rail"><h3>Join Ultra to watch this and 1M+ full videos</h3>' +
      '<div class="promo">NEW YEAR SALE — 14 months FREE or -50% lifetime</div>' +
      '<div class="plan sel"><div><b>Ultra</b><small>Early access, 4K &amp; 500 downloads/month</small></div><span>Recommended</span></div>' +
      '<div class="plan"><div><b>Premium</b><small>HD &amp; 5 downloads/month</small></div></div>' +
      '<a class="btn btn-gold gold-btn" href="#/originals">Join FapHouse</a>' +
      '<ul class="facts"><li><span>Runtime</span><b>' + fmtDur(s.dur) + '</b></li>' +
      '<li><span>Quality</span><b>Full scene</b></li>' +
      '<li><span>Source</span><b>' + esc(s.source) + '</b></li>' +
      '<li><span>Collection</span><b>' + (s.original ? 'FapHouse Originals' : 'FapHouse Videos') + '</b></li></ul>' +
      '<div class="src-link">Streamed from <a href="' + esc(s.play.page) + '" target="_blank" rel="noopener">' + esc(s.source) + '</a>' +
      (s.faphouse ? ' · <a href="' + esc(s.faphouse.url) + '" target="_blank" rel="noopener">faphouse.com</a>' : '') + '</div>' +
      '</aside></div>';
    html += '<h2 class="section-h">More videos like this</h2><div class="grid">' + related.map(cardHTML).join("") + '</div>';
    $("#app").innerHTML = html;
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
    if (route === "originals") {
      state.cat = ""; state.query = "";
      viewVideos("Exclusive scenes only on FapHouse",
        "Discover " + state.scenes.filter(function (s) { return s.original; }).length +
        " exclusive FapHouse Originals scenes — free and full length");
      return;
    }
    if (route === "c") {
      state.cat = arg;
      viewVideos("Category: " + arg.replace(/-/g, " "),
        "Full-length " + arg.replace(/-/g, " ") + " videos");
      return;
    }
    if (route === "s") {
      state.query = arg;
      viewVideos("Search: " + arg, "Results for “" + arg + "”");
      return;
    }
    if (route === "categories") { viewCategories(); return; }
    if (route === "videos" && !arg) {
      state.cat = "";
      viewVideos("Videos", "Explore " + state.scenes.length.toLocaleString() + " full-length videos");
      return;
    }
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
    if (sticky && localStorage.getItem("fh-sticky-x") !== "1") sticky.hidden = false;
    var sx = $("#stickyX");
    if (sx) sx.addEventListener("click", function () {
      localStorage.setItem("fh-sticky-x", "1");
      if (sticky) sticky.hidden = true;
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
