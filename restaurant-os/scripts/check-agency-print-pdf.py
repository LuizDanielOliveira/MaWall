"""Extract every PDF, render every page with Poppler, verify row sentinels and QR."""
import argparse, json, re, subprocess, sys, unicodedata
from pathlib import Path
import pdfplumber
from PIL import Image, ImageOps, ImageDraw

p = argparse.ArgumentParser()
p.add_argument("directory", type=Path)
p.add_argument("--poppler", required=True, type=Path)
p.add_argument("--qr-module-dir", type=Path)
a = p.parse_args()
if a.qr_module_dir:
    sys.path.insert(0, str(a.qr_module_dir))
import zxingcpp
normalize = lambda s: re.sub(r"\s+", "", unicodedata.normalize("NFKC", s)).casefold()
receipt = json.loads((a.directory / "receipt.json").read_text(encoding="utf-8"))
results = []
thumbnails = []
for case in receipt["cases"]:
    path = Path(case["pdf"])
    prefix = a.directory / case["id"]
    subprocess.run([str(a.poppler / "pdftoppm.exe"), "-png", "-r", "130", str(path), str(prefix)], check=True, capture_output=True)
    with pdfplumber.open(path) as pdf:
        text = "\n".join(page.extract_text() or "" for page in pdf.pages)
        compact = normalize(text)
        flow = normalize("\n".join(page.extract_text(use_text_flow=True) or "" for page in pdf.pages))
        missing = [s for s in case["expectedText"] if normalize(s) not in compact and normalize(s) not in flow]
        rows = [f"ITEM{i:03d}" for i in range(1, case["itemCount"] + 1)]
        missing_rows = [s for s in rows if compact.count(normalize(s)) != 1]
        outside = [{"page": i+1, "text": c["text"], "x0": round(c["x0"], 2), "x1": round(c["x1"], 2)} for i, page in enumerate(pdf.pages) for c in page.chars if c["text"].strip() and (c["x0"] < -0.5 or c["x1"] > page.width + 0.5 or c["top"] < -0.5 or c["bottom"] > page.height + 0.5)]
        pages = len(pdf.pages)
    images = sorted(a.directory.glob(f'{case["id"]}-*.png'), key=lambda f: int(f.stem.rsplit("-", 1)[1]))
    qr_found = []
    for im in images:
        with Image.open(im) as image:
            if case["expectedQr"]:
                qr_found += [result.text for result in zxingcpp.read_barcodes(image)]
            thumb = Image.new("RGB", (245, 340), "#e3e3e3")
            fitted = ImageOps.contain(image.convert("RGB"), (233, 310))
            thumb.paste(fitted, ((245-fitted.width)//2, 23))
            ImageDraw.Draw(thumb).text((5, 4), im.stem, fill="black")
            thumbnails.append(thumb)
    errors = []
    if missing: errors.append("missing text nodes")
    if missing_rows: errors.append("missing or duplicated item sentinels")
    if outside: errors.append("glyphs outside PDF page")
    if case["expectedQr"] and case["expectedQr"] not in qr_found: errors.append("QR decode mismatch")
    results.append({"id": case["id"], "pages": pages, "missingText": missing, "missingRows": missing_rows, "outsideGlyphs": outside[:30], "outsideGlyphCount": len(outside), "qrDecoded": qr_found, "passed": not errors, "errors": errors})
    (a.directory / f'{case["id"]}.txt').write_text(text, encoding="utf-8")
    print(f'{case["id"]}: {pages} pages, missing={len(missing)}, rows={len(missing_rows)}, outside={len(outside)}, QR={len(qr_found)}')
for offset in range(0, len(thumbnails), 20):
    batch = thumbnails[offset:offset+20]
    sheet = Image.new("RGB", (245*5, 340*((len(batch)+4)//5)), "white")
    for i, thumb in enumerate(batch): sheet.paste(thumb, ((i%5)*245, (i//5)*340))
    sheet.save(a.directory / f"contact-{offset//20+1}.png")
summary = {"cases": len(results), "passed": sum(r["passed"] for r in results), "pages": sum(r["pages"] for r in results), "results": results, "visualReview": "pending manual image inspection", "decoder": "zxing-cpp 3.1.1", "renderer": "Poppler pdftoppm 130dpi"}
(a.directory / "validation.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
sys.exit(0 if all(r["passed"] for r in results) else 1)
