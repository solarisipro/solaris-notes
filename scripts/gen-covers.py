#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Generate Celadon Bamboo v2 (天青竹影) 16:9 cover & slide images for every note."""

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

SANS_CANDIDATES = [
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
SERIF_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Songti.ttc",
    "/System/Library/Fonts/Songti.ttc",
    "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSerifCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
]

# 天青竹影 v2 palette — matches src/styles/tokens.css
PAPER = (242, 247, 244)        # #F2F7F4
BAMBOO = (31, 107, 86)         # #1F6B56
BAMBOO_LIGHT = (214, 232, 224) # #D6E8E0
BAMBOO_WASH = (231, 242, 236)  # #E7F2EC
INK = (20, 32, 27)             # #14201B
BODY = (65, 83, 75)            # #41534B
MUTED = (110, 129, 120)        # #6E8178
RULE = (212, 226, 219)         # #D4E2DB
SEAL = (182, 72, 51)           # #B64833

CATEGORY_LABELS = {
    "free-ai": {"zh": "免费 AI 额度", "en": "Free AI Tiers"},
    "student-perks": {"zh": "学生与教育优惠", "en": "Student Perks"},
    "free-cloud": {"zh": "免费云与开发资源", "en": "Free Cloud & Dev"},
    "oss-deals": {"zh": "开源平替与降本方案", "en": "OSS & Deals"},
    # Legacy fallbacks
    "ai-workflow": {"zh": "AI 工作流", "en": "AI Workflows"},
    "indie-dev": {"zh": "独立开发", "en": "Indie Dev"},
    "growth": {"zh": "出海与增长", "en": "Growth"},
    "postmortem": {"zh": "踩坑复盘", "en": "Postmortems"},
}


def load_font(size: int, serif: bool = False) -> ImageFont.FreeTypeFont:
    for path in SERIF_CANDIDATES if serif else SANS_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size, index=0)
            except Exception:
                continue
    for path in SERIF_CANDIDATES + SANS_CANDIDATES:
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
    tokens = re.findall(r"[A-Za-z0-9_./:+-]+|\s+|.", text)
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


def clamp_lines(draw: ImageDraw.ImageDraw, lines: list[str], font: ImageFont.FreeTypeFont,
                max_lines: int, max_w: int, ellipsis: str = "…") -> list[str]:
    if len(lines) <= max_lines:
        return lines
    kept = lines[:max_lines]
    last = kept[-1].rstrip(" 、，,;；:：-—")
    while last and draw.textlength(last + ellipsis, font=font) > max_w:
        last = last[:-1].rstrip()
    kept[-1] = (last + ellipsis) if last else ellipsis
    return kept


def save_image(img: Image.Image, out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if out_path.suffix.lower() in {".jpg", ".jpeg"}:
        img.convert("RGB").save(out_path, "JPEG", quality=90, optimize=True)
    else:
        img.save(out_path, "PNG", optimize=True)


def draw_tracked(draw: ImageDraw.ImageDraw, x: int, y: int, text: str,
                 font: ImageFont.FreeTypeFont, fill: tuple[int, int, int], tracking: int = 2) -> int:
    cx = x
    for ch in text:
        draw.text((cx, y), ch, font=font, fill=fill)
        cx += int(draw.textlength(ch, font=font)) + tracking
    return cx - x


def draw_bamboo_hairline(draw: ImageDraw.ImageDraw, x1: int, y: int, x2: int) -> None:
    draw.line([(x1, y), (x2, y)], fill=RULE, width=2)
    mid = x1 + int((x2 - x1) * 0.24)
    draw.rounded_rectangle([mid - 14, y - 2, mid + 14, y + 2], radius=2, fill=BAMBOO)


def draw_bamboo_art(draw: ImageDraw.ImageDraw, w: int, h: int) -> None:
    """Subtle geometric celadon bamboo stalks and abstract leaves on the right side."""
    draw.rectangle([w - 310, 0, w, h], fill=BAMBOO_WASH)

    stalks = [
        (w - 220, 96, h - 78, [220, 380, 530], 7),
        (w - 148, 54, h - 62, [190, 340, 495], 9),
        (w - 86, 128, h - 84, [260, 420, 560], 6),
    ]
    for sx, y_top, y_bot, nodes, sw in stalks:
        draw.line([(sx, y_top), (sx, y_bot)], fill=BAMBOO_LIGHT, width=sw)
        for ny in nodes:
            if y_top < ny < y_bot:
                draw.rounded_rectangle([sx - sw - 5, ny - 3, sx + sw + 5, ny + 3], radius=2, fill=RULE)

    leaves = [
        [(w - 220, 220), (w - 275, 194), (w - 292, 212), (w - 242, 232)],
        [(w - 148, 190), (w - 204, 158), (w - 224, 174), (w - 170, 198)],
        [(w - 148, 340), (w - 92, 310), (w - 72, 326), (w - 124, 348)],
        [(w - 86, 260), (w - 38, 232), (w - 22, 248), (w - 68, 268)],
        [(w - 220, 380), (w - 170, 354), (w - 156, 368), (w - 202, 388)],
    ]
    for poly in leaves:
        draw.polygon(poly, fill=BAMBOO_LIGHT)


def draw_frame(draw: ImageDraw.ImageDraw, w: int, m: int, issue: str, lang: str, right_meta: str) -> None:
    f_meta = load_font(18)
    eyebrow = f"YUNCHUANG · NO.{issue}" if lang == "en" else f"云创元枢 · NO.{issue}"
    draw_tracked(draw, m, m, eyebrow, f_meta, MUTED, 2)
    rw = int(draw.textlength(right_meta, font=f_meta))
    draw.text((w - m - rw, m), right_meta, font=f_meta, fill=MUTED)
    draw_bamboo_hairline(draw, m, m + 38, w - m)


def draw_footer(draw: ImageDraw.ImageDraw, w: int, h: int, m: int, lang: str) -> None:
    f_foot = load_font(18)
    fy = h - m - 26
    draw.line([(m, fy - 16), (w - m, fy - 16)], fill=RULE, width=2)
    draw.rounded_rectangle([m, fy + 2, m + 16, fy + 18], radius=4, fill=SEAL)
    brand_label = "YunChuang" if lang == "en" else "云创元枢"
    draw_tracked(draw, m + 26, fy, brand_label, f_foot, INK, 2)
    domain_label = "solaris-sub.xyz"
    rw = int(draw.textlength(domain_label, font=f_foot))
    draw.text((w - m - rw, fy), domain_label, font=f_foot, fill=MUTED)


def draw_cover_card(out_path: Path, category: str, title: str, summary: str,
                    takeaways: list[str], date_str: str, issue: str, lang: str) -> None:
    w, h = 1280, 720
    img = Image.new("RGB", (w, h), PAPER)
    draw = ImageDraw.Draw(img)
    m = 68
    ellipsis = "..." if lang == "en" else "…"

    draw_bamboo_art(draw, w, h)
    draw_frame(draw, w, m, issue, lang, date_str)

    f_eyebrow = load_font(22)
    cat_y = m + 64
    draw.rounded_rectangle([m, cat_y + 4, m + 5, cat_y + 28], radius=2, fill=BAMBOO)
    draw.text((m + 18, cat_y), category, font=f_eyebrow, fill=BAMBOO)

    text_max_w = w - m * 2 - 260
    f_title = load_font(52 if lang == "zh" else 48, serif=True)
    y = cat_y + 52
    title_lines = clamp_lines(draw, wrap_text(draw, title, f_title, text_max_w), f_title, 3, text_max_w, ellipsis)
    for line in title_lines:
        draw.text((m, y), line, font=f_title, fill=INK)
        y += 72

    if summary:
        f_sum = load_font(23)
        y += 16
        sum_lines = clamp_lines(draw, wrap_text(draw, summary, f_sum, text_max_w), f_sum, 2, text_max_w, ellipsis)
        for line in sum_lines:
            if y + 36 > h - m - 96:
                break
            draw.text((m, y), line, font=f_sum, fill=BODY)
            y += 36

    if takeaways and y + 66 < h - m - 72:
        f_q = load_font(20, serif=True)
        qy = y + 20
        draw.line([(m, qy), (m + 32, qy)], fill=BAMBOO, width=3)
        q_lines = clamp_lines(draw, wrap_text(draw, takeaways[0], f_q, text_max_w), f_q, 2, text_max_w, ellipsis)
        for line in q_lines:
            draw.text((m, qy + 12), line, font=f_q, fill=MUTED)
            qy += 30

    draw_footer(draw, w, h, m, lang)
    save_image(img, out_path)


def draw_slide_card(out_path: Path, step_label: str, heading: str, bullets: list[str],
                    issue: str, page_label: str, lang: str) -> None:
    w, h = 900, 1200
    img = Image.new("RGB", (w, h), PAPER)
    draw = ImageDraw.Draw(img)
    m = 68
    ellipsis = "..." if lang == "en" else "…"

    draw_frame(draw, w, m, issue, lang, page_label)

    f_step = load_font(20)
    draw.rounded_rectangle([m, m + 66, m + 5, m + 90], radius=2, fill=BAMBOO)
    draw.text((m + 18, m + 62), step_label, font=f_step, fill=BAMBOO)

    f_h = load_font(44, serif=True)
    y = m + 112
    h_lines = clamp_lines(draw, wrap_text(draw, heading, f_h, w - m * 2), f_h, 3, w - m * 2, ellipsis)
    for line in h_lines:
        draw.text((m, y), line, font=f_h, fill=INK)
        y += 60

    f_num = load_font(19)
    f_b = load_font(25)
    y += 26
    for idx, bullet in enumerate(bullets[:5], start=1):
        lines = clamp_lines(draw, wrap_text(draw, bullet, f_b, w - m * 2 - 58), f_b, 4, w - m * 2 - 58, ellipsis)
        block_h = len(lines) * 38
        if y + block_h > h - m - 110:
            break
        draw.line([(m, y - 14), (w - m, y - 14)], fill=RULE, width=2)
        draw.text((m, y), f"{idx:02d}", font=f_num, fill=BAMBOO)
        by = y
        for line in lines:
            draw.text((m + 58, by), line, font=f_b, fill=INK)
            by += 38
        y = by + 28

    draw_footer(draw, w, h, m, lang)
    save_image(img, out_path)


def main() -> None:
    if not NOTES_DIR.exists():
        print("No notes directory found.")
        return

    records = []
    for md_path in sorted(NOTES_DIR.rglob("*.md")):
        fm, body = parse_frontmatter(md_path.read_text(encoding="utf-8"))
        cover = str(fm.get("cover", "")).strip()
        if not cover.startswith("/"):
            continue
        records.append({
            "path": md_path,
            "cover": cover,
            "lang": str(fm.get("lang", "zh")),
            "date": str(fm.get("date", ""))[:10],
            "slug": str(fm.get("translationKey") or md_path.parent.name),
            "fm": fm,
            "body": body,
        })

    # Issue numbers: per language, chronological (oldest = NO.001), aligned with (date, slug)
    issue_of: dict[str, str] = {}
    for lang in ("zh", "en"):
        group = sorted([r for r in records if r["lang"] == lang], key=lambda r: (r["date"], r["slug"]))
        for i, r in enumerate(group, start=1):
            issue_of[str(r["path"])] = f"{i:03d}"

    count = 0
    for r in records:
        fm = r["fm"]
        lang = r["lang"]
        cat_key = str(fm.get("category", "free-ai"))
        badge = CATEGORY_LABELS.get(cat_key, {}).get(lang, cat_key)
        title = str(fm.get("title", r["path"].stem))
        summary = str(fm.get("summary", ""))
        date_str = r["date"]
        issue = issue_of.get(str(r["path"]), "000")
        takeaways = [str(x) for x in fm.get("takeaways", [])]

        cover_out = PUBLIC_DIR / r["cover"].lstrip("/")
        draw_cover_card(cover_out, badge, title, summary, takeaways, date_str, issue, lang)
        count += 1

        slides = fm.get("slides", [])
        if isinstance(slides, list) and len(slides) > 1:
            for s_idx, slide in enumerate(slides[1:], start=2):
                if isinstance(slide, dict):
                    src = str(slide.get("src", "")).strip()
                    caption = str(slide.get("caption", ""))
                else:
                    src = str(slide).strip()
                    caption = ""
                if not src.startswith("/"):
                    continue
                slide_out = PUBLIC_DIR / src.lstrip("/")
                if s_idx == 2:
                    bullets = takeaways or extract_headings(r["body"]) or [summary]
                    heading = caption or ("核心拆解" if lang == "zh" else "Key Breakdown")
                    step_label = "02 · BREAKDOWN" if lang == "en" else "02 · 核心拆解"
                else:
                    bullets = extract_headings(r["body"]) or takeaways or [summary]
                    heading = caption or ("实操路线图" if lang == "zh" else "Execution Steps")
                    step_label = "03 · PLAYBOOK" if lang == "en" else "03 · 实操路线"
                draw_slide_card(
                    slide_out, step_label, heading, bullets,
                    issue, f"{s_idx} / {len(slides)}", lang,
                )
                count += 1

    print(f"Generated {count} Celadon Bamboo v2 visual card(s).")


if __name__ == "__main__":
    main()
