(function () {
  "use strict";

  var DEFAULTS = {
    to: "",
    from: "",
    whatsapp: "",
    timeZone: "Europe/Zagreb",
    noteLead: "podsjetila me na tebe jer…",
  };
  var STORE = "pjesma-dana:v2";
  var GAMES = ["scratch", "guess"];
  var REACTIONS = [
    { id: "love", icon: "heart", label: "Obožavam" },
    { id: "fire", icon: "flame", label: "Vatra" },
    { id: "dance", icon: "music", label: "Pleše mi se" },
    { id: "laugh", icon: "smile", label: "Nasmijala me" },
    { id: "cry", icon: "tear", label: "Rasplakala me" },
  ];
  var SVG_NS = "http://www.w3.org/2000/svg";
  var WHEN = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?$/;

  var data = window.DAILY_SONG || {};
  var config = Object.assign({}, DEFAULTS, data.config || {});
  var reducedMotion = false;
  try { reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

  function $(id) { return document.getElementById(id); }
  function pad(n) { return String(n).padStart(2, "0"); }

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text != null) node.textContent = text;
    return node;
  }

  // Na stranici nema emojija ni znakova: sve su SVG ikone iz <defs> u index.html.
  function icon(name) {
    var svg = document.createElementNS(SVG_NS, "svg");
    var use = document.createElementNS(SVG_NS, "use");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "#i-" + name);
    svg.appendChild(use);
    return svg;
  }
  // setContent(el, "tekst", icon("heart"), ...) — zamijeni sadržaj tekstom i ikonama
  function setContent(node) {
    node.textContent = "";
    for (var i = 1; i < arguments.length; i++) {
      var part = arguments[i];
      node.appendChild(typeof part === "string" ? document.createTextNode(part) : part);
    }
  }
  // 1 dan, 2 dana, 21 dan
  function days(n) { return n + (n % 10 === 1 && n % 100 !== 11 ? " dan" : " dana"); }
  function reactionById(id) {
    for (var i = 0; i < REACTIONS.length; i++) if (REACTIONS[i].id === id) return REACTIONS[i];
    return null;
  }

  // ---------- storage ----------

  function loadState() {
    var s = {};
    try { s = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) {}
    return {
      opened: s.opened && typeof s.opened === "object" ? s.opened : {},
      reactions: s.reactions && typeof s.reactions === "object" ? s.reactions : {},
      days: Array.isArray(s.days) ? s.days : [],
      muted: s.muted === true,
      collected: s.collected && typeof s.collected === "object" ? s.collected : {},
      best: Number(s.best) || 0,
      resets: s.resets && typeof s.resets === "object" ? s.resets : {},
      ur: s.ur && typeof s.ur === "object" ? s.ur : {},     // resetiranja iz admina za ovaj uređaj koja su već primijenjena
    };
  }
  function saveState() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode */ }
    scheduleSync();
  }

  // ---------- korisnik po uređaju (bez prijave) ----------
  // Uređaj ima nasumičan ID (localStorage + kolačić). Stanje se sinkronizira na server: admin vidi
  // što je ona napravila, a napredak se vrati i ako preglednik obriše podatke (ostane kolačić).
  var UID_KEY = "pjesma-dana:uid";
  var syncTimer = null;

  // Dnevnik aktivnosti: što je radila na stranici (koraci rituala, dodiri gumba, zvuk, odlazak).
  // Čeka u localStorage dok ga sinkronizacija ne pošalje; vidi se samo u adminu.
  var LOG_KEY = "pjesma-dana:log";
  var logQueue = [], logSending = 0, trackSong = "";
  try { logQueue = JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch (e) {}
  if (!Array.isArray(logQueue)) logQueue = [];
  function saveLog() { try { localStorage.setItem(LOG_KEY, JSON.stringify(logQueue)); } catch (e) {} }
  function track(name, value) {
    logQueue.push([Date.now(), name, String(value == null ? "" : value).slice(0, 60), trackSong]);
    if (logQueue.length > 300) logQueue = logQueue.slice(-300);
    saveLog();
    scheduleSync();
  }
  function envInfo() {
    var standalone = false;
    try { standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; } catch (e) {}
    var tz = "";
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}
    return {
      screen: screen.width + "x" + screen.height + " @" + (window.devicePixelRatio || 1),
      lang: navigator.language || "", tz: tz, app: standalone ? "s početnog zaslona" : "preglednik",
      ref: document.referrer ? document.referrer.replace(/^https?:\/\//, "").split(/[/?#]/)[0] : "",
    };
  }
  function scheduleSync() {
    if (!window.fetch) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 1800);
  }
  function syncNow(opening) {
    clearTimeout(syncTimer);
    var uid = "";
    try { uid = localStorage.getItem(UID_KEY) || ""; } catch (e) {}
    var batch = logSending ? [] : logQueue.slice(0, 100);
    logSending = batch.length;
    fetch("/api/sync", {
      method: "POST", credentials: "same-origin", keepalive: true,
      headers: { "Content-Type": "application/json", "X-Mixtape": "1" },
      body: JSON.stringify({ uid: uid, opened: state.opened, collected: state.collected, reactions: state.reactions, resets: state.resets, ur: state.ur, open: opening === true ? 1 : 0, log: batch, env: envInfo() }),
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (r) {
      if (batch.length) {
        logSending = 0;
        if (r && r.uid) { logQueue = logQueue.slice(batch.length); saveLog(); if (logQueue.length) scheduleSync(); }
      }
      if (!r || !r.uid) return;
      try { localStorage.setItem(UID_KEY, r.uid); } catch (e) {}
      var changed = false;
      Object.keys(r.admin || {}).forEach(function (k) {       // admin je resetirao pjesmu za ovaj uređaj
        if (state.ur[k] === r.admin[k]) return;
        state.ur[k] = r.admin[k];
        delete state.opened[k]; delete state.collected[k]; delete state.reactions[k];
        changed = true;
      });
      ["opened", "collected", "reactions"].forEach(function (f) {   // što server zna, a uređaj ne
        Object.keys(r[f] || {}).forEach(function (k) {
          if (state[f][k] == null) { state[f][k] = r[f][k]; changed = true; }
        });
      });
      if (changed) {
        try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {}
        location.reload();                                      // sljedeća sinkronizacija više ništa ne mijenja
      }
    }).catch(function () { if (batch.length) logSending = 0; /* bez mreže: stanje ostaje na uređaju */ });
  }
  var state = loadState();

  // ---------- time ----------

  // "Zidni sat" u zadanoj zoni kao "YYYY-MM-DDTHH:MM:SS" — uspoređuje se kao tekst.
  function nowWall() {
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: config.timeZone, hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      }).formatToParts(new Date());
      var p = {};
      parts.forEach(function (x) { p[x.type] = x.value; });
      return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":" + p.second;
    } catch (e) {
      var d = new Date();
      return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
        "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
    }
  }

  function normalizeWhen(s) {
    var m = WHEN.exec(typeof s === "string" ? s.trim() : "");
    if (!m) return null;
    var at = m[1] + "T" + (m[2] || "00:00");
    var d = new Date(at + ":00Z");
    if (isNaN(d.getTime()) || d.toISOString().slice(0, 16) !== at) return null;
    return at;
  }

  function formatDate(day, opts) {
    try {
      return new Intl.DateTimeFormat("hr-HR", Object.assign({ timeZone: "UTC" }, opts))
        .format(new Date(day + "T12:00:00Z"));
    } catch (e) {
      var p = day.split("-");
      return Number(p[2]) + ". " + Number(p[1]) + ".";
    }
  }

  function shiftDay(day, delta) {
    var d = new Date(day + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  }

  // ---------- data ----------

  function loadSongs() {
    var seen = {};
    return (Array.isArray(data.songs) ? data.songs : []).map(function (s) {
      var at = s && s.title ? normalizeWhen(s.date) : null;
      if (!at || seen[at]) {
        console.warn("[mixtape] preskačem neispravan ili dupli unos:", s);
        return null;
      }
      seen[at] = true;
      return Object.assign({}, s, { at: at, day: at.slice(0, 10) });
    }).filter(Boolean).sort(function (a, b) { return a.at < b.at ? -1 : 1; });
  }

  // ---------- media ----------

  function spotifyEmbed(url) {
    var m = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|episode)\/([A-Za-z0-9]{10,})/.exec(url || "");
    if (!m) return null;
    return {
      src: "https://open.spotify.com/embed/" + m[1] + "/" + m[2] + "?utm_source=generator",
      height: m[1] === "track" ? 152 : 352,
    };
  }

  function youtubeId(url) {
    var m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})/.exec(url || "");
    return m ? m[1] : null;
  }

  // Jedna ravna boja po pjesmi, iz male palete tiskarskih boja (uvijek ista za istu pjesmu).
  var INKS = ["#ef6a4c", "#f0b429", "#43b6a3", "#6f9fe0", "#f08aa5", "#86c267"];
  var STICKERS = ["heart", "star", "music", "sparkle", "flame"];
  // Svaka kaseta je drugačija, ali uvijek ista za istu pjesmu: boja, uzorak naljepnice,
  // oblik prozorčića, naljepnica i nagib izvode se iz njenog datuma i naslova.
  function designFor(song) {
    var text = song.at + song.title;
    var h = 0;
    for (var i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
    return {
      color: INKS[h % INKS.length],
      pattern: (h >>> 3) % 4,
      window: (h >>> 5) % 2,
      sticker: STICKERS[(h >>> 7) % STICKERS.length],
      tilt: ((h >>> 11) % 7) - 3,
      rare: (h >>> 14) % 6 === 0,      // otprilike svaka šesta kaseta je rijetka: zlatna folija i žig
    };
  }

  // ---------- confetti ----------

  // Konfeti i strugotine žive u fiksnom sloju koji reže sve što izađe iz ekrana, da stranica
  // nikad ne dobije bočno pomicanje (na iPhoneu se inače može pomaknuti udesno).
  function fxLayer() {
    var l = document.getElementById("fx-layer");
    if (!l) {
      l = document.createElement("div");
      l.id = "fx-layer";
      l.setAttribute("aria-hidden", "true");
      document.body.appendChild(l);
    }
    return l;
  }

  function confetti(originEl, count) {
    if (reducedMotion || !originEl) return;
    var r = originEl.getBoundingClientRect();
    var cx = r.left + r.width / 2;
    var cy = r.top + r.height / 2;
    var glyphs = ["heart", "music", "sparkle", "music", "heart"];
    var colors = ["var(--accent)", "var(--ink)", "var(--accent)"];
    for (var i = 0; i < count; i++) {
      var b = el("span", { class: "bit", "aria-hidden": "true" });
      b.appendChild(icon(glyphs[i % glyphs.length]));
      var angle = Math.random() * Math.PI * 2;
      var dist = 80 + Math.random() * 150;
      b.style.left = cx - 11 + "px";
      b.style.top = cy - 11 + "px";
      b.style.color = colors[i % colors.length];
      b.style.setProperty("--dx", Math.cos(angle) * dist + "px");
      b.style.setProperty("--dy", Math.sin(angle) * dist - 60 + "px");
      b.style.setProperty("--rot", (Math.random() - 0.5) * 240 + "deg");
      b.style.animationDelay = Math.random() * 0.15 + "s";
      fxLayer().appendChild(b);
      b.addEventListener("animationend", function () { this.remove(); });
    }
  }

  function buzz(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
  }

  // ---------- render: song ----------

  function renderSong(song, trackNo) {
    var look = designFor(song);
    document.documentElement.style.setProperty("--accent", look.color);
    $("tape").classList.add("w" + look.window);
    $("tape").classList.toggle("rare", look.rare);
    document.querySelector(".tape-label").classList.add("p" + look.pattern);
    setContent($("tape-sticker"), icon(look.sticker));
    document.title = "Mixtape #" + pad(trackNo);

    $("brand").textContent = config.to ? "mixtape za " + config.to : "mixtape za tebe";
    // naljepnica kasete: naslov i izvođač (do otkrivanja ih pokriva folija)
    $("tape-line1").textContent = song.title;
    $("tape-line2").textContent = song.artist || "";
    $("tape-line2").hidden = !song.artist;
    // omot (kutija kasete): naslovnica, hrbat i oznaka s naslovom; bez naslovnice je boja pjesme s ikonom
    var art = $("sleeve-art");
    if (song.cover && /^https:\/\//.test(song.cover)) {
      // YouTubeov hqdefault ima crne trake gore i dolje; mqdefault je čist 16:9
      var coverUrl = song.cover.replace(/\/hqdefault\.jpg$/, "/mqdefault.jpg");
      art.style.setProperty("--cover", 'url("' + coverUrl.replace(/"/g, "%22") + '")');
      art.classList.add("has-cover");
    } else {
      art.classList.remove("has-cover");
    }
    // naslovnica ide i na naljepnicu kasete kao mala slika
    var tcv = $("tape-cover");
    tcv.hidden = !(song.cover && /^https:\/\//.test(song.cover));
    if (!tcv.hidden) {
      tcv.onerror = function () { this.hidden = true; };
      tcv.src = song.cover.replace(/\/hqdefault\.jpg$/, "/mqdefault.jpg");
    }
    setContent($("sleeve-icon"), icon(look.sticker));
    $("sleeve-title").textContent = song.title;
    $("sleeve-artist").textContent = song.artist || "";
    $("sleeve-meta").textContent = "mixtape #" + pad(trackNo) + (config.to ? " · za " + config.to : "");
    $("spine-text").textContent = song.title + (song.artist ? " — " + song.artist : "");
    $("tape-meta").textContent = "#" + pad(trackNo) + " · " + formatDate(song.day, { day: "numeric", month: "numeric" });

    // cijela pjesma: dvije sitne poveznice (ugrađenog playera nema, svira kasetofon)
    var q = encodeURIComponent([song.title, song.artist].filter(Boolean).join(" "));
    var links = $("links");
    links.textContent = "";
    links.appendChild(el("a", { target: "_blank", rel: "noopener", href: song.spotify || "https://open.spotify.com/search/" + q }, "Spotify"));
    links.appendChild(document.createTextNode(" · "));
    links.appendChild(el("a", { target: "_blank", rel: "noopener", href: song.youtube || "https://www.youtube.com/results?search_query=" + q }, "YouTube"));

    if (song.note) {
      $("note-lead").textContent = config.noteLead;
      $("note").textContent = song.note;
      $("sign").textContent = config.from ? "— " + config.from : "";
      $("note-wrap").hidden = false;
    }
  }

  // ---------- render: reactions ----------

  function renderReactions(song) {
    var row = $("react-row");
    var tell = $("tell");

    function apply(id) {
      var r = reactionById(id);
      if (!r) return; // stara ili nepoznata vrijednost
      row.classList.add("chosen");
      Array.prototype.forEach.call(row.children, function (b) {
        b.setAttribute("aria-pressed", String(b.getAttribute("data-id") === id));
      });
      if (song.ps) {
        $("ps").textContent = song.ps;
        $("ps").hidden = false;
      }
      var text = r.label + ": " + song.title + (song.artist ? " — " + song.artist : "");
      var phone = String(config.whatsapp || "").replace(/\D/g, "");
      if (phone) {
        tell.href = "https://wa.me/" + phone + "?text=" + encodeURIComponent(text);
        tell.target = "_blank";
        tell.rel = "noopener";
        tell.hidden = false;
      } else if (navigator.share) {
        tell.onclick = function (e) {
          e.preventDefault();
          navigator.share({ text: text }).catch(function () {});
        };
        tell.hidden = false;
      }
      // odgovor pjesmom: ona njemu šalje svoju (link zalijepi sama u razgovor)
      var reply = $("reply");
      var rtext = "I mene je jedna pjesma podsjetila na tebe: ";
      if (phone) {
        reply.href = "https://wa.me/" + phone + "?text=" + encodeURIComponent(rtext);
        reply.target = "_blank";
        reply.rel = "noopener";
        reply.hidden = false;
      } else if (navigator.share) {
        reply.onclick = function (e) {
          e.preventDefault();
          navigator.share({ text: rtext }).catch(function () {});
        };
        reply.hidden = false;
      }
    }

    REACTIONS.forEach(function (r) {
      var b = el("button", { type: "button", "aria-pressed": "false", "aria-label": r.label, title: r.label, "data-id": r.id });
      b.appendChild(icon(r.icon));
      b.addEventListener("click", function () {
        state.reactions[song.at] = r.id;
        track("react", r.id);
        saveState();
        apply(r.id);
        confetti(b, 8);
        buzz(15);
        refreshBox();
      });
      row.appendChild(b);
    });

    if (state.reactions[song.at]) apply(state.reactions[song.at]);
  }

  // ---------- render: countdown ----------

  function renderNext(nextSong, isLatest) {
    var out = $("next");
    if (!isLatest) return;
    out.hidden = false;
    if (!nextSong) {
      out.textContent = "nova pjesma stiže uskoro";
      return;
    }
    var target = Date.parse(nextSong.at + ":00Z");
    out.textContent = "sljedeća pjesma za ";
    var b = el("b");
    out.appendChild(b);
    var timer = setInterval(tick, 1000);
    function tick() {
      var left = Math.floor((target - Date.parse(nowWall() + "Z")) / 1000);
      if (left <= 0) {
        clearInterval(timer);
        out.textContent = "nova pjesma je stigla — ";
        out.appendChild(el("a", { href: "./" }, "otvori"));
        return;
      }
      var h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
      b.textContent = (h >= 24 ? Math.floor(h / 24) + " d " : "") + pad(h % 24) + ":" + pad(m) + ":" + pad(s);
    }
    tick();
  }

  // ---------- render: kutija, nagrade, niz ----------

  var refreshBox = function () {};   // postavlja main(); poziva se kad se nešto promijeni

  function miniTape(song, n, isCurrent, href) {
    var look = designFor(song);
    var a = el("a", { class: "mini p" + look.pattern + " w" + look.window + (look.rare ? " rare" : ""), href: href });
    a.style.setProperty("--c", look.color);
    a.style.setProperty("--tilt", look.tilt * 0.6 + "deg");
    if (isCurrent) a.setAttribute("aria-current", "true");
    var label = el("span", { class: "mini-label" });
    label.appendChild(el("b", null, song.title));
    label.appendChild(el("span", null, "#" + pad(n) + (song.artist ? " · " + song.artist : "")));
    a.appendChild(label);
    var win = el("span", { class: "mini-win" });
    win.appendChild(el("i"));
    win.appendChild(el("i"));
    a.appendChild(win);
    var st = el("span", { class: "sticker" });
    st.appendChild(icon(look.sticker));
    a.appendChild(st);
    var rx = reactionById(state.reactions[song.at]);
    if (rx) {
      var badge = el("span", { class: "rx", title: rx.label });
      badge.appendChild(icon(rx.icon));
      a.appendChild(badge);
    }
    return a;
  }

  function slot(n, text, iconName, href) {
    var a = el("a", { class: "slot", href: href });
    a.appendChild(icon(iconName));
    a.appendChild(el("b", null, "#" + pad(n)));
    a.appendChild(el("span", null, text));
    return a;
  }

  // Kutija: spremljene kasete kao male kasete, ostalo kao prazna mjesta.
  // Naslov neotvorene pjesme ne smije se vidjeti ni ovdje.
  // Cedulja "dodaj na početni zaslon": samo na mobitelu, samo dok stranica nije dodana, i samo dok je ne zatvori.
  function installTip() {
    var box = $("install");
    var standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone;
    var done = false;
    try { done = localStorage.getItem("pjesma-dana:install") === "1"; } catch (e) {}
    var ua = navigator.userAgent || "";
    var ios = /iPhone|iPad|iPod/.test(ua);
    var android = /Android/.test(ua);
    if (standalone || done || !(ios || android)) { box.hidden = true; return; }
    var t = $("install-text");
    t.textContent = "";
    if (ios) {
      t.appendChild(document.createTextNode("Dodirni "));
      t.appendChild(icon("share"));
      t.appendChild(document.createTextNode(" pa „Dodaj na početni zaslon”."));
    } else {
      t.textContent = "Otvori izbornik preglednika pa „Dodaj na početni zaslon”.";
    }
    box.hidden = false;
    $("install-ok").onclick = function () {
      box.hidden = true;
      try { localStorage.setItem("pjesma-dana:install", "1"); } catch (e) {}
    };
  }

  function renderBox(released, current) {
    var grid = $("box-grid");
    var latest = released[released.length - 1];
    var have = 0;
    grid.textContent = "";
    released.slice().reverse().forEach(function (s) {
      var n = released.indexOf(s) + 1;
      var href = s === latest ? "./" : "?t=" + encodeURIComponent(s.at);
      var opened = Boolean(state.opened[s.at]);
      if (state.collected[s.at]) {
        have++;
        grid.appendChild(miniTape(s, n, s === current, href));
      } else if (s === latest && !opened) {
        grid.appendChild(slot(n, "čeka te danas", "lock", href));
      } else {
        grid.appendChild(slot(n, opened ? "nije spremljena" : "propuštena", "cassette", href));
      }
    });
    $("box-count").textContent = have + "/" + released.length;
    $("box-tip").textContent = have === released.length
      ? "Sve su na broju. Dodirni kasetu da je opet poslušaš."
      : "Prazna mjesta čekaju: otvori pjesmu pa je spremi u kutiju.";
    var missing = released.length - have;
    installTip();
    $("box-badge").textContent = String(have);
    $("box-badge").hidden = !have;
    return missing;
  }

  // ---------- naljepnice: pixel-art nagrade za skupljene kasete ----------
  //
  // Nagrada se otključa kad u kutiji ima dovoljno kaseta (ne po nizu dana: propušten dan
  // ne smije ništa oduzeti). Svaka nagrada je pixel-art lik + poruka koju je on napisao.

  function kasete(n) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return n + " kaseta";
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return n + " kasete";
    return n + " kaseta";
  }

  function rewardList() {
    var cast = config.cast || {};
    var list = (Array.isArray(config.rewards) ? config.rewards : []).map(function (r) {
      return { count: Math.round(Number(r && (r.count || r.days))), text: r && r.text ? String(r.text) : "" };
    }).filter(function (r) { return r.count > 0; }).sort(function (a, b) { return a.count - b.count; });
    var who = window.PIXEL ? PIXEL.order(cast, list.length) : [];
    list.forEach(function (r, i) {
      r.who = who[i] || "heart";
      r.name = window.PIXEL ? PIXEL.label(r.who, cast) : "";
    });
    return list;
  }
  function collectedCount() { return Object.keys(state.collected).length; }
  function sprite(who, scale, locked) {
    return window.PIXEL ? PIXEL.make(who, config.cast || {}, scale, locked) : el("span");
  }

  // popis u Kutiji: otključane u boji s porukom, zaključane kao siluete
  function renderStickers() {
    var rewards = rewardList();
    if (!rewards.length) return;
    var have = collectedCount();
    var list = $("reward-list");
    var open = 0;
    list.textContent = "";
    rewards.forEach(function (r) {
      var unlocked = have >= r.count;
      if (unlocked) open++;
      var row = el("div", { class: "sticker-row " + (unlocked ? "open" : "locked") });
      var pic = el("span", { class: "sticker-pic" });
      pic.appendChild(sprite(r.who, 4, !unlocked));
      row.appendChild(pic);
      var body = el("div");
      body.appendChild(el("b", null, unlocked ? r.name : "? ? ?"));
      body.appendChild(el("p", null, unlocked ? r.text : "još " + kasete(r.count - have) + " u kutiju"));
      row.appendChild(body);
      list.appendChild(row);
    });
    $("reward-count").textContent = open + "/" + rewards.length;
    $("rewards").hidden = false;
  }

  // ispod gumba za spremanje: koliko još do sljedeće naljepnice
  function renderStickerProgress() {
    var rewards = rewardList();
    var box = $("sticker-progress");
    if (!rewards.length) { box.hidden = true; return; }
    var have = collectedCount();
    var next = rewards.filter(function (r) { return r.count > have; })[0];
    box.textContent = "";
    if (next) {
      box.appendChild(sprite(next.who, 3, true));
      box.appendChild(el("span", null, "još " + kasete(next.count - have) + " do nove naljepnice"));
    } else {
      box.appendChild(el("span", null, "sve naljepnice su tvoje"));
    }
    box.hidden = false;
  }

  // upravo otključana naljepnica: pokaži je veliko, s porukom
  function showUnlock(r) {
    var box = $("unlock");
    track("unlock", r.who);
    box.textContent = "";
    box.appendChild(el("p", { class: "unlock-top" }, "nova naljepnica"));
    box.appendChild(sprite(r.who, 8, false));
    box.appendChild(el("b", null, r.name));
    if (r.text) box.appendChild(el("p", null, r.text));
    box.hidden = false;
    fx.win();
    confetti(box, 22);
    buzz([20, 40, 20, 40, 60]);
  }

  // ---------- šapat: tajanstveni znak da ispod ima još ----------
  //
  // Pojavi se s malim zakašnjenjem, samo ako stranica stvarno ide dalje ispod ruba ekrana,
  // i nestane čim ona krene skrolati. Ne kaže što je ispod — samo da nešto jest.

  var peek = (function () {
    var node, timer = 0;
    var armed = false;       // smije se pokazati tek kad istekne čekanje
    var texts = {};          // tekst po pogledu
    var seen = {};           // pogledi u kojima je već skrolala
    var targets = {};        // na što šapat upućuje, po pogledu (id elementa)
    // Šapat ima smisla samo dok se ono na što upućuje JOŠ NE VIDI. Ako je poruka već na ekranu,
    // "netko ti je nešto napisao" je suvišan (i zbunjuje), pa se ne pokazuje.
    function more() {
      var t = targets[currentView] && $(targets[currentView]);
      if (!t || t.hidden || !t.offsetParent) return false;
      return t.getBoundingClientRect().top > window.innerHeight - 110;   // ispod ruba, iza jahača
    }
    function update() {
      if (!node) return;
      if (window.scrollY > 50) seen[currentView] = true;
      var show = armed && Boolean(texts[currentView]) && !seen[currentView] && more() &&
        !document.body.classList.contains("in-game") && !document.body.classList.contains("mini-on");
      if (show) $("peek-text").textContent = texts[currentView];
      node.classList.toggle("on", show);
    }
    return {
      init: function () {
        node = $("peek");
        window.addEventListener("scroll", update, { passive: true });
        window.addEventListener("resize", update);
        node.addEventListener("click", function () {
          window.scrollBy({ top: window.innerHeight * 0.6, behavior: reducedMotion ? "auto" : "smooth" });
        });
      },
      set: function (view, text, targetId) { texts[view] = text; targets[view] = targetId; },
      // pričekaj da se stranica smiri (otkrivanje, promjena pogleda), pa tek onda izviri
      soon: function (ms) {
        armed = false;
        if (node) node.classList.remove("on");
        clearTimeout(timer);
        timer = setTimeout(function () { armed = true; update(); }, ms == null ? 1400 : ms);
      },
    };
  })();

  // ---------- pogledi: Danas / Kutija ----------

  var VIEWS = ["today", "box"];
  var currentView = "today";
  function showView(name, animate) {
    if (VIEWS.indexOf(name) === -1 || name === currentView) return;
    var dir = VIEWS.indexOf(name) > VIEWS.indexOf(currentView) ? "enter-right" : "enter-left";
    currentView = name;
    track("view", name);
    VIEWS.forEach(function (v) {
      var node = $("view-" + v);
      node.hidden = v !== name;
      node.classList.remove("enter-left", "enter-right");
      if (v === name && animate !== false && !reducedMotion) node.classList.add(dir);
    });
    Array.prototype.forEach.call($("tabs").querySelectorAll("button"), function (b) {
      b.setAttribute("aria-current", String(b.getAttribute("data-view") === name));
    });
    window.scrollTo(0, 0);
    peek.soon(900);
  }

  function initViews() {
    var tabs = $("tabs");
    tabs.hidden = false;
    tabs.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (b) { fx.click(); showView(b.getAttribute("data-view")); }
    });
    // povlačenje prstom lijevo/desno mijenja pogled (osim preko kasete, srećke i tipki)
    var sx = 0, sy = 0, ok = false;
    document.addEventListener("touchstart", function (e) {
      var t = e.touches[0];
      sx = t.clientX; sy = t.clientY;
      ok = e.touches.length === 1 && !e.target.closest(".tape, .scratch, .deck, .game, .tabs, iframe");
    }, { passive: true });
    document.addEventListener("touchend", function (e) {
      if (!ok) return;
      var t = e.changedTouches[0];
      var dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) < 70 || Math.abs(dy) > 50) return;
      showView(dx < 0 ? "box" : "today");
    }, { passive: true });
  }

  function touchStreak(today) {
    if (state.days.indexOf(today) === -1) {
      state.days.push(today);
      state.days = state.days.sort().slice(-400);
    }
    var n = 0;
    var d = today;
    while (state.days.indexOf(d) !== -1) { n++; d = shiftDay(d, -1); }
    if (n > state.best) state.best = n;
    saveState();
    if (n >= 2) {
      setContent($("streak"), icon("flame"), days(n) + " zaredom");
      $("streak").hidden = false;
    }
    return n;
  }

  // ---------- fx: zvučni efekti (Web Audio, bez datoteka) ----------
  //
  // Premotavanje: isječak se dekodira i pušta ubrzano UNAZAD/unaprijed, kao kad se
  // vrpca ili ploča povuče rukom. Ako se zvuk ne može dekodirati, ostaje šum motora.

  var fx = (function () {
    var AC = window.AudioContext || window.webkitAudioContext;
    var ctx = null, master = null, noiseBuf = null;
    var raw = null, buf = null, rev = null;       // preuzeti bajtovi -> dekodirano -> obrnuto
    var scrubSrc = null, scrubGain = null, scrubDir = 0;
    var whirr = null, scr = null, scrTimer = 0;
    var keepEl = null, primed = false;
    var loadState = "none";   // none | loading | ready | failed
    var waiters = [], clip = null;
    function settle(st) {
      loadState = st;
      var w = waiters;
      waiters = [];
      w.forEach(function (cb) { cb(st === "ready"); });
    }

    // Mobilni preglednici (iOS Safari prije svih) ušutkaju Web Audio ako: (1) kontekst nije
    // pokrenut unutar dodira koji preglednik priznaje (touchend/click, ne touchstart), ili
    // (2) je mobitel na tihom načinu (prekidač zvona). Pjesma se čuje jer je <audio>, a efekti
    // nisu. Zato: "playback" zvučna sesija gdje postoji, a inače tihi <audio> u petlji.
    function silentUrl() {
      var n = 4000, b = new Uint8Array(44 + n * 2), v = new DataView(b.buffer);
      var w = function (o, t) { for (var i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
      w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt ");
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      w(36, "data"); v.setUint32(40, n * 2, true);
      return URL.createObjectURL(new Blob([b], { type: "audio/wav" }));
    }
    function keepAlive() {
      try { if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback"; } catch (e) {}
      // Uvijek i tihi <audio> u petlji: dok svira običan medij, iOS pušta i Web Audio efekte
      // (grebanje, premotavanje) čak i na tihom načinu. Samo audioSession nije svugdje dovoljan.
      try {
        if (navigator.mediaSession && window.MediaMetadata && !keepEl) {
          navigator.mediaSession.metadata = new MediaMetadata({ title: "Mixtape", artist: "za tebe" });
        }
      } catch (e) {}
      try {
        if (!keepEl) {
          keepEl = new Audio();
          keepEl.loop = true;
          keepEl.setAttribute("playsinline", "");
          keepEl.src = silentUrl();
          keepEl.style.display = "none";
          try { document.body.appendChild(keepEl); } catch (e) {}
        }
        if (keepEl.paused) { var pr = keepEl.play(); if (pr && pr.catch) pr.catch(function () {}); }
      } catch (e) {}
    }
    // tihi "prazan" zvuk unutar dodira otključa kontekst na iOS-u
    function prime() {
      if (!ctx || primed) return;
      try {
        var src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, 22050);
        src.connect(ctx.destination);
        src.start(0);
        primed = true;
      } catch (e) {}
    }

    var songEl = null, primedSong = false, priming = false, primeOk = false;
    function primeSong() {
      var el = songEl;
      if (!primeOk || !el || primedSong || priming || !el.paused) return;
      priming = true;
      var was = el.muted;
      el.muted = true;
      var done = function (ok) {
        el.muted = was;
        if (ok) primedSong = true;
        if (priming) { priming = false; try { el.pause(); el.currentTime = 0; } catch (e) {} }
      };
      var pr;
      try { pr = el.play(); } catch (e) { done(false); return; }
      if (pr && pr.then) pr.then(function () { done(true); }, function () { done(false); });
      else done(true);
    }

    function ready() {
      if (!AC) return false;
      if (!ctx) {
        try {
          ctx = new AC();
          master = ctx.createGain();
          master.gain.value = state.muted ? 0 : 1;
          master.connect(ctx.destination);
          var n = ctx.sampleRate * 2;
          noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
          var d = noiseBuf.getChannelData(0);
          for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        } catch (e) { ctx = null; return false; }
        decode();
      }
      if (ctx.state !== "running") { try { ctx.resume(); } catch (e) {} }
      return true;
    }

    function decode() {
      if (!ctx || !raw || buf) return;
      var bytes = raw;
      raw = null;
      try {
        ctx.decodeAudioData(bytes, function (b) {
          buf = b;
          rev = ctx.createBuffer(b.numberOfChannels, b.length, b.sampleRate);
          for (var c = 0; c < b.numberOfChannels; c++) {
            var data = new Float32Array(b.getChannelData(c));
            data.reverse();
            rev.getChannelData(c).set(data);
          }
          settle("ready");
        }, function () { settle("failed"); });
      } catch (e) { settle("failed"); }
    }

    function noise() {
      var src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      return src;
    }

    function tone(freq, at, dur, type, vol) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(vol || 0.2, at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      o.connect(g); g.connect(master);
      o.start(at); o.stop(at + dur + 0.05);
    }

    function setWhirr(on, loud) {
      if (!ready()) return;
      if (on && !whirr) {
        var src = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
        var lfo = ctx.createOscillator(), lg = ctx.createGain();
        f.type = "bandpass"; f.frequency.value = 1500; f.Q.value = 1.4;
        lfo.frequency.value = 11; lg.gain.value = 260;      // lagano "zavijanje" motora
        lfo.connect(lg); lg.connect(f.frequency);
        g.gain.value = 0;
        src.connect(f); f.connect(g); g.connect(master);
        src.start(); lfo.start();
        whirr = { src: src, lfo: lfo, g: g };
      }
      if (!whirr) return;
      whirr.g.gain.setTargetAtTime(on ? (loud ? 0.32 : 0.12) : 0, ctx.currentTime, 0.04);
      if (!on) {
        var w = whirr;
        whirr = null;
        setTimeout(function () { try { w.src.stop(); w.lfo.stop(); } catch (e) {} }, 350);
      }
    }

    function dropScrub() {
      if (!scrubSrc) return;
      var src = scrubSrc, g = scrubGain;
      scrubSrc = null; scrubGain = null; scrubDir = 0;
      try { g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); } catch (e) {}
      setTimeout(function () { try { src.stop(); } catch (e) {} }, 120);
    }

    return {
      // preuzmi zvuk za premotavanje (mali isječci; cijele pjesme bi pojele memoriju mobitela)
      load: function (url) {
        if (!AC || !window.fetch) return;
        loadState = "loading";
        fetch(url).then(function (r) {
          if (!r.ok) throw new Error("fetch");
          return r.arrayBuffer();
        }).then(function (ab) {
          if (ab.byteLength > 3 * 1024 * 1024) { settle("failed"); return; }
          raw = ab;
          decode();
        }).catch(function () { settle("failed"); });
      },
      // stranica ode u pozadinu: ugasi tihi medij (baterija, bez duha na zaključanom zaslonu)
      sleep: function () { try { if (keepEl && !keepEl.paused) keepEl.pause(); } catch (e) {} },
      // zove se iz svakog dodira (touchstart/touchend/click...): jeftino kad je već sve pokrenuto
      // pjesma je običan <audio>: iOS ga pusti programski (nakon premotavanja) tek ako je taj
      // element već jednom pokrenut u dodiru. Zato ga u prvom pravom dodiru tiho "probudimo".
      watchEl: function (el) { songEl = el; },
      claimEl: function () { priming = false; },
      // tek kad je omot otvoren (prije toga pjesma se nikad ne smije ni pokrenuti, ni tiho)
      allowPrime: function () { primeOk = true; },
      unlock: function () {
        primeSong();
        if (ctx && ctx.state !== "running") primed = false;   // iOS ga zna ponovno ušutkati: probudi opet
        var wasRunning = ctx && ctx.state === "running" && primed && keepEl && !keepEl.paused;
        ready();
        if (wasRunning) return;
        keepAlive();
        prime();
      },
      // javi kad je zvuk spreman za puštanje unazad (ili da neće biti)
      onBuffer: function (cb) {
        ready();
        if (buf) return cb(true);
        if (loadState !== "loading") return cb(false);
        var done = false;
        var once = function (ok) { if (!done) { done = true; cb(ok); } };
        waiters.push(once);
        setTimeout(function () { once(false); }, 7000);
      },
      // pusti nekoliko sekundi pjesme unatrag, normalnom brzinom (igra "pogodi unazad")
      reverseClip: function (seconds, onEnd) {
        if (!ready() || !rev) return false;
        if (clip) { try { clip.onended = null; clip.stop(); } catch (e) {} }
        var src = ctx.createBufferSource(), g = ctx.createGain();
        src.buffer = rev;
        g.gain.value = 0.95;
        src.connect(g); g.connect(master);
        var off = Math.max(0, Math.min(rev.duration - seconds, rev.duration * 0.35));
        src.onended = function () { if (clip === src) clip = null; if (onEnd) onEnd(); };
        src.start(0, off, seconds);
        clip = src;
        return true;
      },
      // je li zvuk stvarno pokrenut (ili ga ionako neće biti)
      running: function () { return !AC || state.muted || Boolean(ctx && ctx.state === "running"); },
      debug: function () {
        var a = navigator.audioSession ? navigator.audioSession.type : "nema";
        return "ctx " + (ctx ? ctx.state : "nema") + " | tihi " + (keepEl ? (keepEl.paused ? "pauza" : "svira") : "nema") +
          " | sesija " + a + " | utisano " + state.muted;
      },
      stopClip: function () {
        if (!clip) return;
        try { clip.onended = null; clip.stop(); } catch (e) {}
        clip = null;
      },
      setMuted: function (m) { if (master) master.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, 0.02); },

      // dir: -1 unazad, +1 unaprijed; rate: koliko puta brže; pos: sekunda u pjesmi
      scrub: function (dir, rate, pos) {
        if (!ready()) return;
        if (!buf) { setWhirr(true, true); return; }
        rate = Math.max(0.05, Math.min(14, rate));
        if (!scrubSrc || dir !== scrubDir) {
          dropScrub();
          scrubSrc = ctx.createBufferSource();
          scrubSrc.buffer = dir > 0 ? buf : rev;
          scrubGain = ctx.createGain();
          scrubGain.gain.value = 0;
          scrubSrc.connect(scrubGain); scrubGain.connect(master);
          var off = Math.max(0, Math.min(buf.duration - 0.02, dir > 0 ? pos : buf.duration - pos));
          scrubSrc.playbackRate.value = rate;
          scrubSrc.start(0, off);
          scrubDir = dir;
        }
        scrubSrc.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.03);
        scrubGain.gain.setTargetAtTime(1, ctx.currentTime, 0.015);
        setWhirr(true, false);
      },
      // prst miruje na kaseti: zvuk stane, kao ploča pod rukom
      hush: function () {
        if (scrubSrc) {
          scrubGain.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
          scrubSrc.playbackRate.setTargetAtTime(0.05, ctx.currentTime, 0.03);
        }
        if (whirr) whirr.g.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
      },
      stopScrub: function () { dropScrub(); setWhirr(false); },
      whirr: function (on) { setWhirr(on, true); },

      // tipka kazetofona
      click: function () {
        if (!ready()) return;
        var src = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime;
        f.type = "highpass"; f.frequency.value = 1800;
        g.gain.setValueAtTime(0.35, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
        src.connect(f); f.connect(g); g.connect(master);
        src.start(t); src.stop(t + 0.07);
        tone(140, t, 0.06, "square", 0.08);
      },

      // grebanje folije: šum čija glasnoća prati brzinu prsta
      scratch: function (speed) {
        if (!ready()) return;
        if (!scr) {
          var src = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
          f.type = "bandpass"; f.frequency.value = 3200; f.Q.value = 0.7;
          g.gain.value = 0;
          src.connect(f); f.connect(g); g.connect(master);
          src.start();
          scr = { src: src, f: f, g: g };
        }
        var v = Math.min(1, speed / 1.6);                    // px/ms -> 0..1
        scr.g.gain.setTargetAtTime(0.5 + v * 1.3, ctx.currentTime, 0.012);
        scr.f.frequency.setTargetAtTime(2400 + v * 3200, ctx.currentTime, 0.02);
        clearTimeout(scrTimer);
        scrTimer = setTimeout(function () { if (scr) scr.g.gain.setTargetAtTime(0, ctx.currentTime, 0.03); }, 60);
      },
      scratchEnd: function () {
        clearTimeout(scrTimer);
        if (!scr) return;
        var x = scr;
        scr = null;
        x.g.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
        setTimeout(function () { try { x.src.stop(); } catch (e) {} }, 250);
      },

      // dobitak: zvon novčića + uzlazni akord
      win: function () {
        if (!ready()) return;
        var t = ctx.currentTime + 0.02;
        tone(1976, t, 0.09, "square", 0.1);
        tone(2637, t + 0.07, 0.5, "square", 0.1);
        [1047, 1319, 1568, 2093].forEach(function (f, i) { tone(f, t + 0.22 + i * 0.085, 0.5, "triangle", 0.18); });
        tone(3136, t + 0.6, 0.9, "sine", 0.1);
      },
      // rijetka kaseta: dulji, svjetliji zvon
      rare: function () {
        if (!ready()) return;
        var t = ctx.currentTime + 0.5;
        [1319, 1568, 1976, 2637, 3136].forEach(function (f, i) { tone(f, t + i * 0.09, 0.7, "triangle", 0.14); });
      },
      // tap po srcu: svaki malo viši
      blip: function (step) {
        if (!ready()) return;
        tone(392 * Math.pow(2, step / 12 * 2), ctx.currentTime, 0.16, "triangle", 0.22);
      },
      // otkrivanje u ostalim igrama
      reveal: function () {
        if (!ready()) return;
        var t = ctx.currentTime + 0.02;
        [784, 1047, 1319].forEach(function (f, i) { tone(f, t + i * 0.08, 0.45, "triangle", 0.18); });
      },
    };
  })();

  // ---------- deck: zvuk + kaseta koja se stvarno premotava ----------
  //
  // Dva načina rada:
  //  - uvod (intro): nakon otkrivanja kaseta je "na kraju" i treba je premotati na početak
  //    (drži tipku ili povuci kasetu ulijevo). Kad dođe do početka, pjesma zasvira.
  //    To je razlog zašto se kaseta vrti: premotaš je da bi je čula.
  //  - sviranje: tipke i povlačenje premotavaju pjesmu u oba smjera.

  var deck = (function () {
    var tape, audio, spoolL, spoolR, playBtn, timeEl, durEl, seekEl, hintEl;
    var hasAudio = false;
    var virtualPlaying = false; // bez zvuka: kolutovi se samo vrte
    var angle = 0;              // kut kolutova u stupnjevima
    var boost = 0;              // dodatna vrtnja (igra "pogodi unazad")
    var seekDir = 0;            // -1 premotavanje unazad, +1 unaprijed
    var resumeAfterSeek = false;
    var dragging = false, dragX = 0, dragT = 0, hushTimer = 0;
    var last = 0;
    var intro = null;           // { rw: 1 -> 0, done }
    var deckSeen = true;        // jesu li tipke kasete na ekranu
    function updateMini() {
      var on = hasAudio && !intro && !$("deck").hidden && !deckSeen;
      document.body.classList.toggle("mini-on", on);
    }
    var SEEK_RATE = 7;          // sekundi pjesme po sekundi držanja tipke
    var INTRO_SECONDS = 2.2;    // koliko traje premotavanje cijele vrpce tipkom

    function fmt(t) {
      t = Math.max(0, Math.floor(t || 0));
      return Math.floor(t / 60) + ":" + pad(t % 60);
    }
    function duration() { return hasAudio && isFinite(audio.duration) ? audio.duration : 0; }
    function tapeLength() { return duration() || 30; }
    function isPlaying() { return hasAudio ? !audio.paused : virtualPlaying; }

    function seekBy(sec) {
      var d = duration();
      if (!d) return;
      try { audio.currentTime = Math.max(0, Math.min(d - 0.05, audio.currentTime + sec)); } catch (e) {}
    }

    function paint() {
      tape.style.setProperty("--a", angle.toFixed(1) + "deg");
      var d = duration();
      var f = intro ? intro.rw : (d ? audio.currentTime / d : 0.5);
      spoolL.style.setProperty("--fill", (1 - f).toFixed(3)); // lijevi kolut se prazni
      spoolR.style.setProperty("--fill", f.toFixed(3));       // desni se puni
      var shown = intro || d ? f : 0;
      seekEl.style.setProperty("--f", shown.toFixed(4));
      $("mini").querySelector(".mini-bar").style.setProperty("--f", shown.toFixed(4));
      seekEl.setAttribute("aria-valuenow", String(Math.round(shown * 100)));
      if (intro) { timeEl.textContent = "kraj"; durEl.textContent = ""; }
      else if (hasAudio) { timeEl.textContent = fmt(audio.currentTime); durEl.textContent = d ? fmt(d) : ""; }
    }

    function syncButton() {
      var on = isPlaying();
      setContent(playBtn, icon(on ? "pause" : "play"));
      playBtn.setAttribute("aria-label", on ? "Pauza" : "Pusti");
      $("play-cap").textContent = on ? "pauza" : "pusti";
      setContent($("mini-play"), icon(on ? "pause" : "play"));
      $("mini-play").setAttribute("aria-label", on ? "Pauza" : "Pusti");
    }

    function play() {
      if (!hasAudio) { virtualPlaying = true; return; }
      fx.claimEl();
      audio.muted = state.muted;
      var pr = audio.play();
      if (pr && pr.catch) pr.catch(function () { syncButton(); }); // preglednik traži dodir: ostaje gumb za puštanje
    }

    // uvod: pomakni vrpcu prema početku (delta < 0) ili natrag
    function introStep(delta) {
      if (!intro) return;
      intro.rw = Math.max(0, Math.min(1, intro.rw + delta));
      if (intro.rw > 0) return;
      var done = intro.done;
      intro = null;
      seekDir = 0;
      dragging = false;
      clearTimeout(hushTimer);
      fx.stopScrub();
      fx.click();
      buzz([10, 30, 20]);
      $("rew").classList.remove("on");
      $("deck").classList.remove("intro");
      $("player-box").classList.remove("pulling");
      tape.classList.remove("rewind-me");
      tape.classList.add("kick");            // kaseta "sjedne" na početak
      setTimeout(function () { tape.classList.remove("kick"); }, 460);
      updateMini();
      setContent(hintEl, icon("drag"), " povuci kasetu ili klizač za premotavanje");
      paint();
      done();
    }

    function loop(t) {
      var dt = last ? Math.min((t - last) / 1000, 0.1) : 0;
      last = t;
      var rate = seekDir ? seekDir * 9 : boost ? 8 * boost : (isPlaying() && !dragging ? 1 : 0);
      if (rate && !reducedMotion) angle += rate * 150 * dt;
      if (seekDir && intro) {
        introStep(seekDir * dt / INTRO_SECONDS);
      } else if (seekDir) {
        seekBy(seekDir * SEEK_RATE * dt);
        var d = duration();
        // došli smo do kraja vrpce: zvuk premotavanja stane
        if (d && (seekDir < 0 ? audio.currentTime <= 0.05 : audio.currentTime >= d - 0.1)) fx.hush();
      }
      if (rate || dragging) paint();
      requestAnimationFrame(loop);
    }

    function holdSeek(btn, dir) {
      var start = function (e) {
        e.preventDefault();
        if (seekDir || (intro && dir > 0)) return;
        seekDir = dir;
        resumeAfterSeek = !intro && hasAudio && !audio.paused;
        if (hasAudio && !intro) audio.pause();
        btn.classList.add("on");
        buzz(8);
        fx.click();
        if (intro) fx.scrub(dir, tapeLength() / INTRO_SECONDS, intro.rw * tapeLength());
        else fx.scrub(dir, SEEK_RATE, hasAudio ? audio.currentTime : 0);
        try { if (e.pointerId != null) btn.setPointerCapture(e.pointerId); } catch (err) {}
      };
      var stop = function () {
        if (seekDir !== dir) return;
        seekDir = 0;
        btn.classList.remove("on");
        fx.stopScrub();
        fx.click();
        if (!intro && resumeAfterSeek) play();
      };
      btn.addEventListener("pointerdown", start);
      btn.addEventListener("pointerup", stop);
      btn.addEventListener("pointercancel", stop);
      btn.addEventListener("lostpointercapture", stop);
      btn.addEventListener("contextmenu", function (e) { e.preventDefault(); });
      btn.addEventListener("keydown", function (e) { if ((e.key === " " || e.key === "Enter") && !e.repeat) start(e); });
      btn.addEventListener("keyup", stop);
    }

    // Klizač: dodir skače na to mjesto, povlačenje premotava uz zvuk (kao povlačenje kasete)
    function initSeek() {
      var dragging = false, wasPlaying = false, lastT = 0;
      var frac = function (e) {
        var r = seekEl.getBoundingClientRect();
        return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      };
      var moveTo = function (f) {
        var d = duration();
        if (!d) return;
        var target = f * d, cur = audio.currentTime, delta = target - cur;
        var now = performance.now(), dt = Math.max(8, now - lastT) / 1000;
        lastT = now;
        angle += delta * 30;
        if (Math.abs(delta) > 0.02) {
          fx.scrub(delta < 0 ? -1 : 1, Math.abs(delta) / dt, cur);
          clearTimeout(hushTimer);
          hushTimer = setTimeout(fx.hush, 90);
        }
        try { audio.currentTime = target; } catch (e) {}
        paint();
      };
      seekEl.addEventListener("pointerdown", function (e) {
        if (intro || !hasAudio || !duration()) return;
        e.preventDefault();
        fx.unlock();
        dragging = true;
        wasPlaying = !audio.paused;
        audio.pause();
        lastT = performance.now();
        try { seekEl.setPointerCapture(e.pointerId); } catch (err) {}
        moveTo(frac(e));
      });
      seekEl.addEventListener("pointermove", function (e) { if (dragging) moveTo(frac(e)); });
      var end = function () {
        if (!dragging) return;
        dragging = false;
        clearTimeout(hushTimer);
        fx.stopScrub();
        if (wasPlaying) play();
      };
      seekEl.addEventListener("pointerup", end);
      seekEl.addEventListener("pointercancel", end);
      seekEl.addEventListener("keydown", function (e) {
        if (intro || !hasAudio) return;
        var step = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -3 : e.key === "ArrowRight" || e.key === "ArrowUp" ? 3 : 0;
        if (e.key === "Home") { audio.currentTime = 0; paint(); e.preventDefault(); }
        else if (e.key === "End") { audio.currentTime = Math.max(0, duration() - 0.5); paint(); e.preventDefault(); }
        else if (step) { seekBy(step); paint(); e.preventDefault(); }
      });
    }

    function initDrag() {
      tape.addEventListener("pointerdown", function (e) {
        if (!intro && (!hasAudio || $("stage").classList.contains("gaming"))) return;
        dragging = true;
        dragX = e.clientX;
        dragT = performance.now();
        fx.unlock();
        tape.classList.remove("nudge", "rewind-me");
        resumeAfterSeek = !intro && hasAudio && !audio.paused;
        if (hasAudio && !intro) audio.pause();
        try { tape.setPointerCapture(e.pointerId); } catch (err) {}
      });
      tape.addEventListener("pointermove", function (e) {
        if (!dragging) return;
        var dx = e.clientX - dragX;
        if (!dx) return;
        var now = performance.now();
        var dt = Math.max(8, now - dragT) / 1000;
        dragX = e.clientX;
        dragT = now;
        angle += dx * 5;          // povlačenje ulijevo vrti kolutove unazad
        clearTimeout(hushTimer);
        hushTimer = setTimeout(fx.hush, 90);
        if (intro) {
          // otprilike jedan i pol potez preko kasete premota cijelu vrpcu
          var part = dx / (tape.offsetWidth * 1.5);
          fx.scrub(dx < 0 ? -1 : 1, Math.abs(part) * tapeLength() / dt, intro.rw * tapeLength());
          introStep(part);
          return;
        }
        var sec = dx * 0.07;
        // zvuk prati ruku: smjer i brzina povlačenja = smjer i brzina reprodukcije
        fx.scrub(dx < 0 ? -1 : 1, Math.abs(sec) / dt, audio.currentTime);
        seekBy(sec);
      });
      var end = function () {
        if (!dragging) return;
        dragging = false;
        clearTimeout(hushTimer);
        fx.stopScrub();
        if (!intro && resumeAfterSeek) play();
      };
      tape.addEventListener("pointerup", end);
      tape.addEventListener("pointercancel", end);
    }

    return {
      init: function (song) {
        tape = $("tape"); audio = $("audio"); spoolL = $("spool-l"); spoolR = $("spool-r");
        playBtn = $("play"); timeEl = $("time"); durEl = $("dur"); seekEl = $("seek"); hintEl = $("deck-hint");
        var src = song.audio || song.preview;
        if (src) {
          hasAudio = true;
          audio.preload = "metadata";
          audio.src = src;
          audio.muted = state.muted;
          fx.watchEl(audio);
          fx.load(src);
          ["play", "pause", "ended"].forEach(function (ev) { audio.addEventListener(ev, syncButton); });
          ["loadedmetadata", "timeupdate", "seeked"].forEach(function (ev) { audio.addEventListener(ev, paint); });
          audio.addEventListener("error", function () { hasAudio = false; virtualPlaying = true; if (!intro) $("deck").hidden = true; });
        }
        playBtn.addEventListener("click", function () {
          if (intro) return;
          fx.click();
          if (!hasAudio) { virtualPlaying = !virtualPlaying; syncButton(); return; }
          if (audio.paused) play(); else audio.pause();
        });
        $("mini-title").textContent = song.title;
        $("mini-play").addEventListener("click", function () {
          fx.unlock();
          fx.click();
          if (!hasAudio) return;
          if (audio.paused) play(); else audio.pause();
        });
        if (window.IntersectionObserver) {
          new IntersectionObserver(function (entries) {
            deckSeen = entries[entries.length - 1].intersectionRatio >= 0.75;
            updateMini();
          }, { threshold: [0, 0.75, 1] }).observe(document.querySelector(".deck-keys"));
        }
        holdSeek($("rew"), -1);
        holdSeek($("ffw"), 1);
        initDrag();
        initSeek();
        paint();
        requestAnimationFrame(loop);
      },
      // uvod: kaseta je na kraju, treba je premotati na početak
      intro: function (onDone) {
        intro = { rw: 1, done: onDone };
        tape.classList.add("live");
        $("deck").hidden = false;
        $("deck").classList.add("intro");
        if (!reducedMotion) tape.classList.add("rewind-me");
        setContent(hintEl);
        $("player-box").classList.add("pulling");
        var rs = $("rewind-skip");
        rs.classList.add("late");
        setTimeout(function () { rs.classList.add("show"); }, 9000);
        syncButton();
        paint();
      },
      skipIntro: function () { if (intro) { intro.rw = 0.0001; introStep(-1); } },
      // pusti pjesmu (poziva se nakon dodira, pa preglednik dopušta zvuk)
      start: function (teach) {
        $("deck").hidden = !hasAudio;
        if (hasAudio) tape.classList.add("live");
        if (hasAudio && teach && !reducedMotion) tape.classList.add("nudge");
        play();
        syncButton();
      },
      spin: function (speed) { boost = speed; },   // tiho vrti kolutove (negativno = unazad)
      setMuted: function (m) { if (audio) audio.muted = m; },
    };
  })();

  // ---------- games ----------

  // Kaseta izlazi iz omota: omot se skupi u traku, a kaseta se spusti ispod njega.
  // Omot se otvori kao knjiga, kaseta izađe i sjedne u kasetofon, a omot se smanji i nasloni na njega.
  function revealCassette(animate, then) {
    var pack = $("pack"), wrap = $("sleeve-wrap"), sleeve = $("sleeve"), tp = $("tape"), box = $("player-box"), game = $("game"), stageEl = $("stage");
    var settle = function () {
      sleeve.classList.remove("won", "open");
      wrap.classList.remove("tada");
      game.hidden = true;
      game.classList.remove("away");
      stageEl.classList.remove("gaming", "guessing");
      document.body.classList.remove("in-game");
      pack.classList.add("out");
      box.hidden = false;
      window.scrollTo(0, 0);
    };
    if (!animate || reducedMotion || !wrap.animate) { settle(); box.classList.add("loaded"); if (then) then(); return; }

    wrap.classList.add("tada");         // 0) omot "poskoči": otkriven je
    setTimeout(function () {            // 1) otvori omot
      sleeve.classList.add("open");
      fx.click();
    }, 520);

    setTimeout(function () {            // 2) kaseta izleti iz omota, a omot odleti u stranu i nestane
      var first = wrap.getBoundingClientRect();
      settle();
      // omot više nije u toku stranice: njegov "duh" odleti s mjesta gdje je bio
      var ghost = wrap.cloneNode(true);
      ghost.removeAttribute("id");
      ghost.querySelectorAll("[id]").forEach(function (n) { n.removeAttribute("id"); });
      ghost.style.cssText = "display:block;position:fixed;margin:0;animation:none;z-index:9;pointer-events:none;left:" + first.left + "px;top:" + first.top + "px;width:" + first.width + "px;";
      ghost.querySelector(".sleeve").classList.add("open");
      document.body.appendChild(ghost);
      ghost.animate([
        { transform: "rotate(1.3deg)", opacity: 1 },
        { transform: "translate(-40px,60px) rotate(-16deg) scale(0.8)", opacity: 0 },
      ], { duration: 700, delay: 380, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" }).onfinish = function () { ghost.remove(); };

      var tr = tp.getBoundingClientRect();
      var dx = first.left + first.width * 0.56 - (tr.left + tr.width / 2);
      var dy = first.top + first.height * 0.5 - (tr.top + tr.height / 2);
      var k = (first.width * 0.8) / tr.width;
      tp.animate([
        { transform: "translate(" + dx + "px," + dy + "px) scale(" + k + ") rotate(90deg)", opacity: 0 },
        { transform: "translate(" + dx + "px," + dy + "px) scale(" + k + ") rotate(90deg)", opacity: 1, offset: 0.12 },
        { transform: "translate(" + dx * 0.3 + "px," + (dy * 0.45 - 30) + "px) scale(" + (k + 1) / 2 + ") rotate(8deg)", opacity: 1, offset: 0.6 },
        { transform: "translate(0,-14px) scale(1.03) rotate(-2.5deg)", opacity: 1, offset: 0.86 },
        { transform: "rotate(-2.5deg)", opacity: 1 },
      ], { duration: 1150, easing: "cubic-bezier(0.3, 0.7, 0.3, 1)" });
      fx.whirr(true);
      setTimeout(function () {          // 3) sjela je: vratašca se zatvore
        fx.whirr(false);
        fx.click();
        buzz(12);
        box.classList.add("loaded");
        if (then) then();
      }, 1160);
    }, 1250);
  }

  function startGame(type, song, ticketNo, decoys, onDone) {
    var game = $("game");
    var text = $("game-text");
    var finished = false;
    var cleanup = function () {};

    function finish() {
      if (finished) return;
      finished = true;
      cleanup();
      clearTimeout(skipTimer);
      game.classList.add("away");
      if (type === "scratch") fx.win(); else fx.reveal();
      revealCassette(true, onDone);
    }

    function showHint() {
      if (!song.hint || !$("hint").hidden) return;
      track("hint");
      $("hint").textContent = "trag: " + song.hint;
      $("hint").hidden = false;
    }
    $("hint").hidden = true;
    var skipTimer = setTimeout(function () { $("skip").classList.add("show"); }, 10000);
    $("skip").classList.add("late");
    game.hidden = false;
    game.classList.remove("away");
    $("stage").classList.add("gaming");
    document.body.classList.add("in-game");   // igra ima cijeli ekran: kartice na dnu se sklone
    $("skip").addEventListener("click", finish);

    if (type === "guess") {
      var veilG = $("veil");
      var listen = $("guess-play");
      var opts = $("guess-opts");
      veilG.hidden = false;
      $("guess").hidden = false;
      $("stage").classList.add("guessing");
      text.textContent = "poslušaj unazad pa pogodi";
      var say = function (t) { setContent(listen, icon("rewind"), t); };
      listen.addEventListener("click", function () {
        showHint();
        say("učitavam…");
        fx.onBuffer(function (ok) {
          if (finished) return;
          if (!ok) { say("ne da se pustiti — pogodi napamet"); listen.disabled = true; return; }
          say("svira unazad…");
          deck.spin(-0.35);
          fx.reverseClip(5, function () { deck.spin(0); if (!finished) say("pusti opet"); });
        });
      });
      // točan naslov + dva kriva, promiješano
      var titles = [song.title].concat(decoys).sort(function () { return Math.random() - 0.5; });
      titles.forEach(function (t) {
        var b = el("button", { class: "btn btn-ghost", type: "button" }, t);
        b.addEventListener("click", function () {
          if (t === song.title) return finish();
          b.disabled = true;
          b.classList.add("wrong");
          buzz(60);
          fx.blip(-6);
          text.textContent = "nije ta — probaj opet";
        });
        opts.appendChild(b);
      });
      cleanup = function () {
        fx.stopClip();
        deck.spin(0);
        $("guess").hidden = true;
        veilG.classList.add("gone");
      };
      return;
    }

    // srećka: srebrna folija koja se grebe
    var canvas = $("scratch");
    var ctx = canvas.getContext && canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) { $("veil").hidden = false; cleanup = function () { $("veil").classList.add("gone"); }; text.textContent = "dodirni „samo otvori”"; return; }
    canvas.hidden = false;
    // Novčić: dodir ga podigne nad omot, grebe se njime po foliji, a kad pusti vrati se dolje.
    var coin = $("coin"), armed = false, holding = false, cursor = null;
    coin.hidden = false;
    coin.classList.remove("taken", "wiggle", "held", "returned");
    text.textContent = "dodirni novčić";
    function coinAt(e) {
      if (!cursor) { cursor = el("i", { class: "coin-cursor", "aria-hidden": "true" }); fxLayer().appendChild(cursor); }
      cursor.style.left = e.clientX + "px";
      cursor.style.top = e.clientY + "px";
    }
    function coinOff() { if (cursor) { cursor.remove(); cursor = null; } }

    // kaseta je zakrenuta, pa se veličina uzima iz neokrenutih mjera, a dodir se vraća natrag
    var cw = Math.max(1, canvas.offsetWidth), ch = Math.max(1, canvas.offsetHeight);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var W = canvas.width = Math.round(cw * dpr);
    var H = canvas.height = Math.round(ch * dpr);

    // folija: metalni preljev + zrno + sitni tisak "OGREBI"
    var g = ctx.createLinearGradient(0, 0, W, H);
    (designFor(song).rare
      ? [[0, "#e8c76a"], [0.3, "#b8902f"], [0.48, "#f3dc92"], [0.62, "#b08a2c"], [0.85, "#e2c066"], [1, "#c29a38"]]
      : [[0, "#d9dce2"], [0.3, "#a2a7b0"], [0.48, "#eceef2"], [0.62, "#9a9fa9"], [0.85, "#d2d5db"], [1, "#b0b5bd"]])
      .forEach(function (st) { g.addColorStop(st[0], st[1]); });
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (var i = 0; i < 1400; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? "rgba(255,255,255,0.28)" : "rgba(60,64,74,0.16)";
      ctx.fillRect(Math.random() * W, Math.random() * H, dpr, dpr);
    }
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-0.35);
    ctx.fillStyle = "rgba(70,74,84,0.2)";
    ctx.font = "800 " + 11 * dpr + "px \"Courier Prime\", monospace";
    ctx.textAlign = "center";
    for (var ry = -H; ry < H; ry += 22 * dpr) {
      for (var rx = -W; rx < W; rx += 78 * dpr) ctx.fillText("OGREBI", rx + ((ry / (22 * dpr)) % 2 ? 39 * dpr : 0), ry);
    }
    ctx.restore();
    var pw = 170 * dpr, ph = 36 * dpr;
    ctx.fillStyle = "rgba(245,246,248,0.9)";
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect((W - pw) / 2, (H - ph) / 2, pw, ph, ph / 2); else ctx.rect((W - pw) / 2, (H - ph) / 2, pw, ph);
    ctx.fill();
    ctx.fillStyle = "#3d4250";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 " + 15 * dpr + "px \"Courier Prime\", monospace";
    ctx.fillText("OGREBI OMOT", W / 2 + 14 * dpr, H / 2 + dpr);
    // novčić lijevo od natpisa (nacrtan, ne emoji)
    var cx0 = W / 2 - 62 * dpr, cy0 = H / 2;
    ctx.fillStyle = "#c9a23a";
    ctx.beginPath(); ctx.arc(cx0, cy0, 8 * dpr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#8a6a14";
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath(); ctx.arc(cx0, cy0, 5 * dpr, 0, Math.PI * 2); ctx.stroke();

    ctx.globalCompositeOperation = "destination-out";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 30 * dpr;

    var drawing = false, px = 0, py = 0, moves = 0, lastMove = 0;
    function tapeAngle() {
      try { var m = new DOMMatrixReadOnly(getComputedStyle($("sleeve-wrap")).transform); return Math.atan2(m.b, m.a); } catch (e) { return 0; }
    }
    function pos(e) {
      var r = canvas.getBoundingClientRect();
      var a = tapeAngle();
      var dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      var x = dx * Math.cos(a) + dy * Math.sin(a), y = -dx * Math.sin(a) + dy * Math.cos(a);
      return [(x + cw / 2) * (W / cw), (y + ch / 2) * (H / ch)];
    }
    // neravan rub poteza, kao trag novčića
    function rough(x, y) {
      for (var k = 0; k < 6; k++) {
        ctx.beginPath();
        ctx.arc(x + (Math.random() - 0.5) * 40 * dpr, y + (Math.random() - 0.5) * 40 * dpr, (2 + Math.random() * 6) * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    function flake(e) {
      if (reducedMotion) return;
      var f = el("i", { class: "flake", "aria-hidden": "true" });
      f.style.left = e.clientX + (Math.random() - 0.5) * 24 + "px";
      f.style.top = e.clientY + "px";
      f.style.setProperty("--fx", (Math.random() - 0.5) * 60 + "px");
      fxLayer().appendChild(f);
      f.addEventListener("animationend", function () { this.remove(); });
    }
    function cleared() {
      try {
        var d = ctx.getImageData(0, 0, W, H).data;
        var clear = 0, total = 0;
        for (var k = 3; k < d.length; k += 4 * 24) { total++; if (d[k] < 40) clear++; }
        return clear / total;
      } catch (e) { return 1; }
    }
    function check() { if (cleared() > 0.6) finish(); }

    function strokeStart(e) {
      drawing = true;
      var p0 = pos(e);
      px = p0[0]; py = p0[1];
      lastMove = performance.now();
      fx.scratch(0.4);
      ctx.beginPath();
      ctx.arc(px, py, 15 * dpr, 0, Math.PI * 2);
      ctx.fill();
      rough(px, py);
    }
    function strokeMove(e) {
      var p1 = pos(e);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(p1[0], p1[1]);
      ctx.stroke();
      rough(p1[0], p1[1]);
      var tNow = performance.now();
      fx.scratch(Math.hypot(p1[0] - px, p1[1] - py) / dpr / Math.max(8, tNow - lastMove));
      lastMove = tNow;
      px = p1[0]; py = p1[1];
      moves++;
      if (moves % 3 === 0) flake(e);
      if (moves % 6 === 0) buzz(4);
      if (moves === 16) showHint();
      if (moves % 10 === 0) check();
    }
    function strokeEnd() { if (drawing) { drawing = false; fx.scratchEnd(); check(); } }
    function overFoil(e) {
      var r = canvas.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    }

    // 1) Novčić se podigne DODIROM (tap). Razlog je zvuk: iPhone otključa zvuk samo na dodir bez
    //    povlačenja; kraj povlačenja mu se ne računa. Zato prvi put nema hvatanja povlačenjem:
    //    dodir podigne novčić nad omot, a grebanje se onda čuje od prvog poteza. Kad zvuk već
    //    radi, novčić se može i uhvatiti i povući u jednom potezu.
    var idle = 0, downAt = null, dragged = false;
    function lift() {                     // novčić lebdi nad omotom i čeka prst
      armed = true;
      coin.classList.add("held");
      var r = canvas.getBoundingClientRect();
      coinAt({ clientX: r.left + r.width / 2, clientY: r.top + r.height * 0.3 + 46 });
      cursor.classList.add("hover");
      if (!finished) text.textContent = "sad grebi omot";
      clearTimeout(idle);
      idle = setTimeout(putBack, 12000);
    }
    function putBack() {                  // pustila ga je: vrati se dolje i može ga opet uzeti
      clearTimeout(idle);
      armed = false; holding = false;
      strokeEnd();
      coinOff();
      coin.classList.remove("held", "returned");
      void coin.offsetWidth;
      coin.classList.add("returned");
      if (!finished) text.textContent = moves ? "uzmi novčić i grebi dalje" : "dodirni novčić";
    }
    coin.addEventListener("pointerdown", function (e) {
      if (finished) return;
      e.preventDefault();
      fx.unlock();
      buzz(10);
      downAt = [e.clientX, e.clientY];
      dragged = false;
      try { coin.setPointerCapture(e.pointerId); } catch (err) {}
    });
    coin.addEventListener("pointermove", function (e) {
      if (!downAt || finished) return;
      if (!dragged) {
        if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 12) return;
        dragged = true;
        if (!fx.running()) {              // zvuk još nije otključan: traži dodir, ne povlačenje
          coin.classList.remove("wiggle"); void coin.offsetWidth; coin.classList.add("wiggle");
          text.textContent = "samo ga dodirni";
          return;
        }
        clearTimeout(idle);
        holding = true; armed = false;
        coin.classList.add("held");
      }
      if (!holding) return;
      coinAt(e);
      cursor.classList.remove("hover");
      if (overFoil(e)) { if (drawing) strokeMove(e); else strokeStart(e); }
      else strokeEnd();
    });
    var letGo = function () {
      if (!downAt) return;
      downAt = null;
      fx.unlock();
      if (finished) return;
      if (holding) putBack();             // povlačila ga je i pustila
      else if (!dragged) lift();          // dodir: podigni ga
    };
    coin.addEventListener("pointerup", letGo);
    coin.addEventListener("pointercancel", letGo);
    coin.addEventListener("lostpointercapture", letGo);
    coin.addEventListener("contextmenu", function (e) { e.preventDefault(); });

    // 2) podignut novčić: dodir po foliji grebe; kad pusti, novčić se vrati dolje
    canvas.addEventListener("pointerdown", function (e) {
      if (!armed) {                       // bez novčića: podsjeti gdje je
        coin.classList.remove("wiggle");
        void coin.offsetWidth;
        coin.classList.add("wiggle");
        return;
      }
      clearTimeout(idle);
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      coinAt(e);
      cursor.classList.remove("hover");
      strokeStart(e);
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!drawing || holding) return;
      coinAt(e);
      strokeMove(e);
    });
    var stop = function () { if (holding || !drawing) return; putBack(); };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
    cleanup = function () {
      clearTimeout(idle);
      fx.scratchEnd();
      coinOff();
      coin.hidden = true;
      canvas.classList.add("gone");
      $("sleeve").classList.add("won");   // sjaj preleti omot
    };
  }

  // ---------- main ----------

  function main() {
    var songs = loadSongs();
    var now = nowWall();
    var today = now.slice(0, 10);
    var released = songs.filter(function (s) { return s.at <= now.slice(0, 16); });

    // Reset iz sučelja za unos: pjesma dobije novu oznaku (`reset`). Kad stranica vidi oznaku
    // koju još nije primijenila, zaboravi da je pjesma otvorena, spremljena i ocijenjena,
    // pa je ona opet otkriva. Niz dana i ostale pjesme ostaju kakve jesu.
    var resetChanged = false;
    songs.forEach(function (s) {
      var mark = s.reset || "";
      if ((state.resets[s.at] || "") === mark) return;
      state.resets[s.at] = mark;
      if (mark) {
        delete state.opened[s.at];
        delete state.collected[s.at];
        delete state.reactions[s.at];
      }
      resetChanged = true;
    });
    if (resetChanged) saveState();
    // brojač otvaranja: jednom po kartici/pokretanju (reload nakon sinkronizacije se ne računa)
    var firstInSession = true;
    try { firstInSession = !sessionStorage.getItem("pjesma-dana:visit"); sessionStorage.setItem("pjesma-dana:visit", "1"); } catch (e) {}
    setTimeout(function () { syncNow(firstInSession); }, 900);
    var upcoming = songs.filter(function (s) { return s.at > now.slice(0, 16); });

    if (!released.length) {
      $("brand").textContent = config.to ? "mixtape za " + config.to : "mixtape za tebe";
      $("empty").hidden = false;
      return;
    }

    var latest = released[released.length - 1];
    var wanted = new URLSearchParams(location.search).get("t");
    var current = released.find(function (s) { return s.at === wanted; }) || latest;
    var isLatest = current === latest;
    var trackNo = released.indexOf(current) + 1;
    trackSong = current.at;
    if (firstInSession) track("visit", isLatest ? "" : "stara pjesma");

    // svaki dodir gumba ili poveznice (koji gumb, ne što piše u poruci)
    document.addEventListener("click", function (e) {
      var t = e.target && e.target.closest ? e.target.closest("button, a") : null;
      if (!t) return;
      var host = "";
      if (t.tagName === "A" && t.href) { try { host = new URL(t.href).hostname.replace(/^www\./, ""); } catch (err) {} }
      track("tap", t.id || t.getAttribute("data-view") || t.getAttribute("data-id") || host || t.getAttribute("aria-label") || (t.textContent || "").trim());
    }, true);
    // zvuk pjesme (tiha petlja koja drži zvuk budnim se ne broji)
    ["play", "pause", "ended"].forEach(function (ev) {
      document.addEventListener(ev, function (e) {
        var a = e.target;
        if (!a || a.tagName !== "AUDIO" || a.loop) return;
        track(ev, Math.round(a.currentTime || 0) + " s");
      }, true);
    });

    // otključaj zvuk na prvi dodir bilo gdje (mobiteli ne dopuštaju zvuk bez njega)
    ["touchstart", "touchend", "pointerup", "click", "keydown"].forEach(function (ev) {
      document.addEventListener(ev, fx.unlock, { capture: true, passive: true });
    });

    if (/[?&]dbg=1/.test(location.search)) {
      var dbg = el("div", null, "");
      dbg.style.cssText = "position:fixed;left:4px;bottom:70px;z-index:99999;background:#fff;color:#000;font:11px monospace;padding:4px;border:1px solid #000;max-width:95vw";
      document.body.appendChild(dbg);
      setInterval(function () { dbg.textContent = fx.debug(); }, 400);
    }
    var muteBtn = $("mute");
    var paintMute = function () {
      setContent(muteBtn, icon(state.muted ? "volume-off" : "volume"));
      muteBtn.setAttribute("aria-pressed", String(state.muted));
      muteBtn.setAttribute("aria-label", state.muted ? "Uključi zvuk" : "Isključi zvuk");
    };
    muteBtn.addEventListener("click", function () {
      state.muted = !state.muted;
      saveState();
      fx.setMuted(state.muted);
      deck.setMuted(state.muted);
      paintMute();
    });
    paintMute();

    renderSong(current, trackNo);
    deck.init(current);
    renderReactions(current);
    var streak = touchStreak(today);
    refreshBox = function () { renderBox(released, current); renderStickers(); renderStickerProgress(); };
    refreshBox();
    initViews();
    peek.init();
    peek.set("today", current.note ? "psst… netko ti je nešto napisao" : "ima još nešto ispod…", current.note ? "note-wrap" : "collect");
    peek.set("box", "nešto se krije malo niže…", "rewards");

    // spremanje kasete u kutiju
    var collectBtn = $("collect");
    var paintCollect = function () {
      var done = Boolean(state.collected[current.at]);
      collectBtn.classList.toggle("done", done);
      collectBtn.disabled = done;
      if (done) setContent(collectBtn, icon("check"), "u kutiji je");
      else setContent(collectBtn, icon("box"), "spremi kasetu u kutiju");
    };
    collectBtn.addEventListener("click", function () {
      if (state.collected[current.at]) return;
      state.collected[current.at] = Date.now();
      track("collect");
      saveState();
      fx.click();
      if (!rewardList().some(function (r) { return r.count === collectedCount(); })) fx.reveal();
      buzz([15, 30, 15]);
      paintCollect();
      refreshBox();
      var won = rewardList().filter(function (r) { return r.count === collectedCount(); })[0];
      if (won) setTimeout(function () { showUnlock(won); }, reducedMotion ? 0 : 700);
      var badge = $("box-badge");
      badge.classList.remove("pop");
      void badge.offsetWidth;
      badge.classList.add("pop");
      if (reducedMotion) return;
      // mala kaseta poleti od gumba do jahača Kutija (vidi se gdje god bila na stranici)
      var from = collectBtn.getBoundingClientRect();
      var tab = document.querySelector('#tabs button[data-view="box"]').getBoundingClientRect();
      var ghost = el("i", { class: "ghost" });
      ghost.style.left = from.left + from.width / 2 - 29 + "px";
      ghost.style.top = from.top + from.height / 2 - 19 + "px";
      fxLayer().appendChild(ghost);
      var dx = tab.left + tab.width / 2 - (from.left + from.width / 2), dy = tab.top + tab.height / 2 - (from.top + from.height / 2);
      if (ghost.animate) {
        ghost.animate([
          { transform: "translate(0,0) rotate(0deg) scale(1)", opacity: 1 },
          { transform: "translate(" + dx * 0.4 + "px," + (dy * 0.4 - 50) + "px) rotate(-14deg) scale(1.1)", opacity: 1, offset: 0.45 },
          { transform: "translate(" + dx + "px," + dy + "px) rotate(12deg) scale(0.35)", opacity: 0.2 },
        ], { duration: 720, easing: "cubic-bezier(0.4, 0, 0.6, 1)" }).onfinish = function () { ghost.remove(); };
      } else ghost.remove();
    });
    paintCollect();
    $("back").hidden = isLatest;
    $("stage").hidden = false;
    var gameStart = Date.now();

    function showAfter(celebrate) {
      if (celebrate) track("rewound", Math.round((Date.now() - gameStart) / 1000) + " s od početka");
      deck.start(celebrate);
      $("after").hidden = false;
      renderNext(upcoming[0], isLatest);
      peek.soon(celebrate ? 2600 : 1400);   // nakon slavlja, kad se ekran smiri
      if (celebrate) {
        var rareDay = designFor(current).rare;
        confetti($("tape"), rareDay ? 60 : 26);
        if (rareDay) fx.rare();
        buzz(rareDay ? [20, 40, 30, 40, 60] : [20, 40, 30]);
      }
    }

    // ?igra=scratch|guess — ponovno odigraj otkrivanje (za isprobavanje)
    var forced = new URLSearchParams(location.search).get("igra");
    if (GAMES.indexOf(forced) === -1) forced = null;

    if (!forced && (!isLatest || state.opened[current.at])) {
      revealCassette(false);
      showAfter(false);
      return;
    }
    // dok se ne otkrije pjesma, vidi se samo omot (kasetofon je skriven)

    // Ritual je uvijek isti (srećka), a svaka peta pjesma je iznenađenje: "pogodi unazad".
    var auto = trackNo % 5 === 0 ? "guess" : "scratch";
    var type = forced || (GAMES.indexOf(current.reveal) !== -1 ? current.reveal : auto);
    // "pogodi unazad" treba zvuk i dva druga naslova za krive odgovore; inače srećka
    // krivi odgovori: oni koje si upisao uz pjesmu; inače prijašnje pjesme (lakše za pogoditi)
    var decoys = String(current.decoys || "").split("|").map(function (x) { return x.trim(); }).filter(function (x) {
      return x && x.toLowerCase() !== current.title.toLowerCase();
    }).slice(0, 2);
    if (decoys.length < 2) {
      decoys = [];
      released.forEach(function (s) {
        if (s.title !== current.title && decoys.indexOf(s.title) === -1) decoys.push(s.title);
      });
      decoys = decoys.sort(function () { return Math.random() - 0.5; }).slice(0, 2);
    }
    if (type === "guess" && (decoys.length < 2 || !(current.audio || current.preview))) type = "scratch";

    gameStart = Date.now();
    track("game_start", type);
    startGame(type, current, trackNo, decoys, function () {
      track("game_done", Math.round((Date.now() - gameStart) / 1000) + " s");
      state.opened[current.at] = Date.now();
      saveState();
      refreshBox();
      fx.allowPrime();
      // drugi korak rituala: premotaj kasetu na početak pa će zasvirati
      document.body.classList.add("in-game");
      window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
      deck.intro(function () {
        document.body.classList.remove("in-game");
        showAfter(true);
      });
    });
    $("rewind-skip").addEventListener("click", deck.skipIntro);
  }

  // ---------- svježina: povratak na stranicu ----------
  //
  // Mobilni preglednici zamrznu stranicu u pozadini ili je vrate iz memorije (gumb natrag,
  // povratak s admina). Tada se ne izvrši ništa, pa ona i dalje vidi staro stanje, npr. pjesmu
  // koju si joj upravo resetirao. Zato: povratak iz memorije = ponovno učitavanje, a nakon
  // povratka iz pozadine provjeri je li se sadržaj promijenio pa tek tada učitaj opet.
  var loadedJson = JSON.stringify(data);
  var hiddenAt = 0, checking = false, shownAt = Date.now();
  function checkFresh() {
    if (checking || !window.fetch || location.protocol === "file:") return;
    checking = true;
    fetch("songs.js?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.text() : ""; }).then(function (text) {
      if (!text) return;
      var w = {};
      try { new Function("window", text)(w); } catch (e) { return; }
      if (w.DAILY_SONG && JSON.stringify(w.DAILY_SONG) !== loadedJson) location.reload();
    }).catch(function () {}).then(function () { checking = false; });
  }
  window.addEventListener("pageshow", function (e) { if (e.persisted) location.reload(); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      track("hide", Math.round((Date.now() - shownAt) / 1000) + " s na stranici");
      syncNow();                              // odmah, dok preglednik još dopušta zahtjev
      hiddenAt = Date.now(); fx.sleep(); return;
    }
    shownAt = Date.now();
    track("show", hiddenAt ? "nakon " + Math.round((Date.now() - hiddenAt) / 1000) + " s" : "");
    if (hiddenAt && Date.now() - hiddenAt > 2000) checkFresh();
  });
  window.addEventListener("focus", function () { if (hiddenAt && Date.now() - hiddenAt > 2000) checkFresh(); });

  try {
    main();
  } catch (err) {
    console.error(err);
    ["stage", "after", "view-box", "tabs"].forEach(function (id) { if ($(id)) $(id).hidden = true; });
    if ($("empty")) {
      $("empty-title").textContent = "Ups, nešto je zapelo";
      $("empty-text").textContent = "osvježi stranicu za koji tren";
      $("empty").hidden = false;
    }
  }
})();
