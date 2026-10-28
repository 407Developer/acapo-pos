'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { ShoppingCart, Download } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { downloadReceipt } from '@/lib/receipt';

type Product = {
  id: string;
  name: string;
  sku: string;
  cost_price: number;
  sell_price: number;
  stock_quantity: number;
};

export default function PosPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedProduct, setSelectedProduct] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [customerName, setCustomerName] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string; txId?: string } | null>(null);

  useEffect(() => {
    async function fetchProducts() {
      const { data } = await supabase.from('products').select('*').order('name');
      if (data) setProducts(data);
    }
    fetchProducts();
  }, []);

  async function handleCheckout() {
    const qty = parseInt(quantity);
    if (!selectedProduct || isNaN(qty) || qty <= 0) {
      setMessage({ type: 'error', text: 'Please select a product and valid quantity' });
      return;
    }
    if (!customerName.trim()) {
      setMessage({ type: 'error', text: 'Customer name is required' });
      return;
    }

    setLoading(true);
    setMessage(null);

    const { data, error } = await supabase.rpc('process_checkout', {
      p_product_id: selectedProduct,
      p_quantity: qty,
      p_customer_name: customerName.trim(),
    });

    if (error) {
      setMessage({ type: 'error', text: error.message });
    } else {
      setMessage({ type: 'success', text: 'Sale processed successfully!', txId: data as string });
      setSelectedProduct('');
      setQuantity('1');
      setCustomerName('');

      const { data: txRows } = await supabase
        .from('transactions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(1);

      if (txRows && txRows.length > 0) {
        const tx = txRows[0];
        const { data: itemRows } = await supabase
          .from('transaction_items')
          .select('*')
          .eq('transaction_id', tx.id);

        if (itemRows) {
          const items = itemRows.map((i) => ({
            product_name: i.product_name,
            quantity: i.quantity,
            unit_price: i.unit_price,
          }));
          const total = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);

          downloadReceipt({
            customer_name: tx.customer_name,
            items,
            total,
            date: new Date(tx.created_at).toLocaleString(),
            transaction_id: tx.id,
          });
        }
      }

      const { data: updatedProducts } = await supabase.from('products').select('*').order('name');
      if (updatedProducts) setProducts(updatedProducts);
    }
    setLoading(false);
  }

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
        <ShoppingCart className="w-6 h-6" />
        POS Checkout
      </h1>

      {message && (
        <div
          className={twMerge(
            'mb-6 p-4 rounded-lg flex items-center gap-2',
            message.type === 'success' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
          )}
        >
          {message.text}
          {message.type === 'success' && (
            <Download className="w-4 h-4 ml-2" />
          )}
        </div>
      )}

      <div className="bg-white rounded-xl shadow-md p-6 max-w-2xl">
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Customer Name</label>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="e.g. Mr. Doe"
              className="w-full border border-gray-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Product</label>
            <select
              value={selectedProduct}
              onChange={(e) => setSelectedProduct(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Select a product</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name} — ₦{product.sell_price.toLocaleString()} (Stock: {product.stock_quantity})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Quantity</label>
            <input
              type="number"
              min="1"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {selectedProduct && (
            <div className="bg-gray-50 rounded-lg p-4">
              {(() => {
                const p = products.find((pr) => pr.id === selectedProduct);
                const qty = parseInt(quantity) || 0;
                if (!p) return null;
                return (
                  <div className="space-y-1 text-sm">
                    <div className="flex justify-between">
                      <span className="text-gray-600">Unit Price</span>
                      <span className="font-medium">₦{p.sell_price.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Quantity</span>
                      <span className="font-medium">{qty}</span>
                    </div>
                    <div className="flex justify-between border-t border-gray-200 pt-2 mt-2">
                      <span className="font-semibold text-gray-900">Total</span>
                      <span className="font-bold text-gray-900">
                        ₦{(p.sell_price * qty).toLocaleString()}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          <button
            onClick={handleCheckout}
            disabled={loading}
            className={twMerge(
              'w-full bg-blue-600 text-white py-3 rounded-lg font-medium text-lg transition-colors',
              loading ? 'opacity-50 cursor-not-allowed' : 'hover:bg-blue-700'
            )}
          >
            {loading ? 'Processing...' : 'Process Sale & Print Receipt'}
          </button>
        </div>
      </div>
    </div>
  );
}
