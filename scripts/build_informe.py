"""Genera el Word del informe final desde docs/informe/INFORME_FINAL.md.

Usa el informe del Hito 2 como plantilla: conserva su portada (cambiando el hito
y la fecha), sus estilos, encabezados y pies de página, y escribe el cuerpo con
el mismo formato (párrafos Calibri 10, tablas con encabezado azul y filas
alternadas, código en Consolas azul, figuras numeradas). Solo biblioteca estándar.

Markdown admitido: # y ## (títulos), párrafos, "- " y "1. " (listas), tablas
con |, ![leyenda](ruta) (figura), **negrita**, *cursiva*, `código`, \\* (asterisco)
y "> PENDIENTE: ..." (párrafo resaltado en amarillo).

Uso: python scripts/build_informe.py [plantilla.docx] [salida.docx]
"""

from __future__ import annotations

import re
import struct
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs" / "informe" / "INFORME_FINAL.md"
TEMPLATE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "Informe_Hito2_Sismicidad_Chile.docx"
OUTPUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "Informe_Final_Sismicidad_Chile.docx"

COVER_REPLACEMENTS = {
    "Informe Hito 2": "Informe final",
    "11 de noviembre de 2026": "10 de diciembre de 2026",
}

TABLE_WIDTH = 9648  # dxa, igual que el Hito 2
MAX_IMAGE_CX = 5_940_000  # EMU: 16,5 cm
MAX_IMAGE_CY = 5_760_000  # EMU: 16 cm
EMU_PER_PX_96 = 9525
BLUE = "24436F"

# --- Texto en línea -------------------------------------------------------------
STAR = "\uE000"  # marcador para \*


def run(text: str, *, bold=False, italic=False, code=False, size=20, color="000000",
        highlight: str | None = None) -> str:
    if not text:
        return ""
    font = "Consolas" if code else "Calibri"
    if code:
        size, color = size - 2, BLUE
    props = (f'<w:rFonts w:ascii="{font}" w:hAnsi="{font}" w:cs="{font}"/>'
             f'<w:b w:val="{1 if bold else 0}"/><w:i w:val="{1 if italic else 0}"/>'
             f'<w:color w:val="{color}"/><w:sz w:val="{size}"/>'
             + (f'<w:highlight w:val="{highlight}"/>' if highlight else "")
             + '<w:lang w:val="es-CL"/>')
    text = escape(text.replace(STAR, "*"))
    return f'<w:r><w:rPr>{props}</w:rPr><w:t xml:space="preserve">{text}</w:t></w:r>'


TOKEN = re.compile(r"(\*\*.+?\*\*|`[^`]+`|\*[^*\s][^*]*?\*)")


def inline(text: str, *, size=20, color="000000", bold=False, highlight=None) -> str:
    text = text.replace("\\*", STAR)
    out = []
    for part in TOKEN.split(text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**") and len(part) > 4:
            out.append(inline(part[2:-2], size=size, color=color, bold=True, highlight=highlight))
        elif part.startswith("`") and part.endswith("`"):
            out.append(run(part[1:-1], code=True, size=size, bold=bold, highlight=highlight))
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            out.append(run(part[1:-1], italic=True, size=size, color=color, bold=bold, highlight=highlight))
        else:
            out.append(run(part, size=size, color=color, bold=bold, highlight=highlight))
    return "".join(out)


def paragraph(content: str, *, ppr: str = '<w:jc w:val="both"/>') -> str:
    return f"<w:p><w:pPr>{ppr}</w:pPr>{content}</w:p>"


def heading(level: int, text: str) -> str:
    style, size = ("Heading1", 24) if level == 1 else ("Heading2", 22)
    return paragraph(inline(text, size=size),
                     ppr=f'<w:pStyle w:val="{style}"/><w:keepNext/><w:keepLines/><w:pageBreakBefore w:val="0"/>')


def list_item(marker: str, text: str, hanging: int) -> str:
    return paragraph(run(f"{marker} ") + inline(text),
                     ppr=f'<w:spacing w:after="60"/><w:ind w:left="425" w:hanging="{hanging}"/><w:jc w:val="both"/>')


# --- Tablas ---------------------------------------------------------------------
NUMERIC = re.compile(r"^[\s\d.,%×=()+−\-–sBKMGb/≥≤pRz²~]*\d[\s\d.,%×=()+−\-–skmMBKGb/≥≤]*$")


def plain_len(text: str) -> int:
    return len(re.sub(r"[*`\\]", "", text))


def table(rows: list[list[str]]) -> str:
    header, body = rows[0], rows[1:]
    ncols = len(header)
    # Ancho de cada columna según su texto más largo (con tope), como mínimo 900 dxa.
    weights = []
    for c in range(ncols):
        longest = max(plain_len(r[c]) if c < len(r) else 0 for r in rows)
        weights.append(min(longest, 70) + 8)
    total = sum(weights)
    widths = [round(TABLE_WIDTH * w / total) for w in weights]
    # Mínimo por columna: que su palabra más larga quepa sin cortarse (~105 dxa por carácter).
    minimum = [max(700, 230 + 105 * max((plain_len(word) for r in rows if c < len(r) for word in r[c].split()), default=1))
               for c in range(ncols)]
    for _ in range(5):
        short = [c for c in range(ncols) if widths[c] < minimum[c]]
        if not short:
            break
        for c in short:
            widths[c] = minimum[c]
        free = [c for c in range(ncols) if c not in short and widths[c] > minimum[c]]
        excess = sum(widths) - TABLE_WIDTH
        room = sum(widths[c] - minimum[c] for c in free)
        for c in free:
            widths[c] -= round(excess * (widths[c] - minimum[c]) / room) if room else 0
    widths[-1] += TABLE_WIDTH - sum(widths)
    numeric = [all(NUMERIC.match(r[c].replace("**", "")) for r in body if c < len(r) and r[c].strip()) and c > 0
               for c in range(ncols)]

    margins = ('<w:tcMar><w:top w:w="100" w:type="dxa"/><w:start w:w="110" w:type="dxa"/>'
               '<w:bottom w:w="100" w:type="dxa"/><w:end w:w="110" w:type="dxa"/></w:tcMar>')

    # Se mantienen en una página solo las tablas bajas (altura estimada < 8 cm), para no dejar huecos.
    def row_lines(r):
        return max(-(-plain_len(r[c]) // max(1, (widths[c] - 220) // 100)) if c < len(r) else 1 for c in range(ncols))
    height_cm = sum(0.45 * row_lines(r) + 0.35 for r in rows)
    keep_together = height_cm < 8

    def cell(text: str, width: int, fill: str, *, head: bool, right: bool, last=False) -> str:
        jc = "right" if right else "left"
        keep = "<w:keepNext/>" if keep_together and not last else ""
        content = inline(text, size=19, color="FFFFFF" if head else "000000", bold=head)
        return (f'<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="{width}"/><w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>'
                f'{margins}<w:vAlign w:val="center"/></w:tcPr>'
                f'<w:p><w:pPr>{keep}<w:spacing w:after="0"/><w:jc w:val="{jc}"/></w:pPr>{content}</w:p></w:tc>')

    borders = "".join(f'<w:{side} w:val="single" w:sz="6" w:space="0" w:color="D9D9D9"/>'
                      for side in ("top", "left", "bottom", "right", "insideH", "insideV"))
    xml = [f'<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="{TABLE_WIDTH}"/><w:jc w:val="center"/>'
           f'<w:tblBorders>{borders}</w:tblBorders><w:tblLayout w:type="fixed"/>'
           '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>'
           '</w:tblPr><w:tblGrid>' + "".join(f'<w:gridCol w:w="{w}"/>' for w in widths) + "</w:tblGrid>"]
    xml.append('<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>'
               + "".join(cell(header[c], widths[c], BLUE, head=True, right=numeric[c]) for c in range(ncols)) + "</w:tr>")
    for i, r in enumerate(body):
        fill = "F2F5F9" if i % 2 == 0 else "FFFFFF"
        r = r + [""] * (ncols - len(r))
        xml.append('<w:tr><w:trPr><w:cantSplit/></w:trPr>'
                   + "".join(cell(r[c], widths[c], fill, head=False, right=numeric[c], last=i == len(body) - 1)
                             for c in range(ncols)) + "</w:tr>")
    xml.append("</w:tbl>")
    # Espacio después de la tabla.
    xml.append('<w:p><w:pPr><w:spacing w:after="60"/></w:pPr></w:p>')
    return "".join(xml)


def split_row(line: str) -> list[str]:
    line = line.strip().strip("|")
    cells, cur, i = [], "", 0
    while i < len(line):
        if line[i] == "\\" and i + 1 < len(line) and line[i + 1] == "|":
            cur += "|"; i += 2; continue
        if line[i] == "|":
            cells.append(cur.strip()); cur = ""; i += 1; continue
        cur += line[i]; i += 1
    cells.append(cur.strip())
    return cells


# --- Figuras --------------------------------------------------------------------
def image_size(data: bytes) -> tuple[int, int]:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack(">II", data[16:24])
    i = 2  # JPEG: buscar el marcador SOF
    while i < len(data):
        if data[i] != 0xFF:
            i += 1; continue
        marker = data[i + 1]
        length = struct.unpack(">H", data[i + 2:i + 4])[0]
        if marker in (0xC0, 0xC1, 0xC2):
            h, w = struct.unpack(">HH", data[i + 5:i + 9])
            return w, h
        i += 2 + length
    raise ValueError("tamaño de imagen desconocido")


class Images:
    def __init__(self):
        self.items: list[tuple[str, str, bytes]] = []  # (rId, nombre en media, bytes)

    def add(self, path: Path) -> tuple[str, int, int, int]:
        data = path.read_bytes()
        n = len(self.items) + 1
        rid = f"rId{200 + n}"
        name = f"inf_{n:02d}{path.suffix.lower()}"
        self.items.append((rid, name, data))
        w, h = image_size(data)
        cx = MAX_IMAGE_CX
        cy = round(cx * h / w)
        if cy > MAX_IMAGE_CY:
            cy = MAX_IMAGE_CY
            cx = round(cy * w / h)
        return rid, n, cx, cy


def figure(images: Images, path: Path, caption: str, number: int) -> str:
    rid, n, cx, cy = images.add(path)
    pic_id = 1000 + n
    drawing = (
        f'<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
        f'<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
        f'<wp:docPr id="{pic_id}" name="Figura {number}"/>'
        '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>'
        '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:nvPicPr><pic:cNvPr id="{pic_id}" name="{escape(path.name)}"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>'
        '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>')
    image_p = paragraph(drawing, ppr='<w:keepNext/><w:spacing w:before="120" w:after="60"/><w:jc w:val="center"/>')
    caption_p = paragraph(inline(f"Figura {number} {caption}", size=18), ppr='<w:pStyle w:val="Caption"/><w:keepNext w:val="0"/>')
    return image_p + caption_p


# --- Documento ------------------------------------------------------------------
def body_from_markdown(md: str, images: Images) -> str:
    md = re.sub(r"<!--.*?-->", "", md, flags=re.S)
    lines = md.splitlines()
    out, para = [], []
    figures = 0

    left = False  # las referencias van alineadas a la izquierda (URLs largas)

    def flush():
        if para:
            jc = "left" if left else "both"
            text = " ".join(para)
            keep = "<w:keepNext/>" if re.fullmatch(r"\*\*[^*]+\*\*", text) or text.endswith(":") else ""
            out.append(paragraph(inline(text), ppr=f'{keep}<w:jc w:val="{jc}"/>'))
            para.clear()

    i = 0
    while i < len(lines):
        line = lines[i].rstrip()
        stripped = line.strip()
        if not stripped:
            flush(); i += 1; continue
        if stripped.startswith("# ") or stripped.startswith("## "):
            flush()
            level = 1 if stripped.startswith("# ") else 2
            if level == 1:
                left = "Referencias" in stripped
            out.append(heading(level, stripped.split(" ", 1)[1]))
        elif stripped.startswith("|"):
            flush()
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                if not re.match(r"^\|[\s:\-|]+\|$", lines[i].strip()):
                    rows.append(split_row(lines[i]))
                i += 1
            out.append(table(rows))
            continue
        elif m := re.match(r"^!\[(.+)\]\((.+)\)$", stripped):
            flush()
            figures += 1
            caption = m.group(1).replace("\\*", STAR)
            out.append(figure(images, (SOURCE.parent / m.group(2)).resolve(), caption, figures))
        elif stripped.startswith("> "):
            flush()
            text = stripped[2:]
            out.append(paragraph(inline(text, highlight="yellow"),
                                 ppr='<w:spacing w:before="60" w:after="120"/><w:jc w:val="both"/>'))
        elif stripped.startswith("- "):
            flush()
            out.append(list_item("•", stripped[2:], 198))
        elif m := re.match(r"^(\d+)\. (.+)$", stripped):
            flush()
            out.append(list_item(f"{m.group(1)}.", m.group(2), 227))
        else:
            para.append(stripped)
        i += 1
    flush()
    return "".join(out)


def main() -> None:
    images = Images()
    new_body = body_from_markdown(SOURCE.read_text(encoding="utf-8"), images)

    with zipfile.ZipFile(TEMPLATE) as z:
        files = {n: z.read(n) for n in z.namelist()}

    doc = files["word/document.xml"].decode("utf-8")
    start = doc.index("<w:body>") + len("<w:body>")
    end = doc.rindex("<w:sectPr")
    body = doc[start:end]
    # La portada termina en el párrafo que lleva el sectPr de la primera sección.
    cover_end = body.index("</w:sectPr></w:pPr></w:p>") + len("</w:sectPr></w:pPr></w:p>")
    cover = body[:cover_end]
    for old, new in COVER_REPLACEMENTS.items():
        assert old in cover, old
        cover = cover.replace(old, new)
    for ns in ("xmlns:wp=", "xmlns:r="):
        assert ns in doc[:doc.index("<w:body>")], f"falta {ns} en la plantilla"
    files["word/document.xml"] = (doc[:start] + cover + new_body + doc[end:]).encode("utf-8")

    # Relaciones: se quitan las imágenes del Hito 2 y se agregan las nuevas.
    rels = files["word/_rels/document.xml.rels"].decode("utf-8")
    for rid, target in re.findall(r'<Relationship Id="(rId\d+)" Type="[^"]+/image" Target="(media/[^"]+)"/>', rels):
        if f'r:embed="{rid}"' not in cover:
            rels = re.sub(rf'<Relationship Id="{rid}" [^>]+/>', "", rels)
            files.pop(f"word/{target}", None)
    new_rels = "".join(
        f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/{name}"/>'
        for rid, name, _ in images.items)
    files["word/_rels/document.xml.rels"] = rels.replace("</Relationships>", new_rels + "</Relationships>").encode("utf-8")
    for _, name, data in images.items:
        files[f"word/media/{name}"] = data

    core = files.get("docProps/core.xml")
    if core:
        files["docProps/core.xml"] = re.sub(rb"<dc:title>.*?</dc:title>", "<dc:title>Informe final</dc:title>".encode(), core)

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUTPUT, "w", zipfile.ZIP_DEFLATED) as z:
        for name in ["[Content_Types].xml"] + [n for n in files if n != "[Content_Types].xml"]:
            z.writestr(name, files[name])
    print(f"{OUTPUT.name}: {len(images.items)} figuras, {OUTPUT.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
