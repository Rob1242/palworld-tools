#!/usr/bin/env python3
"""技・習得技・パッシブ・ミッション・ドロップを、ゲーム本体の表(ビルド 27199143 = ゲーム 1.1)に合わせる。

使い方(リポジトリの直下で):
    python3 scripts/sync_skills.py          # 元のファイルを直す(build_skills_page_data などの前)
    python3 scripts/sync_skills.py --post   # build の後に、ドロップ・固有パッシブ・一覧用パッシブを上書きする

何度流しても同じ結果になる(2回目は変更 0 件)。変更の一覧は tmp/sync_report/skills.json に足す。
数値・文はすべて生の表から入れる。生の表に無い物は入れず、標準出力に「報告」として出す。
"""
import argparse
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import game_tables as G  # noqa: E402
from js_data_writer import write_js_consts  # noqa: E402

os.chdir(G.ROOT)
CHANGES = []
REPORT = []  # 画面に出す「入れなかった物・迷った物」


def chg(kind, id_, name, field, old, new):
    CHANGES.append({"kind": kind, "id": id_, "name": name, "field": field, "old": old, "new": new})


def say(msg):
    REPORT.append(msg)
    print("  ※", msg)


class Doc:
    """JSON を元の整形のまま読み書きする。読んでそのまま書いて同じバイトになる事を確かめてから使う"""

    def __init__(self, path, indent):
        self.path, self.indent = path, indent
        self.raw = Path(path).read_bytes().decode("utf-8")
        self.data = json.loads(self.raw)
        assert self.dump() == self.raw, f"{path}: 読んで書き戻すと整形が変わる"

    def dump(self):
        return json.dumps(self.data, ensure_ascii=False, indent=self.indent)

    def save(self):
        out = self.dump()
        if out != self.raw:
            Path(self.path).write_bytes(out.encode("utf-8"))
            self.raw = out


def jp(s):
    """render() が残す <NumBlue_13> のような数字入りタグも消す"""
    return re.sub(r"</?[A-Za-z_0-9]*>", "", G.render(s))


def norm(s):
    return re.sub(r"\s+", "", s or "")


def num(v):
    return str(int(v)) if float(v).is_integer() else str(v)


def rows_of(path):
    return next(e["Rows"] for e in json.load(open(path, encoding="utf-8")) if isinstance(e.get("Rows"), dict))


def usable(s):
    return s not in (None, "", "-")


# ===================================================================== 1. 技
ELEMENT_JP = {"Normal": "無", "Fire": "炎", "Water": "水", "Electricity": "雷", "Leaf": "草",
              "Dark": "闇", "Dragon": "竜", "Earth": "地", "Ice": "氷"}
# skills.json の項目 -> 生の列。element と effect_type は先頭の "EPal...::" を落とした形で持っている
WAZA_FIELDS = [("power", "Power"), ("display_power", "DisplayPower"), ("cooldown", "CoolTime"),
               ("min_range", "MinRange"), ("max_range", "MaxRange"), ("max_height_diff", "MaxHeightDiff"),
               ("element", "Element"), ("strength", "Strength"),
               ("effect_type_1", "EffectType1"), ("effect_value_1", "EffectValue1"),
               ("effect_type_2", "EffectType2"), ("effect_value_2", "EffectValue2"),
               ("force_ragdoll_size", "ForceRagdollSize"), ("camera_shake", "CameraShake"),
               ("is_weapon_damage", "bIsWeaponDamage"), ("is_explosion_damage", "bIsExplosionDamage")]
SHORT_FIELDS = {"element", "effect_type_1", "effect_type_2"}


def waza_value(field, raw_value):
    return G.short(raw_value) if field in SHORT_FIELDS else raw_value


def sync_waza():
    print("== 技")
    sk, det = Doc("game_data/skills.json", 4), Doc("game_data/skill_details_raw.json", 1)
    waza = {G.short(v["WazaType"]): v for v in G.table("Waza/DT_WazaDataTable").values()}
    wl = {k.lower(): k for k in waza}
    name_ja, name_en = G.text("DT_SkillNameText_Common"), G.text("DT_SkillNameText_Common", True)
    desc_ja, desc_en = G.text("DT_SkillDescText_Common"), G.text("DT_SkillDescText_Common", True)
    skills = sk.data["skills"]

    for s in skills:
        r = waza.get(wl.get(s["asset"].lower()))
        if not r:
            continue
        for f, rf in WAZA_FIELDS:
            new = waza_value(f, r[rf])
            if s[f] != new:
                chg("skill", s["asset"], s["name"], f, s[f], new)
                s[f] = new

    # 新しい技。d12.py の「WAZA new」と同じ条件(名前があり、DisabledData でない)
    have = {s["asset"].lower() for s in skills}
    new = [a for a, r in waza.items() if a.lower() not in have
           and usable(name_ja.get("action_skill_" + a.lower())) and not r["DisabledData"]]
    if new:  # 仕様の 16 件のうち、ゼロヴァース専用 5 件は skills.json に内部名のまま既にある(下で名前を直す)
        say(f"skills.json に無かった技 {len(new)} 件を足した: " + "・".join(name_ja["action_skill_" + a.lower()] for a in new))
    for a in new:
        r, low = waza[a], a.lower()
        skills.append({
            "name": name_en.get("action_skill_" + low) or a, "asset": a,
            **{f: waza_value(f, r[rf]) for f, rf in WAZA_FIELDS[:6]},
            "element": G.short(r["Element"]), "category": a,
            "effect_type_1": G.short(r["EffectType1"]), "effect_value_1": r["EffectValue1"],
            "effect_type_2": G.short(r["EffectType2"]), "effect_value_2": r["EffectValue2"],
            "force_ragdoll_size": r["ForceRagdollSize"], "strength": r["Strength"],
            "is_weapon_damage": r["bIsWeaponDamage"], "is_explosion_damage": r["bIsExplosionDamage"],
            "camera_shake": r["CameraShake"], "description": jp_en(desc_en.get("action_skill_" + low, "")),
            # 生の技の表に無い列。他の技でも空のものが多い
            "WazaPowerRate": None, "MaxHitNum": None, "HitInterval": None,
        })
        det.data[a] = {"asset": a, "jp_name": name_ja["action_skill_" + low], "element": ELEMENT_JP[G.short(r["Element"])],
                       "cooltime": num(r["CoolTime"]), "power": str(r["DisplayPower"]), "aggregate": None,
                       "effect_jp": jp(desc_ja.get("action_skill_" + low, ""))}
        chg("skill", a, name_ja["action_skill_" + low], "new", None, f"威力{r['DisplayPower']} CT{num(r['CoolTime'])}")
    skills.sort(key=lambda s: s["asset"].lower())  # 元から大文字小文字を無視した並び

    # 名前が内部名のままの技(ゼロヴァース専用など)。名前が無いままだと図鑑の一覧から外れる
    for s in skills:
        n = name_en.get("action_skill_" + s["asset"].lower())
        if s["name"] == s["asset"] and usable(n) and n != s["name"]:
            chg("skill", s["asset"], s["name"], "name", s["name"], n)
            s["name"] = n
    for a, d in det.data.items():
        n = name_ja.get("action_skill_" + a.lower())
        if not usable(n) and a.lower().endswith("_partnerskill"):  # パートナースキルの攻撃は、そのパートナースキルの名前で出る(PoseidonOrca_PartnerSkill → 大海の覇者)
            n = name_ja.get("partnerskill_" + a.lower().removesuffix("_partnerskill"))
        if d["jp_name"] == a and usable(n) and n != a:
            chg("skill", a, n, "jp_name", d["jp_name"], n)
            d["jp_name"] = n

    # 日本語の説明文と、フォールバック用の威力・クールダウン(paldb 由来の文字列)
    for a, d in det.data.items():
        low = a.lower()
        t = desc_ja.get("action_skill_" + low)
        if usable(t) and norm(jp(t)) != norm(d["effect_jp"]):
            chg("skill", a, d["jp_name"], "effect_jp", d["effect_jp"], jp(t))
            d["effect_jp"] = jp(t)
        r = waza.get(wl.get(low))
        if r:
            for f, v in (("power", str(r["DisplayPower"])), ("cooltime", num(r["CoolTime"]))):
                if d[f] != v:
                    chg("skill_detail", a, d["jp_name"], f, d[f], v)
                    d[f] = v
    sk.save(), det.save()

    # 習得技・戦闘のデータは別の名前の表(skills_jp)を引くので、そこで名前が空の技も埋める
    names = Doc("game_data/skills_jp.json", 2)
    for d in det.data.values() if isinstance(det.data, dict) else det.data:
        e = names.data["active_skills"].get(d["asset"])
        if e and not e["jp_name"] and d["jp_name"] not in (None, "-", d["asset"]):
            chg("skill", d["asset"], d["jp_name"], "skills_jp.jp_name", None, d["jp_name"])
            e["jp_name"], e["match_status"] = d["jp_name"], "game_table"
    names.save()


def jp_en(s):
    return re.sub(r"</?[A-Za-z_0-9]*>", "", G.render(s, en=True))


# ===================================================================== 2. 習得技
def sync_learnset():
    print("== 習得技")
    doc = Doc("game_data/pals_learnset.json", 4)
    ls = doc.data["learnset"]
    chars = {k.lower(): k for k in G.table("Character/DT_PalMonsterParameter")}
    key = lambda pal: pal.replace(" ", "").lower()  # 生の Tamago には "BOSS_WingGolem _Fire" のような空白入りの綴りがある
    raw = {"levelup": defaultdict(list), "egg": defaultdict(list)}
    for v in G.table("Waza/DT_WazaMasterLevel").values():
        raw["levelup"][key(v["PalID"])].append({"WazaID": v["WazaID"], "source": "levelup", "level": v["Level"]})
    for v in G.table("Waza/DT_WazaMasterTamago").values():
        raw["egg"][key(v["PalID"])].append({"WazaID": v["WazaID"], "source": "egg"})

    for k, row in G.COMPANION_ROWS.items():  # 仲間用の行にだけ習得技があるパル
        raw["levelup"][k] = raw["levelup"][row]
        ls.setdefault(chars[k], [])

    groups = defaultdict(list)  # 小文字の名前 -> 今のキー(GhostAnglerFish / GhostAnglerfish のように綴りの揺れがある)
    for k in ls:
        groups[key(k)].append(k)
    out, done = {}, set()
    for k in ls:
        low = key(k)
        if low in done:
            continue
        done.add(low)
        cur = [e for kk in groups[low] for e in ls[kk]]
        # 図鑑・配合のパルは生の PalMonsterParameter の綴りで引かれる。綴りが違うと「習得技なし」になる
        canon = chars.get(low) or groups[low][0]
        if canon.lower().startswith("boss_"):
            canon = "BOSS_" + canon[5:]  # build_skills_page_data が BOSS_ で畳むので接頭辞は大文字にそろえる
        entries = []
        for src in ("levelup", "egg"):
            now = [e for e in cur if e["source"] == src]
            want = raw[src].get(low)
            if want is None:  # 生に行が無い由来は消さない
                entries += now
                continue
            if sorted(map(json.dumps, now)) != sorted(map(json.dumps, want)):
                old = {e["WazaID"].split("::")[-1]: e.get("level") for e in now}
                new = {e["WazaID"].split("::")[-1]: e.get("level") for e in want}
                for w in sorted(set(old) | set(new)):
                    if old.get(w) != new.get(w) or w not in old or w not in new:
                        chg("learnset", canon, canon, f"{src}:{w}", old.get(w), new.get(w))
                if len(now) != len(want) and len(old) == len(new) == len({*old, *new}):
                    chg("learnset", canon, canon, f"{src}:行数", len(now), len(want))  # 重複行の整理
                now = want
            entries += now
        if canon != k or len(groups[low]) > 1:
            chg("learnset", canon, canon, "key", "/".join(groups[low]), canon)
        out[canon] = entries
    doc.data["learnset"] = out
    doc.save()


# ===================================================================== 3. パッシブのランクと効果文
def passive_fill(text, row):
    """{EffectValue2} は自分の行、{Group_<別のパッシブ>_EffectValue3} はその別のパッシブの行の値"""
    raw = G.low(G.table("PassiveSkill/DT_PassiveSkill_Main"))

    def f(m):
        src = raw.get(m.group(1).lower()) if m.group(1) else row
        return num(src[f"EffectValue{m.group(2)}"]) if src else m.group(0)
    return re.sub(r"\{(?:Group_(.+?)_)?EffectValue(\d)\}", f, text)


def passive_text(asset, row, old):
    """ゲームの効果文。文の無いパッシブ(希少・鬼神など)は今の文のまま、つながった行だけ分ける"""
    key = row["OverrideDescMsgID"] if row["OverrideDescMsgID"] != "None" else f"PASSIVE_{asset}_DESC"
    t = G.text("DT_SkillDescText_Common").get(key.lower())
    if usable(t):
        return jp(passive_fill(t, row)).replace("\r\n", "\n").strip()
    return re.sub(r"%(?=[ぁ-んァ-ヶ一-龠A-Z])", "%\n", old)


def sync_passive_rank():
    print("== パッシブのランクと効果文")
    merged, sk = Doc("palworld_passives_merged.json", 2), Doc("game_data/skills.json", 4)
    raw = G.low(G.table("PassiveSkill/DT_PassiveSkill_Main"))
    for p in merged.data:
        r = raw.get(p["asset"].lower())
        if r and p["rank"] != r["Rank"]:
            chg("passive", p["asset"], p["name"], "rank", p["rank"], r["Rank"])
            p["rank"] = r["Rank"]
    src = Doc("palworld_passives.json", 2)
    text_of = {}
    for p in merged.data:
        r = raw.get(p["asset"].lower())
        t = passive_text(p["asset"], r, p["effect_text_jp"]) if r else p["effect_text_jp"]
        if t != p["effect_text_jp"]:
            chg("passive", p["asset"], p["name"], "effect", p["effect_text_jp"], t)
            p["effect_text_jp"] = t
        text_of[p["name"]] = t
    for p in src.data:  # 下の skills.json と同じ理由でそろえる
        p["effect_text"] = text_of.get(p["name"], p["effect_text"])
    src.save()
    for p in sk.data["passives"]:  # build_passives.py がここから merged を作り直すので、そろえておく
        r = raw.get(p["asset"].lower())
        if r and p["rank"] != r["Rank"]:
            p["rank"] = r["Rank"]
    merged.save(), sk.save()


# ===================================================================== 4. ミッション
def quest_asset(ref):
    """クエスト表が指すブループリントの値。無い項目は親クラスの値を使う"""
    path, cls = ref["AssetPathName"].split(".")
    exports = json.load(open(G.CONTENT / (path.replace("/Game/", "") + ".json"), encoding="utf-8"))
    out = next((e.get("Properties") or {} for e in exports if e["Type"] == cls), {})
    if cls.startswith("BP_SubQuest_PalDisplay_"):
        out = {**quest_asset({"AssetPathName": "/Game/Pal/Blueprint/Quest/SubQuest/BP_SubQuest_PalDisplayBase"
                                               ".BP_SubQuest_PalDisplayBase_C"}), **out}
    return out


def sync_missions():
    print("== ミッション")
    doc = Doc("game_data/missions_raw.json", 2)
    texts = {**G.text("DT_UI_Common_Text_Common"), **G.text("DT_NpcTalkText_Common")}
    spawner = {r["SpawnerName"]: r["Pal_1"] for r in G.table("Spawner/DT_PalWildSpawner").values()}
    quests = {q: quest_asset(r["QuestData"]) | {"cat": "メインミッション" if G.short(r["QuestType"]) == "Main" else "サブミッション"}
              for q, r in G.table("Quest/DT_PalQuestData").items() if not q.startswith(("Hidden_", "Test_"))}

    def target(q):
        """本文の {targetpal} / {PalName} に入るパル。クエストの中身(数える相手・ボスの出現枠・渡す肉)から取る"""
        for ref in (b for g in q["QuestBlockGroupList"] for b in g["BlockList"]):
            b = quest_asset(ref)
            cid = b.get("CountPalName", {}).get("Key") or spawner.get(b.get("BossSpawnerName"))
            if not cid:
                cid = next((i["Key"]["Key"][5:] for i in b.get("RequireItemMap", []) if i["Key"]["Key"].startswith("Meat_")), None)
            if cid:
                return owner_name(cid)
        return None

    def message(q, field):
        t = texts.get(str(q.get(field)).lower())
        if t is None:
            return None
        t = jp(re.sub(r"<keyGuideIcon[^>]*>で", "", t)).replace("\r\n", "\n").strip()  # 操作キーの絵は出せない
        return re.sub(r"\{(?:targetpal|PalName)\}", lambda m: target(q) or "指定されたパル", t)

    def reward(q):
        r = q.get("CommonRewardData", {})
        out = [f"Exp +{r['Exp']:,}"] if r.get("Exp") else []
        out += [f"{G.item_name(i['Key']['Key'].lower())} ×{i['Value']}" for i in r.get("Items", [])]
        out += [G.item_name(e["ItemId"]["Key"].lower()) for e in r.get("Eggs", [])]
        mates = [owner_name(x["Key"]) for x in q.get("DisplayRewardNPCs", [])]  # 「ゾーイ＆エレパンダ」のように相棒の名前を含む物がある
        mates += [n for n in (owner_name(x["Key"]) for x in q.get("DisplayRewardPals", [])) if n not in "".join(mates)]
        out += ["仲間: " + "＆".join(mates)] if mates else []
        assert "None" not in " ".join(out), out
        return "、".join(out) or None

    texts["paldisplay_desc"] = texts["quest_sub_questobject_paldisplay"]
    icon_of = {m["category"]: m["icon"] for m in reversed(doc.data)}
    old = {m["id"].lower(): m for m in doc.data}
    ids = {q.lower(): q for q in quests}
    skipped, data = [], []
    for qid in [m["id"] for m in doc.data if m["id"].lower() in ids] + [q for q in quests if q.lower() not in old]:
        q = quests[ids[qid.lower()]]
        if qid.startswith("Sub_PalDisplay_"):
            q["QuestDescriptionMsgId"] = "paldisplay_desc"
        m = {"id": qid, "title": message(q, "QuestTitleMsgId"), "category": q["cat"], "desc": message(q, "QuestDescriptionMsgId"),
             "reward": reward(q), "next": [ids[n.lower()] for n in q.get("AutoOrderQuests", []) if n.lower() in ids] or None,
             "icon": icon_of[q["cat"]]}
        if not m["title"] or not m["desc"]:
            skipped.append(qid)
            continue
        data.append(m)
        was = old.get(qid.lower())
        if was is None:
            chg("mission", qid, m["title"], "new", None, q["cat"])
        else:
            for f in ("title", "category", "desc", "reward", "next"):
                if was[f] != m[f]:
                    chg("mission", qid, m["title"], f, was[f], m[f])
    say(f"ミッション {len(data)} 件。題か本文が無くて載せない: {skipped}。表に無くて外した: {[i for i in old if i not in ids]}")
    doc.data = data
    doc.save()


# ===================================================================== 5. ドロップ・固有パッシブ・一覧用パッシブ(--post)
def tier_label(boss, level, tree):
    """表示用の段の名前。通常の level 0 だけ "normal"(画面が特別扱いしている)"""
    parts = ([f"Lv.{level}"] if level else []) + (["世界樹"] if tree else [])
    if not boss:
        return " ".join(parts) or "normal"
    return " ".join(["ボス"] + parts)


def pal_drops(asset, stats):
    """1体分の drops を {item, qty, rate, tier} の並びで返す。名前の取れない品・載せない品は stats に数える"""
    table = G.drops()
    out = []
    for boss in (False, True):
        rows = table.get((("boss_" if boss else "") + asset).lower(), [])
        tiers = []  # (level, tree, rows)
        for lv in sorted({r["level"] for r in rows}):
            for tree in (False, True):
                sel = [r for r in rows if r["level"] == lv and r["worldtree"] == tree]
                if sel:
                    tiers.append((lv, tree, sel))
        sig = lambda sel: [(r["item"], r["qty"], r["rate"]) for r in sel]
        base = {tree: next((sig(s) for lv, t, s in tiers if lv == 0 and t == tree), []) for tree in (False, True)}
        order = []
        for lv, tree, sel in tiers:
            if lv != 0 and sig(sel) == base[tree]:  # level 0 と全く同じ中身なら載せない
                continue
            order.append((tree, lv, sel))
        order.sort(key=lambda x: (x[0], x[1]))  # 通常 → Lv.N → 世界樹
        for tree, lv, sel in order:
            seen = set()
            for r in sel:
                row = G.item_row(r["item"])
                name = G.item_name(r["item"])
                if not row or not row["bLegalInGame"] or not usable(name):
                    stats["除外"] += 1
                    continue
                one = {"item": name, "qty": r["qty"], "rate": r["rate"], "tier": tier_label(boss, lv, tree)}
                if tuple(one.values()) in seen:
                    continue
                seen.add(tuple(one.values()))
                out.append(one)
    return out


def owner_name(cid):
    """持ち主の表示名。相棒版(GYM_X_otomo / BOSS_X_otomo)は X のパル名、人間はゲームの表の名前"""
    return (G.pal_name(cid) or G.pal_name(re.sub(r"(?i)^(BOSS_|GYM_)|_otomo$", "", cid))
            or G.text("DT_HumanNameText_Common").get("name_" + cid.lower()))  # 相棒パルの名前が無い人間(マーカス・アクセル)


def sync_post():
    print("== ドロップ・固有パッシブ(--post)")
    dex = json.load(open("palworld_dex_data.json", encoding="utf-8"))
    pals = [(d["id"], re.search(r"T_(.+?)_icon_normal", d["icon"]).group(1), d["name"]) for d in dex]
    if "299" not in {i for i, _, _ in pals}:  # ゼロヴァース。別の担当が図鑑に足すまでは、ここで 299 として作る
        pals.append(("299", "WorldTreeDragon", G.pal_name("WorldTreeDragon")))
    mon = G.pal_rows()
    pn = G.text("DT_SkillNameText_Common")
    doc = Doc("game_data/paldb_extra.json", 2)
    stats = defaultdict(int)
    no_drop, no_pass = [], []
    for pid, asset, name in pals:
        e = doc.data.get(pid)
        if e is None:
            e = doc.data[pid] = {"innate_passives": [], "drops": [],
                                 "obtain": {"locations": [], "egg_type": "", "boss_only": False, "notes": ""}}
            chg("paldb_extra", pid, name, "new", None, asset)
        drops = pal_drops(asset, stats)
        if drops != e["drops"]:
            chg("drops", pid, name, "drops", len(e["drops"]), len(drops))
            e["drops"] = drops
        if not drops:
            no_drop.append(name)
        r = mon.get(asset.lower())
        names = [pn.get("passive_" + r[f"PassiveSkill{i}"].lower()) for i in range(1, 5) if r[f"PassiveSkill{i}"] != "None"]
        if not all(usable(n) for n in names):
            no_pass.append(name)
            continue
        if names != e["innate_passives"]:
            chg("innate_passives", pid, name, "innate_passives", e["innate_passives"], names)
            e["innate_passives"] = names
    # 根拠: クエスト BP_SubQuest_BossRejoin_WorldTreeDragon の報酬 PalEgg_WorldTreeDragon_01
    doc.data["299"]["obtain"]["notes"] = "スフィアでは捕まえられません。世界樹のボスを倒すと始まるミッションをクリアすると、報酬でゼロヴァースのタマゴがもらえます(孵化するとLv1)。"
    doc.save()
    write_js_consts("game_data/paldb_extra_data.js", [("PALDB_EXTRA_DATA", doc.data)])
    say(f"ドロップ: 名前が取れない・載せない品として除いた行 {stats['除外']} 件")
    say(f"ドロップが 1 行も無いパル {len(no_drop)} 体: " + "・".join(no_drop))
    if no_pass:
        say("固有パッシブの名前が取れず更新しなかったパル: " + "・".join(no_pass))
    sync_passive_page()
    sync_field_bosses()
    sync_boss_rewards()


def sync_passive_page():
    """塔ボスと仲間の固有パッシブ(SortDisplayable なのに merged に無い物)を、一覧ページ用のデータにだけ足す"""
    P = G.table("PassiveSkill/DT_PassiveSkill_Main")
    names, descs = G.text("DT_SkillNameText_Common"), G.text("DT_SkillDescText_Common")
    merged = {p["asset"].lower() for p in json.load(open("palworld_passives_merged.json", encoding="utf-8"))}
    owners = defaultdict(list)
    for table in ("Character/DT_PalMonsterParameter", "Character/DT_PalHumanParameter"):
        for cid, r in G.table(table).items():
            for i in range(1, 5):
                if r.get(f"PassiveSkill{i}", "None") != "None":
                    owners[r[f"PassiveSkill{i}"].lower()].append(cid)

    page = G.load_js("game_data/passives_page_data.js")
    page = [p for p in page if p["asset"].lower() in merged]  # 前回足した分は外して作り直す
    added, skipped = [], []
    for asset, r in P.items():
        if asset.lower() in merged or G.short(r["Category"]) != "SortDisplayable":
            continue
        name = names.get("passive_" + asset.lower())
        key = (r["OverrideDescMsgID"] if r["OverrideDescMsgID"] != "None" else f"PASSIVE_{asset}_DESC").lower()
        text = descs.get(key)
        who = []
        for cid in owners.get(asset.lower(), []):
            n = owner_name(cid)
            if n and n not in who:
                who.append(n)
        if not usable(name) or not usable(text) or not who:
            skipped.append(f"{asset}(名前・効果文・持ち主のどれかが取れない)")
            continue
        effect = jp(passive_fill(text, r)).replace("\r\n", "\n").strip()
        if re.search(r"\{[^}]*\}", effect):
            skipped.append(f"{asset}(効果文の {{...}} が値に置き換わらない)")
            continue
        added.append({"asset": asset, "name_jp": name, "rank": r["Rank"], "effect_jp": effect,
                      "icon": f"game_data/icons/passives/T_icon_skillstatus_rank_arrow_0{r['Rank']}.webp",
                      "obtain_jp": "特定のパルだけが持つ固有パッシブ(" + "・".join(who) + ")"})
    page = [p for p in page if p["asset"] not in {a["asset"] for a in added}] + added
    page.sort(key=lambda x: (-x["rank"], x["name_jp"]))
    old = Path("game_data/passives_page_data.js").read_text(encoding="utf-8")
    write_js_consts("game_data/passives_page_data.js", [("PASSIVES_PAGE_DATA", page)])
    if Path("game_data/passives_page_data.js").read_text(encoding="utf-8") != old:
        for a in added:
            chg("passive_page", a["asset"], a["name_jp"], "new", None, a["effect_jp"])
    if skipped:
        say(f"一覧用パッシブに足せなかった {len(skipped)} 件: " + " / ".join(skipped))


def sync_field_bosses():
    """ボス攻略のフィールドボスのドロップ。ボスのレベル以下で一番高い段の行だけが使われ、世界樹エリアのボスには追加分も付く"""
    table = G.drops()
    items = {i["asset"].lower(): i for i in G.load_js("game_data/items_dex_data.js")}
    bosses = G.load_js("game_data/field_boss_data.js")
    for b in bosses:
        rows = [r for r in table["boss_" + b["asset"].lower()] if r["level"] <= b["level"]]
        top = max(r["level"] for r in rows)
        drops = [{"asset": i["asset"], "jp_name": i["name_jp"], "icon": i["icon"], "qty": r["qty"], "rate": r["rate"]}
                 for r in rows if r["level"] == top and (b["region"] == "worldtree" or not r["worldtree"])
                 for i in [items[r["item"].lower()]]]
        # 確率の低い順(目玉の品が先)。中身が同じなら前の並びを残す
        drops.sort(key=lambda d: float(d["rate"][:-1]))
        key = lambda ds: sorted((d["asset"].lower(), d["jp_name"], d["icon"], d["qty"].replace("–", "-"), d["rate"]) for d in ds)
        if key(drops) != key(b["drops"]):
            chg("field_boss", b["asset"], b["jp_name"], "drops", [d["jp_name"] for d in b["drops"]], [d["jp_name"] for d in drops])
            b["drops"] = drops
    write_js_consts("game_data/field_boss_data.js", [("FIELD_BOSS_DATA", bosses)])


# ボス攻略ページのカード(pages/bossguide.js の order / id)とゲームの表の行の対応
TOWER_ROWS = {"GrassBoss": 1, "ForestBoss": 2, "ElectricBoss": 3, "DesertBoss": 4, "SnowBoss": 5, "SakurajimaBoss": 6,
              "VikingBoss": 7, "SorajimaBoss": 8, "WorldTreeMiddleBoss3": 9, "WorldTreeBoss": 10}
RAID_ROWS = {"NightLady": "bellanoir", "NightLady_Dark": "bellanoir_libero", "KingBahamut_Dragon": "blazamut_ryu",
             "DarkMechaDragon": "xenolord", "LegendDeer": "hartalis", "YakushimaBoss002": "moonlord"}


def sync_boss_rewards():
    """塔ボス・レイドボスの難易度ごとのレベルと報酬"""
    items = {i["asset"].lower(): i for i in G.load_js("game_data/items_dex_data.js")}

    def chip(asset, lo=1, hi=1, rate=100.0):
        i = items.get(asset.lower()) or {}
        return {"asset": asset, "jp_name": G.item_name(asset), "icon": i.get("icon"), "qty": G.qty(lo, hi), "rate": f"{rate:g}%"}

    def success(row):  # 確率0%の行は表にあるだけで出ない
        return [chip(i["ItemName"]["Key"], i["Min"], i["Max"], i["Rate"]) for i in row["SuccessItemList"] if i["Rate"] > 0]

    out = {}
    objs = json.load(open(G.TABLES / "Pal/Content/Pal/Blueprint/System/BP_PalBossBattleManager.json", encoding="utf-8"))
    info = next(o["Properties"]["BossInfoMap"] for o in objs if "BossInfoMap" in (o.get("Properties") or {}))
    for e in info:
        order = TOWER_ROWS.get(e["Key"].split("::")[1])
        if not order:
            continue
        rows = out[f"tower-{order}"] = []
        for d in e["Value"]["DifficultyParameter"]:
            mode = d["Key"].split("::")[1]
            rows.append({"label": {"Normal": "通常", "Hard": "Hard", "Ultra": "Extreme"}[mode], "level": d["Value"]["Level"], "drops": success(d["Value"])})
        rows[0]["once"] = [chip(i["Key"]) for i in e["Value"]["OneTimeRewards"]]
    for key, r in rows_of(G.TABLES / "Pal/Content/Pal/Blueprint/RaidBoss/DT_PalRaidBoss.json").items():
        base, hard = re.fullmatch(r"PalSummon_(.+?)(_2)?", key).groups()
        row = {"label": "通常" if not hard else "マスター" if base == "YakushimaBoss002" else "極", "level": r["InfoList"][0]["Level"],
               "drops": success(r), "any": [chip(i["ItemName"]["Key"], i["Num"], i["Num"]) for i in r["SuccessAnyOneItemList"]]}
        eggs = {w["Key"]["Key"]: w["Value"] for w in r["EggPalIDAndWeight"]}
        if eggs:
            row["egg_boss_rate"] = f"{100 * sum(v for k, v in eggs.items() if k.startswith('BOSS_')) / sum(eggs.values()):g}%"
        out.setdefault("raid-" + RAID_ROWS[base], []).append(row)
    assert len(out) == len(TOWER_ROWS) + len(RAID_ROWS), "ボスの行が足りない"
    assert all(usable(d["jp_name"]) for rows in out.values() for r in rows for k in ("drops", "once", "any") for d in r.get(k, [])), "品名が取れない"
    write_js_consts("game_data/boss_reward_data.js", [("BOSS_REWARD_DATA", out)])


# ===================================================================== 主処理
def write_report():
    if not CHANGES:
        return
    path = Path("tmp/sync_report/skills.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    cur = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
    cur += [c for c in CHANGES if c not in cur]
    path.write_text(json.dumps(cur, ensure_ascii=False, indent=1), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--post", action="store_true", help="build の後に、ドロップ・固有パッシブを上書きする")
    if ap.parse_args().post:
        sync_post()
    else:
        sync_waza(), sync_learnset(), sync_passive_rank(), sync_missions()
    print(f"変更 {len(CHANGES)} 件")
    write_report()


if __name__ == "__main__":
    main()
