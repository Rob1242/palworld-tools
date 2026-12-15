// ボス編成(手持ち): 画面。計算は shared/tower-team.js、データは game_data/tower_team_data.js。
// 手持ちは localStorage "palworldBoxInstances"(自分)か共有パルボックス(Firestore)を読むだけ(書き込まない)。
// 共有の個体の検査・合言葉の形式は shared/box-share.js(パルボックスと共通)。

const TW_BOSSES = TOWER_TEAM_DATA.bosses;
const TW_DIFF_LABEL = { tower: { normal: "通常", hard: "ハード" }, raid: { normal: "通常", hard: "極" } };
const TW_STEPS_SEC = { fine: 300, limit: 600 };
const TW_BASE_KEY = "palworldTowerBaseCount"; // 拠点に出すパルの数を覚える
const TW_BASE_MAX = 50;
function twLoadBase(){
  let n = 15;
  try { n = Math.floor(Number(localStorage.getItem(TW_BASE_KEY))); } catch(e){ /* 無視 */ }
  return n >= 1 && n <= TW_BASE_MAX ? n : 15;
}
const twState = { kind: "tower", bossId: "tower-1", diff: "hard", form: 0, players: 1, base: twLoadBase(), source: "box" };
let twTimer = null, twComputed = false;
const twExamples = new Map(); // 同じ種族を何体置くか → 最大育成の例
function twExample(copies){
  if(!twExamples.has(copies)) twExamples.set(copies, towerExampleCands(copies));
  return twExamples.get(copies);
}
// 共有パルボックス。seq は「遅れて届いた応答で、選び直した後の表示を上書きしない」ための通し番号
const twShare = { seq: 0, status: "idle", code: "", box: null, error: "" };

function escapeHtml(str){
  return String(str == null ? "" : str).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function twBoss(){ return TW_BOSSES.find(b => b.id === twState.bossId); }
function twDiff(){ return twBoss().diffs[twState.diff]; }

// 壊れた JSON・配列でない物は空の手持ちとして扱う
function twLoadBox(){
  let list = [];
  try { list = JSON.parse(localStorage.getItem("palworldBoxInstances") || "[]"); } catch(e){ list = []; }
  return towerParseBox(list);
}

function twTabs(el, items, current, onPick){
  el.innerHTML = items.map(it => `<button class="dps-mode-tab ${it.value === current ? "active" : ""}" data-v="${it.value}" ${it.disabled ? "disabled" : ""}>${it.label}</button>`).join("");
  el.querySelectorAll("button").forEach(b => b.addEventListener("click", () => onPick(b.dataset.v)));
}

function twRenderControls(){
  const boss = twBoss();
  twTabs(document.getElementById("twKind"), [{ value: "tower", label: "塔ボス" }, { value: "raid", label: "レイドボス" }], twState.kind, v => {
    if(v === twState.kind) return;
    twSelect({ kind: v, bossId: TW_BOSSES.find(b => b.kind === v).id });
  });
  document.getElementById("twBosses").innerHTML = TW_BOSSES.filter(b => b.kind === twState.kind).map(b =>
    `<button class="auto-btn ${b.id === twState.bossId ? "active" : ""}" data-id="${b.id}">${b.icon ? `<img src="${b.icon}" alt="">` : ""}<span>${b.name}</span></button>`).join("");
  document.querySelectorAll("#twBosses .auto-btn").forEach(b => b.addEventListener("click", () => twSelect({ bossId: b.dataset.id })));
  const labels = TW_DIFF_LABEL[boss.kind];
  twTabs(document.getElementById("twDiff"), ["normal", "hard"].map(d => ({ value: d, label: labels[d], disabled: !boss.diffs[d] })), twState.diff, v => twSelect({ diff: v }));
  const forms = twDiff().forms;
  document.getElementById("twFormRow").style.display = forms.length > 1 ? "block" : "none";
  twTabs(document.getElementById("twForm"), forms.map((f, i) => ({ value: String(i), label: `第${i + 1}形態(${f.types_en.map(t => ELEMENT_EN_TO_JP[t]).join("・") || "属性なし"})` })), String(twState.form), v => twSelect({ form: Number(v) }));
  const players = Object.keys(TOWER_TEAM_DATA.hpMult);
  twTabs(document.getElementById("twPlayers"), players.map(n => ({ value: n, label: n === "1" ? "ソロ" : `${n}人` })), String(twState.players), v => twSelect({ players: Number(v) }));
  document.getElementById("twBaseRow").style.display = boss.kind === "raid" ? "block" : "none";
  document.getElementById("twBase").value = twState.base;
  const box = twLoadBox();
  twTabs(document.getElementById("twSource"), [
    { value: "box", label: `自分のパルボックス(${box.cands.length}体)` },
    { value: "shared", label: `共有パルボックス${twShare.status === "ok" ? `(${twShare.box.cands.length}体)` : ""}` },
    { value: "example", label: "最大育成の例" },
  ], twState.source, v => twSelect({ source: v }));
  document.getElementById("twShareRow").style.display = twState.source === "shared" ? "block" : "none";
}

// 共有パルボックスを読む(読むだけ。書き込みはしない)。失敗・空・未設定は文で知らせ、計算例には切り替えない
function twShareStart(code){
  code = String(code || "").trim().toUpperCase();
  document.getElementById("twShareCode").value = code;
  const seq = ++twShare.seq;
  twShare.code = code; twShare.box = null; twShare.error = "";
  const err = !ROOM_CODE_RE.test(code) ? "合言葉は英数字6桁で入力してください。"
    : (typeof FIREBASE_CONFIG === "undefined" || !FIREBASE_CONFIG.apiKey) ? "共有パルボックスの設定がないため、読み込めません。"
    : (typeof firebase === "undefined" || !firebase.firestore) ? "共有の読み込み部品がまだ読み込めていません。少し待ってからもう一度押してください。" : "";
  if(err){ twShare.status = "error"; twShare.error = err; twSelect({}); return; }
  twShare.status = "loading";
  if(!twShare.db) twShare.db = firebase.initializeApp(FIREBASE_CONFIG, "towerApp").firestore();
  twShare.db.collection("palboxRooms").doc(code).collection("pals").get().then(snap => {
    if(seq !== twShare.seq) return; // 選び直された後の応答は捨てる
    twShare.box = towerParseBox(sanitizeUntrustedInstances(snap.docs.map(d => d.data())));
    twShare.status = "ok";
    localStorage.setItem(SHARED_ROOM_CODE_KEY, code);
    if(twState.source === "shared") twSelect({});
  }).catch(e => {
    if(seq !== twShare.seq) return;
    twShare.status = "error"; twShare.error = "読み込みに失敗しました: " + (e && e.message ? e.message : e);
    if(twState.source === "shared") twSelect({});
  });
  twSelect({});
}

// 選択を変える。ボス・難易度が合わなくなったら近い物に直す
function twSelect(patch){
  Object.assign(twState, patch);
  if(twState.source === "shared" && twShare.status === "idle"){
    const saved = localStorage.getItem(SHARED_ROOM_CODE_KEY);
    document.getElementById("twShareCode").value = saved && ROOM_CODE_RE.test(saved) ? saved : "";
    if(document.getElementById("twShareCode").value){ twShareStart(saved); return; } // 前に入った合言葉を使い回す
  }
  let boss = twBoss();
  if(!boss || boss.kind !== twState.kind){ boss = TW_BOSSES.find(b => b.kind === twState.kind); twState.bossId = boss.id; }
  if(!boss.diffs[twState.diff]) twState.diff = boss.diffs.hard ? "hard" : "normal";
  if(twState.form >= twDiff().forms.length) twState.form = 0;
  twRenderControls();
  clearTimeout(twTimer);
  document.getElementById("twResults").innerHTML = `<div class="tw-note">計算中…</div>`;
  twTimer = setTimeout(twCompute, 30);
}

function twPalIcon(pal){ return pal.icon ? `<img src="${pal.icon}" alt="">` : ""; }

function twActions(r){
  const kinds = new Set(r.slots.map(s => s.kind).concat(r.own.map(o => o.kind)));
  const steps = [];
  if(kinds.has("poison")) steps.push("毒矢を当てて毒にする(17秒で切れる。かけ直すたびに要る矢が増える)");
  if(kinds.has("burn")) steps.push("火矢を当てて炎上させる(15秒で切れる。かけ直すたびに要る矢が増える)");
  if(kinds.has("stack")) steps.push("銃を当て続ける(5秒当てないと減る)");
  if(r.ult || kinds.has("selfAtk")) steps.push("たまったらパートナースキル");
  return steps;
}

// ソウル強化(攻撃)の表示。未登録は0%で計算している(null)
function twSoulText(cand){ return cand.soul == null ? "ソウル未登録" : `ソウル攻撃+${cand.soul * TOWER_SOUL_PCT}%`; }

function twVerdict(r, boss){
  const res = r.res;
  if(res.killed){
    if(boss.kind === "tower") return `<div class="tw-verdict">${Math.round(res.t) <= TW_STEPS_SEC.fine ? "時間内に届く見込み" : "ぎりぎり"}</div>`;
    return "";
  }
  const pct = Math.min(99, Math.floor(res.frac * 100));
  return boss.kind === "tower"
    ? `<div class="tw-verdict ng">火力が足りない(600秒で約${pct}%)</div>`
    : `<div class="tw-verdict ng">600秒で約${pct}%(制限時間は未確認)</div>`;
}
function twTimeText(r, ctx){
  const mult = ctx.hpMult !== 1 ? `<small>ボスHP ×${ctx.hpMult}</small>` : "";
  return `<div class="tw-time">${r.res.killed ? `理論値 約${Math.round(r.res.t)}秒` : "計算上 600秒では届かない"}${mult}</div>`;
}

function twCard(r, i, ctx){
  const pal = r.pal, boss = ctx.boss;
  const sup = r.slots.map(s => `<div class="tw-sup">${twPalIcon(s.pal)}<div class="t">${escapeHtml(s.pal.name)} ★${s.cand.star}<span>${towerSupportText(s)}</span></div></div>`);
  r.own.forEach(o => sup.unshift(`<div class="tw-sup"><div class="t">自分自身の効果<span>${towerSupportText(o)}</span></div></div>`));
  while(sup.length < TOWER_SLOTS + r.own.length) sup.push(`<div class="tw-sup empty"><div class="t">空き: 好きなパル</div></div>`);
  const moves = r.moves.map(m => `${escapeHtml(m.name)}${typeBadge(ELEMENT_EN_TO_JP[m.element] || "無")}`).join(" / ");
  const steps = twActions(r);
  const nick = r.cand.nickname ? ` <span style="color:var(--parchment-dim);font-size:11px;">(${escapeHtml(r.cand.nickname)})</span>` : "";
  return `<div class="party-card tw-card">
    <div class="pc-head"><span class="tw-rank">${i + 1}</span>${twPalIcon(pal)}
      <div><div class="pc-name">${escapeHtml(pal.name)}${nick}</div><div class="pc-name-en">Lv${r.cand.lv} ★${r.cand.star} ${twSoulText(r.cand)}</div></div></div>
    ${twTimeText(r, ctx)}${twVerdict(r, boss)}
    <div class="tw-h">支援(手持ち4体)</div>${sup.join("")}
    <div class="tw-h">使う技</div><div class="tw-list">${moves}${r.ult ? `<br>パートナースキル: ${escapeHtml(r.ult.name)}` : ""}</div>
    ${steps.length ? `<div class="tw-h">動き方</div><div class="tw-list">${steps.map((s, k) => `${k + 1}. ${s}`).join("<br>")}</div>` : ""}
  </div>`;
}

// 次の候補(小さく): 名前・時間・支援の名前だけ
function twSmallCard(r, i, ctx){
  const sup = r.slots.map(s => escapeHtml(s.pal.name)).join("・") || "支援なし";
  return `<div class="party-card tw-card tw-small">
    <div class="pc-head"><span class="tw-rank">${i + 1}</span>${twPalIcon(r.pal)}
      <div><div class="pc-name">${escapeHtml(r.pal.name)}</div><div class="pc-name-en">Lv${r.cand.lv} ★${r.cand.star} ${twSoulText(r.cand)}</div></div></div>
    ${twTimeText(r, ctx)}<div class="tw-list">支援: ${sup}</div>
  </div>`;
}

// 拠点に出すパル: 同じ育ち・同じ技の個体は「×n」にまとめる。割合は全体のダメージに占める分
function twBaseBlock(r, want){
  const groups = new Map();
  r.base.forEach(b => {
    const key = [b.cand.dexId, b.cand.lv, b.cand.star, b.cand.soul, b.moves.map(m => m.asset).join()].join("|");
    const g = groups.get(key) || { b, n: 0, share: 0 };
    g.n++; g.share += b.share;
    groups.set(key, g);
  });
  const rows = [...groups.values()].map(g => {
    const moves = g.b.moves.map(m => `${escapeHtml(m.name)}${typeBadge(ELEMENT_EN_TO_JP[m.element] || "無")}`).join(" / ");
    const nick = g.n === 1 && g.b.cand.nickname ? ` <span style="color:var(--parchment-dim);font-size:11px;">(${escapeHtml(g.b.cand.nickname)})</span>` : "";
    return `<div class="tw-brow">${twPalIcon(g.b.pal)}
      <div class="t"><b>${escapeHtml(g.b.pal.name)}${g.n > 1 ? ` ×${g.n}` : ""}</b>${nick}
        <span>Lv${g.b.cand.lv} ★${g.b.cand.star} ${twSoulText(g.b.cand)}</span><span>${moves || "技なし"}</span></div>
      <div class="tw-share">${(g.share * 100).toFixed(g.share < 0.095 ? 1 : 0)}%</div></div>`;
  }).join("");
  const short = want - r.base.length;
  return `<div class="tw-basebox"><div class="tw-big">拠点に出すパル(${r.base.length}体)</div>
    <div class="tw-list">数字は、全体のダメージに占める割合です(倒すまでの合計)。拠点のパルは、手持ちの支援やパートナースキルの効果を受けません。</div>
    ${rows || `<div class="tw-list">なし</div>`}
    ${short > 0 ? `<div class="tw-vacant">あと${short}体分の空き(手持ちのパルが足りません)</div>` : ""}</div>`;
}

// 計算できない時(共有が未入室・読み込み中・失敗・空など)は文だけ出して、計算例には切り替えない
function twShowOnly(html){
  document.getElementById("twMsg").innerHTML = `<div class="tw-msg">${html}</div>`;
  document.getElementById("twTarget").innerHTML = "";
  document.getElementById("twResults").innerHTML = "";
}

function twCompute(){
  twComputed = true;
  const boss = twBoss(), diff = twDiff(), form = diff.forms[twState.form];
  const raid = boss.kind === "raid";
  const msg = document.getElementById("twMsg");
  let cands, notes = [], parsed = null;
  if(twState.source === "example"){
    cands = twExample(raid ? twState.base + 1 : 1); // レイドは拠点パルに同じ種族を何体でも置ける
    notes.push("「最大育成の例」は全種 Lv80・★4・個体値100・ソウル攻撃+60%(20段階)で固定です。");
  } else if(twState.source === "shared"){
    if(twShare.status === "loading") return twShowOnly("共有パルボックスを読み込み中…");
    if(twShare.status === "error") return twShowOnly(escapeHtml(twShare.error));
    if(twShare.status !== "ok") return twShowOnly("共有パルボックスの合言葉(英数字6桁)を入れて「読み込む」を押してください。");
    parsed = twShare.box;
    if(!parsed.total) return twShowOnly(`合言葉「${escapeHtml(twShare.code)}」の共有パルボックスにはパルがいません(合言葉が違うかもしれません)。`);
    if(!parsed.cands.length) return twShowOnly(`${parsed.total}体の登録がありましたが、使える個体がありませんでした。`);
    cands = parsed.cands;
    notes.push(`合言葉「${escapeHtml(twShare.code)}」の共有パルボックス(${parsed.cands.length}体)で計算しています。`);
  } else {
    parsed = twLoadBox();
    cands = parsed.cands;
    if(cands.length === 0){
      notes.push(`パルボックスに登録すると手持ちで計算できます。<a href="palworld_palbox.html">パルボックスを開く</a>`);
      if(parsed.total) notes.push(`${parsed.total}体の登録がありましたが、使える個体がありませんでした。`);
      cands = twExample(raid ? twState.base + 1 : 1);
      notes.push("下の結果は「最大育成の例」の計算です(ソウル攻撃+60%で固定)。");
    }
  }
  if(parsed){
    if(parsed.unknownLevel) notes.push(`レベル不明の${parsed.unknownLevel}体は計算から除いています。`);
    if(parsed.unknownPal) notes.push(`図鑑にない${parsed.unknownPal}体は計算から除いています。`);
    if(parsed.noSouls && parsed.cands.length) notes.push(`ソウル強化が未登録の${parsed.noSouls}体は0%で計算しています。セーブデータを読み込み直すか、<a href="palworld_palbox.html">パルボックス</a>で1体ずつ入力できます。`);
  }
  msg.innerHTML = notes.length ? `<div class="tw-msg">${notes.join("<br>")}</div>` : "";
  const hpMult = boss.kind === "tower" ? TOWER_TEAM_DATA.hpMult[twState.players] : 1;
  const hp = Math.round(diff.hp * hpMult);
  const target = { types_en: form.types_en, def: form.def, hp, resist: boss.resist };
  const t0 = performance.now();
  const results = towerSearch(cands, target, { players: twState.players, baseCount: raid ? twState.base : 0 });
  const ms = Math.round(performance.now() - t0);
  const types = form.types_en.map(t => typeBadge(ELEMENT_EN_TO_JP[t])).join("") || "属性なし";
  document.getElementById("twTarget").innerHTML =
    `${escapeHtml(boss.name)}(${TW_DIFF_LABEL[boss.kind][twState.diff]} Lv${diff.level}) ・ 属性 ${types} ・ 実質HP <b>${hp.toLocaleString()}</b>${hpMult !== 1 ? `(ソロの×${hpMult})` : ""} ・ 防御 <b>${form.def}</b>`
    + (diff.rough ? `<br>手・頭・本体のHPの合計で計算しています(部位ごとの当たり方は入れていないため、目安が粗いです)。` : "")
    + (raid ? `<br>人数でHPが増えるかはデータに記載がありません(増やしていません)。` : "")
    + ` <span style="font-size:10.5px;">計算 ${ms}ms</span>`;
  const ctx = { boss, hpMult };
  let html;
  if(!results.length) html = `<div class="tw-note">計算できる個体がありません。</div>`;
  else if(raid){
    // レイド: 拠点パルが主役。手持ち(火力役+支援4体)は最良の1つを大きく、次の候補2つは小さく
    html = twBaseBlock(results[0], twState.base)
      + `<div class="tw-sub">手持ち(5体) ・ 全体のダメージの${Math.round(results[0].mainShare * 100)}%</div>`
      + twCard(results[0], 0, ctx)
      + (results.length > 1 ? `<div class="tw-sub">次の候補</div>` + results.slice(1, 3).map((r, i) => twSmallCard(r, i + 1, ctx)).join("") : "");
  } else html = results.map((r, i) => twCard(r, i, ctx)).join("");
  document.getElementById("twResults").innerHTML = html;
}

document.getElementById("twShareLoad").addEventListener("click", () => twShareStart(document.getElementById("twShareCode").value));
document.getElementById("twShareCode").addEventListener("keydown", e => { if(e.key === "Enter") twShareStart(e.target.value); });
// 拠点に出す数: 1〜50に丸めて覚える。数字でなければ元の値に戻す
document.getElementById("twBase").addEventListener("change", e => {
  const n = Math.floor(Number(e.target.value));
  if(!Number.isFinite(n) || e.target.value === ""){ e.target.value = twState.base; return; }
  const v = Math.min(TW_BASE_MAX, Math.max(1, n));
  try { localStorage.setItem(TW_BASE_KEY, String(v)); } catch(err){ /* 保存できなくても計算は続ける */ }
  twSelect({ base: v });
});

// #tower / #boss=<id>&diff=<normal|hard>。変な値でも落ちない
function twApplyHash(){
  const h = location.hash.replace(/^#/, "");
  if(!h) return;
  let patch = null;
  try {
    const q = new URLSearchParams(h);
    const id = q.get("boss"), diff = q.get("diff");
    const b = TW_BOSSES.find(x => x.id === id);
    if(b) patch = { kind: b.kind, bossId: b.id, ...(diff === "normal" || diff === "hard" ? { diff } : {}) };
  } catch(e){ /* 無視 */ }
  if(!patch && h !== "tower") return;
  document.querySelector('.mode-tab[data-mode="tower"]').click();
  twSelect(patch || {});
}
document.querySelector('.mode-tab[data-mode="tower"]').addEventListener("click", () => { if(!twComputed) twSelect({}); });
window.addEventListener("hashchange", twApplyHash);
twRenderControls();
twApplyHash();
