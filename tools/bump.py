#!/usr/bin/env python3
"""版の名前（v）を、新しくする。上げる（push する）前に、かならず1回動かす。
使い方：  python3 tools/bump.py 20261222a
index.html・kanri.html・yakuin.html の「?v=…」と、version.json の v を、同じ名前にそろえる。
3つがそろっていないと、スマホが「新しい版が出た」と気づけない（version.json）か、古い部品を読む（?v=）。"""
import re, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
if len(sys.argv) != 2 or not re.fullmatch(r"20\d{6}[a-z]", sys.argv[1]):
    sys.exit("版の名前を、日付＋英字1つで入れてください。例：20261222a")
v = sys.argv[1]
for name in ("index.html", "kanri.html", "yakuin.html"):
    p = root / name; s = p.read_text(encoding="utf-8")
    s2, n = re.subn(r"\?v=20\d{6}[a-z]", "?v=" + v, s)
    if n < 3: sys.exit(name + " の中に「?v=…」が3つ見つかりません（" + str(n) + "）。")
    p.write_text(s2, encoding="utf-8")
(root / "version.json").write_text('{"v":"' + v + '"}\n', encoding="utf-8")
print("版を " + v + " にそろえました。")
