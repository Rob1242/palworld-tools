"""ミッションの手順・場所・条件を、ゲーム本体の表(生データ)から作る → game_data/mission_steps_data.js

元: DT_PalQuestData の行 → QuestData の BP の Default__ → QuestBlockGroupList(順 = 手順の順)
     → 各 block の BP の Default__(親が BP ならその値を下に重ねる)。
     場所は DT_PalQuestLocationData、文は DataTable/Text の全表。
生の表は公開しない。ここで出すのは、表から抜いた日本語の文・名前・座標だけ。

書かないもの(データに無い事は作らない):
- block の BP のクラス名から内容を推測した文。親が C++ で中身が見えない block は、
  文も条件も無ければ「座標があれば地図の場所へ行く」だけにする
- 引けない名前(内部IDしか無い物)。その条件は落とす(落とした数は print する)

座標は build_spawn_data.py の world_to_map / map_to_normalized をそのまま使う(式を写さない)。
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_spawn_data import REF_IMAGE_SIZE, SCALE, TRANSFORM_A, map_to_normalized, world_to_map
from game_tables import CONTENT, DATA, ROOT, TABLES, item_name, load_js, low, pal_name, pal_rows, render, table, text
from js_data_writer import write_js_consts

OUT_PATH = ROOT / "game_data" / "mission_steps_data.js"
TOWER_NEAR = 5  # 塔ボスの座標とこの差(ゲーム内座標)以内なら、そのブロックは塔ボスの所とみなす

# 条件の見出し。内容(クラス名)から推測した動詞は付けない
LABEL_ITEM, LABEL_PAL, LABEL_PAL_OR = "必要な品", "対象のパル", "対象のパル(どれか1種)"
LABEL_PASSIVE, LABEL_PASSIVE_OR = "必要なパッシブ", "必要なパッシブ(どれか1つ)"
LABEL_HUMAN, LABEL_TECH, LABEL_DETECT = "対象の人物", "必要なテクノロジー", "対象のアイテム"
LABEL_BUILD, LABEL_BOSS, LABEL_LEVEL, LABEL_UNLOCK = "建てる物", "倒す塔ボス", "拠点レベル", "解放数"
# block の中身がこれだけなら「ただ場所へ行く/戻る」だけの block(BossSpawnerName などの余計な値が無い)
PLAIN_KEYS = {"UberGraphFrame", "LocationSettingData", "IsAutoComplete", "NewVar", "NewVar_0", "NewLocalVar", "NewLocalVar_0"}

report = {"dropped": [], "unresolved_text": [], "hidden": 0, "missing_loc": 0, "bad_towers": []}


# ---------- 表の読み込み ----------
def load_bp(path):
    """BP のパス(/Game/Pal/… か Pal/Content/…)→ JSON。C++ の親(/Script/…)や無いファイルは None"""
    p = path.split(".")[0]
    if p.startswith("/Game/"):
        f = CONTENT / p[len("/Game/"):]
    elif p.startswith("Pal/Content/"):
        f = TABLES / p
    else:
        return None
    f = f.with_suffix(".json")
    return json.load(open(f, encoding="utf-8")) if f.exists() else None


def defaults(path):
    """BP の Default__ の Properties。親が BP なら先に親の値を入れて、子で上書きする"""
    d = load_bp(path)
    if d is None:
        return {}
    props = {}
    sup = (d[0].get("Super") or {}).get("ObjectPath")
    if sup:
        props.update(defaults(sup))
    for e in d:
        if e.get("Name", "").startswith("Default__"):
            props.update(e.get("Properties", {}))
    return props


def all_text():
    """DataTable/Text の全表を {小文字のキー: 文}。同じキーが別の表に別の文で入っている物があるので、
    ミッション用の UI 表を先に入れて、先に入れた方を残す(引く行名は下で食い違いが無いことを確かめる)"""
    names = sorted((f.stem for f in (DATA / "Text").glob("*.json")), key=lambda n: (not n.startswith("DT_UI_Common_Text"), "_Common" not in n, n))
    out, seen = {}, {}
    for n in names:
        try:
            t = text(n)
        except StopIteration:  # 文の表ではないファイル
            continue
        for k, v in t.items():
            seen.setdefault(k, set()).add(v)
            out.setdefault(k, v)
    return out, seen


# ---------- 名前 ----------
class Names:
    def __init__(self):
        self.items = {x["asset"].lower(): x for x in load_js("game_data/items_dex_data.js")}
        self.pals = {}
        for p in load_js("game_data/dex_data.js"):
            m = re.search(r"T_(.+?)_icon_normal", p.get("icon") or "")
            if m:
                self.pals[m[1].lower()] = p
        self.rows = pal_rows()
        self.pname = text("DT_PalNameText_Common")
        self.tech = low(table("Technology/DT_TechnologyRecipeUnlock"))
        self.ui = text("DT_TechnologyNameText_Common")
        self.human = text("DT_HumanNameText_Common")
        self.mapobj = text("DT_MapObjectNameText_Common")
        self.skill = text("DT_SkillNameText_Common")

    def item(self, asset, q=None):
        a = asset.lower()
        x = self.items.get(a)
        n = (x or {}).get("name_jp") or item_name(asset)
        if not n:
            return None
        e = {"n": render(n)}
        if q is not None:
            e["q"] = q
        if x and x.get("icon") and not x["icon"].endswith("T_icon_unknown.webp"):
            e["ic"] = x["icon"]
        if x:
            e["u"] = f"palworld_items.html?asset={asset}"
        return e

    def pal(self, asset, q=None):
        row = self.rows.get(asset.lower())
        if row is None:
            return None
        key = row["OverrideNameTextID"]
        n = self.pname.get(key.lower()) if key != "None" else pal_name(asset)
        if not n:
            return None
        e = {"n": n}
        if q is not None:
            e["q"] = q
        # 名前の行が無い通常のパルは行名そのものが図鑑のアセット名。BOSS_ 等の別行は名前の行(PAL_NAME_<元のパル>)から元のパルへ
        dex = self.pals.get(key[len("PAL_NAME_"):].lower() if key.startswith("PAL_NAME_") else asset.lower())
        if dex:
            e["ic"], e["u"], e["d"] = dex["icon"], f"palworld_pal_{dex['id']}.html", dex["id"]
        return e

    def passive(self, asset):
        n = self.skill.get("passive_" + asset.lower())
        return {"n": n} if n else None

    def human_name(self, asset):
        n = self.human.get("name_" + asset.lower())
        return {"n": n} if n else None

    def tech_name(self, asset):
        r = self.tech.get(asset.lower())
        n = self.ui.get(r["Name"].lower()) if r else None
        return {"n": render(n)} if n else None

    def build_name(self, asset):
        n = self.mapobj.get("mapobject_name_" + asset.lower())
        return {"n": n} if n else None


# ---------- 1 ミッション ----------
class Builder:
    def __init__(self):
        self.names = Names()
        self.text, self.text_seen = all_text()
        self.locs = low(table("Quest/DT_PalQuestLocationData"))
        self.quests = table("Quest/DT_PalQuestData")
        self.towers = [t for t in load_js("game_data/tower_boss_data.js") if t["region"] == "palpagos"]

    # --- 場所 ---
    def game_xy(self, row):
        r = self.locs.get(row.lower())
        if r is None:
            report["missing_loc"] += 1
            return None
        P = r["Position"]
        return P, world_to_map(P["X"], P["Y"]), r["Range"]

    def loc_entry(self, row):
        g = self.game_xy(row)
        if g is None:
            return None
        _, (mx, my), rng = g
        u, v = map_to_normalized(mx, my)
        if not (0 <= u <= 1 and 0 <= v <= 1):  # 地図の外(世界樹の内部など)。座標は出さない
            return {"o": 1}
        e = {"x": round(mx), "y": round(my), "u": round(u, 5), "v": round(v, 5)}
        if rng > 0:
            e["r"] = round(rng / SCALE)
        return e

    def tower_name(self, rows):
        """block の座標と塔ボスの座標が TOWER_NEAR 以内なら、その塔のボス名。無ければ None"""
        best = None
        for row in rows:
            g = self.game_xy(row)
            if not g:
                continue
            u, v = map_to_normalized(*g[1])
            for t in self.towers:
                d = ((u - t["x"]) ** 2 + (v - t["y"]) ** 2) ** 0.5 * REF_IMAGE_SIZE / TRANSFORM_A
                if d <= TOWER_NEAR and (best is None or d < best[0]):
                    best = (d, t["boss"])
        return best[1] if best else None

    # --- 文 ---
    def sentence(self, p, item_entries):
        """ObjectiveText → DescriptionText → NewVar / NewLocalVar(RowName がある物)の順で最初の文。
        解決できない記号が残る文は None(その手順は条件の文になる)"""
        for k in ("ObjectiveText", "DescriptionText", "NewVar", "NewLocalVar"):
            v = p.get(k)
            if not (isinstance(v, dict) and v.get("RowName")):
                continue
            row = v["RowName"].lower()
            raw = self.text.get(row)
            if raw is None:
                report["unresolved_text"].append((v["RowName"], "表に無い"))
                return None
            assert len(self.text_seen[row]) == 1, ("同じキーに別の文", row)
            if len(item_entries) == 1:  # {TargetItem}{TargetNumber} は、品が1つだけの block なら その品と数
                raw = raw.replace("{TargetItem}", item_entries[0]["n"]).replace("{TargetNumber}", str(item_entries[0].get("q", "")))
            s = re.sub(r"\s*[\r\n]+\s*", "", render(raw)).strip()
            if re.search(r"[<>{}|]", s):
                report["unresolved_text"].append((v["RowName"], s))
                return None
            return s or None
        return None

    # --- 条件 ---
    def conds(self, p, rows, mid):
        out = []
        N = self.names

        def add(label, entries, any_of=False, raw=None):
            """entries の中に引けない名前(None)が1つでもあれば、条件ごと落とす(一部だけだと「どれか」が嘘になる)"""
            if not entries or any(e is None for e in entries):
                report["dropped"].append((mid, label, raw))
                return
            seen, uniq = set(), []
            for e in entries:  # BOSS_X と X のように同じ名前になる物は1つにまとめる
                if e["n"] not in seen:
                    seen.add(e["n"])
                    uniq.append(e)
            lab = {LABEL_PAL: LABEL_PAL_OR, LABEL_PASSIVE: LABEL_PASSIVE_OR}.get(label, label) if any_of and len(uniq) > 1 else label
            out.append({"k": lab, "v": uniq})

        def keys(v):
            if v is None:
                return []
            return [x["Key"] for x in v] if isinstance(v, list) else [v["Key"]]

        qn = p.get("RequireCount") if p.get("RequireCount") is not None else p.get("RequireNum")
        if p.get("RequireItemMap"):
            m = p["RequireItemMap"]
            add(LABEL_ITEM, [N.item(x["Key"]["Key"], x["Value"]) for x in m], raw=[x["Key"]["Key"] for x in m])
        for k in ("CountPalId", "CountPalName"):
            if p.get(k):
                add(LABEL_PAL, [N.pal(a, qn) for a in keys(p[k])], any_of=True, raw=keys(p[k]))
        if p.get("RequirePalIdArray_OR"):
            add(LABEL_PAL, [N.pal(a, qn) for a in keys(p["RequirePalIdArray_OR"])], any_of=True, raw=keys(p["RequirePalIdArray_OR"]))
        if p.get("RequirePassiveIdArray_OR"):
            add(LABEL_PASSIVE, [N.passive(a) for a in keys(p["RequirePassiveIdArray_OR"])], any_of=True, raw=keys(p["RequirePassiveIdArray_OR"]))
        if p.get("CheckBossType"):
            tn = self.tower_name(rows)
            if tn:
                out.append({"k": LABEL_BOSS, "v": [{"n": tn}]})
            else:  # 塔の座標と合わない(王クジラ・世界樹のボスなど)。名前は出さない
                report["bad_towers"].append((mid, p["CheckBossType"]))
                out.append({"k": "", "v": [{"n": "ボスを倒す"}]})
        if p.get("CountHumanId"):
            add(LABEL_HUMAN, [N.human_name(a) for a in keys(p["CountHumanId"])], any_of=True, raw=keys(p["CountHumanId"]))
        if p.get("RequireTechnologyName"):
            add(LABEL_TECH, [N.tech_name(a) for a in keys(p["RequireTechnologyName"])], raw=keys(p["RequireTechnologyName"]))
        if p.get("DetectItemName"):
            add(LABEL_DETECT, [N.item(a, p.get("RequireCount")) for a in keys(p["DetectItemName"])], raw=keys(p["DetectItemName"]))
        if p.get("RequireBuildObjectName"):
            es = [N.build_name(a) for a in keys(p["RequireBuildObjectName"])]
            for e in es:
                if e and p.get("RequireBuildCount") is not None:
                    e["q"] = p["RequireBuildCount"]
            add(LABEL_BUILD, es, raw=keys(p["RequireBuildObjectName"]))
        if p.get("RequiredItem"):
            add(LABEL_ITEM, [N.item(a, 1) for a in keys(p["RequiredItem"])], raw=keys(p["RequiredItem"]))
        if p.get("RequireLevel") is not None:
            out.append({"k": LABEL_LEVEL, "v": [{"n": f"Lv.{p['RequireLevel']}"}]})
        if p.get("RequireUnlockCount") is not None:
            out.append({"k": LABEL_UNLOCK, "v": [{"n": str(p["RequireUnlockCount"])}]})
        return out

    # --- 1 block → part ---
    def part(self, bp_path, mid, group_index):
        p = defaults(bp_path)
        if p.get("bHideFromUI"):  # ゲームの画面に出さない block(世界樹のマーカーなど)
            report["hidden"] += 1
            return None
        L = p.get("LocationSettingData") or {}
        rows = [x["RowName"] for x in L.get("FixedLocationPointArray", [])]
        locs = [e for e in (self.loc_entry(r) for r in rows) if e]
        sp = []
        for a in [x["Key"] for x in L.get("TrackingPalIdArray", [])]:
            e = self.names.pal(a)
            if e:
                sp.append({k: e[k] for k in ("n", "d") if k in e})
        conds = self.conds(p, rows, mid)
        item_entries = [e for c in conds if c["k"] == LABEL_ITEM for e in c["v"]]
        t = self.sentence(p, item_entries)
        if not t and not conds:
            if locs:
                own = self.locs.get(mid.lower())  # ミッション名と同じ行 = 依頼主の場所
                same = own and rows and all((self.locs.get(r.lower()) or {}).get("Position") == own["Position"] for r in rows)
                plain = set(p) <= PLAIN_KEYS
                if any("o" not in e for e in locs):
                    t = "依頼主の所へ戻る" if same and plain and group_index > 0 else "地図の場所へ行く"
                else:
                    t = "指定の場所へ行く"
            elif not sp:
                return None  # 文も条件も場所も無い block は書かない(説明文だけで足りる)
        e = {}
        if t:
            e["t"] = t
        if conds:
            e["c"] = conds
        if locs:
            e["l"] = locs
        if sp:
            e["sp"] = sp
        return e

    def mission(self, mid):
        q = defaults(self.quests[mid]["QuestData"]["AssetPathName"])
        steps = []
        for gi, g in enumerate(q["QuestBlockGroupList"]):
            parts = []
            for b in g["BlockList"]:
                e = self.part(b["AssetPathName"], mid, gi)
                if not e:
                    continue
                # 同じ文・同じ条件の block(塔の結界6か所など)は、場所だけ足して1つにする
                same = next((x for x in parts if x.get("t") == e.get("t") and x.get("c") == e.get("c") and x.get("sp") == e.get("sp")), None)
                if same:
                    same.setdefault("l", [])
                    same["l"] += [l for l in e.get("l", []) if l not in same["l"]]
                else:
                    parts.append(e)
            if parts:
                steps.append(parts)
        return steps, q


def reward_check(builder, q, mission):
    """CommonRewardData / DisplayReward* と、missions_raw.json の reward の食い違い(直さない)"""
    r = q.get("CommonRewardData") or {}
    want = []
    if r.get("Exp"):
        want.append(f"Exp +{r['Exp']:,}")
    for x in r.get("Items", []):
        e = builder.names.item(x["Key"]["Key"])
        want.append(f"{e['n'] if e else '?' + x['Key']['Key']} ×{x['Value']}")
    have = (mission.get("reward") or "")
    parts = [s.strip() for s in have.split("、") if s.strip()]
    comp = [s for s in parts if not s.startswith("仲間:")]
    bad = []
    if r.get("Eggs"):  # 表では Eggs。既存は「ゼロヴァースのタマゴ」(数なし)で書いてある
        comp = [c for c in comp if "×" in c or not c.endswith("タマゴ")]
    if sorted(want) != sorted(comp):
        bad.append(f"items/exp: 表={want} 既存={comp}")
    has_comp = any(s.startswith("仲間:") for s in parts)
    disp = bool(q.get("DisplayRewardPals") or q.get("DisplayRewardNPCs"))
    if has_comp != disp:
        bad.append(f"仲間: 表={disp} 既存={has_comp}")
    return bad


def build():
    for v in report.values():
        v.clear() if isinstance(v, list) else None
    report["hidden"] = report["missing_loc"] = 0
    b = Builder()
    missions = json.load(open(ROOT / "game_data" / "missions_raw.json", encoding="utf-8"))
    out, rewards = {}, []
    for m in missions:
        steps, q = b.mission(m["id"])
        out[m["id"]] = steps
        bad = reward_check(b, q, m)
        if bad:
            rewards.append((m["id"], bad))
    return out, rewards


def check(out):
    ids = [m["id"] for m in json.load(open(ROOT / "game_data" / "missions_raw.json", encoding="utf-8"))]
    assert list(out) == ids and len(out) == 150, "150件全部あること"
    placed = [i for i, s in out.items() if any(e.get("l") for st in s for e in st)]
    pinned = [i for i, s in out.items() if any("o" not in l for st in s for e in st for l in e.get("l", []))]
    assert len(placed) >= 119, f"座標つきミッション {len(placed)}件"

    def strings(o, key=None):
        if isinstance(o, dict):
            for k, v in o.items():
                yield from strings(v, k)
        elif isinstance(o, list):
            for v in o:
                yield from strings(v, key)
        elif isinstance(o, str) and key in ("t", "n", "k"):
            yield o

    for s in strings(out):
        assert not re.search(r"[_<>{}|]", s), f"内部IDや記号が出力に残っている: {s}"
    return placed, pinned


def main():
    out, rewards = build()
    assert json.dumps(out, ensure_ascii=False) == json.dumps(build()[0], ensure_ascii=False), "同じ入力で出力が変わる"
    placed, pinned = check(out)
    write_js_consts(OUT_PATH, [("MISSION_STEPS_DATA", out)])
    parts = [e for s in out.values() for st in s for e in st]
    print(f"{len(out)}件 -> {OUT_PATH.relative_to(ROOT)}")
    print(f"手順 {sum(len(s) for s in out.values())} / 手順の中身 {len(parts)} / 条件 {sum(len(e.get('c', [])) for e in parts)}"
          f" / 場所 {sum(len(e.get('l', [])) for e in parts)}(地図の外 {sum(1 for e in parts for l in e.get('l', []) if 'o' in l)})")
    print(f"座標つきミッション {len(placed)}件(地図に出せる物 {len(pinned)}件) / 手順が空のミッション {sum(1 for s in out.values() if not s)}件")
    print(f"UIに出さない block {report['hidden']} / 表に無い場所の行 {report['missing_loc']}")
    print("引けなくて落とした条件:", len(report["dropped"]))
    for d in report["dropped"][:6]:
        print("  ", d)
    print("解決できず条件だけにした文:", len(report["unresolved_text"]))
    for d in report["unresolved_text"]:
        print("  ", d)
    print("塔と合わず「ボスを倒す」にした:", report["bad_towers"])
    print("報酬の食い違い:", len(rewards))
    for r in rewards[:8]:
        print("  ", r)


if __name__ == "__main__":
    main()
