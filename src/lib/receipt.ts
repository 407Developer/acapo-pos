'use client';

import jsPDF from 'jspdf';
import { saveFile } from './app';
import { formatNaira } from './format';
import { loadOrganization } from './use-organization';

type ReceiptItem = {
  product_name: string;
  quantity: number;
  unit_price: number;
};

export type ReceiptData = {
  title: string;
  id: string;
  customer_name: string;
  details: string[];
  items: ReceiptItem[];
  summary: [label: string, amount: number][];
};

const left = 20;
const right = 190;
const bottom = 280;

async function addFont(doc: jsPDF, style: 'normal' | 'bold', file: string) {
  const response = await fetch(`/fonts/${file}`);
  if (!response.ok) throw new Error('Could not load the receipt font');
  const bytes = new Uint8Array(await response.arrayBuffer());
  doc.addFileToVFS(
    file,
    Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''),
  );
  doc.addFont(file, 'NotoSans', style);
}

export async function generateReceipt(
  data: ReceiptData,
  organization: { name: string; receipt_footer: string },
) {
  const doc = new jsPDF();
  await Promise.all([
    addFont(doc, 'normal', 'noto-sans-regular.ttf'),
    addFont(doc, 'bold', 'noto-sans-bold.ttf'),
  ]);
  const center = (left + right) / 2;
  let y = 25;

  function room(height: number) {
    if (y + height <= bottom) return false;
    doc.addPage();
    y = 25;
    return true;
  }

  function tableHeader() {
    doc.setFont('NotoSans', 'bold');
    doc.text('Item', left, y);
    doc.text('Qty', 120, y, { align: 'right' });
    doc.text('Price', 155, y, { align: 'right' });
    doc.text('Total', right, y, { align: 'right' });
    doc.line(left, y + 3, right, y + 3);
    doc.setFont('NotoSans', 'normal');
    y += 9;
  }

  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(20);
  const heading = doc.splitTextToSize(
    organization.name.normalize().toUpperCase(),
    right - left,
  );
  doc.text(heading, center, y, { align: 'center' });
  y += (heading.length - 1) * 8;
  doc.setFontSize(12);
  doc.text(data.title, center, y + 8, { align: 'center' });
  doc.setFontSize(9);
  doc.setFont('NotoSans', 'normal');
  doc.setLineWidth(0.3);
  y += 22;

  const details = [
    `Customer: ${data.customer_name}`,
    `Ref: ${data.id.slice(0, 8).toUpperCase()}`,
    ...data.details,
  ];
  for (const line of doc.splitTextToSize(
    details.join('\n').normalize(),
    right - left,
  )) {
    doc.text(line, left, y);
    y += 6;
  }
  y += 6;
  tableHeader();

  for (const item of data.items) {
    const name = doc.splitTextToSize(item.product_name.normalize(), 85);
    if (room(name.length * 5)) tableHeader();
    doc.text(name, left, y);
    doc.text(String(item.quantity), 120, y, { align: 'right' });
    doc.text(formatNaira(item.unit_price), 155, y, { align: 'right' });
    doc.text(formatNaira(item.unit_price * item.quantity), right, y, {
      align: 'right',
    });
    y += name.length * 5 + 3;
  }

  doc.setFontSize(8);
  const footer = doc.splitTextToSize(
    [organization.name, organization.receipt_footer]
      .filter(Boolean)
      .join(' — ')
      .normalize(),
    right - left,
  );
  doc.setFontSize(9);
  room(data.summary.length * 7 + 18 + footer.length * 4);
  doc.line(left, y - 2, right, y - 2);
  y += 5;
  data.summary.forEach(([label, amount], index) => {
    if (index === data.summary.length - 1) {
      doc.setFont('NotoSans', 'bold');
      doc.setFontSize(12);
    }
    doc.text(label, 155, y, { align: 'right' });
    doc.text(formatNaira(amount), right, y, { align: 'right' });
    y += 7;
  });

  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(8);
  doc.text('Thank you for your business!', center, y + 8, { align: 'center' });
  doc.text(footer, center, y + 13, { align: 'center' });

  return doc;
}

export async function downloadReceipt(data: ReceiptData) {
  const { data: organization } = await loadOrganization();
  if (!organization) throw new Error('Could not load your organization');
  const doc = await generateReceipt(data, organization);
  await saveFile(
    `${data.title.toLowerCase()}-${data.id.slice(0, 8)}.pdf`,
    doc.output('blob'),
  );
}
