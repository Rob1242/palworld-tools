// 手持ちでボス編成の確かめ。node scripts/check_tower_team.mjs
// shared/combat-formula.js と shared/tower-team.js を、画面と同じファイルのまま読んで確かめる。
import assert from "node:assert/strict";
import { loadEngine } from "./load_tower_engine.mjs";

const E = loadEngine();

// 1. 式: 実測の世界設定が「ダメージ倍率0.1」なので、威力40をここだけ 4 で渡す(サイトの計算は威力そのまま)。
//    実測(gamersky 202608/2189608)。(lv, atk, def, power, stab, elemPct, typeMult, 期待) が floor で ±1
const rows = [
  [1, 108, 1, 4, 1, 12, 1, 656], [1, 108, 1, 4, 1, 18, 1, 692], [1, 108, 1, 4, 0, 11, 1, 542],
  [10, 212, 1, 4, 1, 12, 1, 3023], [10, 276, 1, 4, 1, 12, 1, 3936],
  [40, 445, 61, 4, 1, 18, 0.66, 139], [40, 445, 61, 4, 1, 36, 0.66, 160],
  [40, 445, 320, 4, 1, 81, 1.5 * 1.25, 116],
];
for (const [lv, atk, def, power, stab, elemPct, typeMult, want] of rows) {
  const got = Math.floor(E.palDamage({ lv, atk, def, power, stab, elemPct, typeMult }));
  assert.ok(Math.abs(got - want) <= 1, `lv${lv} atk${atk}: 期待 ${want} 実際 ${got}`);
}
assert.ok(Math.abs(E.computeStat(115, 100, 0.075, 1, 0, 0, 0) - 108) < 1);
assert.ok(Math.abs(E.computeStat(115, 100, 0.075, 10, 100, 0, 0) - 212) < 1);
console.log(`1. 式 OK(${rows.length}行 + computeStat 2件)`);

// 2. 最大育成の例でハード8ボス(報告用。外れても落とさず WARN と出す。係数は足さない)
const cands = E.towerExampleCands();
const run = (b, diff, opt, form = 0) => {
  const d = b.diffs[diff], f = d.forms[form], mult = b.kind === "tower" ? E.TOWER_TEAM_DATA.hpMult[opt.players || 1] : 1;
  return E.towerSearch(opt.cands || cands, { types_en: f.types_en, def: f.def, hp: Math.round(d.hp * mult), resist: b.resist }, { players: 1, ...opt });
};
const towers = E.TOWER_TEAM_DATA.bosses.filter(b => b.kind === "tower");
console.log("2. 最大育成の例・ハード(ソウル攻撃+60%・ソロ)");
const towerSecs = [];
for (const b of towers) {
  const r = run(b, "hard", {})[0];
  const s = r.res.killed ? `${Math.round(r.res.t)}秒` : `600秒で${Math.round(r.res.frac * 100)}%`;
  const ok = r.res.killed && r.res.t >= 20 && r.res.t <= 90;
  towerSecs.push(Math.round(r.res.t));
  console.log(`   ${ok ? "OK  " : "WARN"} ${b.name}: ${r.pal.name} ${s} / ${r.slots.map(x => x.pal.name).join("・")}`);
}

assert.deepEqual(towerSecs, [78, 66, 66, 78, 66, 63, 39, 51], "塔ハード8ボスの例が変わった: " + towerSecs);
console.log("   塔ハード8ボスの例は今の値のまま", towerSecs.join(","));

// 2b. 時間で変わる物: 毒17秒・炎上15秒で切れる / 塔は倍々でかけ直し、レイドは1回だけ / 炎・水のボスは炎上しない / 自己強化が入る
const pl = resist => E.towerPlayer({ burn: 65, poison: 65, stack: 5 }, resist, 200);
const on = a => a.reduce((s, x) => s + x, 0) * E.TOWER_INTERVAL;
const pt = pl(1), pr = pl(100);
assert.ok(on(pr.poison) >= 15 && on(pr.poison) <= 18 && on(pr.burn) >= 12 && on(pr.burn) <= 18, `レイドは1回だけのはず: 毒${on(pr.poison)} 炎上${on(pr.burn)}`);
assert.ok(on(pt.poison) >= 48 && on(pt.poison) <= 54, `塔の毒は3回のはず: ${on(pt.poison)}`);
assert.ok(pt.burn[0] === 0 && pt.stack[0] === 0 && Math.max(...pt.stack) === 30);
for (const id of ["tower-4", "tower-8"]) {
  const r = run(towers.find(b => b.id === id), "hard", {});
  assert.ok(r.every(x => x.slots.every(s => s.kind !== "burn")), `${id}: 炎上しないボスに炎上の支援`);
}
for (const [dex, v, time, cd] of [["157", 200, 40, 50], ["223", 210, 40, 50], ["55", 300, 30, 60]]) {
  const b = E.TOWER_TEAM_DATA.selfBuffs[dex];
  assert.deepEqual([b.values[4], b.time, b.cooldown], [v, time, cd]);
  const r = run(towers[0], "hard", { cands: cands.filter(c => String(c.dexId) === dex) })[0];
  assert.ok(r.own.some(o => o.kind === "selfAtk" && o.value === v), `${dex}: 自己強化が入っていない`);
}
console.log("2b. 炎上・毒の秒数、耐性、自己強化 OK");

// 3. 人数: n人 = 全員が同じ編成で殴る → ソロでHPが(人数倍率÷n)倍のボスと同じ秒数になるはず。
//    スタックが時間で伸び、3秒刻みなので、秒数そのものは 0.7 倍ちょうどにはならない
const ratios = [];
for (const id of ["tower-1", "tower-6", "tower-8"]) {
  const b = towers.find(x => x.id === id), d = b.diffs.hard, f = d.forms[0];
  const ts = [1, 2, 4].map(n => {
    const t = run(b, "hard", { players: n })[0].res.t;
    const hp = d.hp * E.TOWER_TEAM_DATA.hpMult[n] / n;
    assert.equal(t, E.towerSearch(cands, { types_en: f.types_en, def: f.def, hp, resist: b.resist }, {})[0].res.t, `${b.name} ${n}人`);
    return t;
  });
  assert.ok(ts[0] > ts[1] && ts[1] > ts[2], `${b.name}: ${ts}`);
  ratios.push(`${b.name} ${ts.join("→")}秒`);
}
console.log("3. 人数(1→2→4人) OK", ratios.join(" / "));

// 4. 壊れた手持ち: 例外を出さず、使えない物は除く
const garbage = [null, 5, "x", [], { dexId: "7" }, { dexId: "7", level: null }, { dexId: "zzz", level: 5 },
  { dexId: "7", level: 30, rank: null, ivs: null, passives: "a", activeSkills: 3, nickname: 9 },
  { dexId: 7, level: 40, rank: 9, ivs: { shot: "abc" }, passives: [1, "冷静沈着"], activeSkills: ["SelfDestruct", "Unique_X"] }];
const p = E.towerParseBox(garbage);
assert.equal(p.cands.length, 2);
assert.equal(p.unknownLevel, 2);
assert.equal(p.cands[1].star, 4);
assert.equal(E.towerParseBox("壊れた").cands.length, 0);
const r4 = E.towerSearch(p.cands, { types_en: ["Dark"], def: 600, hp: 1e6, resist: 1 }, {});
assert.ok(Array.isArray(r4));
console.log(`4. 壊れた手持ち OK(使える${p.cands.length}体・レベル不明${p.unknownLevel}体)`);

// 5. 1000体の計算時間(目標1.5秒以内)
const ids = E.COMBAT_PAL_DATA.map(x => x.dex_id);
const big = Array.from({ length: 1000 }, (_, i) => ({
  uid: "u" + i, dexId: ids[(i * 7) % ids.length], lv: 20 + (i % 61), star: i % 5, iv: i % 101,
  passives: i % 3 ? [] : ["冷静沈着"], activeSkills: [], nickname: "",
}));
const bossH = towers[0];
const t0 = Date.now();
run(bossH, "hard", { cands: big });
const ms = Date.now() - t0;
console.log(`5. 1000体 ${ms}ms`);
assert.ok(ms < 1500, `1000体で${ms}ms`);

// 6. ソウル強化(個体ごと)・拠点パルの数・同じ個体の二重使用
const raid = E.TOWER_TEAM_DATA.bosses.find(b => b.kind === "raid" && b.diffs.hard) || E.TOWER_TEAM_DATA.bosses.find(b => b.kind === "raid");
const rd = raid.diffs.hard || raid.diffs.normal, rf = rd.forms[0];
const tgt = { types_en: rf.types_en, def: rf.def, hp: rd.hp, resist: raid.resist };
const zoe = towers[0].diffs.hard, ztgt = { types_en: zoe.forms[0].types_en, def: zoe.forms[0].def, hp: zoe.hp, resist: towers[0].resist };
// 6a. 同じ個体で、ソウル20段階は0段階より速い(あるいは同じ時間以内に倒せる)。未登録(null)は0段階と同じ
const mk = (uid, soul) => ({ uid, dexId: 7, lv: 50, star: 0, iv: 50, soul, passives: [], activeSkills: [], nickname: "" });
const one = soul => E.towerSearch([mk("a", soul)], ztgt, {})[0].res;
const r0 = one(0), r20 = one(20), rn = one(null);
assert.ok(r20.killed ? (!r0.killed || r20.t < r0.t) : r20.frac > r0.frac, `ソウル20が0より強くない: ${r0.t} ${r20.t}`);
assert.deepEqual(rn, r0, "未登録は0段階と同じ計算のはず");
// 6b. 片方だけ強化した時、その個体だけ変わる(手持ち2体の同種。弱い方の火力が変わっても、もう片方は同じ)
const rec2 = E.towerSearch([mk("a", 20), mk("b", 0)], ztgt, { baseCount: 0 });
const solo = E.towerSearch([mk("a", 20)], ztgt, {})[0].res, soloB = E.towerSearch([mk("b", 0)], ztgt, {})[0].res;
const res2 = rec2.find(r => r.cand.uid === "a");
assert.ok(res2 && res2.res.t === solo.t && res2.res.frac === solo.frac, "強化した個体の結果が単独と違う");
assert.ok(soloB.t > solo.t || !soloB.killed, "強化していない個体が速くなっている");
// 6c. 拠点の数 1→15→50 で秒数が増えない。同じ uid が火力役・支援・拠点で重ならない
const ex = E.towerExampleCands(51);
const secs = [1, 15, 50].map(n => {
  const r = E.towerSearch(ex, tgt, { baseCount: n })[0];
  const uids = [r.cand.uid, ...r.slots.map(s => s.cand.uid), ...r.base.map(b => b.cand.uid)];
  assert.equal(new Set(uids).size, uids.length, `${n}体: uid が重なっている`);
  assert.equal(r.base.length, n);
  const share = r.mainShare + r.base.reduce((a, b) => a + b.share, 0);
  assert.ok(Math.abs(share - 1) < 1e-9, `割合の合計 ${share}`);
  return r.res.killed ? r.res.t : Infinity;
});
assert.ok(secs[0] >= secs[1] && secs[1] >= secs[2], `拠点を増やして遅くなった: ${secs}`);
// 手持ちが足りない時は、居る分だけ(空きは画面側で出す)
const few = E.towerSearch(ex.slice(0, 6), tgt, { baseCount: 50 })[0];
assert.ok(few.base.length < 50);
console.log(`6. ソウル(0→20: ${r0.killed ? Math.round(r0.t) + "秒" : Math.round(r0.frac * 100) + "%"}→${r20.killed ? Math.round(r20.t) + "秒" : Math.round(r20.frac * 100) + "%"}) / 拠点 1→15→50体 ${secs.map(Math.round).join("→")}秒 (${raid.name}) / uid重なり無し OK`);

// 7. 自分の編成を診断(アクセサリー・towerDiagnose・towerSuggest)
// 7a. アクセサリー: 38個。効果の合計は足し算。gear なしは今までと完全に同じ(上の2の8ボスが保証)
const gearAll = E.TOWER_TEAM_DATA.gear;
assert.equal(gearAll.length, 38);
const js = x => JSON.stringify(x); // vm の中で作った物なので deepEqual は使えない
assert.equal(js(E.towerGearSum(["Otomo_ATDark_ElementBoost_1", "Accessory_PPAT_1", "Accessory_PPAT_1", "zzz"])), js({ atk: 32, el: { Dark: 20 } }));
assert.equal(js(E.towerGearSum(null)), js({ atk: 0, el: {} }));
{
  const ex1 = E.towerExampleCands(3), g = ["Otomo_ATDark_ElementBoost_1", "Accessory_PPAT_1"];
  const a = E.towerSearch(ex1, tgt, { baseCount: 5 })[0], b = E.towerSearch(ex1, tgt, { baseCount: 5, gear: g })[0];
  assert.ok(b.res.killed && (!a.res.killed || b.res.t <= a.res.t), "アクセサリーで遅くなった");
}
// 7b. ゾーイ・ハード・ソロ。全員 Lv80 ★4 個体値100 ソウル0 おすすめパッシブ
const zex = E.towerExampleCands().map(c => ({ ...c, soul: 0 }));
const named = n => zex.find(c => E.towerPal(c.dexId).name === n);
const zt = { types_en: zoe.forms[0].types_en, def: zoe.forms[0].def, hp: zoe.hp, resist: towers[0].resist };
const team = ["ベラルージュ", "レイバーン", "ナイトロット", "モノクローナ"].map(named);
const gearA = ["Otomo_ATDark_ElementBoost_1", "Accessory_PPAT_1"];
const dg = (ps, g) => E.towerDiagnose(ps, g, zt, {});
const stages = [
  ["アクセサリーなし", dg(team, []), Infinity], ["+冥王の指揮棒・ワンフーのエンブレム", dg(team, gearA), 483],
  ["+ネモフィ", dg([...team, named("ネモフィ")], gearA), 330],
  ["ナイトロット→ボルゼクス", dg([team[0], team[1], team[3], named("ネモフィ"), named("ボルゼクス")], gearA), 198],
];
for (const [label, d, want] of stages) {
  assert.strictEqual(d.r.res.killed ? d.r.res.t : Infinity, want, `${label}の秒数`);
}
// 足すたびに必ず速くなる(needHit も下がる)
for (let i = 1; i < stages.length; i++) assert.ok(stages[i][1].needHit < stages[i - 1][1].needHit, `${stages[i][0]}: needHit が下がっていない`);
assert.ok(Math.abs(stages[1][1].needHit - zoe.hp / stages[1][1].total600) < 1e-12);
// 7c. towerSuggest: 手ごとに良くなり続ける/同じ種族を重ねない/5体・4個を超えない
const st = E.towerSuggest(team, gearA, zex, zt, {});
assert.ok(st.length >= 1 && st.length <= 4, `手の数 ${st.length}`);
let prevR = dg(team, gearA).r;
for (const s of st) {
  const sc = r => r.res.killed ? 2 - r.res.t / E.TOWER_LIMIT : r.res.frac;
  assert.ok(sc(s.after.r) > sc(prevR), "手が良くなっていない");
  assert.ok(s.pals.length <= 5 && s.gear.length <= 4 && new Set(s.gear).size === s.gear.length, "5体・4個を超えた");
  assert.equal(new Set(s.pals.map(c => c.dexId)).size, s.pals.length, "同じ種族が重なった");
  assert.ok(s.type === "pal" || s.type === "gear");
  assert.ok((s.type === "pal" && s.remove) ? s.pals.length === 5 : true);
  prevR = s.after.r;
}
// 変える所が無い編成(全部入りの強い編成)でも落ちない
assert.ok(Array.isArray(E.towerSuggest(st.length ? st[st.length - 1].pals : team, st.length ? st[st.length - 1].gear : gearA, zex, zt, {})));
assert.ok(Array.isArray(E.towerSuggest([], [], zex, zt, {})));
// 7d. 壊れた入力でも落ちない: 技を持たない・0体
assert.equal(E.towerDiagnose([], [], zt, {}), null);
// 7e. 1000体の手持ちから、合計2秒以内(診断 + 次に変えるなら)
const t1 = Date.now();
E.towerDiagnose(team, gearA, zt, {});
E.towerSuggest(team, gearA, big, zt, {});
const ms2 = Date.now() - t1;
console.log(`7. 診断・次に変えるなら(手持ち1000体) ${ms2}ms / 手${st.length}つ ${st.map(s => s.type + ":" + s.after.r.res.t).join(",")}`);
assert.ok(ms2 < 2000, `1000体で${ms2}ms`);
