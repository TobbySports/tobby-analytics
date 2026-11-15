"""Imágenes propias de Tobby para las visualizaciones incluidas (no se copian las de la referencia).

Uso: python tools/make-visualization-images.py
Escribe en frontend/public/visualizations:
  sparkle.apng    destello que se abre (flechas, arrastre): estrellas de cuatro puntas que se alejan y se apagan
  sparkle-2.apng  destello en anillo (anillos): chispas en círculo que se expanden
  paintbrush.apng, circle.apng, circle-2.apng, explosion.apng, explosion-2.apng,
  explosion-3.apng, magic-2.apng, shape.apng, shape-2.apng
                  el resto de los destellos que se eligen en la transición «Animación»
                  (los mismos tipos que la referencia, con dibujos propios)
  cross.svg, tick.svg, logo.svg, shirt-fill.svg
Las imágenes son blancas o de colores planos: el color final lo da la visualización.
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '..', 'frontend', 'public', 'visualizations')
SIZE = 256
FRAMES = 24
FRAME_MS = 40


def star(draw, cx, cy, radius, alpha):
    """Estrella de cuatro puntas (rombo alargado en cruz)."""
    thin = radius * 0.22
    color = (255, 255, 255, int(255 * alpha))
    draw.polygon([(cx, cy - radius), (cx + thin, cy), (cx, cy + radius), (cx - thin, cy)], fill=color)
    draw.polygon([(cx - radius, cy), (cx, cy - thin), (cx + radius, cy), (cx, cy + thin)], fill=color)


def save_apng(frames, name):
    path = os.path.join(OUT, name)
    frames[0].save(path, format='PNG', save_all=True, append_images=frames[1:], duration=FRAME_MS, loop=0, disposal=1, blend=0)
    print(name, os.path.getsize(path), 'bytes')


def burst():
    rng = random.Random(7)
    sparks = [(rng.uniform(0, 2 * math.pi), rng.uniform(0.35, 1.0), rng.uniform(0.5, 1.0)) for _ in range(14)]
    frames = []
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
        glow = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        g = ImageDraw.Draw(glow)
        c = SIZE / 2
        for angle, reach, scale in sparks:
            dist = c * 0.85 * reach * (0.15 + 0.85 * t)
            x, y = c + math.cos(angle) * dist, c + math.sin(angle) * dist
            alpha = max(0.0, 1 - t) ** 0.8
            r = 6 + 14 * scale * (1 - t * 0.6)
            star(d, x, y, r, alpha)
            g.ellipse((x - r, y - r, x + r, y + r), fill=(255, 255, 255, int(90 * alpha)))
        core = max(0.0, 1 - t * 2)
        if core > 0:
            star(d, c, c, 40 * (0.5 + t), core)
        frames.append(Image.alpha_composite(glow.filter(ImageFilter.GaussianBlur(4)), img))
    save_apng(frames, 'sparkle.apng')


def ring():
    frames = []
    count = 18
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        c = SIZE / 2
        radius = c * (0.35 + 0.55 * t)
        alpha = max(0.0, 1 - t) ** 0.7
        width = max(1, int(10 * (1 - t)))
        d.ellipse((c - radius, c - radius, c + radius, c + radius), outline=(255, 255, 255, int(160 * alpha)), width=width)
        for k in range(count):
            angle = 2 * math.pi * k / count + t * 0.6
            x, y = c + math.cos(angle) * radius, c + math.sin(angle) * radius
            star(d, x, y, 5 + 9 * (1 - t), alpha)
        frames.append(img.filter(ImageFilter.GaussianBlur(0.6)))
    save_apng(frames, 'sparkle-2.apng')


def blank():
    return Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))


def ease_out(t):
    return 1 - (1 - t) ** 3


def paintbrush():
    """Pincelada: una franja con cerdas que cruza y se desvanece por la cola."""
    rng = random.Random(11)
    bristles = [(rng.uniform(-1, 1), rng.uniform(0.6, 1.0)) for _ in range(26)]
    frames = []
    c = SIZE / 2
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        d = ImageDraw.Draw(img)
        head = SIZE * (0.12 + 0.76 * ease_out(min(1, t * 1.4)))
        tail = SIZE * (0.12 + 0.76 * max(0.0, (t - 0.45) / 0.55))
        for offset, strength in bristles:
            y = c + offset * SIZE * 0.13 + math.sin(offset * 9) * 4
            w = max(1, int(3 + 4 * strength))
            alpha = int(255 * strength * (1 - max(0.0, t - 0.75) / 0.25 if t > 0.75 else 1))
            if head > tail:
                d.line([(tail, y), (head, y + offset * 6)], fill=(255, 255, 255, max(0, alpha)), width=w)
        frames.append(img.filter(ImageFilter.GaussianBlur(0.8)))
    save_apng(frames, 'paintbrush.apng')


def circle():
    """Círculo lleno que se abre y se vacía hasta quedar en un aro que se apaga."""
    frames = []
    c = SIZE / 2
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        d = ImageDraw.Draw(img)
        outer = c * 0.92 * ease_out(min(1, t * 1.6))
        inner = outer * min(1, max(0.0, (t - 0.15) / 0.6))
        alpha = int(255 * (1 - max(0.0, t - 0.6) / 0.4))
        if outer > 1:
            d.ellipse((c - outer, c - outer, c + outer, c + outer), fill=(255, 255, 255, alpha))
            if inner > 1:
                d.ellipse((c - inner, c - inner, c + inner, c + inner), fill=(0, 0, 0, 0))
        frames.append(img.filter(ImageFilter.GaussianBlur(0.6)))
    save_apng(frames, 'circle.apng')


def circle2():
    """Tres aros que salen uno tras otro desde el centro."""
    frames = []
    c = SIZE / 2
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        d = ImageDraw.Draw(img)
        for k in range(3):
            local = (t - k * 0.18) / 0.64
            if 0 <= local <= 1:
                radius = c * 0.9 * ease_out(local)
                alpha = int(230 * (1 - local))
                width = max(1, int(12 * (1 - local)) + 2)
                d.ellipse((c - radius, c - radius, c + radius, c + radius), outline=(255, 255, 255, alpha), width=width)
        frames.append(img.filter(ImageFilter.GaussianBlur(0.5)))
    save_apng(frames, 'circle-2.apng')


def explosion():
    """Rayos que salen del centro y se cortan."""
    rng = random.Random(3)
    rays = [(2 * math.pi * k / 16 + rng.uniform(-0.12, 0.12), rng.uniform(0.6, 1.0)) for k in range(16)]
    frames = []
    c = SIZE / 2
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        d = ImageDraw.Draw(img)
        for angle, reach in rays:
            far = c * 0.95 * reach * ease_out(min(1, t * 1.5))
            near = c * 0.95 * reach * max(0.0, (t - 0.25) / 0.75)
            if far - near > 1:
                x0, y0 = c + math.cos(angle) * near, c + math.sin(angle) * near
                x1, y1 = c + math.cos(angle) * far, c + math.sin(angle) * far
                d.line([(x0, y0), (x1, y1)], fill=(255, 255, 255, 240), width=max(2, int(9 * (1 - t))))
        flash = max(0.0, 1 - t * 3)
        if flash > 0:
            r = c * 0.35 * (0.5 + t)
            d.ellipse((c - r, c - r, c + r, c + r), fill=(255, 255, 255, int(255 * flash)))
        frames.append(img.filter(ImageFilter.GaussianBlur(0.8)))
    save_apng(frames, 'explosion.apng')


def explosion2():
    """Nube de bolitas que se dispersan y se achican."""
    rng = random.Random(5)
    puffs = [(rng.uniform(0, 2 * math.pi), rng.uniform(0.25, 1.0), rng.uniform(8, 22)) for _ in range(22)]
    frames = []
    c = SIZE / 2
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        glow = blank()
        d = ImageDraw.Draw(img)
        g = ImageDraw.Draw(glow)
        for angle, reach, size in puffs:
            dist = c * 0.85 * reach * ease_out(t)
            x, y = c + math.cos(angle) * dist, c + math.sin(angle) * dist
            r = size * (1 - t) + 1
            alpha = int(255 * (1 - t) ** 0.6)
            d.ellipse((x - r, y - r, x + r, y + r), fill=(255, 255, 255, alpha))
            g.ellipse((x - 2 * r, y - 2 * r, x + 2 * r, y + 2 * r), fill=(255, 255, 255, alpha // 3))
        frames.append(Image.alpha_composite(glow.filter(ImageFilter.GaussianBlur(6)), img))
    save_apng(frames, 'explosion-2.apng')


def explosion3():
    """Onda expansiva con esquirlas triangulares que giran al salir."""
    rng = random.Random(9)
    shards = [(rng.uniform(0, 2 * math.pi), rng.uniform(0.5, 1.0), rng.uniform(0, math.pi)) for _ in range(12)]
    frames = []
    c = SIZE / 2
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        d = ImageDraw.Draw(img)
        wave = c * 0.95 * ease_out(t)
        d.ellipse((c - wave, c - wave, c + wave, c + wave), outline=(255, 255, 255, int(200 * (1 - t))), width=max(1, int(16 * (1 - t))))
        for angle, reach, spin in shards:
            dist = c * 0.8 * reach * ease_out(t)
            x, y = c + math.cos(angle) * dist, c + math.sin(angle) * dist
            size = 14 * (1 - t) + 2
            rot = spin + t * 6
            pts = [(x + math.cos(rot + k * 2.094) * size, y + math.sin(rot + k * 2.094) * size) for k in range(3)]
            d.polygon(pts, fill=(255, 255, 255, int(255 * (1 - t) ** 0.7)))
        frames.append(img.filter(ImageFilter.GaussianBlur(0.5)))
    save_apng(frames, 'explosion-3.apng')


def magic2():
    """Espiral de estrellitas que gira hacia afuera y se apaga."""
    frames = []
    c = SIZE / 2
    count = 14
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        glow = blank()
        d = ImageDraw.Draw(img)
        g = ImageDraw.Draw(glow)
        for k in range(count):
            phase = k / count
            local = min(1, max(0.0, t * 1.3 - phase * 0.3))
            if local <= 0:
                continue
            angle = phase * 4 * math.pi + t * 3
            dist = c * 0.85 * local * (0.3 + 0.7 * phase)
            x, y = c + math.cos(angle) * dist, c + math.sin(angle) * dist
            alpha = max(0.0, 1 - local) ** 0.5
            star(d, x, y, 4 + 10 * (1 - phase) * (1 - local * 0.5), alpha)
            g.ellipse((x - 10, y - 10, x + 10, y + 10), fill=(255, 255, 255, int(80 * alpha)))
        frames.append(Image.alpha_composite(glow.filter(ImageFilter.GaussianBlur(5)), img))
    save_apng(frames, 'magic-2.apng')


def polygon_points(cx, cy, radius, sides, rotation):
    return [(cx + math.cos(rotation + 2 * math.pi * k / sides) * radius, cy + math.sin(rotation + 2 * math.pi * k / sides) * radius) for k in range(sides)]


def shape():
    """Cuadrado que gira mientras crece y se apaga."""
    frames = []
    c = SIZE / 2
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        d = ImageDraw.Draw(img)
        for k, scale in enumerate((1.0, 0.62)):
            radius = c * 0.9 * scale * ease_out(t)
            if radius > 2:
                pts = polygon_points(c, c, radius, 4, math.pi / 4 + t * (2.2 if k == 0 else -2.2))
                d.polygon(pts, outline=(255, 255, 255, int(240 * (1 - t))), width=max(1, int(10 * (1 - t)) + 1))
        frames.append(img.filter(ImageFilter.GaussianBlur(0.5)))
    save_apng(frames, 'shape.apng')


def shape2():
    """Triángulos que salen girando en seis direcciones."""
    frames = []
    c = SIZE / 2
    for i in range(FRAMES):
        t = i / (FRAMES - 1)
        img = blank()
        d = ImageDraw.Draw(img)
        for k in range(6):
            angle = 2 * math.pi * k / 6
            dist = c * 0.75 * ease_out(t)
            x, y = c + math.cos(angle) * dist, c + math.sin(angle) * dist
            size = 22 * (1 - t * 0.7)
            d.polygon(polygon_points(x, y, size, 3, angle + t * 4), fill=(255, 255, 255, int(255 * (1 - t) ** 0.8)))
        frames.append(img.filter(ImageFilter.GaussianBlur(0.5)))
    save_apng(frames, 'shape-2.apng')


SVGS = {
    'cross.svg': """<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <!-- Cruz de Tobby (diseño propio). -->
  <path d="M120 120 L392 392 M392 120 L120 392" stroke="#ffffff" stroke-width="72" stroke-linecap="round"/>
</svg>
""",
    'tick.svg': """<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <!-- Tilde de Tobby (diseño propio). -->
  <path d="M96 272 L208 384 L416 136" fill="none" stroke="#ffffff" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
""",
    'logo.svg': """<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <!-- Escudo genérico de Tobby (diseño propio): se cambia por el logo del equipo. -->
  <path d="M256 32 L448 96 L448 256 C448 368 360 448 256 480 C152 448 64 368 64 256 L64 96 Z" fill="#ffffff"/>
  <path d="M176 176 L336 176 M256 176 L256 360" stroke="#1f2937" stroke-width="44" stroke-linecap="round"/>
</svg>
""",
    'shirt-fill.svg': """<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <!-- Silueta de camiseta de Tobby (diseño propio), blanca para teñirla con el color de la visualización. -->
  <path d="M176 64 L120 82 L40 150 L92 226 L136 196 L136 452 L376 452 L376 196 L420 226 L472 150 L392 82 L336 64 C326 104 296 128 256 128 C216 128 186 104 176 64 Z" fill="#ffffff"/>
</svg>
""",
}


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    burst()
    ring()
    for make in (paintbrush, circle, circle2, explosion, explosion2, explosion3, magic2, shape, shape2):
        make()
    for name, content in SVGS.items():
        with open(os.path.join(OUT, name), 'w', encoding='utf8') as f:
            f.write(content)
        print(name)
