'use client';
import { Button, PageSkeleton } from '@/components/Loading';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { Package, Plus, Edit2, Trash2, X } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

type Product = {
  id: string;
  name: string;
  sku: string;
  cost_price: number;
  sell_price: number;
  stock_quantity: number;
  created_at: string;
};

export default function InventoryPage() {
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [stock, setStock] = useState('');
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    fetchProducts();
  }, []);

  async function fetchProducts() {
    try {
      const { data } = await supabase
        .from('products')
        .select('*')
        .throwOnError()
        .order('name');
      if (data) setProducts(data);
    } catch (error) {
      setPageError(
        error instanceof Error
          ? error.message
          : String(
              error && typeof error === 'object' && 'message' in error
                ? error.message
                : 'Could not load this page',
            ),
      );
    } finally {
      setPageLoading(false);
    }
  }

  function openForm(product?: Product) {
    if (product) {
      setEditing(product);
      setName(product.name);
      setSku(product.sku);
      setCostPrice(String(product.cost_price));
      setSellPrice(String(product.sell_price));
      setStock(String(product.stock_quantity));
    } else {
      setEditing(null);
      setName('');
      setSku('');
      setCostPrice('');
      setSellPrice('');
      setStock('');
    }
    setShowForm(true);
  }

  async function handleSave() {
    if (!name || !sku || !costPrice || !sellPrice || !stock) {
      setMessage({ type: 'error', text: 'All fields are required' });
      return;
    }

    setLoading(true);
    setMessage(null);

    const payload = {
      name,
      sku,
      cost_price: parseFloat(costPrice),
      sell_price: parseFloat(sellPrice),
      stock_quantity: parseInt(stock),
    };

    if (editing) {
      // Physical stock changes use the adjustment workflow with a reason.
      const { stock_quantity: _stock, ...details } = payload;
      void _stock;
      const { error } = await supabase
        .from('products')
        .update(details)
        .eq('id', editing.id);
      if (error) {
        setMessage({ type: 'error', text: error.message });
      } else {
        setMessage({ type: 'success', text: 'Product updated' });
        setShowForm(false);
      }
    } else {
      const { error } = await supabase.from('products').insert(payload);
      if (error) {
        setMessage({ type: 'error', text: error.message });
      } else {
        setMessage({ type: 'success', text: 'Product added' });
        setShowForm(false);
      }
    }

    setLoading(false);
    fetchProducts();
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this product?')) return;
    setDeletingId(id);
    try {
      const { error } = await supabase.from('products').delete().eq('id', id);
      if (error) throw new Error(error.message);
      await fetchProducts();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Delete failed',
      });
    } finally {
      setDeletingId(null);
    }
  }

  if (pageLoading) return <PageSkeleton />;
  if (pageError)
    return (
      <div className="p-6">
        <p role="alert" className="text-red-700 mb-4">
          {pageError}
        </p>
        <Button
          className="border p-3 rounded-lg"
          onClick={() => window.location.reload()}
        >
          Retry loading
        </Button>
      </div>
    );
  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Package className="w-6 h-6" />
          Inventory
        </h1>
        <button
          onClick={() => openForm()}
          className="bg-blue-600 text-white px-4 py-2 rounded-lg font-medium flex items-center gap-2 hover:bg-blue-700"
        >
          <Plus className="w-4 h-4" /> Add Product
        </button>
      </div>

      {message && (
        <div
          className={twMerge(
            'mb-4 p-3 rounded-lg text-sm',
            message.type === 'success'
              ? 'bg-green-100 text-green-800'
              : 'bg-red-100 text-red-800',
          )}
        >
          {message.text}
        </div>
      )}

      <p className="text-sm text-slate-500 mb-4">
        Use Returns & Adjustments to change existing stock quantities with a
        recorded reason.
      </p>
      {/* Form Modal */}
      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-md">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold">
                {editing ? 'Edit Product' : 'Add Product'}
              </h3>
              <button
                aria-label="Close form"
                onClick={() => setShowForm(false)}
                className="p-1 hover:bg-gray-100 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                placeholder="Product name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <input
                type="text"
                placeholder="SKU (e.g. FLR-OAK-01)"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  placeholder="Cost price (₦)"
                  value={costPrice}
                  onChange={(e) => setCostPrice(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <input
                  type="number"
                  placeholder="Sell price (₦)"
                  value={sellPrice}
                  onChange={(e) => setSellPrice(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <input
                type="number"
                placeholder="Stock quantity"
                disabled={!!editing}
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <Button
                busy={loading}
                onClick={handleSave}
                disabled={loading}
                className="w-full bg-blue-600 text-white py-2.5 rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50"
              >
                {loading ? 'Saving...' : 'Save Product'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Product Table */}
      <div className="bg-white rounded-xl shadow-md overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50">
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                Name
              </th>
              <th className="text-left py-3 px-4 font-semibold text-gray-600 text-sm">
                SKU
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Cost
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Sell
              </th>
              <th className="text-right py-3 px-4 font-semibold text-gray-600 text-sm">
                Stock
              </th>
              <th className="text-center py-3 px-4 font-semibold text-gray-600 text-sm">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {products.map((product) => (
              <tr
                key={product.id}
                className="border-b border-gray-100 hover:bg-gray-50"
              >
                <td className="py-3 px-4 font-medium">{product.name}</td>
                <td className="py-3 px-4 text-gray-500 font-mono text-sm">
                  {product.sku}
                </td>
                <td className="py-3 px-4 text-right">
                  ₦{product.cost_price.toLocaleString()}
                </td>
                <td className="py-3 px-4 text-right">
                  ₦{product.sell_price.toLocaleString()}
                </td>
                <td className="py-3 px-4 text-right">
                  <span
                    className={twMerge(
                      'px-2 py-1 rounded-full text-xs font-medium',
                      product.stock_quantity < 5
                        ? 'bg-red-100 text-red-800'
                        : 'bg-green-100 text-green-800',
                    )}
                  >
                    {product.stock_quantity}
                  </span>
                </td>
                <td className="py-3 px-4 text-center">
                  <button
                    aria-label={`Edit ${product.name}`}
                    onClick={() => openForm(product)}
                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <Button
                    busy={deletingId === product.id}
                    aria-label={`Delete ${product.name}`}
                    onClick={() => handleDelete(product.id)}
                    className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded ml-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </td>
              </tr>
            ))}
            {products.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-gray-500">
                  No products yet. Add your first product.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
