# -*- coding: utf-8 -*-
"""生成应用图标：标题栏上那个红色平行四边形。

和界面上的标记完全同形——`background: 红; transform: skewX(-7deg)`。
斜切方向必须对齐：CSS 里 y 向下增大、水平偏移是 -y·tan(θ)，
所以是**上边偏右、下边偏左**；这里要是画反了，图标和标题栏上那个标会对着斜。

跑法（在项目根目录）：
    python tools/make-icon.py
产物：build/icon.ico（安装包和 exe 用）+ build/icon-preview-*.png（各尺寸预览，用来检查小图）+
      resources/tray.png、resources/tray-dark.png（托盘用）
"""
import math
import os

from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "build", "icon.ico")

RED = (230, 0, 18, 255)  # --p5-red
INK = (11, 11, 11, 255)  # --p5-ink
LIGHT = (245, 245, 247, 255)  # 纸白，给深色任务栏那版用

SKEW_DEG = 7.0  # 和 --p5-skew 一致
SIZE = 1024


def parallelogram(cx, cy, w, h, skew_deg=SKEW_DEG):
    """按 CSS skewX(-θ) 的几何算四个角：x 随 y 线性偏移，y 越大越向左。"""
    k = math.tan(math.radians(skew_deg))
    top, bot = cy - h / 2, cy + h / 2
    x1, x2 = cx - w / 2, cx + w / 2
    return [
        (x1 + (cy - top) * k, top),  # 左上（偏右）
        (x2 + (cy - top) * k, top),  # 右上
        (x2 + (cy - bot) * k, bot),  # 右下（偏左）
        (x1 + (cy - bot) * k, bot),  # 左下
    ]


def draw_mark(d, cx, cy, w, h, fill, shadow=None, shadow_off=0.0):
    """画平行四边形；给了 shadow 就先在右下方垫一层，做出硬投影。"""
    if shadow is not None and shadow_off:
        d.polygon(parallelogram(cx + shadow_off, cy + shadow_off, w, h), fill=shadow)
    d.polygon(parallelogram(cx, cy, w, h), fill=fill)


def build_ico():
    """应用图标。

    不铺底色：任务栏和资源管理器那么小的地方，一块带底的方块会比旁边的系统图标重一大块。
    让形状自己占满画布，边上留一点余量。
    """
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 竖长一点：同样的斜切角度下越高偏移越大，形状才看得出是平行四边形而不是歪方块
    draw_mark(
        d,
        SIZE / 2,
        SIZE / 2,
        w=SIZE * 0.60,
        h=SIZE * 0.86,
        fill=RED,
        shadow=INK,
        shadow_off=SIZE * 0.045,
    )

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    img.save(
        OUT,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"已生成 {OUT}")
    for s in (16, 24, 32, 48, 256):
        img.resize((s, s), Image.LANCZOS).save(
            os.path.join(os.path.dirname(OUT), f"icon-preview-{s}.png")
        )
    print("同时输出各尺寸预览图，方便检查小尺寸下是否还认得出")


def build_tray():
    """托盘图标：透明底，只画那个平行四边形。

    两版：浅色任务栏用红的，深色任务栏用接近纸白的——
    纯红在深色任务栏上够亮，在浅色任务栏上会糊，所以按任务栏主题分两版。
    """
    resources = os.path.join(os.path.dirname(OUT), "..", "resources")
    os.makedirs(resources, exist_ok=True)
    for name, fill, shadow in (
        ("tray.png", RED, INK),
        ("tray-dark.png", LIGHT, None),
    ):
        size = 32
        im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        dr = ImageDraw.Draw(im)
        draw_mark(
            dr,
            size / 2,
            size / 2,
            w=size * 0.52,
            h=size * 0.92,
            fill=fill,
            shadow=shadow,
            shadow_off=size * 0.06,
        )
        im.save(os.path.join(resources, name), format="PNG")
        print(f"已生成 {name}")


def build():
    build_ico()
    build_tray()


if __name__ == "__main__":
    build()
