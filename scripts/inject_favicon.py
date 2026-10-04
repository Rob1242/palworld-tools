import glob
import re

# Googleの検索結果のアイコンは48pxの倍数しか使われないので、192と48を先頭に置く。
# favicon.svg は存在しないので指定しない。
# 既に付いているアイコンのタグは消してから付け直す(何度流しても同じ結果になる)。
OLD_TAGS = re.compile(r'[ \t]*<link rel="(?:icon|apple-touch-icon)"[^>]*>\n?')

TAG = (
    '<link rel="icon" type="image/png" sizes="192x192" href="favicon-192.png">\n'
    '<link rel="icon" type="image/png" sizes="48x48" href="favicon-48.png">\n'
    '<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">\n'
    '<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">\n'
    '<link rel="apple-touch-icon" sizes="180x180" href="favicon-180.png">\n'
)


def main():
    pages = sorted(glob.glob("palworld_*.html")) + ["index.html"]
    updated = 0
    for p in pages:
        content = open(p, encoding="utf-8").read()
        content = OLD_TAGS.sub("", content)
        idx = content.find("<title")
        if idx == -1:
            print("NO <title> in", p)
            continue
        new_content = content[:idx] + TAG + content[idx:]
        if new_content != open(p, encoding="utf-8").read():
            open(p, "w", encoding="utf-8").write(new_content)
            updated += 1
    print(f"{updated}件のページのfaviconタグを更新しました")


if __name__ == "__main__":
    main()
