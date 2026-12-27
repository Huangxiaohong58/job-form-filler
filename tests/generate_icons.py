"""使用纯 Python 标准库生成扩展图标的 PNG（4x4 超采样）。

不依赖 Pillow；仅用于开发阶段生成 icons/icon{16,48,128}.png。
"""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "job-form-filler", "icons")


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def hex_rgb(value):
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def blend(dst, src, alpha):
    """src 为 (r,g,b)，alpha 为 0..1；dst 为 (r,g,b,a)。"""
    if alpha <= 0:
        return dst
    sr, sg, sb = src
    dr, dg, db, da = dst
    out_a = alpha + da * (1 - alpha)
    if out_a <= 0:
        return (0.0, 0.0, 0.0, 0.0)
    out_r = (sr * alpha + dr * da * (1 - alpha)) / out_a
    out_g = (sg * alpha + dg * da * (1 - alpha)) / out_a
    out_b = (sb * alpha + db * da * (1 - alpha)) / out_a
    return (out_r, out_g, out_b, out_a)


def in_round_rect(x, y, x0, y0, x1, y1, r):
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def in_circle(x, y, cx, cy, r):
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def dist_to_segment(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    length2 = vx * vx + vy * vy
    t = 0.0 if length2 == 0 else clamp((wx * vx + wy * vy) / length2)
    qx, qy = ax + t * vx, ay + t * vy
    return math.hypot(px - qx, py - qy)


def sample(x, y):
    """返回 (r, g, b, a) 0..1，坐标使用 128 设计稿。"""
    px = (0.0, 0.0, 0.0, 0.0)
    # 圆角方形渐变底
    if in_round_rect(x, y, 5, 5, 123, 123, 28):
        t = clamp(((x - 18) + (y - 10)) / ((112 - 18) + (120 - 10)))
        c0 = hex_rgb("#2f6df0")
        c1 = hex_rgb("#4f46e5")
        c2 = hex_rgb("#7c3aed")
        if t < 0.58:
            k = t / 0.58
            col = tuple(c0[i] + (c1[i] - c0[i]) * k for i in range(3))
        else:
            k = (t - 0.58) / 0.42
            col = tuple(c1[i] + (c2[i] - c1[i]) * k for i in range(3))
        px = (col[0], col[1], col[2], 1.0)
        # 左上高光圆
        if in_circle(x, y, 34, 28, 14):
            px = blend(px, (1.0, 1.0, 1.0), 0.10)
    else:
        return (0.0, 0.0, 0.0, 0.0)

    # 白色文档
    if in_round_rect(x, y, 31, 21, 93, 103, 13):
        px = blend(px, hex_rgb("#ffffff"), 0.98)
    # 文档上的三行文字
    if in_round_rect(x, y, 44, 42, 80, 49, 3.5):
        px = blend(px, hex_rgb("#3b6ef5"), 1.0)
    if in_round_rect(x, y, 44, 57, 72, 64, 3.5):
        px = blend(px, hex_rgb("#7c9af5"), 1.0)
    if in_round_rect(x, y, 44, 72, 64, 79, 3.5):
        px = blend(px, hex_rgb("#7c9af5"), 1.0)

    # 右下角绿色认证徽章
    if in_circle(x, y, 91, 92, 27.5):
        px = blend(px, hex_rgb("#ffffff"), 1.0)
    if in_circle(x, y, 91, 92, 22.5):
        px = blend(px, hex_rgb("#16a34a"), 1.0)
    if dist_to_segment(x, y, 80.5, 92.2, 88.0, 99.3) <= 3.5 or dist_to_segment(x, y, 88.0, 99.3, 101.8, 84.8) <= 3.5:
        px = blend(px, hex_rgb("#ffffff"), 1.0)

    return px


def render(size, ss=4):
    rows = []
    for py in range(size):
        row = bytearray()
        for pxx in range(size):
            acc_r = acc_g = acc_b = acc_a = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    x = (pxx + (sx + 0.5) / ss) * 128.0 / size
                    y = (py + (sy + 0.5) / ss) * 128.0 / size
                    r, g, b, a = sample(x, y)
                    acc_r += r * a
                    acc_g += g * a
                    acc_b += b * a
                    acc_a += a
            n = ss * ss
            alpha = acc_a / n
            if alpha <= 0:
                row.extend((0, 0, 0, 0))
            else:
                row.extend((
                    int(round(255 * clamp(acc_r / acc_a))),
                    int(round(255 * clamp(acc_g / acc_a))),
                    int(round(255 * clamp(acc_b / acc_a))),
                    int(round(255 * clamp(alpha))),
                ))
        rows.append(bytes(row))
    return rows


def write_png(path, size, rows):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + row for row in rows)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as fh:
        fh.write(png)


def main():
    os.makedirs(ICON_DIR, exist_ok=True)
    for size in (16, 48, 128):
        path = os.path.join(ICON_DIR, "icon%d.png" % size)
        write_png(path, size, render(size))
        print("generated", path, os.path.getsize(path), "bytes")


if __name__ == "__main__":
    main()
