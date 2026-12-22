# -*- coding: utf-8 -*-
"""按模板生成「重点隐患」PPT。

用法：
    pptgen.exe <作业文件.json>

作业文件由 Electron 主进程写出来，结构见 shared/ppt.ts。生成完把结果
（成功/失败、各页填了多少行）以 JSON 形式打到 stdout，主进程读它。

设计要点：
  - **只依赖 python-pptx**。图表是 PowerPoint 原生图表，用 replace_data
    直接换数据，样式配色全自动保留——不需要 matplotlib 画图再贴图片，
    也就没有中文字体那堆麻烦。
  - 表格按数据条数**自动增减行**，增减靠复制现有行的 XML，
    这样表头样式、斑马纹、边框都跟着走。
  - 始终以模板为准：模板里是什么样，生成出来就是什么样。
"""

import json
import math
import re
import shutil
import sys
import traceback
from copy import deepcopy
from pathlib import Path

from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.oxml.ns import qn
from pptx.util import Emu, Pt


_CJK = re.compile(r'[　-〿一-鿿＀-￯]')


def flatten_text(text):
    """压平单元格里的换行和连续空白。

    台账里有些单元格中间带硬换行（Excel 里 Alt+Enter 敲出来的），
    直接填进 PPT 会造成莫名其妙的断行、还会把整行撑高。
    中文之间的换行直接去掉，英文/数字之间的留一个空格——
    中文本来不靠空格分词，硬塞一个空格反而难看。
    """
    s = str(text if text is not None else '')
    s = s.replace('\r\n', '\n').replace('\r', '\n')
    # Excel 的 Alt+Enter 换行在不同路径下会以垂直制表符 \x0b 的形式出现
    # （从单元格里复制出来、或某些导出工具生成的就是它）。python-pptx 碰到
    # \x0b 会把它转义成字面量 "_x000B_" 写进 PPT，所以一并当换行处理。
    s = s.replace('\x0b', '\n').replace('\x0c', '\n')

    def repl(m):
        i, j = m.start(), m.end()
        before = s[i - 1] if i > 0 else ''
        after = s[j] if j < len(s) else ''
        if before and after and _CJK.match(before) and _CJK.match(after):
            return ''
        return ' '

    s = re.sub(r'[ \t　]*\n[ \t　]*', repl, s)
    s = re.sub(r'[ \t　]{2,}', ' ', s)
    return s.strip()


class OutputLocked(Exception):
    """目标 pptx 写不进去——通常是用户正开着 PowerPoint 看着上一版。

    单独建一个类，是为了让主进程能识别出来给出"先关掉 PowerPoint"的提示，
    而不是把 `PermissionError: [Errno 13] Permission denied` 原样丢给用户看。
    """

    def __init__(self, path):
        super().__init__(str(path))
        self.path = str(path)


def log(msg):
    """诊断信息打到 stderr，不污染 stdout 上的结果 JSON。"""
    print(msg, file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------
# 表格
# ---------------------------------------------------------------------------

def _clone_row(table, src_tr):
    """复制一行（深拷贝 <a:tr>），返回新的行对象。

    python-pptx 没有「添加行」的 API，只能操作底层 XML。
    复制现有行而不是新建，是为了把这一行自带的样式（字体、填充、边框）一起带过去。
    """
    new_tr = deepcopy(src_tr)
    table._tbl.append(new_tr)
    return new_tr


def _remove_row(table, tr):
    table._tbl.remove(tr)


def fit_rows(table, needed_data_rows):
    """把表格调成「表头 + needed_data_rows 行」。

    模板里通常只有一两行占位数据；数据多了要加行，少了要删行。
    加行时复制最后一行——它带着数据行的样式（比如斑马纹的某一色）。
    """
    trs = table._tbl.findall(
        '{http://schemas.openxmlformats.org/drawingml/2006/main}tr'
    )
    cur_data_rows = len(trs) - 1  # 第一行是表头

    if needed_data_rows > cur_data_rows:
        template_tr = trs[-1] if cur_data_rows > 0 else trs[0]
        for _ in range(needed_data_rows - cur_data_rows):
            _clone_row(table, template_tr)

    elif needed_data_rows < cur_data_rows:
        trs = table._tbl.findall(
            '{http://schemas.openxmlformats.org/drawingml/2006/main}tr'
        )
        # 从后往前删，下标才不会错位
        for tr in trs[1 + needed_data_rows:][::-1]:
            _remove_row(table, tr)


def _read_font_size(cell):
    """读单元格里第一个设了字号的 run，返回磅值；没有就 None。"""
    for para in cell.text_frame.paragraphs:
        for run in para.runs:
            if run.font.size is not None:
                return run.font.size.pt
    return None


def _estimate_lines(text, col_width_emu, size_pt):
    """估算一段文字在给定列宽、给定字号下要占几行。

    按「一个汉字占一个字宽」估——中文正文基本如此。英文会偏保守，
    保守一点没关系：宁可字号小一点，也不能放不下。

    估算前先压平换行，和真正填进去的文字保持一致。
    """
    s = flatten_text(text)
    if not s.strip():
        return 1
    # 单元格左右内边距各 0.1 英寸
    usable_pt = Emu(col_width_emu).pt - 14.4
    if usable_pt <= size_pt:
        return 99  # 列窄到放不下一个字，直接判为放不下
    per_line = max(1, int(usable_pt / size_pt))
    lines = 0
    for para in s.split('\n'):
        lines += max(1, math.ceil(len(para) / per_line))
    return lines


def _row_lines(row_data, col_widths, size_pt):
    """一行里所有单元格需要的最大行数"""
    n = 0
    for i, text in enumerate(row_data):
        if i >= len(col_widths):
            break
        n = max(n, _estimate_lines(text, col_widths[i], size_pt))
    return max(1, n)


def _calibration(table, headers, rows, size_pt, box_h_emu):
    """拿模板自己现有的内容当标尺，量出我的估算偏了多少。

    我的行数估算方向是对的（哪行需要 4 行、哪行需要 1 行都对），
    但绝对值偏高——实测模板内容我算 616pt、实际只占 429pt，
    高了约 40%（英文数字比我按「一字一宽」估的窄，单元格内边距也可能更小）。

    与其硬调一个魔法系数，不如**用模板自己当标尺**：
    同一个估算函数跑模板的内容，再和它的实际行高比，得到这台模板的修正系数。
    换模板也能自适应。
    """
    if not rows:
        return 1.0
    est = 0.0
    col_w = [c.width for c in table.columns]
    est += _row_lines(headers, col_w, size_pt) * (size_pt * 1.25 + 4)
    for r in rows:
        est += _row_lines(r, col_w, size_pt) * (size_pt * 1.25 + 4)
    if est <= 0:
        return 1.0

    actual = sum(r.height for r in table.rows) or box_h_emu
    k = Emu(actual).pt / est
    # 夹在合理区间，避免模板本身是空的/异常的导致系数离谱
    return min(1.6, max(0.4, k))


def _fits(table, headers, rows, size_pt, box_h_emu, k=1.0):
    """这个字号下，内容能不能塞进这个高度（按系数修正过的估算）"""
    col_w = [c.width for c in table.columns]
    line_h = size_pt * 1.25 + 4  # 行距 + 单元格上下内边距
    total = _row_lines(headers, col_w, size_pt) * line_h
    for row in rows:
        total += _row_lines(row, col_w, size_pt) * line_h
    return total * k <= Emu(box_h_emu).pt


def choose_font_size(
    table, headers, rows, box_h_emu, template_size, k=1.0, min_size=6, max_size=24
):
    """挑一个「能塞进固定高度」的最大字号。

    用户的规矩：**表格大小固定**（每次一样、尽量占满页面），字号服从表格。

    关键是**以模板原来的字号为基准**再上下试，不是纯靠估算：
    模板里那个字号是被验证过能放下的。先信模板，再从它往上探、放不下就往下退。
    """
    if template_size is None:
        template_size = 10
    # 模板里的字号可能是小数（8.0），range 要整数
    template_size = int(round(template_size))

    def fits(size):
        return _fits(table, headers, rows, size, box_h_emu, k)

    if fits(template_size):
        # 模板的字号放得下，就往上试，找最大的那个。
        # 但最多比模板大 6pt——不然表格稀稀拉拉几行字会大得离谱
        cap = min(max_size, template_size + 6)
        best = template_size
        for size in range(template_size + 1, cap + 1):
            if not fits(size):
                break
            best = size
        return best

    # 模板的字号都放不下（内容变多了），往下退
    for size in range(template_size - 1, min_size - 1, -1):
        if fits(size):
            return size
    return min_size


def apply_row_heights(table, headers, rows, size_pt, box_h_emu):
    """按各行内容需要的高度分配行高，加起来正好等于框高。

    行高必须显式设成加起来等于框高，否则 PowerPoint 会按内容自己撑，
    表格就"长"出去了。
    """
    col_w = [c.width for c in table.columns]
    weights = [_row_lines(headers, col_w, size_pt)]
    for row in rows:
        weights.append(_row_lines(row, col_w, size_pt))

    while len(weights) < len(table.rows):
        weights.append(1)
    weights = weights[: len(table.rows)]

    total = sum(weights) or 1
    heights = [int(box_h_emu * w / total) for w in weights]
    heights[-1] += box_h_emu - sum(heights)  # 尾差补上，保证总和相等
    for i, h in enumerate(heights):
        table.rows[i].height = h


def fill_table(table_shape, headers, rows, header_size=None, body_size=None):
    """把二维数据写进表格。

    流程和用户的规矩一致：
      1. **先定死表格大小** —— 用模板里那块的原始位置和尺寸，不去动它
      2. **再挑字号** —— 从大往小试，选第一个能完整放下的
      3. 按内容分配行高，总和正好等于框高

    这样每页表格大小一样、尽量占满，字号自动适配；
    也不会出现"某一行字特别大把表格顶出画面"。
    """
    table = table_shape.table
    box_w = table_shape.width
    box_h = table_shape.height

    # 先记住模板原来的字号和内容——它们是"被验证过能放下"的基准，
    # 也是校准我那个行数估算的标尺（必须在改动之前取）
    trs = table._tbl.findall(
        '{http://schemas.openxmlformats.org/drawingml/2006/main}tr'
    )
    template_size = _read_font_size(table.cell(1, 0)) if len(trs) > 1 else None
    if template_size is None and len(trs) > 0:
        template_size = _read_font_size(table.cell(0, 0))
    tpl_headers = [c.text.strip() for c in list(table.rows[0].cells)] if trs else []
    tpl_rows = (
        [[c.text.strip() for c in list(r.cells)] for r in list(table.rows)[1:]]
        if trs
        else []
    )
    k = _calibration(table, tpl_headers, tpl_rows, template_size or 10, box_h)
    # 斑马纹的两个颜色也要在加行之前读出来——加完行尾部就乱了
    bands = read_bands(table)

    fit_rows(table, len(rows))

    if body_size is None:
        body_size = choose_font_size(
            table, headers or [], rows, box_h, template_size, k
        )
    if header_size is None:
        header_size = body_size
    # 表头不给太大，压过正文就难看
    header_size = min(header_size, body_size + 2)

    if headers is not None and len(table.rows) > 0:
        for ci, text in enumerate(headers):
            if ci >= len(table.columns):
                break
            _set_cell(table.cell(0, ci), text, header_size)

    for ri, row in enumerate(rows, start=1):
        if ri >= len(table.rows):
            break
        for ci, text in enumerate(row):
            if ci >= len(table.columns):
                break
            _set_cell(table.cell(ri, ci), text, body_size)

    apply_row_heights(table, headers or [], rows, body_size, box_h)
    # 重刷斑马纹：加行时复制的是最后一行，不重刷尾部会连着好几行同色
    apply_bands(table, bands)

    # 尺寸锁回模板的值，保证每页表格一样大
    table_shape.width = box_w
    table_shape.height = box_h
    return body_size


def _fill_of(cell):
    """读单元格的纯色填充；不是纯色就返回 None"""
    try:
        f = cell.fill
        if f.type == 1:  # MSO_FILL.SOLID
            return str(f.fore_color.rgb)
    except Exception:
        pass
    return None


def read_bands(table):
    """从模板的前两行数据行读出斑马纹的两个颜色。

    两行颜色一样就说明这份模板不是斑马纹，返回 None，不去动它。
    """
    rows = list(table.rows)
    if len(rows) < 3:
        return None
    a = _fill_of(rows[1].cells[0])
    b = _fill_of(rows[2].cells[0])
    if a and b and a != b:
        return (a, b)
    return None


def apply_bands(table, bands):
    """按奇偶重新刷一遍斑马纹。

    必须重刷：加行时复制的是最后一行，尾部会出现连着好几行同色，
    蓝白相间就断了（实测生成出来是 …DCE6F1 DCE6F1 DCE6F1）。
    """
    if not bands:
        return
    # fore_color.rgb 要的是 RGBColor 对象，直接塞字符串会报
    # "assigned value must be type RGBColor"
    a, b = RGBColor.from_string(bands[0]), RGBColor.from_string(bands[1])
    for ri, row in enumerate(list(table.rows)):
        if ri == 0:
            continue  # 表头有自己的底色，别动
        color = a if ri % 2 == 1 else b
        for cell in row.cells:
            cell.fill.solid()
            cell.fill.fore_color.rgb = color


_A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'


def _reset_paragraph(para):
    """把段落清成「只剩第一个 run」，第一个 run 的格式原样留着。

    **关键是 <a:br/> 必须一起删掉。** PowerPoint 把单元格里用 Alt+Enter
    敲的换行存成 <a:br/>，它是 <a:r> 的**兄弟节点**，不是 run——
    只删多余的 run 会把它留在原地，生成出来格子末尾就凭空多一个空行
    （模板里某条很长的描述就是这么冒出空行的）。
    <a:pPr>（对齐）和 <a:endParaRPr>（段落收尾格式）要保留。
    """
    p = para._p
    runs = para.runs
    first = runs[0]._r if runs else None
    for child in list(p):
        if child is first or child.tag in (_A + 'pPr', _A + 'endParaRPr'):
            continue
        p.remove(child)


def _set_cell(cell, text, size=None):
    """写单元格文字，保留原有的字体/颜色/对齐，但**字号统一**。

    颜色、加粗、对齐跟着模板走；字号一律用调用方给的
    （不给才沿用原有的），否则模板里某个单元格单独设的大字号会把行撑高。
    """
    tf = cell.text_frame
    # 先压平换行再按行拆——源数据里的硬换行会造成莫名其妙的断行
    lines = flatten_text(text).split('\n')

    # 段落数调整到需要的样子
    while len(tf.paragraphs) > len(lines):
        p = tf.paragraphs[-1]._p
        p.getparent().remove(p)
    while len(tf.paragraphs) < len(lines):
        tf.add_paragraph()

    for para, line in zip(tf.paragraphs, lines):
        _reset_paragraph(para)
        runs = para.runs
        if runs:
            runs[0].text = line
            if size is not None:
                runs[0].font.size = Pt(size)
        else:
            run = para.add_run()
            run.text = line
            if size is not None:
                run.font.size = Pt(size)


# ---------------------------------------------------------------------------
# 图表
# ---------------------------------------------------------------------------

def find_chart(slide):
    for shp in slide.shapes:
        if shp.has_chart:
            return shp.chart
    return None


def strip_external_data(chart):
    """把图表对「外部 Excel」的链接断掉。

    用户的模板图表是**链接到外部工作簿**的（形如
    file:///E:\\桌面\\...\\所有隐患9.11.xlsx）。这种链接有两个麻烦：
      - python-pptx 解不开外部关系，replace_data 会直接报错
      - 文件拷到别的电脑、或者那个 Excel 被移走，PowerPoint 会弹「找不到链接文件」

    断掉之后 python-pptx 会给图表新建一个**内嵌**工作簿，
    图表从此自带数据、和外部文件再无关系。
    """
    chart_space = chart._chartSpace
    external = chart_space.find(qn('c:externalData'))
    if external is None:
        return False
    r_id = external.get(qn('r:id'))
    chart_space.remove(external)
    if r_id:
        # 关系本身也要摘掉，否则 pptx 里留着一个悬空的外部链接
        try:
            chart.part.drop_rel(r_id)
        except KeyError:
            pass
    return True


def replace_chart(chart, categories, values=None, series_name='数量', series=None):
    """替换原生图表的数据。

    replace_data 只换数据、不动样式——图表类型、配色、坐标轴、数据标签
    全都保持模板里的样子。这正是用原生图表的好处。

    series 是多系列写法：[{'name': '待整改问题数量', 'values': [...]}, ...]。
    不传就按老的单系列写法（values + series_name）。
    """
    strip_external_data(chart)
    data = CategoryChartData()
    data.categories = categories
    specs = series if series else [{'name': series_name, 'values': values}]
    for spec in specs:
        data.add_series(spec.get('name') or series_name, spec.get('values') or [])
    chart.replace_data(data)


# 只认「纯数字」或「数字+百分号」的 run。模板第 1 页那段文字里，
# 要替换的 7 个数字各自是一个独立的 run（而且带红字），其余 run 是文案。
_NUMERIC_RUN = re.compile(r'^\s*\d+(?:\.\d+)?%?\s*$')


def replace_numbers(slide, shape_name, numbers):
    """把文本框里的数字 run 按顺序替换掉。

    整段重写（_set_text_keep_format）会把红字格式冲掉，所以这里只改
    数字 run 的文字本身，其余 run 原样留着。

    数字位置的数量对不上就报错停下——模板文字被改过的情况下，
    少改几个还当成功是最糟的。
    """
    if not shape_name:
        raise ValueError('要改数字的文本框没给名字')
    shp = find_textbox(slide, shape_name)
    if shp is None:
        raise ValueError(f'模板里没找到文本框「{shape_name}」')
    runs = [
        r
        for p in shp.text_frame.paragraphs
        for r in p.runs
        if _NUMERIC_RUN.match(r.text)
    ]
    if len(runs) != len(numbers):
        raise ValueError(
            f'文本框「{shape_name}」里找到 {len(runs)} 个数字位置，'
            f'数据给了 {len(numbers)} 个值——模板里的文字被改过？'
        )
    for r, v in zip(runs, numbers):
        r.text = str(v)
    return len(runs)


# ---------------------------------------------------------------------------
# 找形状
# ---------------------------------------------------------------------------

def find_table(slide, name=None):
    """按名字找表格；没给名字就找第一个。"""
    for shp in slide.shapes:
        if not shp.has_table:
            continue
        if name is None or shp.name == name:
            return shp.table
    return None


def find_table_shape(slide, name=None):
    """找表格的**形状**（不是 table 对象）。

    要形状才能读到它在页面上的位置和大小——那是"表格固定大小"的依据。
    """
    for shp in slide.shapes:
        if not shp.has_table:
            continue
        if name is None or shp.name == name:
            return shp
    return None


def find_textbox(slide, name=None):
    for shp in slide.shapes:
        if not shp.has_text_frame:
            continue
        if name is None or shp.name == name:
            return shp
    return None


def set_text(slide, name, text):
    """改文本框的文字，同样保留原有格式。

    **必须给形状名**。按"第一个文本框"去改会打偏——这一页的第一个
    带文字的框是装饰用的圆角矩形，第一版就是这么把标题写到装饰条上的。
    """
    if not name:
        return False
    shp = find_textbox(slide, name)
    if shp is None:
        return False
    _set_text_keep_format(shp.text_frame, text)
    return True


def _set_text_keep_format(tf, text):
    lines = str(text).split('\n')
    while len(tf.paragraphs) > len(lines):
        p = tf.paragraphs[-1]._p
        p.getparent().remove(p)
    while len(tf.paragraphs) < len(lines):
        tf.add_paragraph()
    for para, line in zip(tf.paragraphs, lines):
        # 同样要把 <a:br/> 清掉，否则标题末尾会多一个空行
        _reset_paragraph(para)
        runs = para.runs
        if runs:
            runs[0].text = line
        else:
            para.add_run().text = line


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------

def run(job):
    from pptx import Presentation

    template = Path(job['templatePath'])
    output = Path(job['outputPath'])
    if not template.exists():
        raise FileNotFoundError(f'找不到模板文件：{template}')

    output.parent.mkdir(parents=True, exist_ok=True)
    # 先复制一份再改，绝不碰用户的模板原件
    try:
        shutil.copyfile(template, output)
    except PermissionError:
        raise OutputLocked(output)

    prs = Presentation(str(output))
    slides = list(prs.slides)
    report = []

    for page in job.get('pages', []):
        idx = page['slideIndex']
        if idx >= len(slides):
            report.append({'slide': idx + 1, 'ok': False, 'reason': '模板里没有这一页'})
            continue
        slide = slides[idx]
        entry = {'slide': idx + 1, 'ok': True}

        if page.get('title') and page.get('titleShape'):
            ok = set_text(slide, page['titleShape'], page['title'])
            entry['title'] = page['title']
            if not ok:
                entry['title'] = f"模板里没找到标题形状「{page['titleShape']}」，标题没改"

        num_spec = page.get('numbers')
        if num_spec:
            entry['numbers'] = replace_numbers(
                slide,
                num_spec.get('shapeName') or '',
                [str(v) for v in (num_spec.get('values') or [])],
            )

        tbl_spec = page.get('table')
        if tbl_spec:
            shape = find_table_shape(slide, tbl_spec.get('shapeName'))
            if shape is None:
                entry['table'] = '模板里没找到表格'
            else:
                rows = tbl_spec.get('rows') or []
                size = fill_table(
                    shape,
                    tbl_spec.get('headers'),
                    rows,
                    header_size=tbl_spec.get('headerFontSize'),
                    body_size=tbl_spec.get('bodyFontSize'),
                )
                entry['tableRows'] = len(rows)
                entry['fontSize'] = size

        chart_spec = page.get('chart')
        if chart_spec:
            chart = find_chart(slide)
            if chart is None:
                entry['chart'] = '模板里没找到图表'
            else:
                cats = chart_spec.get('categories') or []
                if chart_spec.get('series'):
                    replace_chart(chart, cats, series=chart_spec['series'])
                else:
                    vals = chart_spec.get('values') or []
                    replace_chart(chart, cats, vals, chart_spec.get('seriesName', '数量'))
                entry['chartPoints'] = len(cats)

        report.append(entry)

    try:
        prs.save(str(output))
    except PermissionError:
        raise OutputLocked(output)
    return {'ok': True, 'output': str(output), 'pages': report}


def inspect(template_path):
    """读模板：每页有哪些形状、表格多少行列、图表什么样。

    界面用它来显示"模板里的标题是什么、能不能改"，
    也是选模板之后确认版式的依据。
    """
    from pptx import Presentation

    prs = Presentation(template_path)
    slides = []
    for i, slide in enumerate(prs.slides):
        shapes = []
        for shp in slide.shapes:
            item = {
                'name': shp.name,
                'kind': str(shp.shape_type),
                'hasTable': shp.has_table,
                'hasChart': shp.has_chart,
            }
            if shp.has_text_frame and shp.text_frame.text.strip():
                item['text'] = shp.text_frame.text.strip()
            if shp.has_table:
                item['tableRows'] = len(shp.table.rows)
                item['tableCols'] = len(shp.table.columns)
                item['tableHeader'] = [
                    c.text.strip() for c in list(shp.table.rows[0].cells)
                ]
            if shp.has_chart:
                ch = shp.chart
                try:
                    item['chartType'] = str(ch.chart_type)
                    item['chartSeries'] = [s.name for s in ch.series]
                except Exception:
                    pass
            shapes.append(item)
        slides.append({'index': i, 'shapes': shapes})
    return {'ok': True, 'slides': slides}


def main():
    # Windows 上 Python 默认按控制台代码页（简体中文是 GBK）写 stdout。
    # 主进程那边按 UTF-8 读，会直接解析失败、中文也全乱。
    # 必须在一开始就强制成 UTF-8 —— 这个坑不报错，只是结果悄悄不对。
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding='utf-8')
        except Exception:
            pass

    # 读模板模式：打印模板结构，不改任何东西
    if len(sys.argv) >= 3 and sys.argv[1] == '--inspect':
        try:
            print(json.dumps(inspect(sys.argv[2]), ensure_ascii=False))
            return 0
        except Exception as e:
            log(traceback.format_exc())
            print(json.dumps({'ok': False, 'error': f'{type(e).__name__}: {e}'}, ensure_ascii=False))
            return 1

    if len(sys.argv) < 2:
        print(json.dumps({'ok': False, 'error': '缺少作业文件参数'}, ensure_ascii=False))
        return 1
    try:
        job = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    except Exception as e:
        print(json.dumps({'ok': False, 'error': f'作业文件读不了：{e}'}, ensure_ascii=False))
        return 1

    try:
        result = run(job)
    except OutputLocked as e:
        log(traceback.format_exc())
        result = {
            'ok': False,
            'errorCode': 'output-locked',
            'error': (
                '写不进这个文件：\n'
                f'{e.path}\n\n'
                '它可能正被 PowerPoint 打开着（或者这个位置没有写入权限）。\n'
                '先把 PowerPoint 里那份关掉再试，或者换个文件名。'
            ),
        }
    except Exception as e:
        # 详细堆栈打到 stderr，给结果 JSON 里放一句人话
        log(traceback.format_exc())
        result = {'ok': False, 'error': f'{type(e).__name__}: {e}'}

    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get('ok') else 1


if __name__ == '__main__':
    sys.exit(main())
