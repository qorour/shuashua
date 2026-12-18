# Regenerate the PNG app icons (stdlib only):  python3 tools/make-icons.py icons
# Generates PNG app icons with the standard library only (zlib + struct), 3x3 supersampling.
import struct, zlib, sys, os

def rr(px, py, x0, y0, x1, y1, r):
    # inside rounded rect?
    if px < x0 or px > x1 or py < y0 or py > y1: return False
    cx = min(max(px, x0 + r), x1 - r); cy = min(max(py, y0 + r), y1 - r)
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r

def tri(px, py, a, b, c):
    def s(p, q, r): return (p[0]-r[0])*(q[1]-r[1]) - (q[0]-r[0])*(p[1]-r[1])
    d1, d2, d3 = s((px,py),a,b), s((px,py),b,c), s((px,py),c,a)
    neg = d1 < 0 or d2 < 0 or d3 < 0; pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (neg and pos)

def lerp(a, b, t): return tuple(a[i] + (b[i]-a[i]) * t for i in range(3))
RED, GOLD, WHITE = (255, 77, 79), (255, 176, 32), (255, 255, 255)

def render(size, maskable=False):
    S = 3
    scale = size / 512.0
    pad = 0 if not maskable else 0
    inner = 1.0 if not maskable else 0.78  # maskable: keep the motif in the safe zone
    off = (1 - inner) * 256
    rows = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            acc = [0.0, 0.0, 0.0, 0.0]
            for sy in range(S):
                for sx in range(S):
                    X = (x + (sx + 0.5) / S) / scale
                    Y = (y + (sy + 0.5) / S) / scale
                    # background
                    if maskable or rr(X, Y, 0, 0, 512, 512, 112):
                        t = min(1, max(0, (X + Y) / 1024))
                        col = lerp(RED, GOLD, t); a = 1.0
                    else:
                        col = (0, 0, 0); a = 0.0
                    # motif coordinates (scaled into safe zone for maskable)
                    mx = (X - off) / inner; my = (Y - off) / inner
                    if rr(mx, my, 164, 60, 348, 110, 30):      # card behind (peeking)
                        col = lerp(col, WHITE, 0.45)
                    if rr(mx, my, 132, 92, 380, 420, 40):      # front card
                        col = lerp(col, WHITE, 0.97)
                        if tri(mx, my, (222, 158), (222, 250), (302, 204)):
                            col = RED
                        if rr(mx, my, 176, 292, 336, 314, 11): col = GOLD
                        if rr(mx, my, 200, 334, 312, 356, 11): col = lerp(RED, WHITE, 0.25)
                    acc[0] += col[0] * a; acc[1] += col[1] * a; acc[2] += col[2] * a; acc[3] += a
            n = S * S
            al = acc[3] / n
            if al > 0:
                row += bytes((int(acc[0] / acc[3] + .5), int(acc[1] / acc[3] + .5), int(acc[2] / acc[3] + .5), int(al * 255 + .5)))
            else:
                row += b'\x00\x00\x00\x00'
        rows.append(bytes(row))
    return rows

def write_png(path, rows, size):
    raw = b''.join(b'\x00' + r for r in rows)
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f: f.write(png)

out = sys.argv[1]
for name, size, mask in [('icon-512.png', 512, False), ('icon-192.png', 192, False), ('apple-touch-icon.png', 180, True), ('maskable-512.png', 512, True)]:
    write_png(os.path.join(out, name), render(size, mask), size)
    print('wrote', name)
