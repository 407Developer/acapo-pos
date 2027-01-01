'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Package, Plus, Edit2, Trash2 } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { Button, PageSkeleton } from '@/components/Loading';
import { Dialog } from '@/components/Dialog';
import { Field } from '@/components/Field';
import { LoadError, StaleNotice } from '@/components/LoadError';
import { isLowStock } from '@/lib/stock';
import { useLiveData } from '@/lib/use-live-data';

type Product = {
  id: string;
  name: string;
  sku: string;
  cost_price: number;
  sell_price: number;
  stock_quantity: number;
  created_at: string;
};

async function loadProducts() {
  const { data } = await supabase
    .from('products')
    .select('*')
    .throwOnError()
    .order('name');
  return data as Product[];
}

export default function InventoryPage() {
  const {
    data: products,
    error: loadError,
    refresh,
  } = useLiveData(loadProducts);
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
    setMessage(null);
    setShowForm(true);
  }

  function closeForm() {
    setMessage(null);
    setShowForm(false);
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
    void refresh();
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this product?')) return;
    setDeletingId(id);
    try {
      const { error } = await supabase.from('products').delete().eq('id', id);
      if (error) throw new Error(error.message);
      await refresh();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Delete failed',
      });
    } finally {
      setDeletingId(null);
    }
  }

  if (!products)
    return loadError ? <LoadError message={loadError} /> : <PageSkeleton />;
  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Package className="w-6 h-6" />
          Inventory
        </h1>
        <button
          onClick={() => openForm()}
          className="bg-primary text-white px-4 py-2 rounded-lg font-medium flex items-center gap-2 hover:bg-primary-hover"
        >
          <Plus className="w-4 h-4" /> Add Product
        </button>
      </div>

      {loadError && <StaleNotice />}
      {message && !showForm && (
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
        <Dialog
          title={editing ? 'Edit Product' : 'Add Product'}
          busy={loading}
          error={message?.text}
          onClose={closeForm}
        >
          <div className="space-y-3">
            <Field
              label="Product name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Field
              label="SKU (product code)"
              placeholder="e.g. FLR-OAK-01"
              type="text"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="Cost price (₦)"
                inputMode="decimal"
                type="number"
                value={costPrice}
                onChange={(e) => setCostPrice(e.target.value)}
              />
              <Field
                label="Sell price (₦)"
                inputMode="decimal"
                type="number"
                value={sellPrice}
                onChange={(e) => setSellPrice(e.target.value)}
              />
            </div>
            <Field
              label={
                editing
                  ? 'Stock quantity (change it in Returns & Adjustments)'
                  : 'Stock quantity'
              }
              inputMode="numeric"
              type="number"
              disabled={!!editing}
              value={stock}
              onChange={(e) => setStock(e.target.value)}
            />
            <div className="flex gap-3 pt-1">
              <Button
                busy={loading}
                onClick={handleSave}
                disabled={loading}
                className="flex-1 min-h-11 bg-primary text-white px-4 py-2 rounded-lg font-medium hover:bg-primary-hover disabled:opacity-50"
              >
                {loading ? 'Saving...' : 'Save Product'}
              </Button>
              <Button
                disabled={loading}
                onClick={closeForm}
                className="flex-1 min-h-11 border rounded-lg px-4 py-2"
              >
                Cancel
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Product Table */}
      <div className="bg-surface rounded-xl shadow-md overflow-x-auto">
        <table className="w-full min-w-[640px]">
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
                      'whitespace-nowrap px-2 py-1 rounded-full text-xs font-medium',
                      isLowStock(product.stock_quantity)
                        ? 'bg-red-100 text-red-800'
                        : 'bg-green-100 text-green-800',
                    )}
                  >
                    {product.stock_quantity}
                    {isLowStock(product.stock_quantity) && ' · Low'}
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
