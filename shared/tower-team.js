// 手持ちでボス編成(塔・レイド)の計算。画面(pages/combat_tower.js)と
// ボス攻略の計算例(scripts/build_boss_team_examples.mjs)が同じこのファイルを使う。式を二重に書かないため。
// 依存: combat-formula.js(computeStat / palDamage / 属性相性 / パッシブ)、COMBAT_PAL_DATA、COMBAT_PASSIVES_DATA、TOWER_TEAM_DATA。
//
// 計算の前提(画面の注記と同じ):
//  - 技は3秒ごとに1回、待ち時間が明けた中で一番痛い物を撃つ。当たらない・避けられる分は入れていない
//  - 攻撃%は全部足し算(パッシブ + 属性の攻撃強化 + 吸血 + 弾丸スタック + 時間制の自己強化)。自己強化も生データではパッシブと同じ ShotAttack
//  - 時間制の自己強化(テラナイトなど)は切れてから待ち時間が進むとする(発動直後から進むかは未確認。遅い方で計算)
//  - 炎上・毒・弾丸スタックはプレイヤー1人が矢と銃を持ち替えて出す(towerPlayer)。全部当たる前提
//  - 支援の効果は火力役にだけ効く(他の手持ちの火力は数えない)。拠点パルには効かない
//    (説明文は「手持ちにいる間、プレイヤーとパルが…」。出しているパルには効くが、拠点パルに届くかは未確認なので入れない)
//  - アクセサリー(opt.gear)の「パルの攻撃+%」「属性+%」は火力役にだけ足し算。同じ攻撃+%を2つ付けた時に両方効くかは実機で未確認
//  - ソウル強化は個体ごとの攻撃の段階(0〜20、1段階+3%)。未登録(soul=null)は0%

const TOWER_INTERVAL = 3;      // 秒。1回撃つ間隔
const TOWER_LIMIT = 600;       // 秒。塔の制限時間(BossInfoMap の BattleTimeLimit 全部600)
const TOWER_STACK_PER_SEC = 3; // ボルゼクスの弾丸スタックは1秒に3発当てる想定
const TOWER_STACK_MAX = 30;
const TOWER_STACK_HOLD = 5;    // 秒。最後に当ててからこれだけ経つと、毎秒3スタックずつ減る(銃のリロードはこれより短いので減らない)
const TOWER_BURN_SEC = 15, TOWER_POISON_SEC = 17; // 続く時間。wiki.gg Status Effects / allthings.how(2026-12-16確認)
// shortcut: 矢1本で1回目が付き、1本に2秒(装填・持ち替え込み)と仮定。蓄積値と装填時間が公開データに無いため。分かったら差し替える
const TOWER_ARROW_SEC = 2;
const TOWER_ARROW_MAX = 4;     // かけ直しに要る矢がこれを超えたら、矢をやめて銃だけにする
// shortcut: 上位40体・技9個までに絞る。手持ちが数千体でも1〜2秒で返すため。精度が足りなければここを増やす
const TOWER_SCREEN_TOP = 40;
const TOWER_MOVE_POOL = 9;
const TOWER_RESULTS = 5;
const TOWER_SLOTS = 4;         // 火力役のほかに連れていく手持ちの数
const TOWER_SOUL_PCT = 3;      // ソウル強化は1段階あたりの攻撃%

let _towerPalByDex = null, _towerSkillByAsset = null;
function towerPal(dexId){
  if(!_towerPalByDex){
    _towerPalByDex = new Map(COMBAT_PAL_DATA.map(p => [p.dex_id, p]));
    _towerSkillByAsset = new Map();
    COMBAT_PAL_DATA.forEach(p => p.skills.forEach(s => { if(!_towerSkillByAsset.has(s.asset)) _towerSkillByAsset.set(s.asset, s); }));
  }
  return _towerPalByDex.get(String(dexId));
}

// 手持ち(localStorage "palworldBoxInstances" の中身)を計算用の個体に直す。壊れた物・レベル不明は除く。
// 戻り値 {cands, unknownLevel, unknownPal, noSouls(ソウル強化が未登録の数), total}
function towerParseBox(list){
  const out = { cands: [], unknownLevel: 0, unknownPal: 0, noSouls: 0, total: 0 };
  if(!Array.isArray(list)) return out;
  list.forEach((inst, i) => {
    if(!inst || typeof inst !== "object") return;
    out.total++;
    const pal = towerPal(inst.dexId);
    if(!pal){ out.unknownPal++; return; }
    const lv = Math.floor(Number(inst.level));
    if(inst.level == null || !Number.isFinite(lv) || lv < 1){ out.unknownLevel++; return; }
    const rank = Number(inst.rank);
    const iv = Number(inst.ivs && inst.ivs.shot);
    // ソウル攻撃の段階。数値でなければ未登録(null)、範囲外は0〜20に丸める
    const sa = inst.souls && typeof inst.souls === "object" ? inst.souls.attack : null;
    const soul = typeof sa === "number" && Number.isFinite(sa) ? Math.min(20, Math.max(0, Math.round(sa))) : null;
    if(soul === null) out.noSouls++;
    const names = Array.isArray(inst.passives) ? inst.passives.filter(n => typeof n === "string").slice(0, 4) : [];
    out.cands.push({
      uid: String(inst.uid != null ? inst.uid : "i" + i), dexId: pal.dex_id, lv,
      star: Number.isFinite(rank) && rank >= 1 ? Math.min(4, Math.floor(rank) - 1) : 0, // セーブの rank は1〜5(palbox の ★ 表示と同じ)
      iv: Number.isFinite(iv) ? Math.min(100, Math.max(0, iv)) : 0, soul,
      passives: names.filter(n => COMBAT_PASSIVES_DATA.some(p => p.name === n)),
      activeSkills: Array.isArray(inst.activeSkills) ? inst.activeSkills.filter(a => typeof a === "string").slice(0, 3) : [],
      nickname: typeof inst.nickname === "string" ? inst.nickname.slice(0, 100) : "",
    });
  });
  return out;
}

// 最大育成の例: 全種 Lv80・★4・個体値100・ソウル攻撃20段階(+60%)・おすすめパッシブ。ランキング対象外の図鑑IDは除く
// copies > 1 なら同じ種族を何体でも置ける(レイドの拠点パル用。uid は別々)
function towerExampleCands(copies = 1){
  const out = [];
  COMBAT_PAL_DATA.filter(p => !RANKING_EXCLUDE_DEX_IDS.has(p.dex_id)).forEach(p => {
    const passives = pickBestPresetForTypes(p.types_en);
    for(let c = 0; c < copies; c++) out.push({
      uid: "ex" + p.dex_id + (c ? "_" + c : ""), dexId: p.dex_id, lv: 80, star: 4, iv: 100, soul: 20,
      passives, activeSkills: [], nickname: "",
    });
  });
  return out;
}

function towerTypeMult(element, bossTypesEn){
  const a = ELEMENT_EN_TO_JP[element] || "無";
  return bossTypesEn.reduce((m, t) => m * partyElementMultiplier(a, ELEMENT_EN_TO_JP[t] || "無"), 1);
}

// 個体の攻撃ステータス・パッシブ・使える技をまとめる
// g = towerGearSum の結果(火力役だけに足す。拠点パルには渡さない)
function towerPrep(cand, g){
  const pal = towerPal(cand.dexId);
  const chosen = cand.passives.map(n => COMBAT_PASSIVES_DATA.find(p => p.name === n)).filter(Boolean);
  const sum = type => chosen.reduce((s, ps) => s + passiveEffectValue(ps, type), 0);
  const own = new Set(pal.skills.map(s => s.asset));
  const seen = new Set(), moves = [];
  const add = s => {
    if(!s || seen.has(s.asset) || !(s.power > 0) || !(s.cooldown > 0) || s.asset === "SelfDestruct") return;
    if(s.asset.startsWith("Unique_") && !own.has(s.asset)) return; // 他のパル専用の技
    seen.add(s.asset);
    moves.push({ asset: s.asset, name: s.jp_name || s.en_name, element: s.element, power: s.power, cooldown: s.cooldown });
  };
  pal.skills.forEach(s => { if(s.level == null || s.level <= cand.lv) add(s); });
  cand.activeSkills.forEach(a => add(_towerSkillByAsset.get(a)));
  const ult = TOWER_TEAM_DATA.ultimates[pal.dex_id], buff = TOWER_TEAM_DATA.selfBuffs[pal.dex_id];
  return {
    cand, pal, lv: cand.lv,
    atk: computeStat(pal.stats.shot_attack, 100, 0.075, cand.lv, cand.iv, cand.star * 5, (cand.soul || 0) * TOWER_SOUL_PCT),
    generic: sum("ShotAttack") + (g ? g.atk : 0), ctPct: sum("ActiveSkillCoolTime_Decrease"),
    boost: el => sum("ElementBoost_" + el) + (g && g.el[el] || 0),
    moves, ult: ult ? { ...ult, power: ult.power * ult.mult[cand.star] } : null,
    ownSupport: TOWER_TEAM_DATA.supports[pal.dex_id] || null,
    selfBuff: buff ? { kind: "selfAtk", value: buff.values[cand.star], time: buff.time, cooldown: buff.cooldown } : null,
  };
}

// アクセサリー(asset の配列)の効果の合計 {atk, el:{属性:%}}。知らない asset・同じ asset の2つ目は数えない
function towerGearSum(assets){
  const out = { atk: 0, el: {} };
  if(!Array.isArray(assets)) return out;
  const by = new Map((TOWER_TEAM_DATA.gear || []).map(g => [g.asset, g]));
  new Set(assets).forEach(a => {
    const g = by.get(a);
    if(!g) return;
    out.atk += g.atk;
    Object.keys(g.el).forEach(k => { out.el[k] = (out.el[k] || 0) + g.el[k]; });
  });
  return out;
}

// 支援の効果をまとめた物 → 1個の入れ物
function towerEffects(list){
  const e = { elemAtk: 0, drain: 0, stack: 0, burn: 0, poison: 0, partnerCt: 0, weakness: {} };
  list.forEach(s => {
    if(s.kind === "weakness") e.weakness[s.element] = Math.max(e.weakness[s.element] || 0, s.value);
    else e[s.kind] = Math.max(e[s.kind], s.value);
  });
  return e;
}

// 火力役1体 + 支援の効果 + ボス → 技ごとの1発ダメージ(攻撃%を除く)と待ち時間
function towerUnits(prep, target, eff){
  const ctMult = Math.max(1 - prep.ctPct / 100, 0.1);
  const mk = (m, power, cd) => {
    const tm = towerTypeMult(m.element, target.types_en);
    const weak = tm > 1 && eff.weakness[m.element] ? 1 + eff.weakness[m.element] / 100 : 1;
    const dmg = palDamage({
      lv: prep.lv, atk: prep.atk, def: target.def, power,
      stab: prep.pal.types_en.includes(m.element), elemPct: prep.boost(m.element),
      typeMult: tm * weak,
    });
    return { m, dmg, cd };
  };
  const moves = prep.moves.map(m => mk(m, m.power, m.cooldown * ctMult)).sort((a, b) => b.dmg - a.dmg).slice(0, TOWER_MOVE_POOL);
  const ult = prep.ult ? mk(prep.ult, prep.ult.power, prep.ult.cooldown * (1 - eff.partnerCt / 100)) : null;
  return { moves, ult };
}

// 炎属性・水属性のボスは炎上しない
function towerBurnImmune(target){ return target.types_en.some(t => t === "Fire" || t === "Water"); }

// プレイヤー1人の動きを1秒刻みで追う: 切れている毒・炎上を矢で付け、残りの時間は銃を当てる。
// 付けるたびに要る矢が (1+resist) 倍になる。戻り値は tick ごとの {burn, poison(付いているか), stack(溜まった数)}
const _towerPlayerMemo = new Map();
function towerPlayer(eff, resist, ticks){
  const key = [eff.burn > 0, eff.poison > 0, eff.stack > 0, resist, ticks].join();
  if(_towerPlayerMemo.has(key)) return _towerPlayerMemo.get(key);
  const out = { burn: new Uint8Array(ticks), poison: new Uint8Array(ticks), stack: new Float64Array(ticks) };
  const ail = [["poison", TOWER_POISON_SEC], ["burn", TOWER_BURN_SEC]].filter(([k]) => eff[k] > 0)
    .map(([k, sec]) => ({ k, sec, until: 0, need: 1, got: 0 }));
  let stack = 0, lastHit = 0, cur = null, busy = 0;
  for(let t = 0; t < ticks * TOWER_INTERVAL; t++){
    if(t % TOWER_INTERVAL === 0){
      const k = t / TOWER_INTERVAL;
      ail.forEach(a => { out[a.k][k] = a.until > t ? 1 : 0; });
      out.stack[k] = stack;
    }
    if(!cur){ cur = ail.find(a => a.until <= t && a.need <= TOWER_ARROW_MAX) || null; busy = TOWER_ARROW_SEC; }
    if(cur){
      if(--busy === 0){
        if(++cur.got >= cur.need){ cur.until = t + 1 + cur.sec; cur.got = 0; cur.need *= 1 + resist; }
        cur = null;
      }
      if(t - lastHit >= TOWER_STACK_HOLD) stack = Math.max(0, stack - 3);
    } else if(eff.stack > 0){
      stack = Math.min(TOWER_STACK_MAX, stack + TOWER_STACK_PER_SEC);
      lastHit = t;
    }
  }
  _towerPlayerMemo.set(key, out);
  return out;
}

// 時間で変わる倍率(攻撃%・炎上・毒)を tick ごとに。partner=false は拠点パル(パートナースキルを撃てない)
function towerFactors(prep, eff, ticks, target, partner = true){
  const f = new Float64Array(ticks), base = prep.generic + eff.elemAtk + eff.drain;
  const pl = towerPlayer(eff, target.resist, ticks), sb = partner ? prep.selfBuff : null;
  const cycle = sb ? sb.time + sb.cooldown * (1 - eff.partnerCt / 100) : 0;
  for(let k = 0; k < ticks; k++){
    const self = sb && (k * TOWER_INTERVAL) % cycle < sb.time ? sb.value : 0;
    f[k] = (1 + (base + self + eff.stack * pl.stack[k]) / 100) * (pl.burn[k] ? 1 + eff.burn / 100 : 1) * (pl.poison[k] ? 1 + eff.poison / 100 : 1);
  }
  return f;
}

// 3秒ごとに、待ち時間が明けた中で一番痛い物を1つ撃つ。dm/cd は技の配列。
// hp 以上削れたら {killed, t(最後に撃った時刻+3)}、届かなければ {killed:false, frac}。
// extra[k] = その tick に拠点パルが足す分。rec があれば tick ごとのダメージを書く。
const _tsReady = new Float64Array(8);
function towerSim(dm, cd, n, f, hp, ticks, mul, extra, rec){
  for(let i = 0; i < n; i++) _tsReady[i] = 0;
  let total = 0;
  for(let k = 0; k < ticks; k++){
    const t = k * TOWER_INTERVAL;
    let b = -1, bd = 0;
    for(let i = 0; i < n; i++) if(_tsReady[i] <= t && dm[i] > bd){ b = i; bd = dm[i]; }
    let d = extra ? extra[k] : 0;
    if(b >= 0){ d += bd * f[k] * mul; _tsReady[b] = t + cd[b]; }
    if(rec) rec[k] = d;
    total += d;
    if(total >= hp) return { killed: true, t: t + TOWER_INTERVAL, frac: 1, total };
  }
  return { killed: false, t: ticks * TOWER_INTERVAL, frac: total / hp, total };
}

const _tsDm = new Float64Array(4), _tsCd = new Float64Array(4);
// 技プール(9個まで)の全3つ組 + ultimate で一番良い組を探す。戻り値 {res, triple}
function towerBestTriple(units, f, hp, ticks, mul, extra){
  const mv = units.moves, n = mv.length;
  let best = null;
  const tryTriple = idx => {
    let c = 0;
    idx.forEach(i => { _tsDm[c] = mv[i].dmg; _tsCd[c] = mv[i].cd; c++; });
    if(units.ult){ _tsDm[c] = units.ult.dmg; _tsCd[c] = units.ult.cd; c++; }
    const res = towerSim(_tsDm, _tsCd, c, f, hp, ticks, mul, extra);
    if(!best || towerScore(res) > towerScore(best.res)) best = { res, triple: idx.slice() };
  };
  if(n <= 3){ tryTriple(mv.map((_, i) => i)); return best; }
  for(let a = 0; a < n; a++) for(let b = a + 1; b < n; b++) for(let c = b + 1; c < n; c++) tryTriple([a, b, c]);
  return best;
}
// 選んだ組で撃った時の tick ごとのダメージ(割合の計算用)
function towerMainRec(units, idx, f, ticks, mul){
  let c = 0;
  idx.forEach(i => { _tsDm[c] = units.moves[i].dmg; _tsCd[c] = units.moves[i].cd; c++; });
  if(units.ult){ _tsDm[c] = units.ult.dmg; _tsCd[c] = units.ult.cd; c++; }
  const r = new Float64Array(ticks);
  towerSim(_tsDm, _tsCd, c, f, Infinity, ticks, mul, null, r);
  return r;
}
// 大きいほど良い。削り切れたら早い方、届かなければ削れた割合
function towerScore(r){ return r.killed ? 2 - r.t / TOWER_LIMIT : r.frac; }

// 支援なしの600秒の総ダメージ(順位付け用)と、その時の最良の3つ組
function towerScreen(prep, target, ticks){
  const units = towerUnits(prep, target, towerEffects([]));
  const f = towerFactors(prep, towerEffects([]), ticks, target);
  return towerBestTriple(units, f, Infinity, ticks, 1, null);
}

function towerSupportText(s){
  const el = ELEMENT_EN_TO_JP[s.element] || "";
  return ({
    elemAtk: `${el}属性のパルの攻撃 +${s.value}%`,
    weakness: `${el}属性で弱点を突くと +${s.value}%`,
    selfAtk: `発動から${s.time}秒間、自分の攻撃 +${s.value}%`,
    burn: `炎上中の相手に +${s.value}%`,
    poison: `毒状態の相手に +${s.value}%`,
    stack: `弾丸を当てるたび攻撃 +${s.value}%(最大${TOWER_STACK_MAX}回)`,
    drain: `攻撃 +${s.value}%(HPが減っていく)`,
    partnerCt: `パートナースキルの待ち時間 -${s.value}%`,
  })[s.kind];
}

// 手持ち → 上位5件。target = {types_en, def, hp, resist(状態異常の耐性の上がり方), name...}。
// opt = {players(与ダメージの倍率), baseCount(拠点パルの数。レイドだけ), limit, gear(アクセサリーの asset の配列。火力役だけに効く)}。ソウル強化は個体(cand.soul)ごと
function towerSearch(cands, target, opt){
  const mul = opt.players || 1, baseCount = opt.baseCount || 0;
  const ticks = Math.floor((opt.limit || TOWER_LIMIT) / TOWER_INTERVAL);
  const gs = opt.gear && opt.gear.length ? towerGearSum(opt.gear) : null;
  const preps = cands.map(c => towerPrep(c, gs)).filter(p => p.moves.length);
  const basePreps = gs && baseCount ? cands.map(c => towerPrep(c)).filter(p => p.moves.length) : preps; // 拠点パルにはアクセサリーを足さない

  // 1. 支援なしの総ダメージで並べる
  // 同じ育ち(種族・Lv・★・個体値・ソウル・パッシブ・技)の個体は同じ結果なので、1回だけ計算する(「最大育成の例」の拠点パルは同じ個体を何十体も置くため)
  const memo = new Map();
  const screened = preps.map(p => {
    const c = p.cand, key = JSON.stringify([c.dexId, c.lv, c.star, c.iv, c.soul, c.passives, c.activeSkills]);
    let s = memo.get(key);
    if(!s){ s = towerScreen(p, target, ticks); memo.set(key, s); }
    return { p, total: s.res.total, triple: s.triple };
  }).sort((a, b) => b.total - a.total);

  // 2. 支援を出せる個体(種族ごとに★最大の1体)
  const supportBest = new Map();
  cands.forEach(c => {
    const s = TOWER_TEAM_DATA.supports[c.dexId];
    if(!s) return;
    const cur = supportBest.get(c.dexId);
    if(!cur || c.star > cur.star) supportBest.set(c.dexId, c);
  });

  // 拠点パル(レイド): 支援なし・パートナースキルなしの火力順(拠点のパルはパートナースキルを撃てない)。
  // 同じ種族の複数体も可。火力役・支援に使った個体は除く
  const baseMemo = new Map();
  const baseScreened = baseCount ? basePreps.map(p => {
    const c = p.cand, key = JSON.stringify([c.dexId, c.lv, c.star, c.iv, c.soul, c.passives, c.activeSkills]);
    let s = baseMemo.get(key);
    if(!s){
      const u = towerUnits(p, target, towerEffects([]));
      // hp は有限の大きな値(Infinity だと割合が全部0になり、技の組を比べられない)
      s = towerBestTriple({ moves: u.moves, ult: null }, towerFactors(p, towerEffects([]), ticks, target, false), 1e15, ticks, 1, null);
      baseMemo.set(key, s);
    }
    return { p, total: s.res.total, triple: s.triple };
  }).sort((a, b) => b.total - a.total) : [];
  const baseOf = used => {
    const rec = [], pals = [];
    for(const s of baseScreened){
      if(pals.length >= baseCount) break;
      if(used.has(s.p.cand.uid)) continue;
      const units = towerUnits(s.p, target, towerEffects([]));
      const mv = s.triple.map(i => units.moves[i]);
      const r = new Float64Array(ticks);
      mv.forEach((m, i) => { _tsDm[i] = m.dmg; _tsCd[i] = m.cd; });
      towerSim(_tsDm, _tsCd, mv.length, towerFactors(s.p, towerEffects([]), ticks, target, false), Infinity, ticks, 1, null, r);
      pals.push({ cand: s.p.cand, pal: s.p.pal, moves: mv.map(m => m.m), rec: r }); rec.push(r);
    }
    const extra = new Float64Array(ticks);
    rec.forEach(r => { for(let k = 0; k < ticks; k++) extra[k] += r[k]; });
    return { extra: baseCount ? extra : null, pals };
  };

  // 3. 上位40体それぞれに、効く支援の全組み合わせを当てる
  const results = [];
  screened.slice(0, TOWER_SCREEN_TOP).forEach(s => {
    const prep = s.p, uid = prep.cand.uid;
    const ts = prep.pal.types_en;
    const usableEls = new Set(prep.moves.map(m => m.element));
    if(prep.ult) usableEls.add(prep.ult.element);
    const keys = new Map(); // "kind:element" → {kind, element, value, cand}
    const put = (cand, sp, own) => {
      if(sp.kind === "elemAtk" && !ts.includes(sp.element)) return;
      if(sp.kind === "weakness" && !(usableEls.has(sp.element) && towerTypeMult(sp.element, target.types_en) > 1)) return;
      if(sp.kind === "partnerCt" && (!(prep.ult || prep.selfBuff) || own)) return;
      if(sp.kind === "burn" && towerBurnImmune(target)) return;
      const key = sp.kind + ":" + (sp.element || "");
      const value = sp.values[cand.star];
      const cur = keys.get(key);
      if(!cur || value > cur.value || (value === cur.value && own)) keys.set(key, { kind: sp.kind, element: sp.element, value, cand, own });
    };
    supportBest.forEach((c, dex) => { if(c.uid !== uid) put(c, TOWER_TEAM_DATA.supports[dex], false); });
    if(prep.ownSupport) put(prep.cand, prep.ownSupport, true);
    const free = [...keys.values()].filter(k => k.own), slotKeys = [...keys.values()].filter(k => !k.own);
    const pick = Math.min(TOWER_SLOTS, slotKeys.length);
    const subsets = [];
    (function rec(start, acc){
      if(acc.length === pick){ subsets.push(acc.slice()); return; }
      for(let i = start; i < slotKeys.length; i++){ acc.push(slotKeys[i]); rec(i + 1, acc); acc.pop(); }
    })(0, []);

    let best = null;
    const baseMain = baseCount ? baseOf(new Set([uid])) : { extra: null, pals: [] };
    subsets.forEach(sub => {
      const eff = towerEffects(free.concat(sub));
      const units = towerUnits(prep, target, eff);
      const r = towerBestTriple(units, towerFactors(prep, eff, ticks, target), target.hp, ticks, mul, baseMain.extra);
      if(!best || towerScore(r.res) > towerScore(best.r.res)) best = { r, sub, units };
    });
    // 最良の編成では、使った個体を拠点パルから外して数え直す
    const used = new Set([uid, ...best.sub.map(k => k.cand.uid)]);
    const base = baseCount ? baseOf(used) : baseMain;
    const eff = towerEffects(free.concat(best.sub));
    const units = towerUnits(prep, target, eff);
    const f = towerFactors(prep, eff, ticks, target);
    const fin = towerBestTriple(units, f, target.hp, ticks, mul, base.extra);
    // 全体のダメージに占める割合: 倒すまで(届かなければ制限時間まで)の、手持ちと拠点パルそれぞれの合計
    const kt = fin.res.killed ? Math.round(fin.res.t / TOWER_INTERVAL) : ticks;
    const sumTo = r => { let t = 0; for(let k = 0; k < kt; k++) t += r[k]; return t; };
    const mainRec = towerMainRec(units, fin.triple, f, ticks, mul);
    const shares = [sumTo(mainRec), ...base.pals.map(b => sumTo(b.rec))];
    const grand = shares.reduce((a, b) => a + b, 0) || 1;
    results.push({
      cand: prep.cand, pal: prep.pal, res: fin.res, score: towerScore(fin.res),
      moves: fin.triple.map(i => units.moves[i].m), ult: units.ult ? units.ult.m : null,
      slots: best.sub.map(k => ({ cand: k.cand, pal: towerPal(k.cand.dexId), kind: k.kind, element: k.element, value: k.value })),
      own: free.map(k => ({ kind: k.kind, element: k.element, value: k.value })).concat(prep.selfBuff || []),
      mainShare: shares[0] / grand,
      base: base.pals.map((b, i) => ({ cand: b.cand, pal: b.pal, moves: b.moves, share: shares[i + 1] / grand })),
    });
  });

  // 同じ種族は一番良い1体だけ残して上位5件
  const seen = new Set();
  return results.sort((a, b) => b.score - a.score).filter(r => !seen.has(r.pal.dex_id) && seen.add(r.pal.dex_id)).slice(0, TOWER_RESULTS);
}

// 自分の編成(5体以下)の診断。誰を火力役にするかも towerSearch が決める。
// 戻り値 {r(towerSearch の1位), total600(支援込みで600秒に出せる合計), needHit(10分以内に倒すのに要る命中率。1以下なら余裕)}。パルが技を持たない・0体なら null
function towerDiagnose(pals, gear, target, opt){
  const o = { players: opt && opt.players || 1, gear };
  const r = towerSearch(pals, target, o)[0];
  if(!r) return null;
  const total600 = towerSearch(pals, { ...target, hp: 1e15 }, o)[0].res.total;
  return { r, total600, needHit: target.hp / total600 };
}

// 次に変えるなら: 貪欲に最大4手。1手ごとに全候補を試して一番良くなる1つを採る。
// pool = 候補の個体(手持ち or 全種)。戻り値 [{type:"pal"|"gear", add, remove|null, after, pals, gear}]
// add/remove は、pal なら個体(cand)、gear なら TOWER_TEAM_DATA.gear の1件。pals/gear はその手まで反映した編成
const TOWER_SUGGEST_STEPS = 4, TOWER_SUGGEST_NOSUP = 8, TOWER_PALS_MAX = 5, TOWER_GEAR_MAX = 4;
function towerSuggest(pals, gear, pool, target, opt){
  const o = { players: opt && opt.players || 1 };
  const ticks = Math.floor(TOWER_LIMIT / TOWER_INTERVAL);
  const quick = (ps, gs) => ps.length ? towerSearch(ps, target, { ...o, gear: gs })[0] || null : null;
  const total = (ps, gs) => { const r = towerSearch(ps, { ...target, hp: 1e15 }, { ...o, gear: gs })[0]; return r ? r.res.total : 0; };
  // 候補どうしの比べ方: 秒数・割合(score)、同点なら600秒の合計が多い方。total は同点の時だけ計算する
  const mk = (ps, gs) => ({ pals: ps, gear: gs, r: quick(ps, gs), _t: null, total600(){ return this._t == null ? (this._t = total(ps, gs)) : this._t; } });
  const sc = e => e.r ? e.r.score : -1;
  const better = (a, b) => !b || (sc(a) > sc(b) + 1e-12) || (Math.abs(sc(a) - sc(b)) <= 1e-12 && a.total600() > b.total600() + 1e-9);

  // パル候補(最初に1回): 支援のある種族は★最大の1体、支援なしは火力(支援・アクセサリーなし)の上位8種族
  const bestStar = new Map(), noSup = new Map();
  const noSupMemo = new Map();
  pool.forEach(c => {
    const pal = towerPal(c.dexId);
    if(!pal) return;
    if(TOWER_TEAM_DATA.supports[c.dexId]){
      const cur = bestStar.get(c.dexId);
      if(!cur || c.star > cur.star) bestStar.set(c.dexId, c);
      return;
    }
    const prep = towerPrep(c);
    if(!prep.moves.length) return;
    const key = JSON.stringify([c.dexId, c.lv, c.star, c.iv, c.soul, c.passives, c.activeSkills]);
    let t = noSupMemo.get(key);
    if(t == null){ t = towerScreen(prep, target, ticks).res.total; noSupMemo.set(key, t); }
    const cur = noSup.get(c.dexId);
    if(!cur || t > cur.t) noSup.set(c.dexId, { c, t });
  });
  const palCands = [...bestStar.values(), ...[...noSup.values()].sort((a, b) => b.t - a.t).slice(0, TOWER_SUGGEST_NOSUP).map(x => x.c)];

  const steps = [];
  let cur = mk(pals, gear);
  for(let n = 0; n < TOWER_SUGGEST_STEPS; n++){
    let best = null, bestStep = null;
    const take = (e, step) => { if(better(e, best)){ best = e; bestStep = step; } };
    // パル: 5体未満は追加。5体なら、抜いても一番損が少ない1体と入れ替え
    const used = new Set(cur.pals.map(c => c.uid)), species = new Set(cur.pals.map(c => c.dexId));
    let drop = null, base = cur.pals;
    if(cur.pals.length >= TOWER_PALS_MAX){
      let bd = null;
      cur.pals.forEach(c => {
        const e = mk(cur.pals.filter(x => x !== c), cur.gear);
        if(better(e, bd)){ bd = e; drop = c; }
      });
      base = bd.pals;
    }
    palCands.forEach(c => {
      if(used.has(c.uid) || species.has(c.dexId)) return;
      take(mk(base.concat(c), cur.gear), { type: "pal", add: c, remove: drop });
    });
    // アクセサリー: 付けていない物。火力役の技に関係ない属性だけの物と、効果が同じ物の2個目以降は除く
    if(cur.r){
      const prep = towerPrep(cur.r.cand);
      const els = new Set(prep.moves.map(m => m.element));
      if(prep.ult) els.add(prep.ult.element);
      const seen = new Set(), gcands = [];
      (TOWER_TEAM_DATA.gear || []).forEach(g => {
        if(cur.gear.includes(g.asset)) return;
        if(!(g.atk > 0 || Object.keys(g.el).some(k => els.has(k)))) return;
        const key = JSON.stringify([g.atk, g.el]);
        if(seen.has(key)) return;
        seen.add(key); gcands.push(g);
      });
      const gearOf = a => TOWER_TEAM_DATA.gear.find(g => g.asset === a);
      gcands.forEach(g => {
        if(cur.gear.length < TOWER_GEAR_MAX) take(mk(cur.pals, cur.gear.concat(g.asset)), { type: "gear", add: g, remove: null });
        else cur.gear.forEach(a => take(mk(cur.pals, cur.gear.filter(x => x !== a).concat(g.asset)), { type: "gear", add: g, remove: gearOf(a) }));
      });
    }
    if(!best || !(sc(best) > sc(cur) + 1e-12)) break;
    const d = best;
    steps.push({ ...bestStep, after: { r: d.r, total600: d.total600(), needHit: target.hp / d.total600() }, pals: d.pals, gear: d.gear });
    cur = d;
  }
  return steps;
}
