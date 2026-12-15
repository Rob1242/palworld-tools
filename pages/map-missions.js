(function(){
  const missionById = id => MISSIONS_DATA.find(m => m.id === id);
  // 手順は scripts/build_mission_steps.py が作る。キーは MISSIONS_DATA の id。無いミッションは手順なし
  const stepsOf = id => (Object.prototype.hasOwnProperty.call(MISSION_STEPS_DATA, id) ? MISSION_STEPS_DATA[id] : []);
  const MAIN_CAT = "メインミッション";

  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }

  // 「前のミッション」は既存の next を逆に引いて出す(データには足さない)
  const PREV = {};
  MISSIONS_DATA.forEach(m => (m.next || []).forEach(n => { (PREV[n] = PREV[n] || []).push(m.id); }));

  // ===== 済みのチェック(localStorage。壊れた値・使えない環境でも落とさない) =====
  const DONE_KEY = "palworld_mission_done";
  function loadDone(){
    try{
      const o = JSON.parse(localStorage.getItem(DONE_KEY) || "{}");
      return o && typeof o === "object" && !Array.isArray(o) ? o : {};
    }catch(e){ return {}; }
  }
  function saveDone(){
    try{ localStorage.setItem(DONE_KEY, JSON.stringify(done)); }catch(e){}
  }
  let done = loadDone();
  const isDone = id => done[id] === true;
  function toggleDone(id){
    if(isDone(id)) delete done[id]; else done[id] = true;
    saveDone();
  }

  // ===== 一覧 =====
  const state = { cat: MAIN_CAT, q: "", hideDone: false, openId: null };

  // 検索用の文字列(題名・説明・手順の文・必要な品や名前)。ひらがなでも引けるようカタカナに寄せる
  const blobCache = {};
  function blobOf(m){
    if(blobCache[m.id]) return blobCache[m.id];
    const parts = [m.title, m.desc];
    stepsOf(m.id).forEach(st => st.forEach(p => {
      parts.push(p.t);
      (p.c || []).forEach(c => c.v.forEach(v => parts.push(v.n)));
      (p.sp || []).forEach(s => parts.push(s.n));
    }));
    return (blobCache[m.id] = toKana(parts.filter(Boolean).join(" ").toLowerCase()));
  }

  function summaryOf(id){
    const steps = stepsOf(id);
    if(!steps.length) return "";
    const hasPlace = steps.some(st => st.some(p => (p.l && p.l.length) || (p.sp && p.sp.length)));
    return `手順 ${steps.length}${hasPlace ? "・場所あり" : ""}`;
  }

  function renderProgress(list){
    const n = list.filter(m => isDone(m.id)).length;
    document.getElementById("missionProgress").innerHTML =
      `${state.cat === MAIN_CAT ? "メイン" : "サブ"} <b>${n}/${list.length}</b> 済み`;
  }

  function renderMissionList(cat){
    state.cat = cat;
    const all = MISSIONS_DATA.filter(m => m.category === cat);
    renderProgress(all);
    const terms = toKana(state.q.trim().toLowerCase()).split(/[\s　]+/).filter(Boolean);
    const shown = all.map((m, i) => ({ m, i })).filter(({ m }) =>
      !(state.hideDone && isDone(m.id)) && terms.every(t => blobOf(m).includes(t)));
    const el = document.getElementById("missionListEl");
    if(!shown.length){
      el.innerHTML = `<div class="mission-empty">${all.length && (state.q || state.hideDone) ? "条件に合うミッションがありません。" : "ミッションがありません。"}</div>`;
      return;
    }
    el.innerHTML = shown.map(({ m, i }) => {
      const sum = summaryOf(m.id);
      const nexts = (m.next || []).map(missionById).filter(Boolean);
      return `
      <div class="mission-item${isDone(m.id) ? " is-done" : ""}" data-id="${esc(m.id)}">
        <div class="mission-open" role="button" tabindex="0">
          <div class="mission-head">
            <span class="mission-num">${i + 1}</span>
            <span class="mission-title">${esc(m.title)}</span>
          </div>
          ${m.desc ? `<div class="mission-desc">${esc(m.desc)}</div>` : ""}
          <div class="mission-foot">
            ${m.reward ? `<span><b>報酬:</b> ${esc(m.reward)}</span>` : ""}
            ${nexts.length ? `<span><b>次:</b> ${nexts.map(n => esc(n.title)).join("、")}</span>` : ""}
            ${sum ? `<span class="mission-meta">${esc(sum)}</span>` : ""}
          </div>
        </div>
        <button type="button" class="mission-done-btn${isDone(m.id) ? " on" : ""}" data-done="${esc(m.id)}" aria-pressed="${isDone(m.id)}">${isDone(m.id) ? "✓ 済んだ" : "済んだ"}</button>
      </div>`;
    }).join("");
  }

  const listEl = document.getElementById("missionListEl");
  listEl.addEventListener("click", e => {
    const d = e.target.closest(".mission-done-btn");
    if(d){ toggleDone(d.dataset.done); renderMissionList(state.cat); return; }
    const o = e.target.closest(".mission-open");
    if(o) openMissionDetail(o.parentElement.dataset.id);
  });
  listEl.addEventListener("keydown", e => {
    if((e.key === "Enter" || e.key === " ") && e.target.classList.contains("mission-open")){
      e.preventDefault();
      openMissionDetail(e.target.parentElement.dataset.id);
    }
  });

  document.querySelectorAll("#missionModeTabs .mode-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("#missionModeTabs .mode-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      renderMissionList(tab.dataset.cat);
    });
  });
  document.getElementById("missionSearch").addEventListener("input", e => {
    state.q = e.target.value;
    renderMissionList(state.cat);
  });
  const hideBtn = document.getElementById("missionHideDone");
  hideBtn.addEventListener("click", () => {
    state.hideDone = !state.hideDone;
    hideBtn.classList.toggle("active", state.hideDone);
    hideBtn.setAttribute("aria-pressed", String(state.hideDone));
    renderMissionList(state.cat);
  });
  renderMissionList(MAIN_CAT);

  // ===== 詳細: 手順 =====
  function condHtml(c){
    const chips = c.v.map(v => {
      const inner = `${v.ic ? `<img class="ms-ic" src="${esc(v.ic)}" alt="" loading="lazy">` : ""}<span>${esc(v.n)}${v.q != null ? ` ×${esc(v.q)}` : ""}</span>`;
      return v.u
        ? `<a class="ms-chip" href="${esc(v.u)}" target="_blank" rel="noopener">${inner}</a>`
        : `<span class="ms-chip">${inner}</span>`;
    }).join("");
    return `<div class="ms-conds">${c.k ? `<span class="ms-ck">${esc(c.k)}</span>` : ""}${chips}</div>`;
  }

  const locKey = l => `${l.x},${l.y}`;

  function partHtml(p){
    let h = "";
    if(p.t) h += `<div class="ms-text">${esc(p.t)}</div>`;
    (p.c || []).forEach(c => { h += condHtml(c); });
    (p.sp || []).forEach(s => {
      h += s.d
        ? `<div class="ms-conds"><a class="ms-chip" href="palworld_map.html?id=${encodeURIComponent(s.d)}">${esc(s.n)}の出現場所を地図で見る</a></div>`
        : `<div class="ms-conds"><span class="ms-chip">${esc(s.n)}の出現場所</span></div>`;
    });
    const locs = p.l || [];
    if(locs.length){
      h += `<div class="ms-locs">${locs.filter(l => !l.o).map(l =>
        `<button type="button" class="ms-loc" data-key="${esc(locKey(l))}">${esc(l.x)}, ${esc(l.y)}${l.r ? ` (範囲 ${esc(l.r)})` : ""}<span class="ms-see">地図で見る</span></button>`
      ).join("")}${locs.some(l => l.o) ? `<span class="ms-out">地図の外(建物・洞窟の中など)</span>` : ""}</div>`;
    }
    return `<div class="ms-part">${h}</div>`;
  }

  function stepsHtml(steps){
    return `<h3 class="ms-h">手順</h3><ol class="ms-steps">${steps.map((st, i) => {
      const keys = [...new Set(st.flatMap(p => (p.l || []).filter(l => !l.o).map(locKey)))];
      return `<li class="ms-step" data-keys="${esc(keys.join("|"))}">
        <span class="ms-num">${i + 1}</span>
        <div class="ms-body">${st.length > 1 ? `<span class="ms-par">同時に進める</span>` : ""}${st.map(partHtml).join("")}</div>
      </li>`;
    }).join("")}</ol>`;
  }

  // ===== 詳細: 小さい地図 =====
  // 地図は1つだけ作って使い回す(開くたびに作り増やさない)。
  // display:none の間に作るとLeafletがコンテナ幅を0で覚えるので、必ず表示中に作り、付け替えるたびに invalidateSize する(map-view.js の注記と同じ罠)。
  const T = 256; // map-view.js と同じ: ズーム4で 256*2^4 = タイル実解像度
  const toLatLng = (u, v) => L.latLng(-v * T, u * T);
  let mm = null; // { el, map, layer, markers: {key: marker} }

  function placePins(steps){
    const pins = {};
    steps.forEach((st, i) => st.forEach(p => (p.l || []).forEach(l => {
      if(l.o) return;
      const k = locKey(l);
      (pins[k] = pins[k] || { l, steps: new Set() }).steps.add(i + 1);
    })));
    return pins;
  }

  function showMap(slot, pins){
    if(!mm){
      const el = document.createElement("div");
      el.className = "ms-map";
      slot.appendChild(el);
      const map = L.map(el, { crs: L.CRS.Simple, minZoom: 0, maxZoom: 5, attributionControl: false, scrollWheelZoom: false });
      const bounds = L.latLngBounds([-T, 0], [0, T]);
      L.tileLayer("game_data/maps/tiles/palpagos/{z}/{x}_{y}.webp", {
        tileSize: 256, minZoom: 0, maxZoom: 5, minNativeZoom: 0, maxNativeZoom: 4, noWrap: true, bounds,
      }).addTo(map);
      mm = { el, map, layer: L.layerGroup().addTo(map), markers: {} };
    }else{
      slot.appendChild(mm.el);
    }
    mm.map.invalidateSize({ animate: false });
    mm.layer.clearLayers();
    mm.markers = {};
    const pts = [];
    Object.entries(pins).forEach(([k, pin]) => {
      const ll = toLatLng(pin.l.u, pin.l.v);
      pts.push(ll);
      const label = [...pin.steps].sort((a, b) => a - b).join("・");
      const marker = L.marker(ll, {
        icon: L.divIcon({ className: "", html: `<span class="mm-pin" title="手順 ${esc(label)}">${esc(label)}</span>`, iconSize: [0, 0] }),
        keyboard: true,
        zIndexOffset: (10 - pin.steps.size) * 1000, // 近い場所のピンが重なる時、番号の少ない小さいピンを上にして隠れないようにする
      });
      marker.on("click", () => setHot(k, "pin"));
      marker.addTo(mm.layer);
      mm.markers[k] = marker;
    });
    mm.map.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: 3, animate: false });
  }

  // 手順の「地図で見る」とピンの対応。key = "x,y"(ゲーム内座標)
  function setHot(key, from){
    const root = document.getElementById("missionDetailContent");
    root.querySelectorAll(".ms-step").forEach(li => li.classList.toggle("is-hot", li.dataset.keys.split("|").includes(key)));
    root.querySelectorAll(".ms-loc").forEach(b => b.classList.toggle("is-hot", b.dataset.key === key));
    if(mm) Object.entries(mm.markers).forEach(([k, mk]) => {
      const pin = mk.getElement() && mk.getElement().querySelector(".mm-pin");
      if(pin) pin.classList.toggle("on", k === key);
    });
    if(from === "pin"){
      const first = root.querySelector(".ms-step.is-hot");
      if(first) first.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }else if(mm && mm.markers[key]){
      mm.map.panTo(mm.markers[key].getLatLng());
      mm.el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  // 非表示だった間にウィンドウの大きさが変わっても、地図を合わせ直す
  const resizeMap = () => { if(mm && mm.el.offsetParent) mm.map.invalidateSize({ animate: false }); };
  window.addEventListener("resize", resizeMap);
  document.querySelectorAll('.view-tab[data-view="missions"]').forEach(t => t.addEventListener("click", () => requestAnimationFrame(resizeMap)));

  // ===== 詳細 =====
  function linkRow(label, ids){
    const ms = ids.map(missionById).filter(Boolean);
    return `<div class="detail-foot-row col"><b>${label}</b>${ms.length
      ? `<span class="links">${ms.map(n => `<button type="button" class="next-link" data-next-id="${esc(n.id)}">${esc(n.title)}${label === "次のミッション" ? " →" : ""}</button>`).join("")}</span>`
      : `<span>なし</span>`}</div>`;
  }

  function openMissionDetail(id){
    const m = missionById(id);
    if(!m) return;
    state.openId = id;
    const steps = stepsOf(id);
    const pins = placePins(steps);
    if(mm) mm.el.remove(); // 下の innerHTML で消える前に地図の入れ物だけ外しておく
    document.getElementById("missionDetailContent").innerHTML = `
      <div class="detail-box">
        <div class="detail-top">
          <div class="detail-eyebrow">${esc(m.category)}</div>
          <button type="button" class="mission-done-btn inline${isDone(id) ? " on" : ""}" id="missionDetailDone" aria-pressed="${isDone(id)}">${isDone(id) ? "✓ 済んだ" : "済んだ"}</button>
        </div>
        <h2>${esc(m.title)}</h2>
        <div class="detail-desc">${esc(m.desc || "(説明文なし)")}</div>
        ${Object.keys(pins).length ? `<div id="missionMapSlot"></div>` : ""}
        ${steps.length ? stepsHtml(steps) : ""}
        <div class="detail-foot">
          ${m.reward ? `<div class="detail-foot-row"><b>報酬</b><span>${esc(m.reward)}</span></div>` : ""}
          ${linkRow("前のミッション", PREV[id] || [])}
          ${linkRow("次のミッション", m.next || [])}
        </div>
      </div>
    `;
    const root = document.getElementById("missionDetailContent");
    root.querySelectorAll("[data-next-id]").forEach(el =>
      el.addEventListener("click", () => openMissionDetail(el.dataset.nextId)));
    root.querySelectorAll(".ms-loc").forEach(b => b.addEventListener("click", () => setHot(b.dataset.key, "button")));
    document.getElementById("missionDetailDone").addEventListener("click", e => {
      toggleDone(id);
      const on = isDone(id);
      e.currentTarget.classList.toggle("on", on);
      e.currentTarget.textContent = on ? "✓ 済んだ" : "済んだ";
      e.currentTarget.setAttribute("aria-pressed", String(on));
      renderMissionList(state.cat);
    });
    document.querySelectorAll("#missionModeTabs .mode-tab").forEach(t => t.classList.toggle("active", t.dataset.cat === m.category));
    renderMissionList(m.category);
    document.getElementById("missionListView").style.display = "none";
    document.getElementById("missionDetailView").style.display = "block";
    // 地図は詳細が表示されてから作る/付け替える(上の罠)
    const slot = document.getElementById("missionMapSlot");
    if(slot) showMap(slot, pins);
    window.scrollTo(0, 0);
    document.getElementById("missionBackBtn").focus({ preventScroll: true });
    history.replaceState(null, "", `?view=missions&id=${encodeURIComponent(id)}`);
  }
  window.openMissionDetail = openMissionDetail;

  function closeMissionDetail(){
    document.getElementById("missionDetailView").style.display = "none";
    document.getElementById("missionListView").style.display = "block";
    history.replaceState(null, "", "?view=missions");
    // キーボードで開いた人が、元のカードに戻れるように
    const card = [...listEl.querySelectorAll(".mission-item")].find(c => c.dataset.id === state.openId);
    if(card) card.querySelector(".mission-open").focus({ preventScroll: true });
  }
  document.getElementById("missionBackBtn").addEventListener("click", closeMissionDetail);

  // サイト全体検索(shared/global_search.js)や他ページからの直リンク用:
  // ?view=missions&id=<mission_id>で該当ミッションの詳細を開く。
  const params = new URLSearchParams(location.search);
  if(params.get("view") === "missions"){
    const initialMissionId = params.get("id");
    if(initialMissionId && MISSIONS_DATA.some(m => m.id === initialMissionId)) openMissionDetail(initialMissionId);
  }
})();
