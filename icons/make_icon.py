# 아이콘 만들기: 검은 바탕 + 주황 코인 + 초록·빨강 캔들
from PIL import Image, ImageDraw
def make(size, pad):
    s = size; im = Image.new('RGBA', (s, s), (0, 0, 0, 255)); d = ImageDraw.Draw(im)
    u = (s - 2 * pad) / 100.0
    X = lambda v: pad + v * u
    # 캔들 4개 (오르내림)
    cs = [(18, 52, 70, 46, 74, (202, 63, 100)), (36, 40, 62, 34, 66, (37, 167, 80)), (54, 46, 58, 40, 64, (202, 63, 100)), (72, 22, 50, 16, 56, (37, 167, 80))]
    for x, top, bot, hi, lo, c in cs:
        d.line([X(x + 5), X(hi), X(x + 5), X(lo)], fill=c, width=max(2, int(2.2 * u)))
        d.rectangle([X(x), X(top), X(x + 10), X(bot)], fill=c)
    # 주황 원(비트코인)
    d.ellipse([X(8), X(70), X(36), X(98)], fill=(247, 147, 26))
    d.line([X(18), X(76), X(18), X(92)], fill=(255, 255, 255), width=max(2, int(2.6 * u)))
    d.arc([X(15), X(76), X(30), X(84)], -90, 90, fill=(255, 255, 255), width=max(2, int(2.6 * u)))
    d.arc([X(15), X(84), X(31), X(92)], -90, 90, fill=(255, 255, 255), width=max(2, int(2.6 * u)))
    d.line([X(15), X(76), X(23), X(76)], fill=(255, 255, 255), width=max(2, int(2.6 * u)))
    d.line([X(15), X(92), X(24), X(92)], fill=(255, 255, 255), width=max(2, int(2.6 * u)))
    return im
import os
here = os.path.dirname(os.path.abspath(__file__))
make(192, 14).save(os.path.join(here, 'icon-192.png'))
make(512, 36).save(os.path.join(here, 'icon-512.png'))
make(512, 92).save(os.path.join(here, 'icon-maskable-512.png'))
print('ok')
