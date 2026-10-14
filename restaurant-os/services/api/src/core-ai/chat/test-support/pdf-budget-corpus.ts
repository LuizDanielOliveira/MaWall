import { PDFDocument, PDFName, PDFNumber } from 'pdf-lib';

/** Synthetic, bounded, benign files; no downloaded/customer documents. */
export async function pdfBudgetCorpus() {
  const pages = await PDFDocument.create();
  for (let index = 0; index < 30; index++) pages.addPage();
  const references = await PDFDocument.create();
  references.addPage();
  for (let index = 0; index < 4_000; index++) {
    references.context.register(
      references.context.obj({
        Type: PDFName.of('AgencyFixture'),
        Value: PDFNumber.of(index),
      }),
    );
  }
  const complex = await PDFDocument.create();
  const page = complex.addPage([600, 800]);
  for (let index = 0; index < 10_000; index++) {
    page.drawRectangle({ x: index % 600, y: index % 800, width: 2, height: 2 });
  }
  for (const document of [pages, references, complex]) {
    const timestamp = new Date('2026-10-13T00:00:00.000Z');
    document.setCreationDate(timestamp);
    document.setModificationDate(timestamp);
  }
  return [
    {
      id: '30-pages-object-streams',
      bytes: Buffer.from(await pages.save({ useObjectStreams: true })),
      pages: 30,
    },
    {
      id: '4000-indirect-references',
      bytes: Buffer.from(await references.save({ useObjectStreams: true })),
      pages: 1,
    },
    {
      id: 'single-page-10000-vectors',
      bytes: Buffer.from(await complex.save({ useObjectStreams: false })),
      pages: 1,
    },
    {
      id: 'malformed-truncated',
      bytes: Buffer.from('%PDF-1.7\n1 0 obj << /Type /Page'),
      pages: null,
    },
  ];
}
