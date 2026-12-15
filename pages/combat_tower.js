// ボス編成(手持ち): 画面。計算は shared/tower-team.js、データは game_data/tower_team_data.js。
// 手持ちは localStorage "palworldBoxInstances" を読むだけ(書き込まない)。

const TW_BOSSES = TOWER_TEAM_DATA.bosses;
const TW_DIFF_LABEL = { tower: { normal: "通常", hard: "ハード" }, raid: { normal: "通常", hard: "極" } };
const TW_STEPS_SEC = { fine: 300, limit: 600 };
const twState = { kind: "tower", bossId: "tower-1", diff: "hard", form: 0, players: 1, soul: 0, base: 15, source: "box" };
let twTimer = null, twExample = null, twComputed = false;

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
  const box = twLoadBox();
  twTabs(document.getElementById("twSource"), [
    { value: "box", label: `自分のパルボックス(${box.cands.length}体)` }, { value: "example", label: "最大育成の例" },
  ], twState.source, v => twSelect({ source: v }));
}

// 選択を変える。ボス・難易度が合わなくなったら近い物に直す
function twSelect(patch){
  Object.assign(twState, patch);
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
  if(kinds.has("poison")) steps.push("毒矢を当てて毒にする");
  if(kinds.has("burn")) steps.push("火矢を当てて炎上させる");
  if(kinds.has("stack")) steps.push("銃を当て続ける(5秒当てないと減る)");
  if(r.ult) steps.push("たまったらパートナースキル");
  return steps;
}

function twCard(r, i, ctx){
  const res = r.res, pal = r.pal, boss = ctx.boss;
  const sec = Math.round(res.t);
  let verdict = "";
  if(res.killed){
    if(boss.kind === "tower") verdict = `<div class="tw-verdict">${sec <= TW_STEPS_SEC.fine ? "時間内に届く見込み" : "ぎりぎり"}</div>`;
  } else {
    const pct = Math.min(99, Math.floor(res.frac * 100));
    verdict = boss.kind === "tower"
      ? `<div class="tw-verdict ng">火力が足りない(600秒で約${pct}%)</div>`
      : `<div class="tw-verdict ng">600秒で約${pct}%(制限時間は未確認)</div>`;
  }
  const timeText = res.killed ? `計算上 約${sec}秒` : "計算上 600秒では届かない";
  const mult = ctx.hpMult !== 1 ? `<small>ボスHP ×${ctx.hpMult}</small>` : "";
  const sup = r.slots.map(s => `<div class="tw-sup">${twPalIcon(s.pal)}<div class="t">${escapeHtml(s.pal.name)} ★${s.cand.star}<span>${towerSupportText(s)}</span></div></div>`);
  r.own.forEach(o => sup.unshift(`<div class="tw-sup"><div class="t">自分自身の効果<span>${towerSupportText(o)}</span></div></div>`));
  while(sup.length < TOWER_SLOTS + r.own.length) sup.push(`<div class="tw-sup empty"><div class="t">空き: 好きなパル</div></div>`);
  const moves = r.moves.map(m => `${escapeHtml(m.name)}${typeBadge(ELEMENT_EN_TO_JP[m.element] || "無")}`).join(" / ");
  const steps = twActions(r);
  const nick = r.cand.nickname ? ` <span style="color:var(--parchment-dim);font-size:11px;">(${escapeHtml(r.cand.nickname)})</span>` : "";
  let baseHtml = "";
  if(boss.kind === "raid"){
    const counts = new Map();
    r.base.forEach(b => counts.set(b.pal.name, (counts.get(b.pal.name) || 0) + 1));
    baseHtml = `<div class="tw-h">拠点に置くパル(${r.base.length}体)</div><div class="tw-list">${r.base.length ? [...counts].map(([n, c]) => `${escapeHtml(n)}×${c}`).join("、") : "なし"}</div>`;
  }
  return `<div class="party-card tw-card">
    <div class="pc-head"><span class="tw-rank">${i + 1}</span>${twPalIcon(pal)}
      <div><div class="pc-name">${escapeHtml(pal.name)}${nick}</div><div class="pc-name-en">Lv${r.cand.lv} ★${r.cand.star}</div></div></div>
    <div class="tw-time">${timeText}${mult}</div>${verdict}
    <div class="tw-h">${boss.kind === "raid" ? "出すパル+手持ち4体" : "支援(手持ち4体)"}</div>${sup.join("")}
    <div class="tw-h">使う技</div><div class="tw-list">${moves}${r.ult ? `<br>パートナースキル: ${escapeHtml(r.ult.name)}` : ""}</div>
    ${steps.length ? `<div class="tw-h">動き方</div><div class="tw-list">${steps.map((s, k) => `${k + 1}. ${s}`).join("<br>")}</div>` : ""}
    ${baseHtml}
  </div>`;
}

function twCompute(){
  twComputed = true;
  const boss = twBoss(), diff = twDiff(), form = diff.forms[twState.form];
  const box = twLoadBox();
  const msg = document.getElementById("twMsg");
  let cands = box.cands, notes = [];
  if(twState.source === "box"){
    if(box.cands.length === 0){
      notes.push(`パルボックスに登録すると手持ちで計算できます。<a href="palworld_palbox.html">パルボックスを開く</a>`);
      if(box.total) notes.push(`${box.total}体の登録がありましたが、使える個体がありませんでした。`);
      twExample = twExample || towerExampleCands();
      cands = twExample;
      notes.push("下の結果は「最大育成の例」の計算です(攻撃の魂は60%で固定)。");
    }
    if(box.unknownLevel) notes.push(`レベル不明の${box.unknownLevel}体は計算から除いています。`);
    if(box.unknownPal) notes.push(`図鑑にない${box.unknownPal}体は計算から除いています。`);
  } else {
    twExample = twExample || towerExampleCands();
    cands = twExample;
    notes.push("「最大育成の例」は攻撃の魂60%で固定です(上のスライダーは自分のパルボックスの時だけ効きます)。");
  }
  msg.innerHTML = notes.length ? `<div class="tw-msg">${notes.join("<br>")}</div>` : "";
  const hpMult = boss.kind === "tower" ? TOWER_TEAM_DATA.hpMult[twState.players] : 1;
  const hp = Math.round(diff.hp * hpMult);
  const target = { types_en: form.types_en, def: form.def, hp };
  const t0 = performance.now();
  const results = towerSearch(cands, target, { soulPct: cands === twExample ? TL_SOUL_PCT : twState.soul, players: twState.players, baseCount: boss.kind === "raid" ? twState.base : 0 });
  const ms = Math.round(performance.now() - t0);
  const types = form.types_en.map(t => typeBadge(ELEMENT_EN_TO_JP[t])).join("") || "属性なし";
  document.getElementById("twTarget").innerHTML =
    `${escapeHtml(boss.name)}(${TW_DIFF_LABEL[boss.kind][twState.diff]} Lv${diff.level}) ・ 属性 ${types} ・ 実質HP <b>${hp.toLocaleString()}</b>${hpMult !== 1 ? `(ソロの×${hpMult})` : ""} ・ 防御 <b>${form.def}</b>`
    + (diff.rough ? `<br>手・頭・本体のHPの合計で計算しています(部位ごとの当たり方は入れていないため、目安が粗いです)。` : "")
    + (boss.kind === "raid" ? `<br>人数でHPが増えるかはデータに記載がありません(増やしていません)。` : "")
    + ` <span style="font-size:10.5px;">計算 ${ms}ms</span>`;
  document.getElementById("twResults").innerHTML = results.length
    ? results.map((r, i) => twCard(r, i, { boss, hpMult })).join("")
    : `<div class="tw-note">計算できる個体がありません。</div>`;
}

document.getElementById("twSoul").addEventListener("input", e => { document.getElementById("twSoulVal").textContent = `+${e.target.value}%`; });
document.getElementById("twSoul").addEventListener("change", e => twSelect({ soul: Number(e.target.value) }));
document.getElementById("twBase").addEventListener("input", e => { document.getElementById("twBaseVal").textContent = `${e.target.value}体`; });
document.getElementById("twBase").addEventListener("change", e => twSelect({ base: Number(e.target.value) }));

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
