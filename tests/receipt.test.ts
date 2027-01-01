import { readFile } from 'node:fs/promises';
import type jsPDF from 'jspdf';
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
import { generateReceipt } from '@/lib/receipt';

const shop = { name: 'Ọlá Stores', receipt_footer: '' };
const data = {
  title: 'INVOICE',
  id: '12345678-0000-4000-8000-000000000000',
  customer_name: 'Ọlá',
  details: [],
  items: [{ product_name: 'Rice', quantity: 2, unit_price: 100 }],
  summary: [['BALANCE DUE', 200]] as [string, number][],
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    async (path: string) => new Response(await readFile(`public${path}`)),
  );
});

function font(doc: jsPDF, style: string) {
  doc.setFont('NotoSans', style);
  return doc.getFont();
}

it('uses a font that can draw the naira sign and Nigerian names', async () => {
  const doc = await generateReceipt(data, shop);
  for (const style of ['normal', 'bold']) {
    const glyphs = font(doc, style).metadata.cmap.unicode.codeMap;
    for (const letter of '₦ỌọẸẹṢṣáàńǹ')
      expect(glyphs[letter.codePointAt(0)!]).toBeGreaterThan(0);
  }
});

it('continues a long list on more pages', async () => {
  expect((await generateReceipt(data, shop)).getNumberOfPages()).toBe(1);
  const items = Array.from({ length: 60 }, (_, i) => ({
    product_name: `Product ${i}`,
    quantity: 1,
    unit_price: 10,
  }));
  expect(
    (await generateReceipt({ ...data, items }, shop)).getNumberOfPages(),
  ).toBe(3);
});
