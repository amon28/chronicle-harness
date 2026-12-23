/** A small PDF, a page per entry: '' draws a grey box and no text (what a scan looks like to pdf.js), else that text. */
export function makePdf(pages) {
  const objs = [null, '<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  for (const text of pages) {
    // in short lines: pdf.js leaves out text that runs off the page
    const lines = text.match(/.{1,25}/g) || [];
    const body = text ? `BT /F1 12 Tf 14 TL 20 280 Td ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET` : '0.5 g 20 20 100 100 re f';
    objs.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objs.length - 1} 0 R >>`);
    kids.push(`${objs.length - 1} 0 R`);
  }
  objs[2] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  let out = '%PDF-1.4\n';
  const at = [];
  for (let i = 1; i < objs.length; i++) {
    at[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${at.slice(1).map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
