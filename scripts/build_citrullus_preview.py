"""Build the local, on-demand reading pages from the original publication PDF.

Only the asset build uses PyMuPDF and Pillow. Flask serves the results directly.
"""
import argparse
import hashlib
import json
import shutil
from pathlib import Path

import pymupdf
from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
WIDTH = 1320


def build_cover(source, target):
    with Image.open(source) as image:
        image.save(target, lossless=True, method=6)


def build(source, target, cover):
    target.mkdir(parents=True, exist_ok=True)
    build_cover(cover, target / 'cover.webp')
    pages = []
    with pymupdf.open(source) as document:
        for index, page in enumerate(document, 1):
            scale = WIDTH / page.rect.width
            pixmap = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csRGB, alpha=False)
            image = Image.frombytes('RGB', (pixmap.width, pixmap.height), pixmap.samples)
            name = f'page-{index:03d}.webp'
            image.save(target / name, quality=87, method=4)
            pages.append({'width': image.width, 'height': image.height, 'file': name})
    if not pages:
        raise ValueError('PDF 没有可预览的页面')
    (target / 'pages.json').write_text(json.dumps({'pages': pages}, indent=2) + '\n', encoding='utf-8')
    shutil.copyfile(source, target / 'citrullus.pdf')
    with source.open('rb') as original, (target / 'citrullus.pdf').open('rb') as duplicate:
        if hashlib.file_digest(original, 'sha256').digest() != hashlib.file_digest(duplicate, 'sha256').digest():
            raise ValueError('刊物原件校验失败')
    print(f'{len(pages)} pages; {sum(f.stat().st_size for f in target.glob("*.webp")):,} WebP bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdf', nargs='?', type=Path, default=ROOT / 'Citrullus_最终版.pdf')
    parser.add_argument('--cover', type=Path, default=ROOT / '封面_低存储.png')
    parser.add_argument('--output', type=Path, default=ROOT / 'design' / 'publications' / 'citrullus')
    options = parser.parse_args()
    build(options.pdf, options.output, options.cover)
