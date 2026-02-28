import jsPDF from 'jspdf';
import type { OrderWithItems } from '@/types/database';
import { format } from 'date-fns';

/**
 * GENERATE TAX INVOICE (BILL)
 */
export function generateBillPDF(order: OrderWithItems) {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 20;
  const contentWidth = pageWidth - (margin * 2);

  // 1. Restaurant Header
  doc.setFontSize(22);
  doc.setFont('helvetica', 'bold');
  doc.text('LA DRIZZLE', pageWidth / 2, 20, { align: 'center' });

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('A Rustic Bar cum Restaurant', pageWidth / 2, 26, { align: 'center' });
  doc.text('Malandighi-Shibpur-Joydev Kenduli Road, Malandighi, Durgapur, West Bengal 713212, India', pageWidth / 2, 31, { align: 'center' });
  doc.text('Ph: +91 9531699309 | +91 8670203635', pageWidth / 2, 36, { align: 'center' });

  doc.setLineWidth(0.5);
  doc.line(margin, 42, pageWidth - margin, 42);

  // 2. Invoice Meta Data
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('TAX INVOICE', margin, 52);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  const dateStr = format(new Date(order.created_at), 'dd/MM/yyyy HH:mm');
  const billNo = order.id.slice(0, 8).toUpperCase();

  doc.text(`Bill No: #${billNo}`, margin, 60);
  doc.text(`Date: ${dateStr}`, margin, 65);
  doc.text(`Table: ${order.table?.number || 'N/A'}`, pageWidth - margin, 60, { align: 'right' });

  // 3. Items Table Header
  let yPos = 75;
  doc.setFillColor(245, 245, 245);
  doc.rect(margin, yPos - 5, contentWidth, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text('ITEM DESCRIPTION', margin + 2, yPos);
  doc.text('QTY', pageWidth - 70, yPos, { align: 'center' });
  doc.text('PRICE', pageWidth - 45, yPos, { align: 'right' });
  doc.text('AMOUNT', pageWidth - margin - 2, yPos, { align: 'right' });

  // 4. Items List
  yPos += 8;
  doc.setFont('helvetica', 'normal');

  order.order_items.forEach((item) => {
    if (!item.is_void) {
      const itemName = item.variant_name
        ? `${item.menu_item?.name} (${item.variant_name})`
        : item.menu_item?.name || 'Unknown';

      const unitPrice = item.unit_price || item.menu_item?.price || 0;
      const totalItemPrice = unitPrice * item.quantity;

      // Handle long names
      const splitName = doc.splitTextToSize(itemName, 60);
      doc.text(splitName, margin + 2, yPos);

      doc.text(item.quantity.toString(), pageWidth - 70, yPos, { align: 'center' });
      doc.text(unitPrice.toFixed(2), pageWidth - 45, yPos, { align: 'right' });
      doc.text(totalItemPrice.toFixed(2), pageWidth - margin - 2, yPos, { align: 'right' });

      yPos += (splitName.length * 6);

      if (item.special_instructions) {
        doc.setFontSize(8);
        doc.setTextColor(100);
        doc.text(`* ${item.special_instructions}`, margin + 4, yPos - 3);
        doc.setFontSize(9);
        doc.setTextColor(0);
        yPos += 5;
      }
    }
  });

  // 5. Totals Section
  yPos += 5;
  doc.setDrawColor(200);
  doc.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 8;

  const addTotalRow = (label: string, value: number, isBold = false) => {
    doc.setFont('helvetica', isBold ? 'bold' : 'normal');
    if (isBold) doc.setFontSize(11);
    doc.text(label, pageWidth - 80, yPos);
    doc.text(`Rs. ${value.toFixed(2)}`, pageWidth - margin - 2, yPos, { align: 'right' });
    yPos += 6;
    doc.setFontSize(9);
  };

  addTotalRow('Subtotal', order.subtotal);
  if (order.discount_amount > 0) {
    addTotalRow(`Discount (${order.discount_type === 'percentage' ? order.discount_value + '%' : 'Flat'})`, -order.discount_amount);
  }
  if (order.cgst > 0) addTotalRow('CGST (2.5%)', order.cgst);
  if (order.sgst > 0) addTotalRow('SGST (2.5%)', order.sgst);

  yPos += 2;
  doc.setLineWidth(0.5);
  doc.line(pageWidth - 85, yPos, pageWidth - margin, yPos);
  yPos += 8;

  addTotalRow('GRAND TOTAL', order.total, true);

  // 6. Footer
  yPos += 20;
  doc.setFont('helvetica', 'italic');
  doc.text('Thank you for dining with us!', pageWidth / 2, yPos, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.text('Visit us again at La Drizzle', pageWidth / 2, yPos + 6, { align: 'center' });

  doc.save(`Invoice_${billNo}.pdf`);
}

/**
 * GENERATE Z-REPORT (END OF DAY)
 */
export function generateZReportPDF(
  totals: any,
  dateString: string,
  tillData?: { startingCash: number; actualCash: number; }
) {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 20;

  // Header Styling
  doc.setFillColor(33, 37, 41);
  doc.rect(0, 0, pageWidth, 40, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(22);
  doc.setFont('helvetica', 'bold');
  doc.text('LA DRIZZLE', margin, 20);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('MANAGEMENT Z-REPORT', margin, 30);
  doc.text(format(new Date(dateString), 'EEEE, dd MMM yyyy').toUpperCase(), pageWidth - margin, 30, { align: 'right' });

  doc.setTextColor(0);
  let yPos = 55;

  const addLine = (label: string, value: string, isBold = false) => {
    doc.setFontSize(10);
    doc.setFont('helvetica', isBold ? 'bold' : 'normal');
    doc.text(label, margin, yPos);
    doc.text(value, pageWidth - margin, yPos, { align: 'right' });
    yPos += 8;
  };

  // Sections
  const addHeader = (text: string) => {
    yPos += 5;
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(text, margin, yPos);
    doc.line(margin, yPos + 2, pageWidth - margin, yPos + 2);
    yPos += 10;
  };

  addHeader('SALES SUMMARY');
  addLine('Total Orders:', totals.orders.toString());
  addLine('Gross Revenue (Excl. Tax):', `Rs. ${(totals.revenue - totals.cgst - totals.sgst).toFixed(2)}`);
  addLine('Total Discounts:', `Rs. ${totals.discounts.toFixed(2)}`);
  addLine('Taxes (GST):', `Rs. ${(totals.cgst + totals.sgst).toFixed(2)}`);
  addLine('NET REVENUE:', `Rs. ${totals.revenue.toFixed(2)}`, true);

  addHeader('PAYMENT MODES');
  addLine('Cash:', `Rs. ${totals.cashRevenue.toFixed(2)}`);
  addLine('Card:', `Rs. ${totals.cardRevenue.toFixed(2)}`);
  addLine('UPI/Digital:', `Rs. ${totals.upiRevenue.toFixed(2)}`);

  if (tillData) {
    addHeader('CASH RECONCILIATION');
    const expected = tillData.startingCash + totals.cashRevenue;
    const diff = tillData.actualCash - expected;
    addLine('Opening Cash:', `Rs. ${tillData.startingCash.toFixed(2)}`);
    addLine('Expected Closing:', `Rs. ${expected.toFixed(2)}`);
    addLine('Actual Closing:', `Rs. ${tillData.actualCash.toFixed(2)}`);

    if (diff !== 0) {
      doc.setTextColor(diff < 0 ? 150 : 0, 0, 0);
      addLine('Discrepancy:', `Rs. ${diff.toFixed(2)}`, true);
      doc.setTextColor(0);
    } else {
      addLine('Drawer Status:', 'BALANCED', true);
    }
  }

  yPos = 280;
  doc.setFontSize(8);
  doc.setFont('helvetica', 'italic');
  doc.text(`System Generated Report: ${format(new Date(), 'dd/MM/yyyy HH:mm:ss')}`, pageWidth / 2, yPos, { align: 'center' });

  doc.save(`ZReport_${format(new Date(dateString), 'yyyyMMdd')}.pdf`);
}