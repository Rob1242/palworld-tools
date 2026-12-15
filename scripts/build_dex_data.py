import json

from js_data_writer import write_js_consts

CLEAN_PATH = "palworld_pals_clean.json"
NAME_MAP_PATH = "palworld_name_jp_en_map.json"
COMBAT_PATH = "palworld_combat_stats.json"
SPAWN_PATH = "palworld_spawn_data.json"
OUTPUT_PATH = "palworld_dex_data.json"
JS_OUTPUT_PATH = "game_data/dex_data.js"

# 入手時期。build_pal_data.py の算出方法と完全に同一にする(基準がページ間でズレないように)。
# 野生の最小出現レベルで切る。野生に出ないパル(配合・ボス・レイド限定)は "special"。
TIER_EARLY_MAX = 15     # このレベル以下で野生に出るなら序盤で捕まえられる
TIER_MID_MAX = 35


def build_spawn_tiers():
    data = json.load(open(SPAWN_PATH, encoding="utf-8"))
    min_lv = {}
    for p in data["pals"]:
        zones = p.get("wildZones") or []
        if zones:
            min_lv[p["asset"].lower()] = min(z.get("minLevel", 99) for z in zones)
    return min_lv


def tier_of(asset: str, min_lv: dict) -> str:
    lv = min_lv.get((asset or "").lower())
    if lv is None:
        return "special"          # 野生に出ない = 配合・ボス・レイドなど
    if lv <= TIER_EARLY_MAX:
        return "early"
    if lv <= TIER_MID_MAX:
        return "mid"
    return "late"


def asset_of(icon: str) -> str:
    return icon.split("/")[-1].replace("T_", "").replace("_icon_normal.webp", "")

STAT_KEYS = [
    "hp",
    "melee_attack",
    "shot_attack",
    "defense",
    "support",
    "craft_speed",
    "max_full_stomach",
    "food_amount",
    "type1",
    "type2",
    "rarity",
    "size",
    "run_speed",
    "ride_sprint_speed",
    "partner_skill_desc",
]


def pick_stats(entry):
    return {k: entry.get(k) for k in STAT_KEYS}


def main():
    clean = json.load(open(CLEAN_PATH, encoding="utf-8"))
    name_map = {e["name"]: e for e in json.load(open(NAME_MAP_PATH, encoding="utf-8"))}
    combat = json.load(open(COMBAT_PATH, encoding="utf-8"))
    # 英語名は亜種(Fuack Ignis など)で基本種とぶつかるので、アイコン名の asset で引く(大文字小文字は表ごとにずれる)
    combat_by_asset = {c["asset"].lower(): c for c in combat}
    min_lv = build_spawn_tiers()

    dex = []
    for p in clean:
        mapping = name_map.get(p["name"], {})
        icon = mapping.get("icon")
        asset = asset_of(icon or "")
        if asset.lower() not in combat_by_asset:
            raise KeyError(f"種族値が見つからない: id={p['id']} {p['name']} asset={asset!r}")
        stats = pick_stats(combat_by_asset[asset.lower()])

        work = {r: lv for r, lv in p["work_suitability"].items() if lv > 0}

        dex.append(
            {
                "id": p["id"],
                "name": p["name"],
                "en_name": mapping.get("en_name"),
                "zukan": mapping["zukan"],
                "icon": icon,
                "tier": tier_of(asset, min_lv),
                "types": p["types"],
                "active_time": p["active_time"],
                "is_dark_type": p["is_dark_type"],
                "ride": p["ride"],
                "work": work,
                "meal_amount": p["meal_amount"],
                "partner_skill": p["partner_skill"],
                "stats": stats,
                "stats_status": "exact",
                "detail_url": p["detail_url"],
            }
        )

    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(dex, f, ensure_ascii=False, indent=2)

    write_js_consts(JS_OUTPUT_PATH, [("PAL_DEX_DATA", dex)])

    print(f"total: {len(dex)}")
    print(f"{OUTPUT_PATH} written, {JS_OUTPUT_PATH} written")


if __name__ == "__main__":
    main()
