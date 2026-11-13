"""Imágenes propias de Tobby para las visualizaciones incluidas (no se copian las de la referencia).

Uso: python tools/make-visualization-images.py
Escribe en frontend/public/visualizations:
  sparkle.apng    destello que se abre (flechas, arrastre): estrellas de cuatro puntas que se alejan y se apagan
  sparkle-2.apng  destello en anillo (anillos): chispas en círculo que se expanden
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
    for name, content in SVGS.items():
        with open(os.path.join(OUT, name), 'w', encoding='utf8') as f:
            f.write(content)
        print(name)
