#!/usr/bin/env python3
"""パル1体ずつの静的ページ palworld_pal_<id>.html と、一覧 palworld_pal_list.html を作る。

なぜ作るか(2026-12-12):
  図鑑は JS で1枚のページを切り替える作りで、palworld_dex.html?id=146 のような URL は
  canonical が全部 palworld_dex.html を指すため、Search Console で「代替ページ」扱いになり
  検索に載らない。パルごとに自分の URL・title・本文(JS なしで読める)を持つページを置く。

作り方の方針:
  ・<head>・ヘッダー・ナビ・フッターは palworld_dex.html から**実物を読み取って**流用する。
    ナビやフッター(非公式表記・© Pocketpair・データ版)を二重管理にしないため。
    なので dex.html のフッターなどを直したあとに、このスクリプトを流し直せば追随する。
  ・ナビの「現在地」(class="current")は外す。tools/build-nav.py はファイル名と一致するページにしか
    current を付けないので、付けたままだと build-nav を流すたびに差分が出る。
  ・データの文字列は全部 html.escape する。detail_url(外部サイト)は載せない。
  ・データに無くなったパルのページは消す。何度流しても同じ結果になる。
  ・CSS は shared/pal_page.css(dex のインライン<style>から必要分を抜いた物)。

流す順: build_dex_data(→build_collab_pals) → これ → inject_data_version(フッターの版を揃える) → build_sitemap
"""
import html
import json
import re
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
SITE_URL = "https://palworkbench.com"
SITE_NAME = "Palworkbench"
LIST_NAME = "palworld_pal_list.html"
ACTIVE = {"昼": "昼行性", "夜": "夜行性", "両方": "昼夜どちらも"}
# (表示名, stats のキー)。dex.js の種族値表示と同じ呼び方に揃えている
STAT_ROWS = [("HP", "hp"), ("近接攻撃", "melee_attack"), ("遠距離攻撃", "shot_attack"), ("防御", "defense"),
             ("サポート", "support"), ("作業速度", "craft_speed"), ("走行速度", "run_speed"),
             ("騎乗疾走速度", "ride_sprint_speed"), ("レア度", "rarity")]

esc = html.escape


def no_label(p):
    """図鑑番号(zukan は "5" や "5B"。コラボは null)。URL の id とは別物"""
    return f"No.{p['zukan']}" if p.get("zukan") else "コラボ"


def zukan_key(p):
    """番号順は 数字 → B(亜種)の順、番号の無いコラボは最後(dex.js の byZukan と同じ)"""
    z = p.get("zukan")
    return (z is None, int(re.match(r"\d+", z).group()) if z else 0, re.sub(r"^\d+", "", z or ""), int(p["id"]))


def load_js_const(path):
    # 1行目の `const X = <json>;` だけ読む(spawn_flags_data.js は後ろにJS関数が続く)
    s = Path(path).read_text(encoding="utf-8").split("\n", 1)[0]
    return json.loads(s[s.index("=") + 1:s.rindex(";")])


def pick(pattern, src, what):
    m = re.search(pattern, src, re.S)
    if not m:
        raise SystemExit(f"palworld_dex.html から {what} を取り出せなかった。ページの作りが変わっていないか確認すること")
    return m.group(0)


def shell():
    """dex.html から共通部品を読み取る。"""
    d = (ROOT / "palworld_dex.html").read_text(encoding="utf-8")
    header = pick(r'<header class="top">.*?</header>', d, "ヘッダー")
    header = header.replace(' class="current"', "").replace("パル図鑑(検索・絞り込み)", "パル図鑑")
    header = re.sub(r'<h1 class="title glitch-hover"([^>]*)>(.*?)</h1>', r'<div class="title glitch-hover"\1>\2</div>', header, flags=re.S)
    css = pick(r'<link rel="stylesheet" href="shared/design-system\.css[^"]*">', d, "design-system.css")
    ver = re.search(r"\?v=(\w+)", css).group(1)
    return {
        "csp": pick(r'<meta http-equiv="Content-Security-Policy"[^>]*>', d, "CSP"),
        "icons": "\n".join(re.findall(r'<link rel="(?:icon|apple-touch-icon)"[^>]*>', d)),
        "css": css + f'\n<link rel="stylesheet" href="shared/pal_page.css?v={ver}">',
        "scripts": "\n".join(re.findall(r'<script src="shared/(?:analytics|img-fallback|global_search)\.js[^"]*"[^>]*></script>', d)),
        "header": header,
        "footer": pick(r'<p class="footer-note">.*?</p>', d, "フッター"),
    }


def page(sh, *, title, desc, path, og_image, body):
    url = f"{SITE_URL}/{path}"
    t, ds = esc(title), esc(desc)
    return f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
{sh['csp']}
{sh['icons']}
<title>{t}</title>
<meta name="description" content="{ds}">
<meta property="og:type" content="website">
<meta property="og:title" content="{t}">
<meta property="og:description" content="{ds}">
<meta property="og:image" content="{esc(og_image)}">
<meta property="og:url" content="{url}">
<link rel="canonical" href="{url}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="{t}">
<meta name="twitter:description" content="{ds}">
{sh['css']}
{sh['scripts']}
</head>
<body>
<div class="wrap">
  {sh['header']}

{body}

  {sh['footer']}
</div>
</body>
</html>
"""


def icon_url(p):
    return f"{SITE_URL}/{quote(p['icon'], safe='/')}"


def pal_body(p, prev, nxt, has_map, note):
    pid, name, en = esc(p["id"]), esc(p["name"]), esc(p.get("en_name") or "")
    st = p.get("stats") or {}
    work = sorted((p.get("work") or {}).items(), key=lambda kv: -kv[1])
    rides = [lbl for lbl, k in (("陸", "rideable"), ("飛行", "fly"), ("水上", "swim")) if (p.get("ride") or {}).get(k)]

    rows = []
    if p.get("types"):
        rows.append(("属性", "・".join(esc(t) for t in p["types"])))
    if p.get("active_time"):
        rows.append(("活動時間", esc(ACTIVE.get(p["active_time"], p["active_time"]))))
    for label, k in STAT_ROWS:
        if st.get(k) is not None:
            rows.append((label, esc(str(st[k]))))
    if p.get("meal_amount") is not None:
        rows.append(("食事量", esc(str(p["meal_amount"]))))
    rows.append(("ライド可否", esc("・".join(rides)) if rides else "ライド不可"))
    stat_tbl = "\n".join(f"        <tr><th>{a}</th><td>{b}</td></tr>" for a, b in rows)

    types = "".join(f'<span class="type-badge type-{esc(t)}">{esc(t)}</span>' for t in p.get("types") or [])
    sections = []
    if work:
        w = "\n".join(f"        <tr><th>{esc(k)}</th><td>Lv{esc(str(v))}</td></tr>" for k, v in work)
        sections.append(f'<div class="section"><h2>作業適性</h2>\n      <table class="pal-table">\n{w}\n      </table></div>')
    ps = p.get("partner_skill") or {}
    if ps.get("name"):
        eff = f'\n        <div class="pskill-effect">{esc(ps["effect"])}</div>' if ps.get("effect") else ""
        sections.append(f'<div class="section"><h2>パートナースキル</h2>\n      <div class="pskill-box">\n        <div class="pskill-name">◆ {esc(ps["name"])}</div>{eff}\n      </div></div>')
    caveat = ""
    if p.get("stats_status") == "variant_fallback":  # dex.js と同じ注意書き
        caveat = '\n      <div class="caveat">このパルは1.0で追加された属性違い個体のため、種族値の実測データがありません。近縁種(通常種)の種族値を参考値として表示しています。実際の値と異なる可能性があります。</div>'
    sections.append(f'<div class="section"><h2>ステータス・ライド</h2>{caveat}\n      <table class="pal-table">\n{stat_tbl}\n      </table></div>')

    if note:
        sections.append(f'<div class="section"><h2>入手方法</h2>\n      <p>{esc(note)}</p></div>')

    links = [f'<a href="palworld_dex.html?id={pid}">パル図鑑で詳しく見る</a>']
    if has_map:
        links.append(f'<a href="palworld_map.html?id={pid}">出現マップ</a>')
    links += [f'<a href="palworld_breeding.html?target={pid}">配合を調べる</a>', f'<a href="{LIST_NAME}">全パル一覧</a>']
    nav = "".join(f'<a href="palworld_pal_{esc(q["id"])}.html">{lead}{esc(q["name"])}{trail}</a>'
                  for q, lead, trail in ((prev, "← ", ""), (nxt, "", " →")) if q)
    return f"""  <p class="crumbs"><a href="palworld_home.html">ホーム</a> › <a href="palworld_dex.html">パル図鑑</a> › <a href="{LIST_NAME}">全パル一覧</a> › {name}</p>
  <div class="detail-head">
    <div class="medallion">
      <div class="ring"><img src="{esc(p['icon'])}" alt="{name}" width="112" height="112"></div>
      <span class="rivet nw"></span><span class="rivet ne"></span><span class="rivet sw"></span><span class="rivet se"></span>
    </div>
    <div class="detail-info">
      <h1 class="dname">{name}</h1>
      <div class="dname-en">{en} ・ {no_label(p)}</div>
      <div class="badge-row">{types}</div>
    </div>
  </div>
  {chr(10).join('  ' + s for s in sections).lstrip()}
  <div class="pal-links">{"".join(links)}</div>
  <div class="pal-nav">{nav}</div>"""


def description(p):
    works = "・".join(f"{k}Lv{v}" for k, v in sorted((p.get("work") or {}).items(), key=lambda kv: -kv[1]))
    ps = (p.get("partner_skill") or {}).get("name")
    s = f"パルワールドの{p['name']}({p.get('en_name') or ''})は{'・'.join(p['types']) + '属性の' if p.get('types') else '属性なしの'}パル。"
    s += f"作業適性は{works}。" if works else "作業適性はありません。"
    if ps:
        s += f"パートナースキルは「{ps}」。"
    return s + "ステータス・ライド可否も掲載。"


def main():
    pals = sorted(load_js_const(ROOT / "game_data" / "dex_data.js"), key=zukan_key)
    spawn = load_js_const(ROOT / "game_data" / "spawn_flags_data.js")
    extra = load_js_const(ROOT / "game_data" / "paldb_extra_data.js")
    sh = shell()
    out = {}
    for i, p in enumerate(pals):
        prev, nxt = (pals[i - 1] if i else None), (pals[i + 1] if i + 1 < len(pals) else None)
        out[f"palworld_pal_{p['id']}.html"] = page(
            sh, title=f"パルワールド {p['name']}の作業適性・スキル・ステータス | {SITE_NAME}",
            desc=description(p), path=f"palworld_pal_{p['id']}.html", og_image=icon_url(p),
            body=pal_body(p, prev, nxt, bool(spawn.get(p["id"])),
                          extra["299"]["obtain"]["notes"] if p["id"] == "299" else ""))

    items = "\n".join(
        f'    <li><a href="palworld_pal_{esc(p["id"])}.html"><img src="{esc(p["icon"])}" alt="" width="36" height="36" loading="lazy">'
        f'<span>{esc(p["name"])}<small>{no_label(p)}</small></span></a></li>' for p in pals)
    n = len(pals)
    out[LIST_NAME] = page(
        sh, title=f"パルワールド パル一覧 全{n}体 | {SITE_NAME}",
        desc=f"パルワールドの全{n}体のパルを図鑑No.順に一覧表示。パルごとの作業適性・パートナースキル・ステータスのページへ移動できます。",
        path=LIST_NAME, og_image=f"{SITE_URL}/game_data/art/hero_sphere_2.webp",
        body=f"""  <p class="crumbs"><a href="palworld_home.html">ホーム</a> › <a href="palworld_dex.html">パル図鑑</a> › 全パル一覧</p>
  <div class="section"><h2>パル一覧(全{n}体)</h2>
  <h1 class="dname" style="font-size:22px;margin-bottom:12px;">パル一覧 全{n}体</h1>
  <ul class="pal-list">
{items}
  </ul></div>
  <div class="pal-links"><a href="palworld_dex.html">パル図鑑(検索・絞り込み)</a></div>""")

    # 自己チェック: タイトルの重複は検索側で「重複」扱いになるので、ここで止める
    titles = re.findall(r"<title>(.*?)</title>", "\n".join(out.values()))
    assert len(set(titles)) == len(out), "title が重複している"

    for old in ROOT.glob("palworld_pal_*.html"):
        if old.name not in out:
            old.unlink()
    for name, text in out.items():
        (ROOT / name).write_text(text, encoding="utf-8")
    print(f"{len(out)}ページ({n}体 + 一覧)を書き出しました")


if __name__ == "__main__":
    main()
