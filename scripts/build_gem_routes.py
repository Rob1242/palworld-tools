"""輝石の周回ルート(世界樹エリア)を計算して game_data/gem_routes_data.js を作る。

出現(DT_PalWildSpawner)× 配置(DT_PalSpawnerPlacement)× ドロップ(DT_PalDropItem)から
地点ごとの輝石の期待値を出し、「1分あたりの個数」が一番多い周回を貪欲法+局所探索で選ぶ。
他サイトのルートは使っていない。

前提(ページにも書く):
- 走る速さ 15m/秒・1か所 3.2秒は仮の値。palworld-lab.com の記事の実測(810m・25か所で約2分15秒)に合う組み合わせ
- 再出現までの時間は分からない。離れると湧き直るとして、短すぎる輪(320m未満・6か所未満)は選ばない
- 崖や川などの地形・乱数で出るオーラ個体・ドロップ増のパルは入れていない
"""
import collections
import math
import random

import game_tables as G
from build_fast_travel_data import TREE_WORLD_MAX_X, TREE_WORLD_MAX_Y, TREE_WORLD_MIN_X, TREE_WORLD_MIN_Y
from js_data_writer import write_js_consts

OUT = G.ROOT / "game_data" / "gem_routes_data.js"
GEMS = {"Electric": "雷", "Ground": "地", "Dragon": "竜", "Dark": "闇", "Neutral": "無",
        "Water": "水", "Ice": "氷", "Grass": "草", "Fire": "炎"}
PREFIX = "PalAwakening_Material_"
SPEED, STOP_SEC = 15, 3.2
MIN_LENGTH, MIN_SPOTS = 320, 6
NEED = 50  # 覚醒晶1個に使う輝石の数


def mean_qty(s):
    a = s.split("-")
    return (float(a[0]) + float(a[-1])) / 2


def gem_drops(drops, pal, lv):
    """そのレベルの個体1体が世界樹エリアで落とす輝石の期待値 {属性: 個}"""
    rows = [r for r in drops.get(pal.lower(), []) if r["level"] <= lv]
    top = max((r["level"] for r in rows), default=None)
    out = collections.Counter()
    for r in rows:
        if r["level"] == top and r["item"].startswith(PREFIX):
            out[r["item"][len(PREFIX):]] += mean_qty(r["qty"]) * float(r["rate"][:-1]) / 100
    return out


def load_spots():
    """[(座標m, {属性: 個}, {(属性, パル): 個})]。同じ場所の重複は1つにまとめる"""
    drops = G.drops()
    spawners = collections.defaultdict(list)
    for r in G.table("Spawner/DT_PalWildSpawner").values():
        spawners[r["SpawnerName"]].append(r)
    expected = {}
    for name, rows in spawners.items():
        total = sum(r["Weight"] for r in rows)
        if not name.startswith("worldtree") or not rows[0]["SpawnerType"].endswith("Common") or not total:
            continue
        by_pal = collections.Counter()
        for r in rows:
            for i in (1, 2, 3):
                pal, lo, hi = r[f"Pal_{i}"], r[f"LvMin_{i}"], r[f"LvMax_{i}"]
                if pal == "None":
                    continue
                share = (r[f"NumMin_{i}"] + r[f"NumMax_{i}"]) / 2 * r["Weight"] / total / (hi - lo + 1)
                for lv in range(lo, hi + 1):
                    for gem, v in gem_drops(drops, pal, lv).items():
                        by_pal[gem, pal] += v * share
        gems = collections.Counter()
        for (gem, _), v in by_pal.items():
            gems[gem] += v
        if gems:
            expected[name] = (gems, by_pal)
    spots = {}
    for p in G.table("Spawner/DT_PalSpawnerPlacement").values():
        if p["SpawnerName"] in expected:
            xyz = tuple(p["Location"][a] / 100 for a in "XYZ")
            spots[p["SpawnerName"], round(xyz[0]), round(xyz[1])] = (xyz, *expected[p["SpawnerName"]])
    return list(spots.values())


class Solver:
    def __init__(self, spots, gem):
        self.value = [s[1][gem] if gem else sum(s[1].values()) for s in spots]
        self.xyz = [s[0] for s in spots]

    def dist(self, a, b):
        return math.dist(self.xyz[a], self.xyz[b])

    def length(self, r):
        return sum(self.dist(r[i - 1], r[i]) for i in range(len(r)))

    def sec(self, r):
        return self.length(r) / SPEED + len(r) * STOP_SEC

    def rate(self, r):
        return 60 * sum(self.value[i] for i in r) / self.sec(r)

    def valid(self, r):
        return len(r) >= MIN_SPOTS and self.length(r) >= MIN_LENGTH

    def score(self, r):
        if self.valid(r):
            return self.rate(r)
        return self.rate(r) * min(1, self.length(r) / MIN_LENGTH, len(r) / MIN_SPOTS) ** 3

    def untangle(self, r):
        """2-opt"""
        improved = True
        while improved:
            improved = False
            for i in range(1, len(r) - 1):
                for j in range(i + 1, len(r)):
                    t = r[:i] + r[i:j + 1][::-1] + r[j + 1:]
                    if self.length(t) < self.length(r) - .01:
                        r, improved = t, True
        return r

    def insert(self, r, j):
        p = min(range(len(r)), key=lambda p: self.dist(r[p - 1], j) + self.dist(j, r[p]) - self.dist(r[p - 1], r[p]))
        return r[:p] + [j] + r[p:]

    def solve(self):
        rnd = random.Random(1)
        cands = [i for i, v in enumerate(self.value) if v > 0.05]
        found = []
        for start in cands:
            near = sorted(cands, key=lambda j: self.dist(start, j))[:40]
            for size in (8, 14, 22, 30):
                if size <= 14:
                    r = self.untangle(near[:size])
                else:
                    r = near[:2]
                    for j in near[2:size]:
                        r = self.insert(r, j)
                x = self.score(r)
                while True:
                    moves = [[q for q in r if q != i] for i in r if len(r) > 3]
                    moves += [self.insert(r, j) for j in near if j not in r]
                    y, t = max(((self.score(c), c) for c in moves), key=lambda z: z[0])
                    if y <= x + 1e-6:
                        break
                    r, x = t, y
                found.append((x, r))
        found.sort(key=lambda z: -z[0])
        best = (0, None)
        for x, r in found[:12]:
            near = sorted(cands, key=lambda j: self.dist(r[0], j))[:60]
            for it in range(2500):
                t = r[:]
                m = rnd.random()
                if m < .6 and len(t) > 4:
                    t.remove(rnd.choice(t))
                if m > .3:
                    j = rnd.choice(near)
                    if j not in t:
                        t = self.insert(t, j)
                if rnd.random() < .1:
                    t = self.untangle(t)
                y = self.score(t)
                if y > x - 0.15 * (1 - it / 2500) * rnd.random():
                    r, x = t, y
                if self.valid(t) and y > best[0]:
                    best = (y, t[:])
        return self.untangle(best[1])


def pal_label(asset):
    return G.pal_name(asset[5:] if asset.upper().startswith("BOSS_") else asset) or asset


def describe(spots, solver, route, gem, fast_travel):
    ft, start = min(((f, i) for f in fast_travel for i in route), key=lambda z: math.dist(z[0][1], spots[z[1]][0]))
    k = route.index(start)
    route = route[k:] + route[:k]
    gems, pals = collections.Counter(), collections.Counter()
    for i in route:
        gems.update(spots[i][1])
        for (g, pal), v in spots[i][2].items():
            if g == gem:
                pals[pal_label(pal)] += v
    sec = solver.sec(route)
    # 地図は上がワールド座標の+X、右が+Y
    north, east = (sum(spots[i][0][a] for i in route) / len(route) - ft[1][a] for a in (0, 1))
    return {
        "gem": GEMS[gem],
        "icon": G.ROOT.joinpath("game_data/icons/items").joinpath(f"T_itemicon_{'Material_' if gem == 'Neutral' else ''}{PREFIX}{gem}.webp").relative_to(G.ROOT).as_posix(),
        "start": ft[0],
        "dir": ["北", "北東", "東", "南東", "南", "南西", "西", "北西"][round(math.degrees(math.atan2(east, north)) / 45) % 8],
        "dist": round(math.hypot(north, east)),
        "length": round(solver.length(route)),
        "sec": round(sec),
        "min50": round(NEED / gems[gem] * sec / 60),
        "gems": [[GEMS[g], round(v, 1)] for g, v in gems.most_common() if v >= 1],
        "pals": [p for p, v in pals.most_common(5) if v >= gems[gem] * .05],
        "points": [[round((spots[i][0][1] * 100 - TREE_WORLD_MIN_Y) / (TREE_WORLD_MAX_Y - TREE_WORLD_MIN_Y), 5),
                    round((TREE_WORLD_MAX_X - spots[i][0][0] * 100) / (TREE_WORLD_MAX_X - TREE_WORLD_MIN_X), 5),
                    round(spots[i][1][gem], 1)] for i in route],
    }


def main():
    spots = load_spots()
    names = {f["id"]: f["name_jp"] or f["name_en"] for f in G.load_js(G.ROOT / "game_data/fast_travel_map_data.js")}
    raw = G.json.load(open(G.ROOT / "game_data/fast_travel_points.json", encoding="utf-8"))
    fast_travel = [(names[f["id"]], tuple(f[a] / 100 for a in "xyz")) for f in raw.values()]
    mixed = Solver(spots, None).solve()  # 全属性の合計が一番多い輪
    out = []
    for gem in GEMS:
        s = Solver(spots, gem)
        route = s.solve()
        # ほとんど差が無い時は、他の輝石も一緒に集まる輪を勧める
        if s.rate(mixed) >= s.rate(route) * .95:
            route = mixed
        assert s.valid(route) and len(set(route)) == len(route)
        d = describe(spots, s, route, gem, fast_travel)
        assert all(0 < v < 1 for p in d["points"] for v in p[:2]), gem
        out.append(d)
        print(d["gem"], f"{s.rate(route):.1f}個/分", {k: v for k, v in d.items() if k not in ("points", "icon")})
    write_js_consts(OUT, [("GEM_ROUTES_DATA", out)])


if __name__ == "__main__":
    main()
