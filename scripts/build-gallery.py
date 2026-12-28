"""Build the public gallery and animated demo from captured helper frames.

Run from the repository root:
    python dsh-status-float/scripts/build-gallery.py

Inputs:
  assets/raw/*.png            captured from the production renderer; fictional balances
  settings-panel.webp         real DSH settings panel capture (cropped before reuse)
Outputs:
  assets/screenshots/01-working.png ... 06-settings.png
  assets/demo.gif
  settings-panel.webp         privacy-safe crop (panel only, no DSH workspace/sidebar)
"""
from __future__ import annotations

import math
import os
import stat
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "assets" / "raw"
OUT = ROOT / "assets" / "screenshots"
OUT.mkdir(parents=True, exist_ok=True)

FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_REGULAR = r"C:\Windows\Fonts\msyh.ttc"
FONT_LATIN_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
FONT_LATIN = r"C:\Windows\Fonts\segoeui.ttf"


def replaceable(path: Path) -> None:
    """Allow regeneration of generated assets even when copied read-only."""
    if path.exists():
        os.chmod(path, stat.S_IWRITE | stat.S_IREAD)

W, H = 1200, 420


def font(size: int, weight: str = "bold") -> ImageFont.FreeTypeFont:
    path = {
        "bold": FONT_BOLD,
        "regular": FONT_REGULAR,
        "latin-bold": FONT_LATIN_BOLD,
        "latin": FONT_LATIN,
    }[weight]
    return ImageFont.truetype(path, size)


def hex_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def vertical_gradient(size: tuple[int, int], top: str, bottom: str) -> Image.Image:
    w, h = size
    a, b = hex_rgb(top), hex_rgb(bottom)
    image = Image.new("RGB", size)
    pixels = image.load()
    for y in range(h):
        t = y / max(1, h - 1)
        eased = t * t * (3 - 2 * t)
        color = tuple(round(a[i] + (b[i] - a[i]) * eased) for i in range(3))
        for x in range(w):
            pixels[x, y] = color
    return image


def add_glow(image: Image.Image, center: tuple[int, int], radius: int, color: str, alpha: int) -> None:
    layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    cx, cy = center
    d.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=(*hex_rgb(color), alpha))
    layer = layer.filter(ImageFilter.GaussianBlur(radius // 2))
    image.alpha_composite(layer)


def add_grid(image: Image.Image, step: int = 32) -> None:
    layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for y in range(94, image.height - 24, step):
        for x in range(30, image.width - 16, step):
            d.point((x, y), fill=(255, 255, 255, 12))
    image.alpha_composite(layer)


def rounded_mask(size: tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=radius, fill=255)
    return mask


def draw_icon(image: Image.Image, xy: tuple[int, int], size: int = 44) -> None:
    x, y = xy
    layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle((x, y, x + size, y + size), radius=12, fill=(20, 25, 35, 255), outline=(255, 255, 255, 28), width=1)
    d.rounded_rectangle((x + 10, y + 15, x + 22, y + 18), radius=1, fill=(244, 246, 250, 240))
    d.rounded_rectangle((x + 10, y + 23, x + 18, y + 26), radius=1, fill=(139, 148, 163, 230))
    d.rounded_rectangle((x + 28, y + 13, x + 35, y + 28), radius=3, fill=hex_rgb("#ff6600") + (255,))
    image.alpha_composite(layer)


def pill(draw: ImageDraw.ImageDraw, xy: tuple[int, int], text: str, *, fill: tuple[int, int, int, int], color: tuple[int, int, int], fg: str, outline: tuple[int, int, int, int] | None = None) -> int:
    f = font(16, "bold")
    x, y = xy
    bbox = draw.textbbox((0, 0), text, font=f)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    pad_x, height = 16, 32
    draw.rounded_rectangle((x, y, x + tw + pad_x * 2, y + height), radius=16, fill=fill, outline=outline, width=1)
    draw.text((x + pad_x, y + (height - th) // 2 - bbox[1]), text, font=f, fill=hex_rgb(fg))
    return x + tw + pad_x * 2


def add_bar(image: Image.Image, raw_name: str, y: int, *, scale: int = 2) -> tuple[int, int]:
    raw = Image.open(RAW / raw_name).convert("RGBA")
    # capturePage adds a 1 px transparent border around the content; drop it.
    if raw.width > 4 and raw.height > 4:
        raw = raw.crop((1, 1, raw.width - 1, raw.height - 1))
    target = (raw.width * scale, raw.height * scale)
    bar = raw.resize(target, Image.Resampling.LANCZOS)
    x = (image.width - bar.width) // 2
    # Soft shadow for lift against the gallery background.
    shadow = Image.new("RGBA", image.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((x + 14, y + 18, x + bar.width - 14, y + bar.height + 12), radius=18, fill=(0, 0, 0, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    image.alpha_composite(shadow)
    image.alpha_composite(bar, (x, y))
    return x, bar.height


def base_canvas(accent: str) -> Image.Image:
    image = vertical_gradient((W, H), "#080c14", "#101827").convert("RGBA")
    add_glow(image, (1040, 170), 360, accent, 46)
    add_glow(image, (140, 410), 260, "#3486ff", 24)
    add_grid(image)
    draw_icon(image, (60, 38), 44)
    d = ImageDraw.Draw(image)
    d.text((116, 40), "DSH Status Float", font=font(26, "latin-bold"), fill=(246, 248, 252))
    d.text((118, 71), "全局对话状态浮窗", font=font(13, "regular"), fill=(148, 163, 184))
    # top-right product pill
    tag = "DeepSeek Harness  ·  Desktop Float"
    f = font(14, "latin")
    box = d.textbbox((0, 0), tag, font=f)
    tw = box[2] - box[0]
    d.rounded_rectangle((W - 60 - tw - 30, 43, W - 60, 75), radius=16, fill=(23, 32, 46, 255), outline=(55, 68, 88, 255), width=1)
    d.text((W - 60 - tw - 15, 50), tag, font=f, fill=(171, 185, 204))
    return image


def finish(image: Image.Image, accent: str, title: str, subtitle: str, footer: str, *, raw: str, bar_y: int, chips: list[str], progress: float | None = None) -> Image.Image:
    d = ImageDraw.Draw(image)
    # Title and subtitle.
    d.text((62, 112), title, font=font(38, "bold"), fill=(249, 250, 252))
    title_box = d.textbbox((62, 112), title, font=font(38, "bold"))
    # accent underline
    d.rounded_rectangle((title_box[2] + 16, 143, title_box[2] + 58, 147), radius=2, fill=hex_rgb(accent))
    d.text((64, 170), subtitle, font=font(18, "regular"), fill=(173, 187, 205))

    add_bar(image, raw, bar_y)
    d = ImageDraw.Draw(image)
    footer_y = H - 42
    d.text((64, footer_y), footer, font=font(13, "regular"), fill=(129, 146, 168))
    # Chips at bottom-right, from right to left.
    x = W - 60
    for text in reversed(chips):
        f = font(14, "bold")
        tw = d.textbbox((0, 0), text, font=f)[2]
        width = tw + 26
        x -= width
        d.rounded_rectangle((x, footer_y - 5, x + width, footer_y + 23), radius=14, fill=(22, 31, 45, 255), outline=(57, 70, 90, 255), width=1)
        d.text((x + 13, footer_y), text, font=f, fill=hex_rgb(accent))
        x -= 10
    if progress is not None:
        # 5-second countdown rail shown only for completed frames in the GIF.
        x0, x1, y = 64, W - 64, H - 15
        d.rounded_rectangle((x0, y, x1, y + 4), radius=2, fill=(48, 61, 80, 255))
        filled = x0 + round((x1 - x0) * max(0.0, min(1.0, progress)))
        if filled > x0:
            d.rounded_rectangle((x0, y, filled, y + 4), radius=2, fill=hex_rgb(accent))
    return image.convert("RGB")


def save_png(name: str, image: Image.Image) -> None:
    path = OUT / name
    replaceable(path)
    image.save(path, optimize=True)
    print("wrote", path.name, image.size, path.stat().st_size)


# 1) privacy-safe settings panel. The first run crops the real DSH capture;
# later runs reuse the already-cropped canonical panel, so regeneration is safe.
settings_path = ROOT / "settings-panel.webp"
settings_clean = ROOT / "assets" / "raw" / "settings-panel-clean.png"
settings_clean.parent.mkdir(parents=True, exist_ok=True)
if settings_clean.exists():
    card = Image.open(settings_clean).convert("RGB")
else:
    source = Image.open(settings_path).convert("RGB")
    card = source.crop((1469, 455, 1737, 825)) if source.width > 800 else source
if card.size != (536, 740):
    card = card.resize((536, 740), Image.Resampling.LANCZOS)
replaceable(settings_clean)
card.save(settings_clean, optimize=True)
# Root README displays this clean card, not the user's DSH workspace.
replaceable(ROOT / "settings-panel.webp")
card.save(ROOT / "settings-panel.webp", "WEBP", quality=94, method=6, lossless=False)
print("wrote settings-panel.webp", card.size, (ROOT / "settings-panel.webp").stat().st_size)
card = card.resize((card.width * 2, card.height * 2), Image.Resampling.LANCZOS)

# 2) Static gallery cards.
SPECS = [
    ("01-working.png", "#ff7a1a", "工作中", "当前对话的最新一步，实时浮现在桌面最上层。", "演示数据 · 示例余额", "working-command.png", ["实时步骤", "余额概览", "始终置顶"], ["实时信息", "今日已用"]),
    ("02-completed.png", "#3bd184", "已完成", "一轮结束先报完成，停留 5 秒后自动回到空闲。", "演示数据 · 5 秒后自动回到「空闲」", "completed.png", ["已完成", "5 秒后空闲"], ["自动回落", "不打断下一轮"]),
    ("03-idle.png", "#9be7b8", "空闲", "没有任务时安静等待，不残留上一轮的进度文案。", "演示数据 · 空闲时显示「等待新的输入」", "idle.png", ["空闲", "轻量等待"], ["提示", "不遮挡"]),
    ("04-compact.png", "#ffb15a", "仅首行模式", "关闭实时信息后自动收起第二行，余额与状态保持水平对齐。", "演示数据 · 设置中的自定义高度会保留，重新开启后恢复", "compact.png", ["自动收高", "保留余额"], ["首行", "状态"]),
    ("05-custom-color.png", "#ffd166", "实时字色可调", "只改变第二行实时信息的文字颜色，其他区域维持原有配色。", "演示数据 · 示例字色 #FFD166", "custom-color.png", ["任意 HEX 色", "只作用实时行"], ["实时", "自定义"]),
]
for filename, accent, title, subtitle, footer, raw, chips, _ in SPECS:
    canvas = base_canvas(accent)
    bar_y = 222 if raw != "compact.png" else 231
    image = finish(canvas, accent, title, subtitle, footer, raw=raw, bar_y=bar_y, chips=chips)
    save_png(filename, image)

# 3) Settings feature card.
SW, SH = 1200, 920
settings_canvas = vertical_gradient((SW, SH), "#080c14", "#101827").convert("RGBA")
add_glow(settings_canvas, (1040, 160), 360, "#4c8dff", 38)
add_glow(settings_canvas, (100, 780), 300, "#ff7a1a", 28)
add_grid(settings_canvas)
draw_icon(settings_canvas, (60, 38), 44)
d = ImageDraw.Draw(settings_canvas)
d.text((116, 40), "DSH Status Float", font=font(26, "latin-bold"), fill=(246, 248, 252))
d.text((118, 71), "全局对话状态浮窗", font=font(13, "regular"), fill=(148, 163, 184))
d.text((62, 124), "设置面板", font=font(38, "bold"), fill=(249, 250, 252))
d.text((64, 181), "透明度、尺寸、实时信息与字色，即时生效并自动保存。", font=font(18, "regular"), fill=(173, 187, 205))
# Panel preview with shadow.
panel_w = 414
ratio = panel_w / card.width
panel = card.resize((panel_w, round(card.height * ratio)), Image.Resampling.LANCZOS).convert("RGBA")
px, py = 96, 232
shadow = Image.new("RGBA", settings_canvas.size, (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle((px + 16, py + 22, px + panel.width + 16, py + panel.height + 22), radius=28, fill=(0, 0, 0, 170))
shadow = shadow.filter(ImageFilter.GaussianBlur(24))
settings_canvas.alpha_composite(shadow)
settings_canvas.alpha_composite(panel, (px, py))
d = ImageDraw.Draw(settings_canvas)
# Feature list on the right.
fx = 620
features = [
    ("01", "背景透明度", "10%–100% 只作用于浮窗底色；文字、余额和状态保持 100% 不透明。", "#70b7ff"),
    ("02", "宽度与高度", "宽度 240–2000 px、高度 40–160 px；高度保存两行布局的原始尺寸。", "#ffb15a"),
    ("03", "显示实时信息", "关掉后第二行自动收起，只留首行余额、今日已用与状态标签。", "#9be7b8"),
    ("04", "实时信息字色", "自由选择 HEX 字色，只影响第二行实时信息，默认 #FFFFFF。", "#ffd166"),
    ("05", "定位与恢复", "一键回到主屏右上角，也可恢复默认设置；所有更改即时保存。", "#ff8bb3"),
]
y = 235
for number, heading, desc, color in features:
    # Number badge.
    d.rounded_rectangle((fx, y, fx + 42, y + 42), radius=13, fill=(22, 31, 45, 255), outline=(55, 68, 87, 255), width=1)
    nf = font(15, "latin-bold")
    nb = d.textbbox((0, 0), number, font=nf)
    d.text((fx + 21 - (nb[2] - nb[0]) / 2, y + 21 - (nb[3] - nb[1]) / 2 - nb[1]), number, font=nf, fill=hex_rgb(color))
    d.text((fx + 60, y - 2), heading, font=font(21, "bold"), fill=(241, 245, 249))
    # Wrap description at a readable width.
    words = list(desc)
    lines, line = [], ""
    punctuation = "。，；：！？、）"
    for ch in words:
        if line and d.textlength(line + ch, font=font(16, "regular")) > 468 and ch not in punctuation:
            lines.append(line)
            line = ch
        else:
            line += ch
    if line:
        lines.append(line)
    for i, text in enumerate(lines):
        d.text((fx + 60, y + 31 + i * 25), text, font=font(16, "regular"), fill=(159, 174, 194))
    y += 112
d.text((64, SH - 42), "演示数据 · 设置截图仅保留面板区域，不包含工作区、会话名称或账户余额", font=font(13, "regular"), fill=(129, 146, 168))
save_png("06-settings.png", settings_canvas.convert("RGB"))

# 4) Animated demo. The real production renderer is captured at each state; the
# canvas around it is documentation chrome. Completed state holds for a real
# 5 seconds (five 1 s frames), with the progress rail counting down.
demo_specs: list[tuple[str, str, str, str, str, float | None, int]] = [
    ("idle.png", "#9be7b8", "空闲", "当前没有任务在运行，安静等待下一次输入。", "演示数据 · 空闲时显示「等待新的输入」", None, 1200),
    ("working-read.png", "#ff7a1a", "工作中", "正在读取文件 · README.md", "演示数据 · 当前对话的进展实时同步", None, 520),
    ("working-reason.png", "#ff7a1a", "工作中", "正在分析请求 · 设计浮窗样式", "演示数据 · 当前对话的进展实时同步", None, 520),
    ("working-command.png", "#ff7a1a", "工作中", "正在运行命令 · npm test", "演示数据 · 当前对话的进展实时同步", None, 650),
    ("working-code.png", "#ff7a1a", "工作中", "正在运行代码 · 更新状态机", "演示数据 · 当前对话的进展实时同步", None, 520),
    ("working-write.png", "#ff7a1a", "工作中", "正在写入文件 · client.js", "演示数据 · 当前对话的进展实时同步", None, 520),
]
for i, progress in enumerate([1.0, 0.8, 0.6, 0.4, 0.2]):
    demo_specs.append(("completed.png", "#3bd184", "已完成", "本轮已完成，5 秒后自动回到空闲。", "演示数据 · 完成状态保持 5 秒", progress, 1000))
demo_specs += [
    ("idle-again.png", "#9be7b8", "空闲", "状态自动回落，实时文案重置为「等待新的输入」。", "演示数据 · 新一轮开始时会直接回到工作中", None, 1500),
    ("compact.png", "#ffb15a", "仅首行模式", "关闭实时信息后自动收高，只留下余额、今日已用和状态。", "演示数据 · 重新开启实时信息后恢复所设高度", None, 1800),
    ("custom-color.png", "#ffd166", "实时字色可调", "第二行可换成任意 HEX 字色，其他区域保持原有配色。", "演示数据 · 示例字色 #FFD166", None, 1500),
    ("idle-again.png", "#9be7b8", "空闲", "安静等待下一次输入。", "演示数据 · 可在设置面板恢复默认外观", None, 1200),
]

gif_frames: list[Image.Image] = []
durations: list[int] = []
for raw, accent, title, subtitle, footer, progress, duration in demo_specs:
    canvas = base_canvas(accent)
    bar_y = 231 if raw == "compact.png" else 222
    frame = finish(canvas, accent, title, subtitle, footer, raw=raw, bar_y=bar_y, chips=["实时同步", "自动收高"] if raw == "compact.png" else ["实时同步", "始终置顶"], progress=progress)
    # One shared palette keeps the animated GIF compact and avoids dithering noise.
    gif_frames.append(frame.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))
    durations.append(duration)

gif_path = ROOT / "assets" / "demo.gif"
replaceable(gif_path)
gif_frames[0].save(
    gif_path,
    save_all=True,
    append_images=gif_frames[1:],
    duration=durations,
    loop=0,
    optimize=True,
    disposal=2,
)
print("wrote", gif_path.name, gif_path.stat().st_size, "durations", sum(durations), "ms")
