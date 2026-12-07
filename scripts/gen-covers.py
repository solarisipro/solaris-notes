#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Generate clean Solaris-styled cover & slide PNGs for every note in src/content/notes/."""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path
from typing import Any
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
NOTES_DIR = ROOT / "src" / "content" / "notes"
PUBLIC_DIR = ROOT / "public"

FONT_CANDIDATES = [
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Supplemental/Songti.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]

# Design tokens matching solaris-notes/src/styles/tokens.css
BG = (247, 248, 251)
SURFACE = (255, 255, 255)
SUBTLE = (241, 243, 248)
BORDER = (229, 232, 240)
INK = (26, 29, 35)
SECONDARY = (91, 100, 114)
TERTIARY = (141, 149, 163)
PRIMARY = (59, 91, 219)
PRIMARY_SOFT = (238, 242, 255)

CATEGORY_LABELS = {
    "ai-workflow": {"zh": "AI 工作流", "en": "AI Workflows"},
    "indie-dev": {"zh": "独立开发", "en": "Indie Dev"},
    "growth": {"zh": "出海与增长", "en": "Growth"},
    "postmortem": {"zh": "踩坑复盘", "en": "Postmortems"},
}


def load_font(size: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size, index=0)
            except Exception:
                continue
    sys.exit("No usable CJK/Latin font found.")


def unquote(val: str) -> str:
    val = val.strip()
    if len(val) >= 2 and ((val[0] == '"' and val[-1] == '"') or (val[0] == "'" and val[-1] == "'")):
        return val[1:-1]
    return val


def parse_frontmatter(md_text: str) -> tuple[dict[str, Any], str]:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", md_text, re.DOTALL)
    if not match:
        return {}, md_text
    raw_yaml, body = match.group(1), match.group(2)
    data: dict[str, Any] = {}
    current_key: str | None = None
    current_obj: dict[str, str] | None = None

    for line in raw_yaml.splitlines():
        if not line.strip() or line.strip().startswith("#"):
            continue
        if re.match(r"^\s*-\s+", line) and current_key:
            item_str = re.sub(r"^\s*-\s+", "", line).strip()
            if ":" in item_str and current_key == "slides":
                k, v = item_str.split(":", 1)
                current_obj = {k.strip(): unquote(v)}
                data.setdefault(current_key, []).append(current_obj)
            else:
                current_obj = None
                data.setdefault(current_key, []).append(unquote(item_str))
            continue
        if re.match(r"^\s{4,}\w+:", line) and current_obj is not None:
            k, v = line.strip().split(":", 1)
            current_obj[k.strip()] = unquote(v)
            continue
        if ":" in line and not line.startswith(" "):
            current_obj = None
            k, v = line.split(":", 1)
            key = k.strip()
            val = v.strip()
            if val == "":
                current_key = key
                data[key] = []
            else:
                current_key = None
                data[key] = unquote(val)
    return data, body


def extract_headings(body: str) -> list[str]:
    headings: list[str] = []
    for line in body.splitlines():
        if line.startswith("## "):
            headings.append(line[3:].strip())
    return headings


def wrap_text(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_w: int) -> list[str]:
    lines: list[str] = []
    current = ""
    tokens = re.findall(r"[A-Za-z0-9_./:-]+|\s+|.", text)
    for tok in tokens:
        candidate = current + tok
        if current and draw.textlength(candidate, font=font) > max_w:
            lines.append(current.rstrip())
            current = tok.lstrip()
        else:
            current = candidate
    if current.strip():
        lines.append(current.rstrip())
    return lines


def draw_badge(draw: ImageDraw.ImageDraw, x: int, y: int, text: str, font: ImageFont.FreeTypeFont) -> int:
    tw = draw.textlength(text, font=font)
    pad_x, pad_y = 18, 9
    w = int(tw + pad_x * 2)
    h = int(font.size + pad_y * 2)
    draw.rounded_rectangle([x, y, x + w, y + h], radius=h // 2, fill=PRIMARY_SOFT)
    draw.text((x + pad_x, y + pad_y - 1), text, font=font, fill=PRIMARY)
    return h


def draw_cover_card(
    out_path: Path,
    ratio: str,
    badge: str,
    title: str,
    summary: str,
    takeaways: list[str],
    footer_left: str,
    footer_right: str,
) -> None:
    w, h = (1200, 900) if ratio == "4/3" else (900, 1200)
    img = Image.new("RGB", (w, h), BG)
    draw = ImageDraw.Draw(img)

    margin = 44
    draw.rounded_rectangle(
        [margin, margin, w - margin, h - margin],
        radius=20,
        fill=SURFACE,
        outline=BORDER,
        width=2,
    )
    # Top accent bar inside card
    draw.rounded_rectangle(
        [margin + 40, margin + 40, margin + 128, margin + 48],
        radius=4,
        fill=PRIMARY,
    )

    f_badge = load_font(24)
    f_title = load_font(46 if ratio == "3/4" else 42)
    f_sub = load_font(26)
    f_item = load_font(26)
    f_foot = load_font(22)

    cx = margin + 48
    cw = w - (margin + 48) * 2
    y = margin + 78
    bh = draw_badge(draw, cx, y, badge, f_badge)
    y += bh + 34

    title_lines = wrap_text(draw, title, f_title, cw)[:4]
    for line in title_lines:
        draw.text((cx, y), line, font=f_title, fill=INK)
        y += int(f_title.size * 1.38)

    y += 16
    sum_lines = wrap_text(draw, summary, f_sub, cw)[:3]
    for line in sum_lines:
        draw.text((cx, y), line, font=f_sub, fill=SECONDARY)
        y += int(f_sub.size * 1.55)

    if takeaways:
        y += 28
        box_top = y
        items_to_draw = takeaways[:3]
        # Measure inner height
        rendered_items: list[list[str]] = [
            wrap_text(draw, t, f_item, cw - 68)[:2] for t in items_to_draw
        ]
        line_h = int(f_item.size * 1.45)
        inner_h = sum(len(lines) * line_h + 16 for lines in rendered_items) + 32
        if box_top + inner_h < h - margin - 90:
            draw.rounded_rectangle(
                [cx, box_top, w - cx, box_top + inner_h],
                radius=14,
                fill=SUBTLE,
                outline=BORDER,
                width=1,
            )
            iy = box_top + 24
            for lines in rendered_items:
                draw.rounded_rectangle([cx + 22, iy + 8, cx + 34, iy + 20], radius=3, fill=PRIMARY)
                for l in lines:
                    draw.text((cx + 50, iy), l, font=f_item, fill=INK)
                    iy += line_h
                iy += 12

    # Footer separator & label
    fy = h - margin - 76
    draw.line([(cx, fy), (w - cx, fy)], fill=BORDER, width=2)
    draw.text((cx, fy + 24), footer_left, font=f_foot, fill=TERTIARY)
    rw = draw.textlength(footer_right, font=f_foot)
    draw.text((w - cx - rw, fy + 24), footer_right, font=f_foot, fill=TERTIARY)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG", optimize=True)


def draw_slide_card(
    out_path: Path,
    ratio: str,
    step_label: str,
    heading: str,
    bullets: list[str],
    footer_left: str,
    footer_right: str,
) -> None:
    w, h = (1200, 900) if ratio == "4/3" else (900, 1200)
    img = Image.new("RGB", (w, h), BG)
    draw = ImageDraw.Draw(img)

    margin = 44
    draw.rounded_rectangle(
        [margin, margin, w - margin, h - margin],
        radius=20,
        fill=SURFACE,
        outline=BORDER,
        width=2,
    )

    cx = margin + 48
    cw = w - (margin + 48) * 2
    f_badge = load_font(23)
    f_h = load_font(40)
    f_num = load_font(22)
    f_b = load_font(27)
    f_foot = load_font(22)

    y = margin + 52
    bh = draw_badge(draw, cx, y, step_label, f_badge)
    y += bh + 28

    for line in wrap_text(draw, heading, f_h, cw)[:3]:
        draw.text((cx, y), line, font=f_h, fill=INK)
        y += int(f_h.size * 1.38)

    y += 28
    for idx, bullet in enumerate(bullets[:4], start=1):
        lines = wrap_text(draw, bullet, f_b, cw - 68)[:3]
        line_h = int(f_b.size * 1.45)
        card_h = len(lines) * line_h + 34
        if y + card_h > h - margin - 90:
            break
        draw.rounded_rectangle(
            [cx, y, w - cx, y + card_h],
            radius=12,
            fill=SUBTLE,
            outline=BORDER,
            width=1,
        )
        draw.rounded_rectangle([cx + 18, y + 18, cx + 52, y + 52], radius=8, fill=PRIMARY_SOFT)
        num_s = f"{idx:02d}"
        nw = draw.textlength(num_s, font=f_num)
        draw.text((cx + 35 - nw / 2, y + 23), num_s, font=f_num, fill=PRIMARY)

        by = y + 18
        for l in lines:
            draw.text((cx + 70, by), l, font=f_b, fill=INK)
            by += line_h
        y += card_h + 18

    fy = h - margin - 76
    draw.line([(cx, fy), (w - cx, fy)], fill=BORDER, width=2)
    draw.text((cx, fy + 24), footer_left, font=f_foot, fill=TERTIARY)
    rw = draw.textlength(footer_right, font=f_foot)
    draw.text((w - cx - rw, fy + 24), footer_right, font=f_foot, fill=TERTIARY)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG", optimize=True)


def main() -> None:
    if not NOTES_DIR.exists():
        print("No notes directory found.")
        return

    count = 0
    for md_path in sorted(NOTES_DIR.rglob("*.md")):
        fm, body = parse_frontmatter(md_path.read_text(encoding="utf-8"))
        cover = str(fm.get("cover", "")).strip()
        if not cover.startswith("/"):
            continue
        lang = str(fm.get("lang", "zh"))
        cat_key = str(fm.get("category", "indie-dev"))
        badge = CATEGORY_LABELS.get(cat_key, {}).get(lang, cat_key)
        ratio = str(fm.get("coverRatio", "3/4"))
        title = str(fm.get("title", md_path.stem))
        summary = str(fm.get("summary", ""))
        date_str = str(fm.get("date", ""))[:10]
        takeaways = [str(x) for x in fm.get("takeaways", [])]
        headings = extract_headings(body)
        source_type = str(fm.get("sourceType", "original")).strip()
        footer_left = (
            "SOLARIS LABS · COMMUNITY DIGEST"
            if source_type == "digest"
            else "SOLARIS LABS · NOTES"
        )

        cover_out = PUBLIC_DIR / cover.lstrip("/")
        draw_cover_card(
            cover_out,
            ratio=ratio,
            badge=badge,
            title=title,
            summary=summary,
            takeaways=takeaways,
            footer_left=footer_left,
            footer_right=date_str,
        )
        count += 1

        slides = fm.get("slides", [])
        if isinstance(slides, list):
            for s_idx, slide in enumerate(slides[1:], start=2):
                src = str(slide.get("src", "")).strip()
                caption = str(slide.get("caption", ""))
                if not src.startswith("/"):
                    continue
                slide_out = PUBLIC_DIR / src.lstrip("/")
                if s_idx == 2:
                    bullets = takeaways or headings or [summary]
                    heading = caption or ("核心拆解" if lang == "zh" else "Key Breakdown")
                    step_label = "02 · BREAKDOWN" if lang == "en" else "02 · 核心拆解"
                else:
                    bullets = headings or takeaways or [summary]
                    heading = caption or ("实操路线图" if lang == "zh" else "Execution Steps")
                    step_label = "03 · PLAYBOOK" if lang == "en" else "03 · 实操路线"
                draw_slide_card(
                    slide_out,
                    ratio=ratio,
                    step_label=step_label,
                    heading=heading,
                    bullets=bullets,
                    footer_left=footer_left,
                    footer_right=f"{s_idx} / {len(slides)}",
                )
                count += 1

    print(f"Generated {count} note visual card(s).")


if __name__ == "__main__":
    main()
