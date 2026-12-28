import jsPDF from 'jspdf';
import { format } from 'date-fns';
import type { Invoice, RestaurantSettings } from '@/types/database';

function getMerchant(invoice?: Partial<Invoice>, settings?: Partial<RestaurantSettings> | null) {
  const snap = invoice?.merchant_snapshot || {};
  return {
    name: snap.name || settings?.name || 'La Drizzle',
    address: snap.address || settings?.address || 'Configure address in Admin → Settings',
    phone: snap.phone || settings?.phone || '',
    gstin: snap.gstin || settings?.gstin || '',
    fssai: snap.fssai || settings?.fssai_number || '',
    licence: snap.licence_number || settings?.licence_number || '',
    upiVpa: snap.upi_vpa || settings?.upi_vpa || '',
    footer: snap.footer || settings?.receipt_footer || 'Thank you for dining with us!',
  };
}

/**
 * Generates an A4 PDF Tax Invoice strictly from persisted Invoice + InvoiceLine snapshots.
 */
export function generateInvoicePDF(invoice: Invoice, settings?: Partial<RestaurantSettings> | null) {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 18;
  const contentWidth = pageWidth - margin * 2;
  const m = getMerchant(invoice, settings);

  doc.setFillColor(27, 77, 62); // La Drizzle Forest Green
  doc.rect(0, 0, pageWidth, 8, 'F');

  doc.setFontSize(22);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(26, 29, 27);
  doc.text(m.name.toUpperCase(), pageWidth / 2, 22, { align: 'center' });

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(90, 90, 90);
  if (m.address) {
    const addrLines = doc.splitTextToSize(m.address, contentWidth - 20);
    doc.text(addrLines, pageWidth / 2, 28, { align: 'center' });
  }
  const metaLine = [
    m.phone ? `Ph: ${m.phone}` : '',
    m.gstin ? `GSTIN: ${m.gstin}` : '',
    m.fssai ? `FSSAI: ${m.fssai}` : '',
  ].filter(Boolean).join('  |  ');
  if (metaLine) doc.text(metaLine, pageWidth / 2, 38, { align: 'center' });

  doc.setDrawColor(210, 200, 185);
  doc.setLineWidth(0.4);
  doc.line(margin, 44, pageWidth - margin, 44);

  const invNo = invoice.display_number || `INV-${invoice.invoice_number}`;
  const issuedDate = invoice.issued_at || invoice.created_at;

  doc.setTextColor(26, 29, 27);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('TAX INVOICE', margin, 53);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Invoice No: ${invNo}`, margin, 60);
  doc.text(`Date: ${format(new Date(issuedDate), 'dd MMM yyyy, HH:mm')}`, margin, 65);
  doc.text(`Status: ${invoice.status.toUpperCase().replace('_', ' ')}`, pageWidth - margin, 60, { align: 'right' });
  if (invoice.customer_snapshot?.name) {
    doc.text(`Customer: ${invoice.customer_snapshot.name}`, pageWidth - margin, 65, { align: 'right' });
  }

  let yPos = 74;
  doc.setFillColor(245, 239, 230);
  doc.rect(margin, yPos - 5, contentWidth, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('ITEM', margin + 2, yPos);
  doc.text('QTY', pageWidth - 72, yPos, { align: 'center' });
  doc.text('RATE', pageWidth - 46, yPos, { align: 'right' });
  doc.text('AMOUNT', pageWidth - margin - 2, yPos, { align: 'right' });

  yPos += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);

  for (const line of invoice.invoice_lines || []) {
    const label = line.variant_name ? `${line.item_name} (${line.variant_name})` : line.item_name;
    const split = doc.splitTextToSize(label, 84);
    doc.text(split, margin + 2, yPos);
    doc.text(String(line.quantity), pageWidth - 72, yPos, { align: 'center' });
    doc.text(Number(line.unit_price).toFixed(2), pageWidth - 46, yPos, { align: 'right' });
    doc.text(Number(line.line_total).toFixed(2), pageWidth - margin - 2, yPos, { align: 'right' });
    yPos += split.length * 5.5 + 1.5;
    if (yPos > 250) {
      doc.addPage();
      yPos = 22;
    }
  }

  yPos += 4;
  doc.setDrawColor(210, 200, 185);
  doc.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 7;

  const row = (label: string, val: number, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 11 : 9);
    doc.text(label, pageWidth - 82, yPos);
    doc.text(`Rs. ${Number(val).toFixed(2)}`, pageWidth - margin - 2, yPos, { align: 'right' });
    yPos += bold ? 8 : 5.5;
  };

  row('Subtotal', invoice.subtotal);
  if (Number(invoice.discount) > 0) row('Discount', -Number(invoice.discount));
  if (Number(invoice.tax) > 0) row('Taxes', invoice.tax);
  if (Number(invoice.round_off) !== 0) row('Round Off', invoice.round_off);
  doc.line(pageWidth - 86, yPos - 2, pageWidth - margin, yPos - 2);
  yPos += 4;
  row('GRAND TOTAL', invoice.total, true);
  if (Number(invoice.tip_amount) > 0) row('Tip', invoice.tip_amount);

  if ((invoice.payments || []).length > 0) {
    yPos += 4;
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.text('PAYMENTS RECORDED', margin, yPos);
    yPos += 5;
    doc.setFont('helvetica', 'normal');
    for (const p of invoice.payments || []) {
      const refText = p.external_reference ? ` (${p.external_reference})` : '';
      const modeTag = p.source === 'gateway' ? 'Verified' : 'Manual';
      doc.text(`${p.method.toUpperCase()} — ${modeTag}${refText}`, margin, yPos);
      doc.text(`Rs. ${Number(p.amount).toFixed(2)}`, pageWidth - margin - 2, yPos, { align: 'right' });
      yPos += 5;
    }
  }

  yPos += 14;
  doc.setFontSize(9);
  doc.setFont('helvetica', 'italic');
  doc.setTextColor(90, 90, 90);
  doc.text(m.footer, pageWidth / 2, yPos, { align: 'center' });

  doc.save(`Invoice_${invNo.replace(/[^A-Za-z0-9-_]/g, '_')}.pdf`);
}

/**
 * Opens a clean 58mm / 80mm thermal receipt print window using browser print fallback.
 */
export function printThermalReceipt(invoice: Invoice, settings?: Partial<RestaurantSettings> | null, width: '58mm' | '80mm' = '80mm') {
  const m = getMerchant(invoice, settings);
  const invNo = invoice.display_number || `INV-${invoice.invoice_number}`;
  const dateStr = format(new Date(invoice.issued_at || invoice.created_at), 'dd/MM/yyyy HH:mm');
  const winWidth = width === '58mm' ? '220px' : '300px';

  const linesHtml = (invoice.invoice_lines || [])
    .map(
      (l) => `
      <tr>
        <td style="padding:2px 0;text-align:left;">${l.item_name}${l.variant_name ? ` (${l.variant_name})` : ''}<div style="font-size:10px;color:#555;">${l.quantity} x ${Number(l.unit_price).toFixed(2)}</div></td>
        <td style="padding:2px 0;text-align:right;vertical-align:top;">${Number(l.line_total).toFixed(2)}</td>
      </tr>`
    )
    .join('');

  const payHtml = (invoice.payments || [])
    .map(
      (p) => `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>${p.method.toUpperCase()} (${p.source === 'gateway' ? 'Verified' : 'Manual'})</span><span>₹${Number(p.amount).toFixed(2)}</span></div>`
    )
    .join('');

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Receipt ${invNo}</title>
<style>
  @page { size: ${width} auto; margin: 2mm; }
  body { font-family: 'Courier New', monospace; width: ${winWidth}; margin: 0 auto; padding: 8px; color: #000; font-size: 12px; }
  .center { text-align: center; }
  .hr { border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; }
  .row { display: flex; justify-content: space-between; margin: 2px 0; }
  .bold { font-weight: 700; }
</style>
</head>
<body>
  <div class="center">
    <div style="font-size:16px;font-weight:700;">${m.name.toUpperCase()}</div>
    ${m.address ? `<div style="font-size:10px;">${m.address}</div>` : ''}
    ${m.phone ? `<div style="font-size:10px;">Tel: ${m.phone}</div>` : ''}
    ${m.gstin ? `<div style="font-size:10px;">GSTIN: ${m.gstin}</div>` : ''}
    ${m.fssai ? `<div style="font-size:10px;">FSSAI: ${m.fssai}</div>` : ''}
  </div>
  <div class="hr"></div>
  <div class="row"><span>Bill: ${invNo}</span><span>${dateStr}</span></div>
  <div class="row"><span>Status: ${invoice.status.toUpperCase()}</span></div>
  <div class="hr"></div>
  <table>
    <tbody>${linesHtml}</tbody>
  </table>
  <div class="hr"></div>
  <div class="row"><span>Subtotal</span><span>₹${Number(invoice.subtotal).toFixed(2)}</span></div>
  ${Number(invoice.discount) > 0 ? `<div class="row"><span>Discount</span><span>-₹${Number(invoice.discount).toFixed(2)}</span></div>` : ''}
  ${Number(invoice.tax) > 0 ? `<div class="row"><span>Tax</span><span>₹${Number(invoice.tax).toFixed(2)}</span></div>` : ''}
  ${Number(invoice.round_off) !== 0 ? `<div class="row"><span>Round Off</span><span>₹${Number(invoice.round_off).toFixed(2)}</span></div>` : ''}
  <div class="row bold" style="font-size:14px;margin-top:4px;"><span>TOTAL</span><span>₹${Number(invoice.total).toFixed(2)}</span></div>
  ${Number(invoice.tip_amount) > 0 ? `<div class="row"><span>Tip</span><span>₹${Number(invoice.tip_amount).toFixed(2)}</span></div>` : ''}
  ${payHtml ? `<div class="hr"></div>${payHtml}` : ''}
  <div class="hr"></div>
  <div class="center" style="font-size:11px;margin-top:6px;">${m.footer}</div>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=380,height=640');
  if (w) {
    w.document.open();
    w.document.write(html);
    w.document.close();
  }
}

export interface ZReportData {
  dateLabel: string;
  invoiceCount: number;
  grossBilled: number;
  netCollections: number;
  refunds: number;
  discounts: number;
  tax: number;
  expenses: number;
  tenders: Array<{ method: string; amount: number; count: number }>;
  startingCash?: number;
  expectedCash?: number;
  declaredCash?: number;
}

export function generateZReportPDF(data: ZReportData, settings?: Partial<RestaurantSettings> | null) {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 18;

  doc.setFillColor(26, 29, 27);
  doc.rect(0, 0, pageWidth, 38, 'F');
  doc.setTextColor(250, 247, 242);
  doc.setFontSize(20);
  doc.setFont('helvetica', 'bold');
  doc.text((settings?.name || 'La Drizzle').toUpperCase(), margin, 19);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('END-OF-DAY Z-REPORT', margin, 29);
  doc.text(data.dateLabel, pageWidth - margin, 29, { align: 'right' });

  doc.setTextColor(26, 29, 27);
  let y = 52;
  const header = (title: string) => {
    y += 4;
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(title, margin, y);
    doc.setDrawColor(189, 133, 56);
    doc.line(margin, y + 2, pageWidth - margin, y + 2);
    y += 9;
  };
  const line = (label: string, val: string, bold = false) => {
    doc.setFontSize(10);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.text(label, margin, y);
    doc.text(val, pageWidth - margin, y, { align: 'right' });
    y += 7;
  };

  header('SALES & COLLECTIONS');
  line('Invoices Issued', String(data.invoiceCount));
  line('Gross Billed', `Rs. ${data.grossBilled.toFixed(2)}`);
  line('Discounts Given', `Rs. ${data.discounts.toFixed(2)}`);
  line('Taxes Collected', `Rs. ${data.tax.toFixed(2)}`);
  line('Net Collections', `Rs. ${data.netCollections.toFixed(2)}`, true);
  line('Refunds Issued', `Rs. ${data.refunds.toFixed(2)}`);
  line('Expenses Recorded', `Rs. ${data.expenses.toFixed(2)}`);

  header('TENDER BREAKDOWN');
  if (data.tenders.length === 0) {
    line('No payments recorded', 'Rs. 0.00');
  } else {
    data.tenders.forEach((t) => {
      line(`${t.method.toUpperCase()} (${t.count})`, `Rs. ${Number(t.amount).toFixed(2)}`);
    });
  }

  if (data.startingCash !== undefined && data.expectedCash !== undefined) {
    header('CASH RECONCILIATION');
    line('Opening Cash', `Rs. ${data.startingCash.toFixed(2)}`);
    line('Expected Closing Cash', `Rs. ${data.expectedCash.toFixed(2)}`);
    if (data.declaredCash !== undefined) {
      line('Declared Closing Cash', `Rs. ${data.declaredCash.toFixed(2)}`);
      const diff = data.declaredCash - data.expectedCash;
      line('Discrepancy', `${diff >= 0 ? '+' : ''}Rs. ${diff.toFixed(2)}`, true);
    }
  }

  doc.setFontSize(8);
  doc.setFont('helvetica', 'italic');
  doc.setTextColor(110, 110, 110);
  doc.text(`Generated ${format(new Date(), 'dd MMM yyyy HH:mm:ss')} (Asia/Kolkata)`, pageWidth / 2, 282, { align: 'center' });
  doc.save(`LaDrizzle_ZReport_${data.dateLabel.replace(/[^A-Za-z0-9]/g, '_')}.pdf`);
}
