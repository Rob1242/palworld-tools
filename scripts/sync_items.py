"""アイテム・テクノロジーを、ゲーム本体の表(game_tables.py 経由)に合わせる。

2026-12-15 ゲーム1.1(ビルド27199143)の取り込みで追加。何度流しても同じ結果になる。

    python3 scripts/sync_items.py          元ファイルを直す(build_items_data の前)
    python3 scripts/sync_items.py --post   build の後に production / dropped_by / 数値を上書きする

流す順:
    sync_items → build_items_data → split_item_descriptions → build_technology_data
    → build_building_items → build_material_items_data → sync_items --post

■ 前半(--post なし)
  game_data/items.json            生の列と1対1の数値を合わせる。新しい品(bLegalInGame=true)を足す
  game_data/item_jp_raw/jp_0_2466.json   日本語の説明文を合わせる。新しい品の名前・説明を足す
  game_data/technology_raw.json   Lv・コストを合わせる。新しい技術を足す
■ 後半(--post)
  game_data/items_stats_extra.js / .json   攻撃・耐久度・防御・HP・シールド、tech_level
  game_data/items_obtain_data.js           production(asset ごと)と dropped_by を作り直す。special_source は触らない

変更の一覧は tmp/sync_report/items.pre.json / items.post.json(と、合わせた items.json)に出る。
変更が0件の回は上書きしない(前の回の一覧を残す)。
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import game_tables as g
from js_data_writer import write_js_consts

ROOT = g.ROOT
GD = ROOT / "game_data"
REPORT_DIR = ROOT / "tmp" / "sync_report"

# items.json の項目 → 生の DT_ItemDataTable の列。1対1で意味が分かるものだけ
# (生の表と突き合わせて、ほぼ全件一致している組だけを採った)
ITEM_FIELDS = {
    "rarity": "Rarity", "rank": "Rank", "price": "Price", "weight": "Weight", "max_stack": "MaxStackCount",
    "restore_satiety": "RestoreSatiety", "restore_sanity": "RestoreSanity", "restore_health": "RestoreHealth",
    "durability": "Durability", "magazine_size": "MagazineSize", "physical_atk": "PhysicalAttackValue",
    "hp_value": "HPValue", "physical_def": "PhysicalDefenseValue", "shield_value": "ShieldValue",
    "magic_atk": "MagicAttackValue", "magic_def": "MagicDefenseValue",
    "sneak_atk_rate": "SneakAttackRate", "corruption_factor": "CorruptionFactor", "sort_id": "SortID",
}
# 画面の表示名 → 生の列(items_stats_extra)
STAT_FIELDS = {"攻撃": "PhysicalAttackValue", "耐久度": "Durability", "防御": "PhysicalDefenseValue",
               "HP": "HPValue", "シールド": "ShieldValue"}

changes = []  # {"kind","id","name","field","old","new"}


def log(kind, id_, name, field, old, new):
    changes.append({"kind": kind, "id": id_, "name": name, "field": field, "old": old, "new": new})


def read_text(path):
    return Path(path).read_text(encoding="utf-8")


def write_json_checked(path, data, raw_text, **dump_kw):
    """元の整形のまま書く。読んでそのまま書いて同じにならない整形なら止まる(差分が全行に広がるのを防ぐ)"""
    assert json.dumps(json.loads(raw_text), ensure_ascii=False, **dump_kw) == raw_text, f"{path}: 整形が合わない"
    Path(path).write_text(json.dumps(data, ensure_ascii=False, **dump_kw), encoding="utf-8")


def js_const(path):
    """(値, 元の文字列)。書き戻しが元と同じ形になる事を確かめる"""
    s = read_text(path)
    name = re.match(r"const (\w+) = ", s).group(1)
    val = g.load_js(path.relative_to(ROOT))
    out = f"const {name} = {json.dumps(val, ensure_ascii=False, separators=(',', ':'))};\n"
    assert out == s, f"{path}: 書き戻しの形が合わない"
    return name, val


def same_num(a, b):
    return a == b and type(a) is not bool and type(b) is not bool


# ------------------------------------------------------------------ 前半

def jp_text(asset):
    """生の日本語の説明(render 済み)。無い・空・「-」は None"""
    r = g.item_row(asset)
    o = r["OverrideDescription"] if r else "None"
    t = _jdesc().get(o.lower() if o != "None" else "item_desc_" + asset.lower())
    t = g.render(t) if t else None
    return None if not t or t.strip() == "-" else t


def en_text(asset):
    r = g.item_row(asset)
    o = r["OverrideDescription"] if r else "None"
    t = _edesc().get(o.lower() if o != "None" else "item_desc_" + asset.lower())
    return g.render(t, en=True) if t else ""


def _jdesc():
    return g._t("jdesc", lambda: g.text("DT_ItemDescriptionText_Common"))


def _edesc():
    return g._t("edesc", lambda: g.text("DT_ItemDescriptionText_Common", en=True))


def norm(s):
    return re.sub(r"\s+", "", s or "")


def sync_description(site, raw):
    """サイトの説明文 site を生の文 raw に合わせた結果を返す(変えない時は site)。
    サイトの文は、生の文の後ろに「耐寒Lv2」などの効果を足してある物がある。そこは残す"""
    ns, nr = norm(site), norm(raw)
    if site and site != "-" and ns.startswith(nr):
        return site
    if site and site != "-":
        # 末尾の効果部分 = 最後の「。」より後ろ。生の文に無ければ残す
        tail = site.rsplit("。", 1)[1] if "。" in site else ""
        if tail.strip() and norm(tail) not in nr:
            return raw + tail
    return raw


def find_icon(icon_name, files):
    """生のアイコン名に当たる画像(game_data/icons/items)。無ければ None"""
    low = icon_name.lower()
    hits = sorted(f for f in files if f.lower().removesuffix(".webp").removeprefix("t_itemicon_") == low
                  or f.lower().removesuffix(".webp").endswith("_" + low))
    return hits[0] if hits else None


def sync_items_json(summary):
    path = GD / "items.json"
    raw_text = read_text(path)
    data = json.loads(raw_text)
    items = data["items"]
    by_asset = {i["asset"]: i for i in items}
    table = g.low(g.table("Item/DT_ItemDataTable"))

    # 数値を生に合わせる
    for it in items:
        row = table.get(it["asset"].lower())
        if not row:
            continue
        for f, col in ITEM_FIELDS.items():
            if f in it and col in row and not same_num(it[f], row[col]):
                log("item", it["asset"], it["name"], f, it[f], row[col])
                it[f] = row[col]
    for a, v in data["items_dynamic"].items():
        row = table.get(a.lower())
        d = v["dynamic"]
        if row and "durability" in d and d["durability"] != row["Durability"]:
            d["durability"] = float(row["Durability"])

    # 新しい品
    tmpl_keys = list(items[0])
    a_disp = {i["type_a"]: i["type_a_display"] for i in items}
    b_disp = {i["type_b"]: i["type_b_display"] for i in items}
    files = [p.name for p in (GD / "icons" / "items").iterdir()]
    added = []
    for key, row in g.table("Item/DT_ItemDataTable").items():
        if key in by_asset or not row["bLegalInGame"]:
            continue
        name_en, name_jp = g.item_name(key, en=True), g.item_name(key)
        if not name_en or name_en == "-" or not name_jp or name_jp == "-":
            summary["item_new_skipped"].append(key)
            continue
        assert row["TypeA"] in a_disp and row["TypeB"] in b_disp, f"{key}: 種別の表示名が分からない"
        icon = find_icon(row["IconName"], files)
        it = {
            "name": g.render(name_en, en=True), "asset": key,
            "icon": f"/icons/items/{icon}" if icon else "",
            "rarity": row["Rarity"], "type_a": row["TypeA"], "type_b": row["TypeB"],
            "type_a_display": a_disp[row["TypeA"]], "type_b_display": b_disp[row["TypeB"]],
            "sort_id": row["SortID"], "description": en_text(key),
            "weight": row["Weight"], "price": row["Price"], "max_stack": row["MaxStackCount"],
            "restore_satiety": row["RestoreSatiety"], "restore_sanity": row["RestoreSanity"],
            "restore_health": row["RestoreHealth"], "durability": row["Durability"],
            "magazine_size": row["MagazineSize"], "physical_atk": row["PhysicalAttackValue"],
            "hp_value": row["HPValue"], "physical_def": row["PhysicalDefenseValue"],
            "shield_value": row["ShieldValue"], "magic_atk": row["MagicAttackValue"],
            "magic_def": row["MagicDefenseValue"], "element_type": row["ElementType"],
            "sneak_atk_rate": row["SneakAttackRate"], "corruption_factor": row["CorruptionFactor"],
            "rank": row["Rank"],
            "passive_skills": [row["PassiveSkillName"], row["PassiveSkillName2"], row["PassiveSkillName3"], row["PassiveSkillName4"]],
            "waza_id": row["WazaID"], "not_consumed": row["bNotConsumed"], "enable_handcraft": row["bEnableHandcraft"],
            "tech_tree_lock": row["TechnologyTreeLock"], "item_static_class": row["ItemStaticClass"],
            "drop_item_type": row["DropItemType"],
        }
        assert list(it) == tmpl_keys, "items.json の項目の並びが変わっている"
        items.append(it)
        added.append(key)
        summary["item_new_noicon"] += 0 if icon else 1
        log("item", key, name_jp, "追加", None, it["name"])
    if added:
        items.sort(key=lambda i: i["asset"])
    if changes or added:
        write_json_checked(path, data, raw_text, indent=4)
    summary["item_new"] = added


def sync_jp_raw(summary):
    path = GD / "item_jp_raw" / "jp_0_2466.json"
    raw_text = read_text(path)
    jp = json.loads(raw_text)
    items = json.loads(read_text(GD / "items.json"))["items"]
    dex = {i["asset"]: i for i in g.load_js("game_data/items_dex_data.js")}
    dirty = False

    def put(asset, field, old, new, name):
        nonlocal dirty
        log("item_jp", asset, name, field, old, new)
        dirty = True

    for it in items:
        a = it["asset"]
        row = g.item_row(a)
        if not row:
            continue
        raw_name = g.item_name(a)
        raw_name = g.render(raw_name) if raw_name else None
        raw_name = None if not raw_name or raw_name.strip() == "-" else raw_name
        raw_desc = jp_text(a)
        if raw_desc and re.search(r"<[^>]*>", raw_desc):
            summary["desc_tag_left"].append(a)
            raw_desc = None
        ent = jp.get(a)
        if ent is None:
            if not row["bLegalInGame"]:
                continue
            cur_name = dex.get(a, {}).get("name_jp")
            if a in summary["item_new"]:
                if not raw_name:
                    continue
                jp[a] = {"name_jp": raw_name, "description_jp": raw_desc or "-"}
                put(a, "追加", None, raw_name, raw_name)
            elif raw_name and cur_name and cur_name != raw_name:
                # jp_raw に無い品は名前をアイコン表などから取っている。生と違うと分かった物だけ足す
                jp[a] = {"name_jp": raw_name, "description_jp": raw_desc or "-"}
                put(a, "name_jp", cur_name, raw_name, raw_name)
            continue
        if raw_name and ent.get("name_jp") != raw_name and a not in summary["item_new"]:
            put(a, "name_jp", ent.get("name_jp"), raw_name, raw_name)
            ent["name_jp"] = raw_name
        if not raw_desc:
            continue
        new = sync_description(ent.get("description_jp"), raw_desc)
        if new != ent.get("description_jp"):
            put(a, "description_jp", ent.get("description_jp"), new, ent["name_jp"])
            ent["description_jp"] = new
    if dirty:
        if any(a not in raw_keys(raw_text) for a in jp):
            jp = dict(sorted(jp.items()))
        write_json_checked(path, jp, raw_text, indent=1)


def raw_keys(raw_text):
    return json.loads(raw_text).keys()


def sync_technology(summary):
    path = GD / "technology_raw.json"
    raw_text = read_text(path)
    tech = json.loads(raw_text)
    TT = g.table("Technology/DT_TechnologyRecipeUnlock")
    low = {k.lower(): v for k, v in TT.items()}
    names = g.text("DT_TechnologyNameText_Common")
    have = set()
    n0 = len(changes)
    for t in tech:
        have.add(t["tech_id"].lower())
        r = low.get(t["tech_id"].lower())
        if not r:
            continue
        for f, col in (("level", "LevelCap"), ("cost", "Cost")):
            if t[f] != r[col]:
                log("technology", t["tech_id"], t["name_jp"], f, t[f], r[col])
                t[f] = r[col]
    # 解放するのが物(アイテム)なら「アイテム」、設置物だけなら「建築物」(既存の分類と同じ列)
    for k, r in TT.items():
        if k.lower() in have:
            continue
        nm = names.get(r["Name"].lower())
        nm = g.render(nm) if nm else None
        if not nm or nm == "-" or re.search(r"<[^>]*>", nm):
            summary["tech_new_skipped"].append(k)
            continue
        cat = "アイテム" if r["UnlockItemRecipes"] else "建築物"
        # アイコンは手元にある画像だけ。無ければ空(build_technology_data が T_icon_unknown.webp にする)
        tech.append({"level": r["LevelCap"], "tech_id": k, "cost": r["Cost"], "category": cat, "name_jp": nm, "icon": ""})
        summary["tech_new"].append(k)
        log("technology", k, nm, "追加", None, f"Lv{r['LevelCap']} {cat}")
    if len(changes) > n0:
        write_json_checked(path, tech, raw_text, indent=2)


# ------------------------------------------------------------------ 後半

def sync_stats_extra(summary):
    # tech_level の正しい値: 技術が解放するレシピの製品 → その技術の Lv
    TT = g.table("Technology/DT_TechnologyRecipeUnlock")
    recipes = g.table("Item/DT_ItemRecipeDataTable")
    lv = defaultdict(set)
    for tid, r in TT.items():
        for rec in r["UnlockItemRecipes"]:
            row = recipes.get(rec)
            lv[(row["Product_Id"] if row else rec).lower()].add(r["LevelCap"])
    table = g.low(g.table("Item/DT_ItemDataTable"))
    names = {i["asset"]: i["name_jp"] or i["name_en"] for i in g.load_js("game_data/items_dex_data.js")}

    js_path = GD / "items_stats_extra.js"
    cname, data = js_const(js_path)
    for a, v in data.items():
        row = table.get(a.lower())
        if not row:
            continue
        for label, col in STAT_FIELDS.items():
            if label in v and not same_num(v[label], row[col]):
                log("stats", a, names.get(a), label, v[label], row[col])
                v[label] = row[col]
        s = lv.get(a.lower())
        if "tech_level" in v and s and v["tech_level"] not in s and len(s) == 1:
            new = next(iter(s))
            log("stats", a, names.get(a), "tech_level", v["tech_level"], new)
            v["tech_level"] = new
    write_js_consts(js_path, [(cname, data)])

    jpath = GD / "items_stats_extra.json"
    if jpath.exists():
        raw_text = read_text(jpath)
        jd = json.loads(raw_text)
        for a, v in jd.items():
            for label in STAT_FIELDS:
                if label in v and label in data.get(a, {}) and v[label] != data[a][label]:
                    v[label] = data[a][label]
        write_json_checked(jpath, jd, raw_text, indent=0)


def pal_display_names():
    """CharacterID(小文字) → (表示名, アイコン用 asset, ボスか)。名前が分からない相手は入れない"""
    M = g.low(g.table("Character/DT_PalMonsterParameter"))
    H = g.low(g.table("Character/DT_PalHumanParameter"))
    Hkeys = {k.lower(): k for k in g.table("Character/DT_PalHumanParameter")}
    pal_n, hum_n = g.text("DT_PalNameText_Common"), g.text("DT_HumanNameText_Common")
    pre_n = g.text("DT_NamePrefixText_Common")
    dex = {}
    for d in json.loads(read_text(ROOT / "palworld_dex_data.json")):
        m = re.search(r"T_(.+?)_icon_normal", d["icon"])
        if m:
            dex[m.group(1).lower()] = m.group(1)
    prefix_re = re.compile(r"^(boss|gym|raid|predator|summon|quest)_")

    def base(cid):
        # 内部用の相手(BOSS_ / Quest_ など)は、前を外した基本の相手の名前を使う
        while True:
            if cid in M or cid in H:
                return cid
            m = prefix_re.match(cid)
            if not m:
                return None
            cid = cid[m.end():]

    def info(cid):
        b = base(cid)
        if not b:
            return None
        r = M.get(b) or H.get(b)
        o = r["OverrideNameTextID"]
        key = (o if o != "None" else "PAL_NAME_" + g.short(r["Tribe"])).lower()
        nm = pal_n.get(key) or hum_n.get(key)
        if not nm or nm.strip() == "-":
            return None
        nm = g.render(nm)
        p = r["NamePrefixID"]
        pt = pre_n.get(p.lower()) if p != "None" else None
        if pt and pt.strip() != "-":
            nm = f"{pt} {nm}"
        if b in M:
            tribe = g.short(r["Tribe"])
            asset = dex.get(tribe.lower(), tribe)
        else:
            asset = Hkeys[b]  # 人間にはパル図鑑のアイコンが無い(画面側で画像が隠れる)
        direct = M.get(cid) or H.get(cid) or {}
        return nm, asset, bool(direct.get("IsBoss")) or cid.startswith("boss_")

    return info


def build_dropped_by(site_lower, allowed):
    """{サイトの品asset: [行]} と、集計用の数(名前が分からず除いた行など)"""
    info = pal_display_names()
    stat = Counter()
    unnamed = Counter()
    # item → [(基の名前, level, worldtree, qty, rate, asset, boss, cid)]
    raw = defaultdict(list)
    for cid, rows in g.drops().items():
        i = info(cid)
        for r in rows:
            a = site_lower.get(r["item"].lower())
            if not a or a not in allowed:
                continue
            if not i:
                unnamed[cid] += 1
                continue
            raw[a].append((i[0], r["level"], r["worldtree"], r["qty"].replace("-", "–"), r["rate"], i[1], i[2], cid))
    stat["unnamed_rows"] = sum(unnamed.values())
    out = {}
    for a, rows in raw.items():
        def label(nm, lv, ow, wt):
            return nm + (f"(Lv.{lv})" if lv else "") + ("(石油リグ)" if ow else "") + ("(世界樹)" if wt else "")

        # 表示名・個数・確率が同じ物は1行(内部用の相手と普通の相手の重なり)
        uniq = {}
        for nm, lv, wt, q, rt, pa, boss, cid in rows:
            uniq.setdefault((label(nm, lv, False, wt), q, rt), [pa, boss, wt, nm, lv, set()])[5].add(cid)
        # 同じ名前で値が違う物は、石油リグの相手だけ asset から分かるので区別を付ける
        count = Counter(k[0] for k in uniq)
        fin = {}
        for (name, q, rt), (pa, boss, wt, nm, lv, cids) in uniq.items():
            if count[name] > 1 and all("oilrig" in c for c in cids):
                name = label(nm, lv, True, wt)
            fin.setdefault((name, q, rt), [pa, boss, wt])
        # 世界樹の追加分で 同じ個数・確率が30を超える物は2行にまとめる
        groups = defaultdict(list)
        for k, v in fin.items():
            if v[2]:
                groups[(k[1], k[2])].append(k)
        res = []
        for k, v in fin.items():
            if v[2] and len(groups[(k[1], k[2])]) > 30:
                continue
            res.append({"pal_asset": v[0], "pal_jp_name": k[0], "qty": k[1], "rate": k[2]})
        for (q, rt), ks in groups.items():
            if len(ks) > 30:
                stat["worldtree_collapsed"] += len(ks)
                for boss, label_ in ((False, "通常"), (True, "ボス")):
                    # 1〜2体の例外(クエスト用の強敵・レイドボスの手)のために反対側の行を出さない
                    if sum(fin[k][1] == boss for k in ks) > len(ks) * 0.05:
                        res.append({"pal_asset": "", "pal_jp_name": f"世界樹にいるパル・敵({label_})", "qty": q, "rate": rt})
        res.sort(key=lambda r: (-float(r["rate"].rstrip("%")), r["pal_jp_name"]))
        out[a] = res
    return out, stat, unnamed


def sync_obtain(summary):
    path = GD / "items_obtain_data.js"
    cname, obtain = js_const(path)
    old = json.loads(json.dumps(obtain))
    dex = g.load_js("game_data/items_dex_data.js")
    site = {d["asset"]: d for d in dex}
    site_lower = {a.lower(): a for a in site}
    table = g.low(g.table("Item/DT_ItemDataTable"))
    # 公開しない品(bLegalInGame=false)は、元から載っている物だけ直す(新しく足さない)
    allowed = {a for a in site if table[a.lower()]["bLegalInGame"] or a in old}

    # ---- production
    recipes = g.table("Item/DT_ItemRecipeDataTable")
    best = {}
    for row in recipes.values():
        mats = [(row[f"Material{n}_Id"], row[f"Material{n}_Count"]) for n in range(1, 6)
                if row[f"Material{n}_Id"] != "None" and row[f"Material{n}_Count"]]
        p = row["Product_Id"].lower()
        if p not in best or len(mats) < len(best[p]):  # 同数なら表で先の物
            best[p] = mats

    def wb_of(a):
        return (old.get(a, {}).get("production") or {}).get("workbench_jp")

    def workbench(a):
        base = re.sub(r"_[2-5]$", "", a)
        if wb_of(a):
            return wb_of(a)
        if wb_of(base):
            return wb_of(base)
        for n in range(2, 6):
            if wb_of(f"{base}_{n}"):
                return wb_of(f"{base}_{n}")
        return None

    prod, unlinked = {}, []
    for a in site:
        if a not in allowed or a.lower() not in best:
            continue
        mats = []
        for mid, cnt in best[a.lower()]:
            m = site_lower.get(mid.lower())
            if not m:
                unlinked.append((a, mid))
            mats.append({"item_asset": m or mid, "qty": str(cnt)})
        p = {}
        wb = workbench(a)
        if wb:
            p["workbench_jp"] = wb
        p["materials"] = mats
        prod[a] = p

    # ---- dropped_by
    drop, dstat, unnamed = build_dropped_by(site_lower, allowed)

    out = {}
    keys = list(obtain) + [a for a in list(prod) + list(drop) if a not in obtain]
    for a in dict.fromkeys(keys):
        o = old.get(a, {})
        e = {}
        if a in drop and drop[a]:
            e["dropped_by"] = drop[a]
        if a in prod:
            e["production"] = prod[a]
        if "special_source" in o:
            e["special_source"] = o["special_source"]
        if e:
            out[a] = e

    removed_prod = [a for a, o in old.items() if "production" in o and a not in prod]
    for a in out:
        o, n = old.get(a, {}), out[a]
        nm = site[a]["name_jp"] or site[a]["name_en"]
        if o.get("production") != n.get("production"):
            log("production", a, nm, "production", o.get("production") and brief_prod(o["production"]),
                n.get("production") and brief_prod(n["production"]))
        if o.get("dropped_by") != n.get("dropped_by"):
            log("dropped_by", a, nm, "dropped_by", len(o["dropped_by"]) if "dropped_by" in o else None,
                len(n["dropped_by"]) if "dropped_by" in n else None)
    for a in old:
        if a not in out:
            log("obtain", a, site[a]["name_jp"] or site[a]["name_en"], "項目ごと削除", "あり", None)
    write_js_consts(path, [(cname, out)])

    summary["production_removed"] = removed_prod
    summary["unlinked_materials"] = unlinked
    summary["dstat"] = dict(dstat)
    summary["unnamed"] = dict(unnamed)
    summary["obtain_count"] = len(out)
    summary["_out"] = out
    summary["_site"] = site


def brief_prod(p):
    return (p.get("workbench_jp") or "?") + ": " + ", ".join(f"{m['item_asset']}x{m['qty']}" for m in p["materials"])


# ------------------------------------------------------------------ 本体

def write_report(stage):
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    if changes:
        (REPORT_DIR / f"items.{stage}.json").write_text(json.dumps(changes, ensure_ascii=False, indent=1), encoding="utf-8")
    parts = []
    for s in ("pre", "post"):
        p = REPORT_DIR / f"items.{s}.json"
        if p.exists():
            parts += json.loads(p.read_text(encoding="utf-8"))
    (REPORT_DIR / "items.json").write_text(json.dumps(parts, ensure_ascii=False, indent=1), encoding="utf-8")


def main():
    post = "--post" in sys.argv
    summary = defaultdict(list)
    summary["item_new_noicon"] = 0
    if post:
        sync_stats_extra(summary)
        sync_obtain(summary)
    else:
        sync_items_json(summary)
        sync_jp_raw(summary)
        sync_technology(summary)
    write_report("post" if post else "pre")
    kinds = Counter(c["kind"] for c in changes)
    print("変更", len(changes), "件", dict(kinds))
    for k, v in summary.items():
        if k.startswith("_"):
            continue
        print(" ", k, v if not isinstance(v, (list, dict)) or len(v) <= 8 else f"{len(v)}件 {list(v)[:5]}")


if __name__ == "__main__":
    main()
