"""生成 Account Atlas 的 PWA 图标（与 App 内 mdi-atlas 六边形母题一致）。

只在需要改图标时手动跑一次：
    <bundled python> scripts/gen-icons.py
产物落在 public/icons/，构建时由 Vite 原样拷进 dist。
"""

import math
import os

from PIL import Image, ImageDraw

BG = (23, 104, 214, 255)  # --aa-primary #1768D6
FG = (255, 255, 255, 255)

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "icons")

SS = 4  # 超采样倍数，缩回目标尺寸时得到平滑边缘


def hex_points(cx: float, cy: float, r: float):
    return [
        (cx + r * math.cos(math.radians(-90 + 60 * i)), cy + r * math.sin(math.radians(-90 + 60 * i)))
        for i in range(6)
    ]


def render(size: int, radius: int, hex_r: float, stroke: float, dot_r: float, rounded: bool = True) -> Image.Image:
    s = size * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if rounded:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=radius * SS, fill=BG)
    else:
        # maskable：整块铺满，圆角交给系统遮罩
        d.rectangle([0, 0, s, s], fill=BG)

    # 用"实心外六边形 + 内六边形挖空"画环：多边形描边的闭合接缝会留下缺口伪影
    outer = hex_points(s / 2, s / 2, hex_r * SS)
    d.polygon(outer, fill=FG)
    # 六边形内切半径 = r * cos(30°)，按内切方向换算成需要的环宽
    inner_r = hex_r * SS - (stroke * SS) / math.cos(math.radians(30))
    if inner_r > 0:
        d.polygon(hex_points(s / 2, s / 2, inner_r), fill=BG)

    cx = cy = s / 2
    d.ellipse([cx - dot_r * SS, cy - dot_r * SS, cx + dot_r * SS, cy + dot_r * SS], fill=FG)

    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    os.makedirs(OUT, exist_ok=True)

    specs = [
        ("icon-192.png", dict(size=192, radius=42, hex_r=58, stroke=13, dot_r=13)),
        ("icon-512.png", dict(size=512, radius=112, hex_r=155, stroke=34, dot_r=34)),
        ("apple-touch-icon-180.png", dict(size=180, radius=40, hex_r=54, stroke=12, dot_r=12)),
        # 安全区：内容控制在中心 80% 内，避免被圆形/方形遮罩切掉
        ("icon-512-maskable.png", dict(size=512, radius=0, hex_r=124, stroke=27, dot_r=27, rounded=False)),
    ]

    for name, kw in specs:
        img = render(**kw)
        path = os.path.join(OUT, name)
        img.save(path, "PNG", optimize=True)
        print(f"{name:28} {img.size[0]}x{img.size[1]}  {os.path.getsize(path):,} B")


if __name__ == "__main__":
    main()
