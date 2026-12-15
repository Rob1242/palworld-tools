"""共有した時の画像(game_data/art/share_card.png、1200x630)と X のヘッダー(1500x500)を作る。

使い方: python3 scripts/build_share_images.py [ヘッダーの保存先.png]
ドット絵は shared/sprites、書体は shared/fonts。絵を変えたら inject_seo_meta.OG_IMAGE の
ファイル名も変える(X や Discord は同じ URL の画像を覚え続けるため)。
"""
import base64
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CARD = ROOT / "game_data/art/share_card.png"
ROW = ["home", "breeding", "base", "map", "dex", "palbox"]


def uri(path, mime):
    return f"data:{mime};base64," + base64.b64encode((ROOT / path).read_bytes()).decode()


def html(w, h, bench_y, row_left, row_right, text_css, title_px, sub_px, note_px, note_css=""):
    imgs = "".join(f'<img src="{uri(f"shared/sprites/{n}.png", "image/png")}">' for n in ROW)
    return f"""<!DOCTYPE html><meta charset="utf-8"><style>
@font-face{{font-family:S;src:url({uri('shared/fonts/silkscreen-bold.woff2', 'font/woff2')})}}
@font-face{{font-family:D;src:url({uri('shared/fonts/dotgothic16-subset.woff2', 'font/woff2')})}}
*{{margin:0;box-sizing:border-box}} body{{width:{w}px;height:{h}px;overflow:hidden;position:relative}}
canvas,img{{image-rendering:pixelated}} canvas{{position:absolute;inset:0;width:{w}px;height:{h}px}}
.t{{position:absolute;{text_css}}}
h1{{font:{title_px}px/1 S;color:#ffd988;letter-spacing:-.02em;text-shadow:6px 6px 0 #000}}
p{{font:{sub_px}px/1.2 D;color:#eaf6ff;margin-top:{sub_px // 3}px;text-shadow:4px 4px 0 #000;white-space:nowrap}}
small{{display:inline-block;font:{note_px}px/1 D;color:#0b1730;background:#a8e1fe;border:4px solid #000;padding:6px 12px;margin-top:{sub_px // 3}px}}
.r{{position:absolute;left:{row_left}px;right:{row_right}px;bottom:{h - bench_y - 8}px;display:flex;justify-content:space-between;align-items:flex-end}}
</style><canvas id="c" width="{w // 4}" height="{h // 4}"></canvas>
<div class="t"><h1>PALWORKBENCH</h1><p>パルワールド攻略ツール・計算機</p><small style="{note_css}">非公式ファンサイト</small></div>
<div class="r">{imgs}</div>
<script>
const g=c.getContext('2d'),W=c.width,H=c.height,B={bench_y // 4};
const R=(x,y,w,h,f)=>{{g.fillStyle=f;g.fillRect(x,y,w,h)}};
['#0b1730','#0e1c3b','#132749','#1a3360','#24417f'].forEach((f,i)=>R(0,Math.round(B*i/5),W,H,f));
let s=7;const rnd=()=>(s=s*16807%2147483647)/2147483647;
for(let i=0;i<70;i++)R(rnd()*W|0,rnd()*B*.7|0,1,1,i%4?'#6fa9d6':'#d7f5ff');
for(let x=0;x<W;x+=2){{
  R(x,B-26-Math.round(9*Math.sin(x/31)+5*Math.sin(x/13)),2,99,'#1a3360');
  R(x,B-12-Math.round(6*Math.sin(x/23+2)+3*Math.sin(x/9)),2,99,'#132749');
}}
R(0,B,W,1,'#000');R(0,B+1,W,4,'#ffd988');R(0,B+5,W,4,'#f89d51');R(0,B+9,W,1,'#000');
R(0,B+10,W,H,'#b8622a');R(0,B+10,W,2,'#8a4f1f');
for(let x=18;x<W;x+=46){{R(x,B+10,1,H,'#8a4f1f');R(x+4,B+15,2,2,'#8a4f1f')}}
document.querySelectorAll('img').forEach(i=>i.decode().then(()=>i.style.width=i.naturalWidth*4+'px'));
</script>"""


def main():
    jobs = [(CARD, 1200, 630, 540, 56, 56, "left:56px;top:52px", 104, 64, 32)]
    if len(sys.argv) > 1:
        # 左下は丸いアイコンが重なるので空ける
        jobs.append((Path(sys.argv[1]), 1500, 500, 432, 440, 40, "left:440px;top:60px", 96, 48, 24, "position:absolute;right:0;bottom:8px;margin:0"))
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        for out, w, h, *rest in jobs:
            g = b.new_page(viewport={"width": w, "height": h})
            g.set_content(html(w, h, *rest))
            g.evaluate("document.fonts.ready")
            g.wait_for_timeout(300)
            right = g.evaluate("Math.max(...[...document.querySelectorAll('h1,p')].map(e=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect().right}))")
            assert right <= w - 20, f"文字がはみ出している: {out.name} {right}"
            g.screenshot(path=str(out))
            print(out, out.stat().st_size // 1024, "KB")
        b.close()


if __name__ == "__main__":
    main()
