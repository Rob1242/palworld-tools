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
const twState = { kind: "tower", bossId: "tower-1", diff: "hard", form: 0, players: 1, base: twLoadBase(), source: "box", mode: "pick" }; // mode: pick=おすすめ編成を出す / check=自分の編成を診断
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
  twTabs(document.getElementById("twMode"), [{ value: "pick", label: "おすすめ編成を出す" }, { value: "check", label: "自分の編成を診断" }], twState.mode, v => { if(v !== twState.mode) twSelect({ mode: v }); });
  document.getElementById("twPickView").style.display = twState.mode === "pick" ? "block" : "none";
  document.getElementById("twCheckView").style.display = twState.mode === "check" ? "block" : "none";
  document.getElementById("ckCaveat").style.display = twState.mode === "check" ? "inline" : "none";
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
  document.getElementById("twBaseRow").style.display = boss.kind === "raid" && twState.mode === "pick" ? "block" : "none";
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
  if(twState.mode === "check"){ twComputed = true; ckRender(); return; }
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

// ===== 自分の編成を診断(塔ボスだけ) =====
// 入力は localStorage "palworldTowerTeam" に保存する。個体は {uid, src:"box"|"shared"}、手持ちにない種族は {dex}(育ちは全部共通で growth)。
// 壊れた保存内容・知らない種族やアクセサリー・いなくなった個体は、落とさずにその枠を空にする。
const CK_KEY = "palworldTowerTeam";
const CK_PALS = 5, CK_GEAR = TOWER_GEAR_MAX;
const TW_GEAR = TOWER_TEAM_DATA.gear || [];
const CK_VERDICTS = [[0.45, "余裕あり", "ok"], [0.75, "ギリギリ", "tight"], [1, "厳しい", "hard"], [Infinity, "火力が足りない", "ng"]];
let ck = ckLoad(), ckPick = null, ckSeq = 0, ckScope = "own", ckAllMemo = { key: "", list: [] };

function ckLoad(){
  const out = { pals: Array(CK_PALS).fill(null), gear: Array(CK_GEAR).fill(null), growth: { lv: 80, star: 4, soul: 0, pas: "rec" } };
  let o = null;
  try { o = JSON.parse(localStorage.getItem(CK_KEY)); } catch(e){ return out; }
  if(!o || typeof o !== "object") return out;
  const num = (v, lo, hi, d) => { const n = v == null ? NaN : Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  if(Array.isArray(o.pals)) o.pals.slice(0, CK_PALS).forEach((s, i) => {
    if(!s || typeof s !== "object") return;
    if(typeof s.uid === "string" && (s.src === "box" || s.src === "shared")) out.pals[i] = { uid: s.uid.slice(0, 100), src: s.src };
    else if(typeof s.dex === "string" && towerPal(s.dex)) out.pals[i] = { dex: s.dex };
  });
  if(Array.isArray(o.gear)) o.gear.slice(0, CK_GEAR).forEach((a, i) => {
    if(typeof a === "string" && TW_GEAR.some(g => g.asset === a) && !out.gear.includes(a)) out.gear[i] = a;
  });
  const g = o.growth && typeof o.growth === "object" ? o.growth : {};
  out.growth = { lv: num(g.lv, 1, 80, 80), star: num(g.star, 0, 4, 4), soul: num(g.soul, 0, 20, 0), pas: g.pas === "none" ? "none" : "rec" };
  return out;
}
function ckSave(){ try { localStorage.setItem(CK_KEY, JSON.stringify(ck)); } catch(e){ /* 保存できなくても計算は続ける */ } }

// 手持ちにない種族: 個体値100固定・共通の育ち
function ckSpeciesCand(dex){
  const pal = towerPal(dex), g = ck.growth;
  return { uid: "pk" + pal.dex_id, dexId: pal.dex_id, lv: g.lv, star: g.star, iv: 100, soul: g.soul,
    passives: g.pas === "rec" ? pickBestPresetForTypes(pal.types_en) : [], activeSkills: [], nickname: "" };
}
// 今の「使う手持ち」の個体(診断の選ぶ欄と、次に変えるなら の候補に使う)
function ckSourceCands(){
  if(twState.source === "box") return twLoadBox().cands;
  if(twState.source === "shared" && twShare.status === "ok") return twShare.box.cands;
  return [];
}
// 枠 → 個体。共有がまだ読み込めていない枠は残す(null を返すだけ)。見つからない個体の枠は空にする
function ckResolve(){
  const own = twLoadBox().cands, sh = twShare.status === "ok" ? twShare.box.cands : null;
  let changed = false;
  const pals = ck.pals.map((s, i) => {
    if(!s) return null;
    if(s.dex) return ckSpeciesCand(s.dex);
    const list = s.src === "box" ? own : sh;
    if(!list) return null;
    const c = list.find(x => x.uid === s.uid);
    if(!c){ ck.pals[i] = null; changed = true; }
    return c || null;
  });
  if(changed) ckSave();
  return pals;
}
function ckAllCands(){
  const key = JSON.stringify(ck.growth);
  if(ckAllMemo.key !== key) ckAllMemo = { key, list: COMBAT_PAL_DATA.filter(p => !RANKING_EXCLUDE_DEX_IDS.has(p.dex_id)).map(p => ckSpeciesCand(p.dex_id)) };
  return ckAllMemo.list;
}

function ckGearText(g){
  const parts = [];
  if(g.atk) parts.push(`パルの攻撃+${g.atk}%`);
  Object.keys(g.el).forEach(k => parts.push(`${ELEMENT_EN_TO_JP[k] || k}+${g.el[k]}%`));
  return parts.join("・");
}
function ckGear(asset){ return TW_GEAR.find(g => g.asset === asset); }
function ckTimeText(r){ return r.res.killed ? `${Math.round(r.res.t)}秒` : `届かない(600秒で約${Math.min(99, Math.floor(r.res.frac * 100))}%)`; }

// 例: ベラルージュ・レイバーン・ナイトロット・モノクローナ + 冥王の指揮棒・ワンフーのエンブレム
function ckExample(){
  const dex = n => (COMBAT_PAL_DATA.find(p => p.name === n) || {}).dex_id;
  ck.pals = ["ベラルージュ", "レイバーン", "ナイトロット", "モノクローナ"].map(n => dex(n) ? { dex: dex(n) } : null);
  while(ck.pals.length < CK_PALS) ck.pals.push(null);
  ck.gear = ["Otomo_ATDark_ElementBoost_1", "Accessory_PPAT_1"].filter(a => ckGear(a));
  while(ck.gear.length < CK_GEAR) ck.gear.push(null);
}

function ckSlotHtml(i, c, s){
  if(!s) return `<div class="ck-slot empty ${ckPick && ckPick.kind === "pal" && ckPick.i === i ? "open" : ""}"><button class="main" data-a="open-pal" data-i="${i}" type="button">+ パル${i + 1}を選ぶ</button></div>`;
  if(!c) return `<div class="ck-slot empty"><button class="main" data-a="open-pal" data-i="${i}" type="button">共有パルボックスの読み込み待ち</button><button class="ck-x" data-a="clear-pal" data-i="${i}" type="button" aria-label="パル${i + 1}を外す">×</button></div>`;
  const pal = towerPal(c.dexId);
  const nick = c.nickname ? `(${escapeHtml(c.nickname)})` : "";
  return `<div class="ck-slot ${ckPick && ckPick.kind === "pal" && ckPick.i === i ? "open" : ""}"><button class="main" data-a="open-pal" data-i="${i}" type="button">${twPalIcon(pal)}<div class="t">${escapeHtml(pal.name)}${nick}<span>Lv${c.lv} ★${c.star} ${s.dex ? "個体値100" : twSoulText(c)}</span></div></button><button class="ck-x" data-a="clear-pal" data-i="${i}" type="button" aria-label="${escapeHtml(pal.name)}を外す">×</button></div>`;
}
function ckGearSlotHtml(i, a){
  const g = a && ckGear(a);
  if(!g) return `<div class="ck-slot empty ${ckPick && ckPick.kind === "gear" && ckPick.i === i ? "open" : ""}"><button class="main" data-a="open-gear" data-i="${i}" type="button">+ アクセサリー${i + 1}を選ぶ</button></div>`;
  return `<div class="ck-slot ${ckPick && ckPick.kind === "gear" && ckPick.i === i ? "open" : ""}"><button class="main" data-a="open-gear" data-i="${i}" type="button"><img src="${g.icon}" alt=""><div class="t">${escapeHtml(g.name)}<span>${ckGearText(g)}</span></div></button><button class="ck-x" data-a="clear-gear" data-i="${i}" type="button" aria-label="${escapeHtml(g.name)}を外す">×</button></div>`;
}

function ckRenderInput(cands){
  const el = document.getElementById("ckInput"), gr = ck.growth;
  const empty = !ck.pals.some(Boolean) && !ck.gear.some(Boolean);
  const opts = (n, cur, f) => Array.from({ length: n }, (_, k) => `<option value="${k}" ${k === cur ? "selected" : ""}>${f(k)}</option>`).join("");
  el.innerHTML = `<h2>自分の編成</h2>
    ${empty ? `<div class="tw-msg">使っているパルを入れてください。<button class="auto-btn" data-a="example" type="button" style="margin-left:8px;">例を入れる</button></div>` : ""}
    <div class="tw-h">パル(最大5体。枠を押すと選べます)</div>
    <div class="ck-slots">${cands.map((c, i) => ckSlotHtml(i, c, ck.pals[i])).join("")}</div>
    <div class="tw-h">アクセサリー(最大4個。同じ物は2つ選べません)</div>
    <div class="ck-slots">${ck.gear.map((a, i) => ckGearSlotHtml(i, a)).join("")}</div>
    <div class="tw-h">手持ちにない種族を選んだ時の育ち(全部に共通。個体値は100で固定です)</div>
    <div class="ck-grow">
      <label>Lv<input type="number" id="ckLv" min="1" max="80" step="1" value="${gr.lv}" inputmode="numeric"></label>
      <label>★(濃縮)<select id="ckStar">${opts(5, gr.star, k => "★" + k)}</select></label>
      <label>ソウル攻撃の段階<select id="ckSoul" class="wide">${opts(21, gr.soul, k => k + "段階 +" + k * TOWER_SOUL_PCT + "%")}</select></label>
      <label>パッシブ<select id="ckPas" class="wide"><option value="rec" ${gr.pas === "rec" ? "selected" : ""}>おすすめ4つ</option><option value="none" ${gr.pas === "none" ? "selected" : ""}>なし</option></select></label>
    </div>
    <div id="ckPicker"></div>`;
  ckRenderPicker();
}

// 選ぶ欄。パルは手持ちの個体を先に、その下に全種。名前で絞り込める
function ckRenderPicker(){
  const el = document.getElementById("ckPicker");
  if(!ckPick){ el.innerHTML = ""; return; }
  const gearMode = ckPick.kind === "gear";
  el.innerHTML = `<div class="ck-picker"><div class="head">
      <label for="ckQ" style="font-size:12px;color:var(--parchment-dim);">${gearMode ? `アクセサリー${ckPick.i + 1}を選ぶ` : `パル${ckPick.i + 1}を選ぶ`}(名前で絞り込み)</label>
      <input type="text" id="ckQ" value="${escapeHtml(ckPick.q)}" autocomplete="off" placeholder="${gearMode ? "例: 指揮棒" : "例: ネモフィ"}">
      <button class="auto-btn" data-a="close-pick" type="button">閉じる</button></div>
    <div class="ck-list" id="ckList"></div></div>`;
  const q = document.getElementById("ckQ");
  q.addEventListener("input", () => { ckPick.q = q.value; ckRenderList(); });
  ckRenderList();
}
function ckRenderList(){
  const q = ckPick.q.trim().toLowerCase(), list = document.getElementById("ckList");
  if(ckPick.kind === "gear"){
    const hit = TW_GEAR.filter(g => !q || g.name.toLowerCase().includes(q));
    list.innerHTML = hit.map(g => `<button class="ck-pick" data-a="pick-gear" data-asset="${g.asset}" type="button" ${ck.gear.includes(g.asset) ? "disabled" : ""}><img src="${g.icon}" alt=""><div class="t">${escapeHtml(g.name)}<span>${ckGearText(g)}${ck.gear.includes(g.asset) ? "(選択済み)" : ""}</span></div></button>`).join("") || `<div class="tw-note">見つかりません</div>`;
    return;
  }
  const used = new Set(ck.pals.filter(s => s && s.uid).map(s => s.src + ":" + s.uid));
  const mine = ckSourceCands().filter(c => { const p = towerPal(c.dexId); return !q || p.name.toLowerCase().includes(q) || c.nickname.toLowerCase().includes(q); });
  const species = COMBAT_PAL_DATA.filter(p => !q || p.name.toLowerCase().includes(q) || (p.en_name || "").toLowerCase().includes(q));
  const MAX_MINE = 40, MAX_SP = 60;
  const src = twState.source === "shared" ? "shared" : "box";
  let html = "";
  if(mine.length) html += `<div class="grp">手持ちの個体(${mine.length}体)</div>` + mine.slice(0, MAX_MINE).map(c => {
    const pal = towerPal(c.dexId);
    return `<button class="ck-pick" data-a="pick-uid" data-uid="${escapeHtml(c.uid)}" data-src="${src}" type="button" ${used.has(src + ":" + c.uid) ? "disabled" : ""}>${twPalIcon(pal)}<div class="t">${escapeHtml(pal.name)}${c.nickname ? `(${escapeHtml(c.nickname)})` : ""}<span>Lv${c.lv} ★${c.star} ${twSoulText(c)}</span></div></button>`;
  }).join("") + (mine.length > MAX_MINE ? `<div class="tw-note">ほか${mine.length - MAX_MINE}体。名前で絞り込んでください。</div>` : "");
  html += `<div class="grp">全種(育ちは上の共通の設定)</div>` + species.slice(0, MAX_SP).map(p =>
    `<button class="ck-pick" data-a="pick-dex" data-dex="${p.dex_id}" type="button">${twPalIcon(p)}<div class="t">${escapeHtml(p.name)}</div></button>`).join("")
    + (species.length > MAX_SP ? `<div class="tw-note">ほか${species.length - MAX_SP}種。名前で絞り込んでください。</div>` : "") + (!species.length ? `<div class="tw-note">見つかりません</div>` : "");
  list.innerHTML = html;
}

function ckStepText(st){
  const nm = x => st.type === "pal" ? towerPal(x.dexId).name : x.name;
  return st.type === "pal"
    ? (st.remove ? `${nm(st.remove)} → ${nm(st.add)}` : `空きに ${nm(st.add)} を入れる`)
    : (st.remove ? `アクセサリー: ${nm(st.remove)} → ${nm(st.add)}` : `アクセサリーの空きに ${nm(st.add)}`);
}
function ckStepEffect(st){
  if(st.type === "gear") return ckGearText(st.add);
  const r = st.after.r;
  if(r.cand.uid === st.add.uid) return "このパルが火力役になります";
  const sl = r.slots.find(x => x.cand.uid === st.add.uid);
  return sl ? towerSupportText(sl) : "";
}

function ckRender(){
  const seq = ++ckSeq;
  const raid = twBoss().kind === "raid";
  const input = document.getElementById("ckInput"), out = document.getElementById("ckResult"), msg = document.getElementById("ckMsg");
  if(raid){
    input.style.display = "none"; msg.innerHTML = ""; out.innerHTML = `<div class="tw-msg">診断は塔ボスだけです。レイドは拠点のパルが主役なので、「おすすめ編成を出す」を使ってください。</div>`;
    return;
  }
  input.style.display = "block";
  let note = "";
  if(twState.source === "shared"){
    if(twShare.status === "loading") note = "共有パルボックスを読み込み中…";
    else if(twShare.status === "error") note = escapeHtml(twShare.error);
    else if(twShare.status !== "ok") note = "共有パルボックスの合言葉(英数字6桁)を入れて「読み込む」を押すと、共有の個体を選べます。";
  } else if(twState.source === "box" && !ckSourceCands().length) note = `パルボックスに登録すると、手持ちの個体を選べます。<a href="palworld_palbox.html">パルボックスを開く</a>`;
  msg.innerHTML = note ? `<div class="tw-msg">${note}</div>` : "";
  const cands = ckResolve();
  ckRenderInput(cands);
  const pals = cands.filter(Boolean), gear = ck.gear.filter(Boolean);
  if(!pals.length){ out.innerHTML = ""; return; }

  const boss = twBoss(), diff = twDiff(), form = diff.forms[twState.form];
  const hpMult = TOWER_TEAM_DATA.hpMult[twState.players];
  const target = { types_en: form.types_en, def: form.def, hp: Math.round(diff.hp * hpMult), resist: boss.resist };
  const opt = { players: twState.players };
  const d = towerDiagnose(pals, gear, target, opt);
  if(!d){ out.innerHTML = `<div class="tw-msg">技を使えるパルがいないため、計算できません。</div>`; return; }
  const r = d.r, hit = d.needHit;
  const v = CK_VERDICTS.find(x => hit <= x[0]);
  const hitText = hit <= 1 ? `10分以内に倒すには、技の約${Math.ceil(hit * 100)}%を当てる必要があります。`
    : `技を全部当てても、10分では約${Math.floor(100 / hit)}%しか削れない計算です。`;
  const supUid = new Set(r.slots.map(s => s.cand.uid));
  const sup = r.own.map(o => `<div class="tw-sup"><div class="t">自分自身の効果<span>${towerSupportText(o)}</span></div></div>`)
    .concat(r.slots.map(s => `<div class="tw-sup">${twPalIcon(s.pal)}<div class="t">${escapeHtml(s.pal.name)} ★${s.cand.star}<span>${towerSupportText(s)}</span></div></div>`))
    .concat(pals.filter(c => c.uid !== r.cand.uid && !supUid.has(c.uid)).map(c => `<div class="tw-sup empty">${twPalIcon(towerPal(c.dexId))}<div class="t">${escapeHtml(towerPal(c.dexId).name)}<span>このボスでは、火力役の攻撃を上げません</span></div></div>`));
  const steps = twActions(r);
  const moves = r.moves.map(m => `${escapeHtml(m.name)}${typeBadge(ELEMENT_EN_TO_JP[m.element] || "無")}`).join(" / ");
  const types = form.types_en.map(t => typeBadge(ELEMENT_EN_TO_JP[t])).join("") || "属性なし";
  out.innerHTML = `<div class="section"><h2>診断</h2>
      <div class="tw-target">${escapeHtml(boss.name)}(${TW_DIFF_LABEL.tower[twState.diff]} Lv${diff.level}) ・ 属性 ${types} ・ 実質HP <b>${target.hp.toLocaleString()}</b>${hpMult !== 1 ? `(ソロの×${hpMult})` : ""} ・ 防御 <b>${form.def}</b></div>
      <div class="ck-top"><div class="ck-verdict ${v[2]}">${v[1]}</div>
        <div><div class="tw-time">${r.res.killed ? `理論値 約${Math.round(r.res.t)}秒` : "計算上 600秒では届かない"}</div><div class="tw-list">${hitText}</div></div></div>
      <div class="tw-h">火力役</div>
      <div class="tw-sup">${twPalIcon(r.pal)}<div class="t">${escapeHtml(r.pal.name)} Lv${r.cand.lv} ★${r.cand.star}<div class="tw-list">${moves}${r.ult ? `<br>パートナースキル: ${escapeHtml(r.ult.name)}` : ""}</div></div></div>
      <div class="tw-h">今の編成で効いている支援</div>${sup.join("") || `<div class="tw-list">なし</div>`}
      ${steps.length ? `<div class="tw-h">動き方</div><div class="tw-list">${steps.map((s, k) => `${k + 1}. ${s}`).join("<br>")}</div>` : ""}
    </div>
    <div class="section" id="ckSuggest"><h2>次に変えるなら</h2><div class="tw-note">計算中…</div></div>`;
  // 候補の計算は少し重いので、診断を先に出してから
  setTimeout(() => { if(seq === ckSeq) ckRenderSuggest(d, pals, gear, target, opt, seq); }, 30);
}

function ckRenderSuggest(d, pals, gear, target, opt, seq){
  const own = ckSourceCands(), useOwn = ckScope === "own" && own.length > 0;
  const pool = useOwn ? own : ckAllCands();
  const t0 = performance.now();
  const steps = towerSuggest(pals, gear, pool, target, opt);
  const ms = Math.round(performance.now() - t0);
  if(seq !== ckSeq) return;
  const el = document.getElementById("ckSuggest");
  if(!el) return;
  const tabs = own.length ? `<div class="dps-mode-tabs tw-tabs"><button class="dps-mode-tab ${useOwn ? "active" : ""}" data-a="scope" data-v="own" type="button">持っているパルから</button><button class="dps-mode-tab ${useOwn ? "" : "active"}" data-a="scope" data-v="all" type="button">全部のパルから</button></div>` : "";
  let prev = d.r;
  const list = steps.map((st, n) => {
    const html = `<div class="ck-step"><span class="tw-rank">${n + 1}</span><div class="t"><b>${escapeHtml(ckStepText(st))}</b>
        ${ckStepEffect(st) ? `<span>${ckStepEffect(st)}</span>` : ""}<span class="tm">${ckTimeText(prev)} → ${ckTimeText(st.after.r)}</span></div>
        <button class="auto-btn" data-a="apply" data-n="${n}" type="button">ここまで入れる</button></div>`;
    prev = st.after.r;
    return html;
  }).join("");
  el.innerHTML = `<h2>次に変えるなら</h2>${tabs}
    <div class="tw-note" style="margin:0 0 6px;">${useOwn ? "パルボックスの個体" : "全種(育ちは上の共通の設定)"}とアクセサリー全部から、1つずつ一番良くなる変更を選んでいます。アクセサリーは持っているか分からないので、いつも全部が候補です。 <span style="font-size:10.5px;">計算 ${ms}ms</span></div>
    ${list || `<div class="tw-list">この条件では、これ以上良くなる変更は見つかりませんでした。</div>`}`;
  window.ckLastSteps = steps; // 「ここまで入れる」用
  window.ckLastPool = pool;
}

// 「ここまで入れる」: その手までの編成を枠に戻す。残る物は今の枠のまま、増える物は空いた枠へ
function ckApply(n){
  const st = (window.ckLastSteps || [])[n];
  if(!st) return;
  const srcOf = new Map();
  window.ckLastPool.forEach(c => srcOf.set(c.uid, c.uid.startsWith("pk") ? { dex: c.dexId } : { uid: c.uid, src: twState.source === "shared" ? "shared" : "box" }));
  ckResolve().forEach((c, i) => { if(c && ck.pals[i]) srcOf.set(c.uid, ck.pals[i]); });
  const keep = new Set(st.pals.map(c => c.uid)), had = new Set();
  const cur = ckResolve();
  const next = ck.pals.map((s, i) => {
    if(s && cur[i] && keep.has(cur[i].uid)){ had.add(cur[i].uid); return s; }
    return null;
  });
  st.pals.forEach(c => { if(had.has(c.uid)) return; const k = next.indexOf(null); if(k >= 0 && srcOf.get(c.uid)) next[k] = srcOf.get(c.uid); });
  ck.pals = next;
  const g = ck.gear.map(a => a && st.gear.includes(a) ? a : null);
  st.gear.forEach(a => { if(!g.includes(a)) g[g.indexOf(null)] = a; });
  ck.gear = g;
  ckPick = null;
  ckSave(); ckRender();
}

function ckInit(){
  const root = document.getElementById("twCheckView");
  root.addEventListener("click", e => {
    const b = e.target.closest("[data-a]");
    if(!b || !root.contains(b)) return;
    const a = b.dataset.a, i = Number(b.dataset.i);
    if(a === "open-pal" || a === "open-gear"){
      const kind = a === "open-pal" ? "pal" : "gear";
      ckPick = ckPick && ckPick.kind === kind && ckPick.i === i ? null : { kind, i, q: "" };
      ckRenderInput(ckResolve()); const q = document.getElementById("ckQ"); if(q) q.focus();
      return;
    }
    if(a === "close-pick"){ ckPick = null; ckRenderInput(ckResolve()); return; }
    if(a === "clear-pal"){ ck.pals[i] = null; ckSave(); ckRender(); return; }
    if(a === "clear-gear"){ ck.gear[i] = null; ckSave(); ckRender(); return; }
    if(a === "example"){ ckExample(); ckSave(); ckRender(); return; }
    if(a === "scope"){ ckScope = b.dataset.v; ckRender(); return; }
    if(a === "apply"){ ckApply(Number(b.dataset.n)); return; }
    if(!ckPick) return;
    if(a === "pick-uid") ck.pals[ckPick.i] = { uid: b.dataset.uid, src: b.dataset.src };
    else if(a === "pick-dex") ck.pals[ckPick.i] = { dex: b.dataset.dex };
    else if(a === "pick-gear" && !ck.gear.includes(b.dataset.asset)) ck.gear[ckPick.i] = b.dataset.asset;
    else return;
    ckPick = null; ckSave(); ckRender();
  });
  root.addEventListener("change", e => {
    const t = e.target, gr = ck.growth;
    if(t.id === "ckLv"){ const n = Math.round(Number(t.value)); if(!Number.isFinite(n) || t.value === ""){ t.value = gr.lv; return; } gr.lv = Math.min(80, Math.max(1, n)); }
    else if(t.id === "ckStar") gr.star = Number(t.value);
    else if(t.id === "ckSoul") gr.soul = Number(t.value);
    else if(t.id === "ckPas") gr.pas = t.value === "none" ? "none" : "rec";
    else return;
    ckSave(); ckRender();
  });
}

// #tower / #boss=<id>&diff=<normal|hard>。変な値でも落ちない
function twApplyHash(){
  const h = location.hash.replace(/^#/, "");
  if(!h) return;
  let patch = null, check = false;
  try {
    const q = new URLSearchParams(h);
    const id = q.get("boss"), diff = q.get("diff");
    const b = TW_BOSSES.find(x => x.id === id);
    if(b) patch = { kind: b.kind, bossId: b.id, ...(diff === "normal" || diff === "hard" ? { diff } : {}) };
    check = q.has("check"); // #check / #check&boss=tower-1&diff=hard
  } catch(e){ /* 無視 */ }
  if(!patch && !check && h !== "tower") return;
  document.querySelector('.mode-tab[data-mode="tower"]').click();
  twSelect({ ...(patch || {}), mode: check ? "check" : "pick" });
}
document.querySelector('.mode-tab[data-mode="tower"]').addEventListener("click", () => { if(!twComputed) twSelect({}); });
window.addEventListener("hashchange", twApplyHash);
ckInit();
twRenderControls();
twApplyHash();
