# -*- coding: utf-8 -*-
"""验收生成的 pptx：查格子里的残留换行、表格大小、字号。

Node 侧读不了 zip，所以这部分用 Python 收尾。

用法：python tools/check-pptx.py <生成的.pptx>
"""
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'python' / 'pptgen'))
sys.stdout.reconfigure(encoding='utf-8')

from pptx import Presentation  # noqa: E402

CTRL = {'\x0b': 'VT', '\x0c': 'FF', '\x1e': 'RS', '\n': 'LF', '\r': 'CR', '\t': 'TAB'}

pass_n = 0
fail_n = 0


def ok(label, cond, detail=''):
    global pass_n, fail_n
    if cond:
        pass_n += 1
        print(f'  ✓ {label}{"  " + detail if detail else ""}')
    else:
        fail_n += 1
        print(f'  ✗ {label}{"  " + detail if detail else ""}')


path = sys.argv[1]
z = zipfile.ZipFile(path)
slides = sorted(n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n))

print('【1】各页不能有残留的硬换行节点 <a:br/>')
for n in slides:
    xml = z.read(n).decode('utf-8')
    ok(f'{n} 里没有 <a:br>', xml.count('<a:br') == 0, f'{xml.count("<a:br")} 个')

prs = Presentation(path)
print()
print('【2】格子文字里不能有控制字符（会影响排版）')
bad = []
for si, slide in enumerate(prs.slides, start=1):
    for shp in slide.shapes:
        if not shp.has_table:
            continue
        for ri, row in enumerate(shp.table.rows):
            for ci, cell in enumerate(row.cells):
                for ch, name in CTRL.items():
                    if ch in cell.text:
                        bad.append(f'第{si}页 第{ri+1}行 第{ci+1}列 {name}')
                if cell.text != cell.text.strip():
                    bad.append(f'第{si}页 第{ri+1}行 第{ci+1}列 首尾有空白')
ok('都没有', not bad, '；'.join(bad[:5]))

print()
print('【3】表格大小与位置（每次生成应当一致）')
for si, slide in enumerate(prs.slides, start=1):
    for shp in slide.shapes:
        if not shp.has_table:
            continue
        t = shp.table
        print(f'  第{si}页 {shp.name}: {len(t.rows)}行×{len(t.columns)}列  '
              f'尺寸 {shp.width/914400:.2f}×{shp.height/914400:.2f} in  '
              f'底边 {(shp.top + shp.height)/914400:.2f} in')

print()
print('【4】字号（同一列应当统一）')
for si, slide in enumerate(prs.slides, start=1):
    for shp in slide.shapes:
        if not shp.has_table:
            continue
        sizes = {}
        for ri, row in enumerate(shp.table.rows):
            for cell in row.cells:
                for para in cell.text_frame.paragraphs:
                    for run in para.runs:
                        if run.font.size:
                            sizes.setdefault(round(run.font.size.pt, 1), 0)
                            sizes[round(run.font.size.pt, 1)] += 1
        print(f'  第{si}页: {dict(sorted(sizes.items()))}')

print()
print(f'结果：通过 {pass_n}，失败 {fail_n}')
sys.exit(0 if fail_n == 0 else 1)
