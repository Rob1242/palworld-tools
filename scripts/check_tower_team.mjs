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
  return E.towerSearch(opt.cands || cands, { types_en: f.types_en, def: f.def, hp: Math.round(d.hp * mult) }, { soulPct: 60, players: 1, ...opt });
};
const towers = E.TOWER_TEAM_DATA.bosses.filter(b => b.kind === "tower");
console.log("2. 最大育成の例・ハード(魂60%・ソロ)");
for (const b of towers) {
  const r = run(b, "hard", {})[0];
  const s = r.res.killed ? `${Math.round(r.res.t)}秒` : `600秒で${Math.round(r.res.frac * 100)}%`;
  const ok = r.res.killed && r.res.t >= 20 && r.res.t <= 90;
  console.log(`   ${ok ? "OK  " : "WARN"} ${b.name}: ${r.pal.name} ${s} / ${r.slots.map(x => x.pal.name).join("・")}`);
}

// 3. 人数: n人 = 全員が同じ編成で殴る → ソロでHPが(人数倍率÷n)倍のボスと同じ秒数になるはず。
//    スタックが時間で伸び、3秒刻みなので、秒数そのものは 0.7 倍ちょうどにはならない
const ratios = [];
for (const id of ["tower-1", "tower-6", "tower-8"]) {
  const b = towers.find(x => x.id === id), d = b.diffs.hard, f = d.forms[0];
  const ts = [1, 2, 4].map(n => {
    const t = run(b, "hard", { players: n })[0].res.t;
    const hp = d.hp * E.TOWER_TEAM_DATA.hpMult[n] / n;
    assert.equal(t, E.towerSearch(cands, { types_en: f.types_en, def: f.def, hp }, { soulPct: 60 })[0].res.t, `${b.name} ${n}人`);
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
const r4 = E.towerSearch(p.cands, { types_en: ["Dark"], def: 600, hp: 1e6 }, { soulPct: 0 });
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
