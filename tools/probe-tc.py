# -*- coding: utf-8 -*-
"""把某个 pptx 里表格单元格的完整 XML 打出来（含 <a:br/>）。

用来对比「模板里的单元格结构」和「生成后的单元格结构」——
生成后多出来的节点一眼就能看出来。
"""
import sys
from lxml import etree
from pptx import Presentation

sys.stdout.reconfigure(encoding='utf-8')

A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'


def dump_tc(tc, indent=''):
    xml = etree.tostring(tc, pretty_print=True).decode()
    for line in xml.splitlines():
        print(indent + line)


path = sys.argv[1]
needle = sys.argv[2] if len(sys.argv) > 2 else None
only_page = int(sys.argv[3]) if len(sys.argv) > 3 else 1
row_filter = int(sys.argv[4]) if len(sys.argv) > 4 else None

prs = Presentation(path)
for si, slide in enumerate(prs.slides, start=1):
    if si != only_page:
        continue
    for shp in slide.shapes:
        if not shp.has_table:
            continue
        tbl = shp.table
        print(f'### 第{si}页 表格 {shp.name}  '
              f'{len(tbl.rows)}行×{len(tbl.columns)}列  '
              f'位置({shp.left},{shp.top}) 尺寸({shp.width}×{shp.height})')
        for ri, row in enumerate(tbl.rows):
            if row_filter is not None and ri + 1 != row_filter:
                continue
            for ci, cell in enumerate(row.cells):
                text = cell.text
                if needle and needle not in text:
                    continue
                print(f'\n-- 第{ri+1}行 第{ci+1}列  text={text!r}')
                dump_tc(cell._tc, '   ')
