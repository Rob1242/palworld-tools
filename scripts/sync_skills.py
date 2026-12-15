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


# ===================================================================== 3. パッシブのランク
def sync_passive_rank():
    print("== パッシブのランク")
    merged, sk = Doc("palworld_passives_merged.json", 2), Doc("game_data/skills.json", 4)
    raw = G.low(G.table("PassiveSkill/DT_PassiveSkill_Main"))
    for p in merged.data:
        r = raw.get(p["asset"].lower())
        if r and p["rank"] != r["Rank"]:
            chg("passive", p["asset"], p["name"], "rank", p["rank"], r["Rank"])
            p["rank"] = r["Rank"]
    for p in sk.data["passives"]:  # build_passives.py がここから merged を作り直すので、そろえておく
        r = raw.get(p["asset"].lower())
        if r and p["rank"] != r["Rank"]:
            p["rank"] = r["Rank"]
    merged.save(), sk.save()


# ===================================================================== 4. ミッション
KIND = re.compile(r"^Sub_(BossCapture|BossRejoin|TowerBossAwaken|TowerBossRejoin_Awaken|TowerBossRejoin|SkinChange)(?:_(.+))?$")


def sync_missions():
    print("== ミッション")
    doc = Doc("game_data/missions_raw.json", 2)
    have = {m["id"].lower() for m in doc.data}
    quests = G.table("Quest/DT_PalQuestData")
    ui, npc = G.text("DT_UI_Common_Text_Common"), G.text("DT_NpcTalkText_Common")
    tb = {k.lower(): (v["TextData"].get("LocalizedString") or v["TextData"].get("SourceString") or "")
          for k, v in rows_of(G.CONTENT / "Pal/Blueprint/Quest/TowerBossBase/Data/DT_TowerBossBase_Text.json").items()}
    human_en = G.text("DT_HumanNameText_Common", True)

    # 既存の 119 件で、「キー名の規則で引いた題・本文」が今の値と合うかを数える
    exist = {"題": [0, 0], "本文": [0, 0]}  # [キーが見つかった数, そのうち一致]
    diff_examples = []
    for m in doc.data:
        cat, tail = m["id"].lower().split("_", 1)
        t = next((ui[k] for k in (f"quest_{cat}_title_{tail}", f"quest_{cat}_questname_{tail}") if k in ui), None)
        d = next((npc[k] for k in sorted(npc) if re.fullmatch(rf"quest_{cat}_desc_{re.escape(tail)}(_\d+)?", k)), None)
        if t is not None:
            exist["題"][0] += 1
            exist["題"][1] += jp(t) == m["title"]
        if d is not None:
            exist["本文"][0] += 1
            ok = re.sub(r"[\s「」]", "", jp(d)) == re.sub(r"[\s「」]", "", m["desc"])
            exist["本文"][1] += ok
            if not ok and len(diff_examples) < 3:
                diff_examples.append(m["id"])
    say(f"既存 {len(doc.data)} 件のうち、キー名の規則で生の題が引けた {exist['題'][0]} 件(一致 {exist['題'][1]})、"
        f"本文が引けた {exist['本文'][0]} 件(一致 {exist['本文'][1]}。不一致は {', '.join(diff_examples)} など: 今の本文は paldb 由来でアイテム名が"
        "英語や欠けになっている)。報酬(Exp)と次のミッションは生の表に無いので照合できない。値は直していない")

    def human(x):
        return human_en.get("name_" + x.lower(), x)

    def resolve(qid):
        m = KIND.match(qid)
        if not m:
            return None, "名前の規則に合わない"
        kind, x = m.group(1), m.group(2)
        h = human(x) if x else None
        tail = f"{kind}_{h}" if h else kind
        t_ui, d_ui = ui.get("quest_sub_title_" + tail.lower()), npc.get("quest_sub_desc_" + tail.lower())
        t_tb = d_tb = None
        if x:
            found = lambda suf: [v for k, v in tb.items() if re.fullmatch(rf"towerbase_\d+_{x.lower()}_{kind.lower()}_{suf}", k)]
            t_tb, d_tb = (found("title") or [None])[0], (found("description") or [None])[0]
        title, desc = [a if a is not None else b for a, b in ((t_ui, t_tb), (d_ui, d_tb))]
        if title is None or desc is None:
            return None, "題か本文が生の表に無い"
        for a, b in ((t_ui, t_tb), (d_ui, d_tb)):
            if a is not None and b is not None and norm(jp(a)) != norm(jp(b)):
                return None, "2つの表で題か本文が食い違う"
        return (jp(title), jp(desc).replace("\r\n", "\n")), None

    icon_of = {}
    for m in doc.data:
        icon_of.setdefault(m["category"], m["icon"])
    skipped = []
    for qid, q in quests.items():
        if qid.lower() in have:
            continue
        if qid.startswith("Hidden"):
            continue
        got, why = resolve(qid)
        if not got:
            skipped.append(f"{qid}({why})")
            continue
        cat = "メインミッション" if G.short(q["QuestType"]) == "Main" else "サブミッション"
        doc.data.append({"id": qid, "title": got[0], "category": cat, "desc": got[1],
                         "reward": None, "next": None, "icon": icon_of[cat]})
        chg("mission", qid, got[0], "new", None, cat)
    if skipped:
        say(f"ミッションを足せなかった {len(skipped)} 件(題か本文が確実に取れない): " + " / ".join(skipped))
    say("新しく足したミッションの報酬(Exp)と次のミッションは、生の表に無いので null")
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
    doc.save()
    write_js_consts("game_data/paldb_extra_data.js", [("PALDB_EXTRA_DATA", doc.data)])
    say(f"ドロップ: 名前が取れない・載せない品として除いた行 {stats['除外']} 件")
    say(f"ドロップが 1 行も無いパル {len(no_drop)} 体: " + "・".join(no_drop))
    if no_pass:
        say("固有パッシブの名前が取れず更新しなかったパル: " + "・".join(no_pass))
    sync_passive_page()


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

    def fill(text, row):
        """{EffectValue2} は自分の行、{Group_<別のパッシブ>_EffectValue3} はその別のパッシブの行の値"""
        def f(m):
            src = P.get(m.group(1)) if m.group(1) else row
            return num(src[f"EffectValue{m.group(2)}"]) if src else m.group(0)
        return re.sub(r"\{(?:Group_(.+?)_)?EffectValue(\d)\}", f, text)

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
        effect = "".join(jp(fill(text, r)).splitlines())  # 既存の効果文は行をつなげた形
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
