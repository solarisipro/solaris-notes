#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Generate editorial-style cover & slide PNGs (paper + serif + hairline) for every note."""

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

# Editorial v2 palette — matches solaris-notes/src/styles/tokens.css
PAPER = (251, 250, 247)
INK = (18, 20, 26)
BODY = (65, 70, 81)
MUTED = (113, 118, 127)
RULE = (232, 228, 219)
MARK = (163, 98, 28)

CATEGORY_LABELS = {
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
    fallback = SERIF_CANDIDATES + SANS_CANDIDATES
    for path in fallback:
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


def draw_tracked(draw: ImageDraw.ImageDraw, x: int, y: int, text: str,
                 font: ImageFont.FreeTypeFont, fill: tuple[int, int, int], tracking: int = 3) -> int:
    cx = x
    for ch in text:
        draw.text((cx, y), ch, font=font, fill=fill)
        cx += int(draw.textlength(ch, font=font)) + tracking
    return cx - x


def hairline(draw: ImageDraw.ImageDraw, x1: int, y: int, x2: int) -> None:
    draw.line([(x1, y), (x2, y)], fill=RULE, width=2)


def draw_frame(draw: ImageDraw.ImageDraw, w: int, h: int, m: int, issue: str, date_str: str,
               right_meta: str) -> None:
    f_meta = load_font(19)
    draw_tracked(draw, m, m, f"SOLARIS NOTES · NO.{issue}", f_meta, MUTED, 2)
    rw = int(draw.textlength(right_meta, font=f_meta))
    draw.text((w - m - rw, m), right_meta, font=f_meta, fill=MUTED)
    hairline(draw, m, m + 40, w - m)


def draw_footer(draw: ImageDraw.ImageDraw, w: int, h: int, m: int) -> None:
    f_foot = load_font(18)
    hairline(draw, m, h - m - 34, w - m)
    draw_tracked(draw, m, h - m - 20, "SOLARIS LABS", f_foot, MUTED, 2)
    label = "notes.solaris-sub.xyz"
    rw = int(draw.textlength(label, font=f_foot))
    draw.text((w - m - rw, h - m - 20), label, font=f_foot, fill=MUTED)


def draw_cover_card(out_path: Path, category: str, title: str, summary: str,
                    takeaways: list[str], date_str: str, issue: str) -> None:
    w, h = 1200, 900
    img = Image.new("RGB", (w, h), PAPER)
    draw = ImageDraw.Draw(img)
    m = 76

    draw_frame(draw, w, h, m, issue, date_str, date_str)

    # Category eyebrow + ochre accent
    f_eyebrow = load_font(22)
    draw.rectangle([m, m + 78, m + 36, m + 82], fill=MARK)
    draw.text((m + 52, m + 62), category, font=f_eyebrow, fill=MARK)

    # Title — serif, up to 4 lines
    f_title = load_font(64, serif=True)
    y = m + 118
    title_w = w - m * 2 - 40
    for line in wrap_text(draw, title, f_title, title_w)[:4]:
        draw.text((m, y), line, font=f_title, fill=INK)
        y += 88

    # Summary — sans, up to 3 lines
    if summary:
        f_sum = load_font(25)
        y += 18
        for line in wrap_text(draw, summary, f_sum, title_w)[:3]:
            draw.text((m, y), line, font=f_sum, fill=BODY)
            y += 40

    # One takeaway as a ruled pull-quote (no boxes)
    if takeaways:
        f_q = load_font(23, serif=True)
        qy = min(y + 34, h - m - 120)
        hairline(draw, m, qy, m + 40)
        for line in wrap_text(draw, takeaways[0], f_q, title_w - 8)[:2]:
            draw.text((m, qy + 14), line, font=f_q, fill=BODY)
            qy += 34

    draw_footer(draw, w, h, m)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG", optimize=True)


def draw_slide_card(out_path: Path, step_label: str, heading: str, bullets: list[str],
                    issue: str, page_label: str, date_str: str) -> None:
    w, h = 900, 1200
    img = Image.new("RGB", (w, h), PAPER)
    draw = ImageDraw.Draw(img)
    m = 68

    draw_frame(draw, w, h, m, issue, date_str, page_label)

    f_step = load_font(20)
    draw.rectangle([m, m + 74, m + 32, m + 78], fill=MARK)
    draw.text((m + 46, m + 58), step_label, font=f_step, fill=MARK)

    f_h = load_font(46, serif=True)
    y = m + 112
    for line in wrap_text(draw, heading, f_h, w - m * 2)[:3]:
        draw.text((m, y), line, font=f_h, fill=INK)
        y += 62

    f_num = load_font(19)
    f_b = load_font(26)
    y += 26
    for idx, bullet in enumerate(bullets[:5], start=1):
        lines = wrap_text(draw, bullet, f_b, w - m * 2 - 60)[:4]
        block_h = len(lines) * 40
        if y + block_h > h - m - 110:
            break
        hairline(draw, m, y - 14, w - m)
        draw.text((m, y), f"{idx:02d}", font=f_num, fill=MUTED)
        by = y
        for line in lines:
            draw.text((m + 60, by), line, font=f_b, fill=INK)
            by += 40
        y = by + 30

    draw_footer(draw, w, h, m)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG", optimize=True)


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
            "fm": fm,
            "body": body,
        })

    # Issue numbers: per language, chronological (oldest = NO.001)
    issue_of: dict[str, str] = {}
    for lang in ("zh", "en"):
        group = sorted([r for r in records if r["lang"] == lang], key=lambda r: (r["date"], str(r["path"])))
        for i, r in enumerate(group, start=1):
            issue_of[str(r["path"])] = f"{i:03d}"

    count = 0
    for r in records:
        fm = r["fm"]
        lang = r["lang"]
        cat_key = str(fm.get("category", "indie-dev"))
        badge = CATEGORY_LABELS.get(cat_key, {}).get(lang, cat_key)
        title = str(fm.get("title", r["path"].stem))
        summary = str(fm.get("summary", ""))
        date_str = r["date"]
        issue = issue_of.get(str(r["path"]), "000")
        takeaways = [str(x) for x in fm.get("takeaways", [])]

        cover_out = PUBLIC_DIR / r["cover"].lstrip("/")
        draw_cover_card(cover_out, badge, title, summary, takeaways, date_str, issue)
        count += 1

        slides = fm.get("slides", [])
        if isinstance(slides, list) and len(slides) > 1:
            for s_idx, slide in enumerate(slides[1:], start=2):
                src = str(slide.get("src", "")).strip()
                caption = str(slide.get("caption", ""))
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
                    issue, f"{s_idx} / {len(slides)}", date_str,
                )
                count += 1

    print(f"Generated {count} note visual card(s).")


if __name__ == "__main__":
    main()
