// ブラウザ向けの素のスクリプト(shared/*.js と game_data/*.js)を node で読み込む。
// check_tower_team.mjs と build_boss_team_examples.mjs が使う。画面と同じファイルをそのまま評価する。
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["game_data/combat_data.js", "game_data/tower_team_data.js", "shared/combat-formula.js", "shared/tower-team.js"];

export function loadEngine() {
  const ctx = vm.createContext({ console, Math, Map, Set, Float64Array, Infinity });
  // const/let はコンテキストのグローバル(var)にならないので、最後に取り出す名前を var で包み直す
  const src = FILES.map(f => readFileSync(join(ROOT, f), "utf8")).join("\n");
  vm.runInContext(src, ctx, { filename: "tower-engine" });
  const names = ["COMBAT_PAL_DATA", "COMBAT_PASSIVES_DATA", "TOWER_TEAM_DATA", "computeStat", "palDamage", "towerSearch", "towerDiagnose", "towerSuggest", "towerGearSum", "towerPlayer", "towerParseBox",
    "towerExampleCands", "towerSupportText", "towerPal", "ELEMENT_EN_TO_JP", "TOWER_INTERVAL", "TOWER_LIMIT"];
  return vm.runInContext(`({${names.join(",")}})`, ctx);
}
