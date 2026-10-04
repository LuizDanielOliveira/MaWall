from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from pypdf import PdfReader

base = Path(__file__).resolve().parent
assets = base / 'qr-print-assets'
output = base / 'output' / 'pdf'
output.mkdir(parents=True, exist_ok=True)
target = output / 'design-qr-mesas-1-a-6.pdf'
width, height = A4
pdf = canvas.Canvas(str(target), pagesize=A4, pageCompression=1)
pdf.setTitle('Design - QR codes das mesas 1 a 6')
pdf.setAuthor('MaWall')
ink = HexColor('#20221F')
gold = HexColor('#C4870B')
muted = HexColor('#666A64')

for page in range(3):
    pdf.setFillColor(ink)
    pdf.setFont('Helvetica-Bold', 13)
    pdf.drawString(14 * mm, height - 13 * mm, 'DESIGN')
    pdf.setFillColor(muted)
    pdf.setFont('Helvetica', 9)
    pdf.drawRightString(width - 14 * mm, height - 13 * mm, 'QR codes das mesas')
    for slot in range(2):
        table = page * 2 + slot + 1
        image = assets / f'mesa-{table}.gif'
        if not image.is_file():
            raise ValueError(f'Missing visible QR image for table {table}')
        top = height - (21 + slot * 130) * mm
        bottom = top - 122 * mm
        pdf.setStrokeColor(HexColor('#DDE0D8'))
        pdf.setLineWidth(0.7)
        pdf.roundRect(12 * mm, bottom, width - 24 * mm, 122 * mm, 5 * mm, stroke=1, fill=0)
        pdf.setFillColor(gold)
        pdf.setFont('Helvetica-Bold', 26)
        pdf.drawCentredString(width / 2, top - 13 * mm, f'Mesa {table}')
        pdf.setFillColor(ink)
        pdf.setFont('Helvetica', 11)
        pdf.drawCentredString(width / 2, top - 20 * mm, 'Escaneie para fazer seu pedido')
        side = 80 * mm
        pdf.drawImage(ImageReader(str(image)), (width - side) / 2, top - 103 * mm,
                      width=side, height=side, preserveAspectRatio=True, mask='auto')
        pdf.setFont('Helvetica', 9.5)
        pdf.drawCentredString(width / 2, bottom + 11 * mm, 'Seu pedido fica vinculado a esta mesa.')
        pdf.setFillColor(muted)
        pdf.setFont('Helvetica', 8.5)
        pdf.drawCentredString(width / 2, bottom + 5 * mm, 'Precisa de ajuda? Chame o garçom.')
    pdf.setFont('Helvetica', 8)
    pdf.setFillColor(muted)
    pdf.drawString(14 * mm, 8 * mm, 'pedir.mawall.com.br  |  Imprima em tamanho real')
    pdf.drawRightString(width - 14 * mm, 8 * mm, f'{page + 1} / 3')
    pdf.showPage()
pdf.save()
reader = PdfReader(str(target))
assert len(reader.pages) == 3
for page in range(3):
    text = reader.pages[page].extract_text()
    assert f'Mesa {page * 2 + 1}' in text and f'Mesa {page * 2 + 2}' in text
print('Created 3-page printable PDF with all six UI-generated QR images.')
