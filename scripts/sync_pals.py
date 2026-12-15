#!/usr/bin/env python3
"""ゲーム本体の表(game_tables.py)に合わせて、パル関連の元データを直す。build_* の前に流す。何度流しても同じ結果。

使い方(リポジトリの直下で):  python3 scripts/sync_pals.py
直す物:
  1. palworld_combat_stats.json / game_data/characters.json の種族値ほか(生の表に行がある物だけ。無い行は触らない)
  2. palworld_pals_clean.json の active_time(Nocturnal)・meal_amount(FoodAmount)・types・is_dark_type
  3. palworld_name_jp_en_map.json の en_name(公式英語名)と zukan(図鑑番号)
  4. game_data/movement_raw_0_386.json の移動速度
  5. palworld_combat_stats.json の WorldTreeDragon の説明文(仮文なら公式英語文に)
変更の一覧は tmp/sync_report/pals.json に書く。
"""
import json
import os
import re
from collections import Counter
from pathlib import Path

os.chdir(Path(__file__).resolve().parent.parent)
from game_tables import COMPANION_ROWS, low, pal_name, pal_rows, render, short, table, text  # noqa: E402

COMBAT = "palworld_combat_stats.json"
CHARS = "game_data/characters.json"
CLEAN = "palworld_pals_clean.json"
NAMEMAP = "palworld_name_jp_en_map.json"
MOVE = "game_data/movement_raw_0_386.json"
REPORT = "tmp/sync_report/pals.json"

# combat_stats の列 → 生の列。type1/type2 は short() で "Fire" の形にする
STAT_COLS = [("hp", "HP"), ("melee_attack", "MeleeAttack"), ("shot_attack", "ShotAttack"), ("defense", "Defense"),
             ("support", "Support"), ("craft_speed", "CraftSpeed"), ("max_full_stomach", "MaxFullStomach"),
             ("food_amount", "FoodAmount"), ("rarity", "Rarity"), ("size", "Size"), ("run_speed", "RunSpeed"),
             ("ride_sprint_speed", "RideSprintSpeed"), ("type1", "ElementType1"), ("type2", "ElementType2")]
CHAR_KEY = {"type1": "element_type1", "type2": "element_type2"}  # characters.json の stats だけ名前が違う
MOVE_COLS = {"SlowWalkSpeed": "SlowWalkSpeed", "WalkSpeed": "WalkSpeed", "RunSpeed": "RunSpeed",
             "RideSprintSpeed": "RideSprintSpeed", "TransportSpeed": "TransportSpeed", "SwimSpeed": "SwimSpeed",
             "SwimDashSpeed": "SwimDashSpeed", "Stamina": "Stamina"}
JP_ELEM = {"Normal": "無", "Fire": "炎", "Water": "水", "Leaf": "草", "Electricity": "雷", "Ice": "氷",
           "Earth": "地", "Dark": "闇", "Dragon": "竜"}
JP_WORK = {"火おこし": "EmitFlame", "水やり": "Watering", "種まき": "Seeding", "発電": "GenerateElectricity",
           "手作業": "Handcraft", "採集": "Collection", "伐採": "Deforest", "採掘": "Mining", "製薬": "ProductMedicine",
           "冷却": "Cool", "運搬": "Transport", "牧場": "MonsterFarm"}
# 仮文のまま公開されている説明文を、生の英語文で置き換える対象(図鑑に入れる物だけ)
PLACEHOLDER_ASSETS = {"WorldTreeDragon"}  # 文中の {ReferencePassiveN_...} は仲間用の行から引く

changes = []


def val(v):
    return int(v) if isinstance(v, float) and v.is_integer() else v


def load(path):
    s = open(path, encoding="utf-8").read()
    return s, json.loads(s)


def dump(obj, indent, trailing=""):
    return json.dumps(obj, ensure_ascii=False, indent=indent) + trailing


def save(path, old_text, obj, indent):
    """読んでそのまま書いて同じバイトになる事を確かめてから、変わっていれば書く"""
    assert dump(json.loads(old_text), indent) == old_text, f"{path}: 元の整形を保てない"
    new_text = dump(obj, indent)
    if new_text != old_text:
        open(path, "w", encoding="utf-8").write(new_text)


def note(kind, id_, name, field, old, new):
    changes.append({"kind": kind, "id": id_, "name": name, "field": field, "old": old, "new": new})


def set_field(d, key, new, kind, id_, name, field=None):
    if key in d and d[key] != new:
        note(kind, id_, name, field or key, d[key], new)
        d[key] = new


def asset_of_icon(icon):
    return re.search(r"T_(.+?)_icon_normal", icon or "").group(1)


def reference_range(text_, param_row, en):
    """文中の {ReferencePassiveN_EffectValueM} を、ランク1〜5の値の範囲(例 50〜250)にする"""
    ranks = low(table("PassiveSkill/DT_PartnerSkillParameter"))[param_row]["TextReferencePassiveSkills"]
    passives = {k.lower(): v for k, v in table("PassiveSkill/DT_PassiveSkill_Main_Common").items()}

    def f(m):
        n, v = int(m.group(1)), m.group(2)
        vals = [passives[r["PassiveSkillIds"][n - 1]["Key"].lower()][f"EffectValue{v}"] for r in ranks]
        return f"{min(vals):g}{'-' if en else '〜'}{max(vals):g}"

    return re.sub(r"\{ReferencePassive(\d)_EffectValue(\d)\}", f, text_)


def main():
    raw = pal_rows()

    # 1. combat_stats と characters
    s, combat = load(COMBAT)
    cs, chars = load(CHARS)
    n_combat = n_chars = 0
    for c in combat:
        r = raw.get(c["asset"].lower())
        if not r:
            continue
        n_combat += 1
        for k, rc in STAT_COLS:
            new = short(r[rc]) if k in ("type1", "type2") else val(r[rc])
            set_field(c, k, new, "combat_stats", c["asset"], c["name"], k)
    for c in chars["pals"]:
        r = raw.get(c["asset"].lower())
        if not r or "stats" not in c:
            continue
        n_chars += 1
        for k, rc in STAT_COLS:
            new = short(r[rc]) if k in ("type1", "type2") else val(r[rc])
            if CHAR_KEY.get(k, k) == "element_type1" or CHAR_KEY.get(k, k) == "element_type2":
                assert c["stats"][CHAR_KEY[k]] == new, f"{c['asset']}: 属性が変わる(elements の直しが要る)"
            set_field(c["stats"], CHAR_KEY.get(k, k), new, "characters", c["asset"], c["name"], "stats." + CHAR_KEY.get(k, k))
        set_field(c["stats"], "zukan_index", val(r["ZukanIndex"]), "characters", c["asset"], c["name"], "stats.zukan_index")
        for k, rc in (("hp", "HP"), ("attack", "MeleeAttack"), ("defense", "Defense")):  # attack は近接攻撃と同じ値
            set_field(c["scaling"], k, val(r[rc]), "characters", c["asset"], c["name"], "scaling." + k)
        for k, rc in (("friendship_hp", "Friendship_HP"), ("friendship_shotattack", "Friendship_ShotAttack"), ("friendship_defense", "Friendship_Defense")):
            set_field(c, k, val(r[rc]), "characters", c["asset"], c["name"], k)

    # 5. 仮文の説明文
    for c in combat:
        if c["asset"] in PLACEHOLDER_ASSETS and re.search(r"investigat", c["partner_skill_desc"]):
            new = render(text("DT_PalFirstActivatedInfoText", True)["pal_first_spawn_desc_" + c["asset"].lower()], en=True)
            new = reference_range(new, COMPANION_ROWS[c["asset"].lower()], en=True)
            new = new.replace("\r\n\r\n", " ")  # 段落の区切りは他の説明文と同じ一続きの文にする
            assert "{" not in new, new
            set_field(c, "partner_skill_desc", new, "combat_stats", c["asset"], c["name"])
    save(COMBAT, s, combat, 2)
    save(CHARS, cs, chars, 4)

    # 2・3. clean と name_map(日本語名で対応づけ。アイコン名が asset)
    ns, nmap = load(NAMEMAP)
    ps, clean = load(CLEAN)
    by_name = {e["name"]: e for e in nmap}
    for p in clean:
        e = by_name[p["name"]]
        a = asset_of_icon(e["icon"])
        r = raw[a.lower()]
        set_field(p, "active_time", "夜" if r["Nocturnal"] else "昼", "pals_clean", p["id"], p["name"])
        set_field(p, "meal_amount", val(r["FoodAmount"]), "pals_clean", p["id"], p["name"])
        # 属性は生の ElementType1/2 に合わせる(並びだけの違いは直さない)。is_dark_type は闇を含むか
        types = [JP_ELEM[short(r[x])] for x in ("ElementType1", "ElementType2") if short(r[x]) != "None"]
        if set(p["types"]) != set(types):
            note("pals_clean", p["id"], p["name"], "types", p["types"], types)
            p["types"] = types
        set_field(p, "is_dark_type", "闇" in p["types"], "pals_clean", p["id"], p["name"])
        # work_suitability は直さず、食い違いだけ出す
        work = {j: r["WorkSuitability_" + w] for j, w in JP_WORK.items()}
        if p["work_suitability"] != work:
            print(f"  [報告] work_suitability が違う {p['id']} {p['name']}")
    for e in nmap:
        a = asset_of_icon(e["icon"])
        r = raw[a.lower()]
        set_field(e, "en_name", pal_name(a, en=True), "name_map", a, e["name"])
        new = f"{r['ZukanIndex']}{r['ZukanIndexSuffix']}"
        if e.get("zukan") != new:
            note("name_map", a, e["name"], "zukan", e.get("zukan"), new)
            e["zukan"] = new
    save(NAMEMAP, ns, nmap, 2)
    save(CLEAN, ps, clean, 2)

    # 4. 移動速度(元の整形は indent=1・末尾の改行なし)
    ms, move = load(MOVE)
    for a, ent in move.items():
        r = raw.get(a.lower())
        if not r:
            continue
        for k, rc in MOVE_COLS.items():
            if k in ent["movement"]:
                new = str(val(r[rc]))
                set_field(ent["movement"], k, new, "movement", a, pal_name(a) or a)
        if "level80" in ent:  # 基礎 + 種族値×係数×80。max は個体値100(×1.3)
            for k, base, rate in (("HP", 900, r["HP"] * 40), ("攻撃", 100, r["ShotAttack"] * 6), ("防御", 50, r["Defense"] * 6)):
                set_field(ent["level80"], k, {"min": base + rate, "max": base + rate * 13 // 10}, "level80", a, pal_name(a) or a)
    save(MOVE, ms, move, 1)

    os.makedirs(os.path.dirname(REPORT), exist_ok=True)
    old = json.load(open(REPORT, encoding="utf-8")) if os.path.exists(REPORT) else []
    # 2回目以降は変更0件になるので、前回までの記録を残す(同じ行は重ねない)
    merged = old + [c for c in changes if c not in old]
    json.dump(merged, open(REPORT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"combat_stats {n_combat}行 / characters {n_chars}行を照合")
    print(f"変更 {len(changes)} 件", dict(Counter(c["kind"] for c in changes)))


if __name__ == "__main__":
    main()
