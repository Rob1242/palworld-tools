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
    print("OK", TABLES)
