'use client';

import jsPDF from 'jspdf';

type ReceiptItem = {
  product_name: string;
  quantity: number;
  unit_price: number;
};

type ReceiptData = {
  customer_name: string;
  items: ReceiptItem[];
  total: number;
  date: string;
  transaction_id: string;
};

export function generateReceipt(data: ReceiptData) {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header
  doc.setFontSize(20);
  doc.setFont('helvetica', 'bold');
  doc.text('JOBON LTD', pageWidth / 2, 25, { align: 'center' });

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('POS Financial Controls', pageWidth / 2, 32, { align: 'center' });

  // Line
  doc.setDrawColor(0);
  doc.setLineWidth(0.5);
  doc.line(20, 38, pageWidth - 20, 38);

  // Transaction details
  doc.setFontSize(9);
  doc.text(`Date: ${data.date}`, 20, 48);
  doc.text(`Customer: ${data.customer_name}`, 20, 55);
  doc.text(`Ref: ${data.transaction_id.slice(0, 8).toUpperCase()}`, 20, 62);

  // Line
  doc.line(20, 68, pageWidth - 20, 68);

  // Table header
  let y = 78;
  doc.setFont('helvetica', 'bold');
  doc.text('Item', 20, y);
  doc.text('Qty', 110, y);
  doc.text('Price', 130, y);
  doc.text('Total', 160, y);

  doc.line(20, y + 3, pageWidth - 20, y + 3);

  // Items
  doc.setFont('helvetica', 'normal');
  y += 12;
  for (const item of data.items) {
    doc.text(item.product_name, 20, y);
    doc.text(String(item.quantity), 115, y);
    doc.text(`₦${item.unit_price.toLocaleString()}`, 130, y);
    doc.text(`₦${(item.unit_price * item.quantity).toLocaleString()}`, 155, y);
    y += 8;
  }

  // Total line
  doc.line(20, y, pageWidth - 20, y);
  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('TOTAL', 110, y);
  doc.text(`₦${data.total.toLocaleString()}`, 150, y);

  // Footer
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('Thank you for your business!', pageWidth / 2, y + 15, {
    align: 'center',
  });
  doc.text(
    'Jobon Ltd — Quality Materials, Trusted Service',
    pageWidth / 2,
    y + 22,
    { align: 'center' },
  );

  return doc;
}

export function downloadReceipt(data: ReceiptData) {
  const doc = generateReceipt(data);
  doc.save(`receipt-${data.transaction_id.slice(0, 8)}.pdf`);
}
