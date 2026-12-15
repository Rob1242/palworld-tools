"""ゲーム本体の表(専用サーバーから取り出した生データ)を読む共通部品。

生の表はこのリポジトリに入れない(公開しない)。場所は環境変数 PALWORLD_TABLES、
無ければ隣の ../server-data/27199143 を見る。数値だけを抜いた公開版は
https://github.com/Rob1242/palworld-data-extract
"""
import json
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TABLES = Path(os.environ.get("PALWORLD_TABLES") or ROOT.parent / "server-data" / "27199143")
CONTENT = TABLES / "Pal" / "Content"
DATA = CONTENT / "Pal" / "DataTable"


def _rows(path):
    return next(e["Rows"] for e in json.load(open(path, encoding="utf-8")) if isinstance(e.get("Rows"), dict))


def low(d):
    return {k.lower(): v for k, v in d.items()}


def short(v):
    """'EPalElementType::Dark' → 'Dark'"""
    return v.split("::")[-1] if isinstance(v, str) else v


def table(name):
    """例: table('Character/DT_PalMonsterParameter')"""
    return _rows(DATA / f"{name}.json")


# 仲間にすると別の行になるパル。WorldTreeDragon の行は野生の仮の値で、習得技も固有パッシブも無い。
# 仲間用(otomo=お供)は BOSS_WorldTreeDragon_otomo で、習得技・固有パッシブ・満腹度が減らない設定はこの行だけにある
COMPANION_ROWS = {"worldtreedragon": "boss_worldtreedragon_otomo"}


def pal_rows():
    """{小文字のasset: パルの行}。仲間用の行が別にあるパルは、図鑑番号だけ残してその行に差し替える"""
    rows = low(table("Character/DT_PalMonsterParameter"))
    for k, c in COMPANION_ROWS.items():
        rows[k] = {**rows[c], "ZukanIndex": rows[k]["ZukanIndex"]}
    return rows


def text(name, en=False):
    """文章の表を {小文字のキー: 文} で返す。日本語が原文、en=True で公式英語"""
    base = CONTENT / "L10N/en/Pal/DataTable/Text" if en else DATA / "Text"
    out = {}
    for k, v in _rows(base / f"{name}.json").items():
        t = v["TextData"]
        out[k.lower()] = (t.get("LocalizedString") or t.get("SourceString") or "") if isinstance(t, dict) else ""
    return out


def load_js(path):
    """game_data/*.js の最初の定数を読む"""
    s = (ROOT / path).read_text(encoding="utf-8")
    i = min(x for x in (s.find("{"), s.find("[")) if x >= 0)
    return json.JSONDecoder().raw_decode(s[i:])[0]


_cache = {}


def _t(key, fn):
    if key not in _cache:
        _cache[key] = fn()
    return _cache[key]


def item_row(asset):
    return _t("items", lambda: low(table("Item/DT_ItemDataTable"))).get(asset.lower())


def item_name(asset, en=False):
    r = item_row(asset)
    names = _t(("iname", en), lambda: text("DT_ItemNameText_Common", en))
    o = r["OverrideName"] if r else "None"
    return names.get(o.lower()) if o != "None" else names.get("item_name_" + asset.lower())


def pal_name(asset, en=False):
    return _t(("pname", en), lambda: text("DT_PalNameText_Common", en)).get("pal_name_" + asset.lower())


def render(s, en=False):
    """文章の中のタグ(<itemName id=|Wood|/> など)を表示名に置き換える"""
    def look(name):
        return _t((name, en), lambda: text(name, en))

    def f(m):
        tag, i = m.group(1).lower(), m.group(2).lower()
        if tag == "img":
            return ""
        r = None
        if tag == "charactername":
            r = pal_name(i, en) or look("DT_HumanNameText_Common").get("name_" + i)
        elif tag == "itemname":
            r = item_name(i, en)
        elif tag == "mapobjectname":
            r = look("DT_MapObjectNameText_Common").get("mapobject_name_" + i)
        elif tag == "uicommon":
            r = look("DT_UI_Common_Text_Common").get(i)
        elif tag == "activeskillname":
            r = look("DT_SkillNameText_Common").get("action_skill_" + i) or look("DT_SkillNameText_Common").get(i)
        elif tag == "passiveskillname":
            r = look("DT_SkillNameText_Common").get("passive_" + i)
        return r or m.group(0)

    for _ in range(2):  # 置き換えた名前の中にもう一段タグが入ることがある
        s = re.sub(r"<(\w+) id=\|([^|]*)\|[^>]*?/>", f, s)
    return re.sub(r"</?[A-Za-z_]*>", "", s)


def partner_values(asset, tag):
    """パートナースキルの説明文のタグ(Passive1_EffectValue1 など)の値を、★0〜4の順に5つ返す"""
    params = _t("pparam", lambda: low(table("PassiveSkill/DT_PartnerSkillParameter")))
    passives = _t("pmain", lambda: low({**table("PassiveSkill/DT_PassiveSkill_Main"), **table("PassiveSkill/DT_PassiveSkill_Main_Common")}))
    a = asset.lower()
    r = params[COMPANION_ROWS.get(a, a)]
    if m := re.fullmatch(r"(Reference)?Passive(\d)_EffectValue(\d)", tag):
        n, col = int(m[2]) - 1, "EffectValue" + m[3]
        keys = ([x["PassiveSkillIds"][n] for x in r["TextReferencePassiveSkills"]] if m[1]
                else [x["SkillAndParametersArray"][n]["SkillName"] for x in r["PassiveSkills"]])
        return [passives[k["Key"].lower()][col] for k in keys]
    return r["ActiveSkill"][{"ActiveSkillMainValueByRank": "ActiveSkill_MainValueByRank",
                             "ActiveSkillOverWriteEffectTime": "ActiveSkill_OverWriteEffectTimeByRank"}[tag]]


def partner_skill(asset, en=False):
    """パートナースキルの {name, effect}。★で変わる値は「10 / 12 / 14 / 16 / 20%」と★0〜4の順に並べる"""
    a = asset.lower()
    s = _t(("pdesc", en), lambda: text("DT_PalFirstActivatedInfoText", en))["pal_first_spawn_desc_" + a]
    append = _t(("pappend", en), lambda: text("DT_PartnerSkillAppendText", en))
    ranked = False

    def f(m):
        nonlocal ranked
        tag = m[1]
        if tag.startswith("ReferenceMsgId_"):  # ★0は空、★1〜4が「（ダメージ増加：小）」〜「（…：特大）」
            rows = [re.split(r"<Status_Up>(.*?)(%?)</>", append[f"{tag[15:].lower()}_rank_{i}"].strip("（）")) for i in range(2, 6)]
            # 分けた並びは 地の文, 値, %, 地の文, … なので、値の所だけ4つ並べる
            return "（★1〜4で" + "".join(" / ".join(c) if i % 3 == 1 else c[0] for i, c in enumerate(zip(*rows))) + "）"
        vals = [f"{abs(v):g}" for v in partner_values(a, tag)]  # 負の値は文が「軽減」「減少」
        assert len(vals) == 5, (asset, tag)
        if len(set(vals)) == 1:
            return vals[0]
        ranked = True
        return " / ".join(vals)

    s = render(re.sub(r"\{(\w+)\}", f, s), en)
    s = re.sub(r"\s*[\r\n]+\s*", " " if en else "", s).strip()
    if ranked and not en:
        s += "（5つ並ぶ数は★0〜4の順）"
    assert not re.search(r"[{}<>|]", s), (asset, s)
    return {"name": _t(("sname", en), lambda: text("DT_SkillNameText_Common", en))["partnerskill_" + a], "effect": s}


def qty(lo, hi):
    return str(lo) if lo == hi else f"{lo}-{hi}"


def drops():
    """ドロップの表を {小文字のCharacterID: [{level, worldtree, item, qty, rate}]} で返す。確率0の行は除く。
    worldtree=True は世界樹エリアにいる時だけの追加分(AreaItemId*)"""
    out = {}
    for r in table("Character/DT_PalDropItem").values():
        rows = out.setdefault(r["CharacterID"].lower(), [])
        for pre, lo in (("", "min"), ("Area", "AreaMin")):
            for n in range(1, 11):
                item, rate = r.get(f"{pre}ItemId{n}"), r.get(f"{pre}Rate{n}")
                if item and item != "None" and rate:
                    rows.append({"level": r["Level"], "worldtree": bool(pre), "item": item,
                                 "qty": qty(r[f"{lo}{n}"], r[f"{pre}Max{n}"]), "rate": f"{rate:g}%"})
    return out


if __name__ == "__main__":
    assert pal_name("SheepBall") == "モコロン" and pal_name("SheepBall", en=True) == "Lamball"
    assert item_name("AIcore") == "AIコア"
    assert item_row("AIcore") and pal_rows()["worldtreedragon"]["HP"] == 180
    assert {"level": 0, "worldtree": False, "item": "Wool", "qty": "2-5", "rate": "100%"} in drops()["alpaca"]
    assert partner_values("SweetsSheep", "Passive1_EffectValue1") == [-10, -12, -14, -16, -20]
    assert "減少割合が10 / 12 / 14 / 16 / 20%" in partner_skill("SweetsSheep")["effect"]
    print("OK", TABLES)
