"""手持ちで塔ボス編成(palworld_combat.html の「塔ボス編成(手持ち)」)用データ。

出力 game_data/tower_team_data.js の const TOWER_TEAM_DATA = {bosses, supports, ultimates}。
正は専用サーバーの生の表(game_tables 経由)。読む入力は palworld_combat_data.json(アイコン名→図鑑番号・技)と
game_data/boss_reward_data.js(塔ボスのレベル。bossguide と同じ値を使うため手書きしない)。

- bosses: 塔ボス8体 × 通常/ハード。実質HP=(500+5Lv+HP×0.5×Lv)×EnemyMaxHPRate÷EnemyReceiveDamageRate、防御=50+Defense×0.075×Lv
- supports: 図鑑番号→{kind, element?, values:[★0〜4]}。パートナースキルのうち、手持ちのパルの与ダメージに効く物だけ。
  プレイヤーの矢で付けられない状態異常(闇・泥・つた・濡れ)の与ダメ増加は入れない。
  ライド中だけの強化、プレイヤー自身の強化(グランドラー・シロカバネ・モノクローナ等)、
  「手持ちの〜属性パルの数×%」のような手持ちの顔ぶれで変わる自己強化(マグマンダー・レイバーン等)も入れない。
- bosses[].resist: StatusResistUpRate。状態異常をかけ直すたびに必要量が (1+この値) 倍になる(塔は1=倍々、レイドはほぼ100)
- selfBuffs: 図鑑番号→{values:[★0〜4], time, cooldown}。発動すると一定時間だけ自分の攻撃が上がるパートナースキル(秒数は DT_PartnerSkill)
- gear: お供のパルに付けるアクセサリー(bLegalInGame、パルの攻撃+%・属性+%)。{asset, name, icon, atk, el:{属性:%}}。
  同じ「パルの攻撃+%」を2つ付けた時に両方効くかは未確認(画面では足し算)
- ultimates: 図鑑番号→{name, element, power, cooldown, mult:[★0〜4]}。威力とクールタイムがある固有のパートナースキル技
"""
import json
import re

from game_tables import COMPANION_ROWS, TABLES, load_js, low, partner_values, short, table, text
from js_data_writer import write_js_consts

# bossguide.js の表記(order 1〜8 の順)。RAW は生の表の行名 GYM_<X>(通常)と GYM_<X>_2(ハード)
BOSSES = [
    ("ゾーイ＆エレパンダ", "ElecPanda", "GrassBoss"), ("リリィ＆リリクイン", "LilyQueen", "ForestBoss"),
    ("アクセル＆ボルゼクス", "ThunderDragonMan", "ElectricBoss"), ("マーカス＆ホルス", "Horus", "DesertBoss"),
    ("ヴィクター＆ゼノグリフ", "BlackGriffon", "SnowBoss"), ("サヤ＆セレムーン", "MoonQueen", "SakurajimaBoss"),
    ("ビョルン＆ヒョウガオー", "SnowTigerBeastman", "VikingBoss"), ("アウリ＆シャオロン", "BlueSkyDragon", "SorajimaBoss"),
]
# レイド: (bossguide の id, 表記, DT_PalRaidBoss の PalSummon_<X>, HPに足す部位の行名の末尾)。ムーンロードだけ手・頭が別の行
RAIDS = [
    ("bellanoir", "ベラノワール", "NightLady", []), ("bellanoir_libero", "ベラルージュ", "NightLady_Dark", []),
    ("blazamut_ryu", "ボルドラゴ", "KingBahamut_Dragon", []), ("xenolord", "ゼノドラン", "DarkMechaDragon", []),
    ("hartalis", "レジェンディア", "LegendDeer", []),
    ("moonlord", "ムーンロード", "YakushimaBoss002", ["hand_left", "hand_right", "head"]),
]
BOSS_MGR = TABLES / "Pal/Content/Pal/Blueprint/System/BP_PalBossBattleManager.json"
RAID_TABLE = TABLES / "Pal/Content/Pal/Blueprint/RaidBoss/DT_PalRaidBoss.json"
HARD_LEVELS = [72, 74, 76, 78, 80, 80, 80, 80]

# (EffectType の前置き → kind)。elemAtk は別扱い(ShotAttack + AssignOthers)
SIMPLE_KINDS = {"DamageRateIfDefender_Burn": "burn", "DamageRateIfDefender_Poison": "poison",
                "BulletHit_StackBuff": "stack", "PartnerSkillCoolTime_Decrease": "partnerCt"}


def main():
    combat = json.load(open("palworld_combat_data.json", encoding="utf-8"))
    by_asset = {}
    for p in combat:
        if m := re.search(r"T_(.+?)_icon", p.get("icon") or ""):
            by_asset[m[1].lower()] = p

    pm = low(table("Character/DT_PalMonsterParameter"))
    passives = low({**table("PassiveSkill/DT_PassiveSkill_Main"), **table("PassiveSkill/DT_PassiveSkill_Main_Common")})
    reward = load_js("game_data/boss_reward_data.js")

    def eff_hp(row, lv):
        """実質HP = (500+5Lv+HP×0.5×Lv)×EnemyMaxHPRate÷EnemyReceiveDamageRate"""
        return (500 + 5 * lv + row["HP"] * 0.5 * lv) * row["EnemyMaxHPRate"] / row["EnemyReceiveDamageRate"]

    def row_def(row, lv):
        return 50 + row["Defense"] * 0.075 * lv

    def types_of(*vals):
        return [short(v) for v in vals if short(v) != "None"]

    # 塔: BP_PalBossBattleManager の BossInfoMap(レベルと制限時間)と MultiPlayerBossHPMap(人数ごとのHP倍率)
    mgr = next(e for e in json.load(open(BOSS_MGR, encoding="utf-8")) if e.get("Properties", {}).get("BossInfoMap"))["Properties"]
    info = {e["Key"].split("::")[1]: {d["Key"].split("::")[1]: d["Value"] for d in e["Value"]["DifficultyParameter"]} for e in mgr["BossInfoMap"]}
    hp_mult = {m["Key"]: m["Value"] for m in mgr["MultiPlayerBossHPMap"] if int(m["Key"]) <= 4}
    assert hp_mult == {"1": 1.0, "2": 1.4, "3": 1.8, "4": 2.1}, hp_mult

    bosses = []
    for order, (name, raw, key) in enumerate(BOSSES, 1):
        diffs = {}
        for diff, suffix in (("normal", ""), ("hard", "_2")):
            d = info[key]["Normal" if diff == "normal" else "Hard"]
            assert d["PalID"]["Key"].lower() == f"gym_{raw.lower()}{suffix}" and d["BattleTimeLimit"] == 600, (key, d["PalID"])
            lv = d["Level"]
            assert lv == reward[f"tower-{order}"][0 if diff == "normal" else 1]["level"], (key, lv)
            assert not d["bOverrideMultiPlayerBossHPMap"]
            r = pm[f"gym_{raw.lower()}{suffix}"]
            diffs[diff] = {"level": lv, "hp": round(eff_hp(r, lv)), "timeLimit": d["BattleTimeLimit"],
                           "forms": [{"types_en": types_of(r["ElementType1"], r["ElementType2"]), "def": round(row_def(r, lv), 1)}]}
        bosses.append({"id": f"tower-{order}", "kind": "tower", "name": name, "resist": r["StatusResistUpRate"], "icon": by_asset[raw.lower()]["icon"], "diffs": diffs})
    assert [b["diffs"]["hard"]["level"] for b in bosses] == HARD_LEVELS
    zoe, saya = bosses[0]["diffs"]["hard"], bosses[5]["diffs"]["hard"]
    assert abs(zoe["hp"] - 4_640_000) < 1e4 and abs(zoe["forms"][0]["def"] - 590) < 1, zoe
    assert abs(saya["hp"] - 2_836_500) < 1e4 and abs(saya["forms"][0]["def"] - 710) < 1, saya

    # レイド: DT_PalRaidBoss の InfoList[0]。第2形態(CanModeChange)は属性が変わり、追加パッシブの防御が乗る。
    # 人数でHPが増える表・第2形態への切替HP・回復量・制限時間は生データで確認できていない(入れない)
    raid_rows = low(next(e["Rows"] for e in json.load(open(RAID_TABLE, encoding="utf-8")) if isinstance(e.get("Rows"), dict)))
    for bid, name, raw, parts in RAIDS:
        diffs = {}
        for diff, suffix in (("normal", ""), ("hard", "_2")):
            sn = next((k for k in (f"PalSummon_{raw}{suffix}", ) if k.lower() in raid_rows), None)
            if not sn:
                continue
            x = raid_rows[sn.lower()]["InfoList"][0]
            lv = x["Level"]
            rid = x["PalID"]["Key"].lower()
            assert lv == reward[f"raid-{bid}"][0 if diff == "normal" else 1]["level"], (bid, lv)
            ids = [rid] + [f"{rid[:-2]}_{p}_2" if rid.endswith("_2") else f"{rid}_{p}" for p in parts]
            r = pm[rid]
            hp = sum(eff_hp(pm[i], lv) for i in ids)
            form1 = types_of(x["OverrideInitialElement1"], x["OverrideInitialElement2"]) or types_of(r["ElementType1"], r["ElementType2"])
            forms = [{"types_en": form1, "def": round(row_def(r, lv), 1)}]
            if x["CanModeChange"]:
                dpct = 0
                for pid in x["ModeChange_AddPassiveSkill"]:
                    p = passives[pid.lower()]
                    dpct += sum(p["EffectValue" + i] for i in "1234" if short(p["EffectType" + i]) == "Defense" and short(p["TargetType" + i]) == "ToSelf")
                forms.append({"types_en": types_of(x["ModeChange_Element1"], x["ModeChange_Element2"]),
                              "def": round(row_def(r, lv) * (1 + dpct / 100), 1), "defPassivePct": dpct})
            diffs[diff] = {"level": lv, "hp": round(hp), "timeLimit": None, "forms": forms, **({"rough": True} if parts else {})}
        bosses.append({"id": f"raid-{bid}", "kind": "raid", "name": name, "resist": r["StatusResistUpRate"], "icon": by_asset.get(raw.lower(), {}).get("icon"), "diffs": diffs})  # ムーンロードはアイコンが無い

    pp = low(table("PassiveSkill/DT_PartnerSkillParameter"))
    waza = {short(v["WazaType"]).lower(): v for v in table("Waza/DT_WazaDataTable").values()}

    partner = table("PartnerSkill/DT_PartnerSkill")
    supports, ultimates, self_buffs, skipped = {}, {}, {}, []
    for asset, p in by_asset.items():
        row = pp.get(COMPANION_ROWS.get(asset, asset))
        if not row:
            continue
        found = []  # (kind, element, passive番号, 効果番号)
        for j, sp in enumerate(row["PassiveSkills"][0]["SkillAndParametersArray"] if row["PassiveSkills"] else []):
            ps = passives[sp["SkillName"]["Key"].lower()]
            for i in "1234":
                t, tt = short(ps["EffectType" + i]), short(ps["TargetType" + i])
                el = short(ps["TargetElementType"])
                if t == "ShotAttack" and tt == "ToSelf" and sp["Parameters"]["AssignOthers"] and el != "None":
                    found.append(("elemAtk", el, j, i))
                elif t == "ShotAttack" and tt == "ToSelf":
                    skipped.append(p["name"])  # 手持ちの顔ぶれで変わる自己強化。入れない
                elif t.startswith("ElementBoostWeakness_"):
                    found.append(("weakness", t.split("_", 1)[1], j, i))
                elif t in SIMPLE_KINDS:
                    found.append((SIMPLE_KINDS[t], None, j, i))
                elif t == "LifeDrainPower_AttackUp":
                    found.append(("drain", None, j, i))
        assert len(found) <= 1, (asset, found)
        if found:
            kind, el, j, i = found[0]
            if kind == "drain":  # 効果値は1〜5の段階。実際の倍率は文の「攻撃力が40 / 50 / 60 / 70 / 80%上昇」
                m = re.search(r"攻撃力が([\d. /]+)%上昇", p["partner_skill"]["effect"])
                vals = [float(v) for v in m[1].split(" / ")]
            else:
                vals = [abs(v) for v in partner_values(asset, f"Passive{j + 1}_EffectValue{i}")]
            assert len(vals) == 5, (asset, vals)
            e = {"kind": kind, "values": [int(v) if float(v).is_integer() else v for v in vals]}
            if el:
                e["element"] = el
            supports[p["dex_id"]] = e

        if row["ActiveSkill"]["SkillName"] in ("Berserk", "StatusUp"):  # ほかの StatusUp_* はプレイヤー側の強化
            vals = [sum(passives[k["Key"].lower()]["EffectValue" + i] for k in r["PassiveSkillIds"] for i in "1234"
                        if short(passives[k["Key"].lower()]["EffectType" + i]) == "ShotAttack") for r in row["TextReferencePassiveSkills"]]
            assert len(vals) == 5 and " / ".join(f"{v:g}" for v in vals) in p["partner_skill"]["effect"], (asset, vals)
            t = partner[row["ActiveSkill"]["SkillName"]]
            self_buffs[p["dex_id"]] = {"values": vals, "time": t["EffectTime"], "cooldown": t["CoolDownTime"]}

        w = waza.get(short(row["ActiveSkill"]["WazaID"]).lower())
        if w and w["Power"] > 0 and w["CoolTime"] > 0:
            mult = list(row["ActiveSkill"]["ActiveSkill_MainValueByRank"])
            mult += [mult[-1]] * (5 - len(mult))
            ultimates[p["dex_id"]] = {"name": p["partner_skill"]["name"], "element": short(w["Element"]), "power": w["Power"],
                                      "cooldown": w["CoolTime"], "mult": mult[:5]}

    # アクセサリー: 付けた先のお供(ToOtomo)の攻撃%・属性%だけ。順番は生の表の並び
    icons = {x["asset"]: x["icon"] for x in load_js("game_data/items_dex_data.js")}
    names = text("DT_ItemNameText_Common")
    gear = []
    for asset, it in table("Item/DT_ItemDataTable_Common").items():
        if short(it["TypeA"]) != "Accessory" or not it["bLegalInGame"]:
            continue
        atk, el = 0, {}
        for f in ("PassiveSkillName", "PassiveSkillName2", "PassiveSkillName3", "PassiveSkillName4"):
            ps = passives.get(it[f].lower())
            for i in "1234" if ps else "":
                t = short(ps["EffectType" + i])
                if short(ps["TargetType" + i]) != "ToOtomo":
                    continue
                v = ps["EffectValue" + i]
                v = int(v) if float(v).is_integer() else v
                if t == "ShotAttack":
                    atk += v
                elif t.startswith("ElementBoost_"):
                    el[t.split("_", 1)[1]] = el.get(t.split("_", 1)[1], 0) + v
        if atk or el:
            gear.append({"asset": asset, "name": names["item_name_" + asset.lower()], "icon": icons[asset], "atk": atk, "el": el})
    assert len(gear) == 38, len(gear)

    write_js_consts("game_data/tower_team_data.js",
                    [("TOWER_TEAM_DATA", {"hpMult": hp_mult, "bosses": bosses, "supports": supports, "ultimates": ultimates, "selfBuffs": self_buffs, "gear": gear})])
    kinds = {}
    for e in supports.values():
        kinds[e["kind"]] = kinds.get(e["kind"], 0) + 1
    print(f"bosses {len(bosses)} / supports {len(supports)} {kinds} / ultimates {len(ultimates)} / selfBuffs {len(self_buffs)} / gear {len(gear)}")
    print("入れなかった手持ち数で変わる自己強化:", " ".join(sorted(set(skipped))))


if __name__ == "__main__":
    main()
