import { Logger } from '@nestjs/common';

const logger = new Logger('HtmlToPdf');

/**
 * HTML → PDF partagé : Puppeteer (Chromium, fidèle) ; repli pdfkit (texte) si
 * indisponible. Même stratégie que PaymentsService.renderHtmlToPdf, extraite ici
 * pour être réutilisée (bordereau acheteur, décompte vendeur…).
 */
export async function renderHtmlToPdfBuffer(html: string): Promise<Buffer> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const puppeteer = require('puppeteer-core');
    const browser = await puppeteer.launch({
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'networkidle0' });
      const pdf = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
      });
      return Buffer.from(pdf);
    } finally {
      await browser.close();
    }
  } catch (e: any) {
    logger.warn(`puppeteer KO (${e?.message}) → repli pdfkit`);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const PDFDocument = require('pdfkit');
    return await new Promise<Buffer>((resolve) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      const text = String(html || '')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&[a-z]+;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      doc.fontSize(10).text(text.slice(0, 6000));
      doc.end();
    });
  }
}
