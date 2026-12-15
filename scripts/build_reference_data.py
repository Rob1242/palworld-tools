import json
import re

from js_data_writer import write_js_consts

# 参照データ4種をJS化する。Element Swap と Party Buffs は図鑑のパートナースキルの文(ゲーム本体の表)から
# 抜き出す。Work Priority と SAN は paldb.cc から手動抽出した物で、事実データ(数値・分類)であり編集記事ではないため、
# 他ページのpaldb.cc由来データと同じ扱いとする。


def load(path):
    return json.load(open(path, encoding="utf-8"))


ELEMENTS = "無炎水雷草氷地闇竜"


def pick(pattern):
    """図鑑のパートナースキルの文から、属性と★0〜4の値を抜く。属性の順に並べる"""
    out = []
    for p in load("palworld_dex_data.json"):
        effect = p["partner_skill"]["effect"]
        if m := re.search(pattern, effect):
            vals = [float(v) for v in m["v"].split(" / ")]
            out.append({"name_jp": p["name"], "element": m["el"] + "属性", "ride": "ライド中" in m[0],
                        "bonus": [int(v) if v.is_integer() else v for v in vals]})
    return sorted(out, key=lambda e: ELEMENTS.index(e["element"][0]))


def main():
    write_js_consts("game_data/work_priority_data.js", [("WORK_PRIORITY_DATA", load("game_data/work_priority_raw.json"))])
    swap = pick(r"(?:ライド中、|力を分け与えて)プレイヤーの攻撃が(?P<el>.)属性に変化し、プレイヤーの攻撃力が(?P<v>[\d. /]+)%上昇")
    buffs = pick(r"手持ちにいる間、(?P<el>.)属性のパルの攻撃力が(?P<v>[\d. /]+)%上昇")
    assert len(swap) >= 24 and len(buffs) >= 11, (len(swap), len(buffs))  # ゲームの文の形が変わったら気づく
    write_js_consts("game_data/element_swap_data.js", [("ELEMENT_SWAP_DATA", swap)])
    write_js_consts("game_data/party_buffs_data.js", [("PARTY_BUFFS_DATA", buffs)])
    write_js_consts("game_data/san_system_data.js", [("SAN_SYSTEM_DATA", load("game_data/san_system_raw.json"))])
    print("4件のJSデータファイルを書き出しました")


if __name__ == "__main__":
    main()
