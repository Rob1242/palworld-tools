// ボス攻略ページに載せる「最大育成での計算例(ソロ)」を作る。node scripts/build_boss_team_examples.mjs
// 計算は画面(palworld_combat.html)と同じ shared/tower-team.js を使う(式を二重に書かない)。
// 塔はハード、レイドは極(無ければ通常)。塔の通常は例を載せない。
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadEngine, ROOT } from "./load_tower_engine.mjs";

const E = loadEngine();
const cands = E.towerExampleCands();
const raidCands = E.towerExampleCands(16); // レイドは拠点パルに同じ種族を何体でも置ける(火力役1+拠点15)
const out = {};
for (const b of E.TOWER_TEAM_DATA.bosses) {
  const diff = b.diffs.hard ? "hard" : b.kind === "raid" ? "normal" : null;
  if (!diff) continue;
  const d = b.diffs[diff], raid = b.kind === "raid";
  out[b.id] = {
    diff, level: d.level, hp: d.hp, rough: !!d.rough,
    forms: d.forms.map(f => ({
      types_en: f.types_en, def: f.def,
      results: E.towerSearch(raid ? raidCands : cands, { types_en: f.types_en, def: f.def, hp: d.hp, resist: b.resist }, { players: 1, baseCount: raid ? 15 : 0 }).slice(0, 3).map(r => ({
        name: r.pal.name, icon: r.pal.icon, killed: r.res.killed, seconds: Math.round(r.res.t), frac: Math.round(r.res.frac * 100),
        supports: r.slots.map(s => ({ name: s.pal.name, icon: s.pal.icon, text: E.towerSupportText(s) })),
        own: r.own.map(o => E.towerSupportText(o)),
        base: raid ? Object.entries(r.base.reduce((m, x) => (m[x.pal.name] = (m[x.pal.name] || 0) + 1, m), {})).map(([n, c]) => `${n}×${c}`) : [],
      })),
    })),
  };
}
writeFileSync(join(ROOT, "game_data/boss_team_examples.js"), `const BOSS_TEAM_EXAMPLES = ${JSON.stringify(out)};\n`);
console.log(`${Object.keys(out).length}体の計算例を書き出しました`);
