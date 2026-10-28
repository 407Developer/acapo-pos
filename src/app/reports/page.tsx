'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { BarChart3, TrendingUp, TrendingDown, Package, DollarSign } from 'lucide-react';

type Account = {
  id: string;
  balance: number;
};

type Product = {
  id: string;
  name: string;
  sku: string;
  cost_price: number;
  sell_price: number;
  stock_quantity: number;
};

type TransactionItem = {
  product_name: string;
  quantity: number;
  unit_price: number;
  cost_price?: number;
};

type Transaction = {
  id: string;
  created_at: string;
  items: TransactionItem[];
  total: number;
};

type Expense = {
  amount: number;
  created_at: string;
};

export default function ReportsPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);

  const fetchData = useCallback(async () => {
    const { data: accData } = await supabase.from('accounts').select('*');
    if (accData) setAccounts(accData);

    const { data: prodData } = await supabase.from('products').select('*');
    if (prodData) setProducts(prodData);

    const { data: txRows } = await supabase
      .from('transactions')
      .select('*')
      .order('created_at', { ascending: false });

    if (txRows) {
      const txIds = txRows.map((t) => t.id);
      const { data: itemRows } = await supabase
        .from('transaction_items')
        .select('*')
        .in('transaction_id', txIds);

      const itemsByTx: Record<string, TransactionItem[]> = {};
      if (itemRows) {
        for (const item of itemRows) {
          if (!itemsByTx[item.transaction_id]) itemsByTx[item.transaction_id] = [];
          itemsByTx[item.transaction_id].push({
            product_name: item.product_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
          });
        }
      }

      const grouped = txRows.map((tx) => {
        const items = itemsByTx[tx.id] || [];
        const total = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
        return { id: tx.id, created_at: tx.created_at, items, total };
      });
      setTransactions(grouped);
    }

    const { data: expData } = await supabase.from('expenses').select('amount, created_at');
    if (expData) setExpenses(expData);
  }, []);

  useEffect(() => {
    async function run() {
      await fetchData();
    }
    run();
  }, [fetchData]);

  const accMap = Object.fromEntries(accounts.map((a) => [a.id, a.balance]));
  const totalRevenue = accMap['ACC_1'] || 0;
  const retainedProfit = accMap['ACC_2B'] || 0;
  const expenseReserve = accMap['ACC_3'] || 0;

  const inventoryValue = products.reduce((sum, p) => sum + p.cost_price * p.stock_quantity, 0);
  const inventoryCost = products.reduce((sum, p) => sum + p.cost_price, 0);
  const grossProfit = totalRevenue - inventoryCost;
  const profitMargin = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
  const totalExpenseSpent = expenses.reduce((sum, e) => sum + e.amount, 0);
  const expenseRatio = totalRevenue > 0 ? (totalExpenseSpent / totalRevenue) * 100 : 0;

  const productSales: Record<string, { qty: number; revenue: number }> = {};
  for (const tx of transactions) {
    for (const item of tx.items) {
      if (!productSales[item.product_name]) productSales[item.product_name] = { qty: 0, revenue: 0 };
      productSales[item.product_name].qty += item.quantity;
      productSales[item.product_name].revenue += item.unit_price * item.quantity;
    }
  }
  const topProducts = Object.entries(productSales)
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .slice(0, 5);

  const lowStock = products.filter((p) => p.stock_quantity < 5);

  const monthlyRevenue: Record<string, number> = {};
  for (const tx of transactions) {
    const month = new Date(tx.created_at).toLocaleDateString('en-NG', { year: 'numeric', month: 'short' });
    monthlyRevenue[month] = (monthlyRevenue[month] || 0) + tx.total;
  }

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
        <BarChart3 className="w-6 h-6" />
        Reports & KPIs
      </h1>

      {/* Financial Overview */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="bg-white rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500 mb-1">Total Revenue</p>
          <p className="text-2xl font-bold text-blue-600">₦{totalRevenue.toLocaleString()}</p>
        </div>
        <div className="bg-white rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500 mb-1">Gross Profit</p>
          <p className="text-2xl font-bold text-green-600">₦{grossProfit.toLocaleString()}</p>
        </div>
        <div className="bg-white rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500 mb-1">Retained Profit</p>
          <p className="text-2xl font-bold text-purple-600">₦{retainedProfit.toLocaleString()}</p>
        </div>
        <div className="bg-white rounded-xl shadow-md p-5">
          <p className="text-sm text-gray-500 mb-1">Expense Reserve</p>
          <p className="text-2xl font-bold text-orange-600">₦{expenseReserve.toLocaleString()}</p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="bg-white rounded-xl shadow-md p-5">
          <div className="flex items-center gap-2 mb-2">
            <TrendingUp className="w-4 h-4 text-green-500" />
            <p className="text-sm text-gray-500">Profit Margin</p>
          </div>
          <p className="text-xl font-bold text-gray-900">{profitMargin.toFixed(1)}%</p>
        </div>
        <div className="bg-white rounded-xl shadow-md p-5">
          <div className="flex items-center gap-2 mb-2">
            <TrendingDown className="w-4 h-4 text-orange-500" />
            <p className="text-sm text-gray-500">Expense Ratio</p>
          </div>
          <p className="text-xl font-bold text-gray-900">{expenseRatio.toFixed(1)}%</p>
        </div>
        <div className="bg-white rounded-xl shadow-md p-5">
          <div className="flex items-center gap-2 mb-2">
            <Package className="w-4 h-4 text-blue-500" />
            <p className="text-sm text-gray-500">Inventory Value</p>
          </div>
          <p className="text-xl font-bold text-gray-900">₦{inventoryValue.toLocaleString()}</p>
        </div>
        <div className="bg-white rounded-xl shadow-md p-5">
          <div className="flex items-center gap-2 mb-2">
            <DollarSign className="w-4 h-4 text-purple-500" />
            <p className="text-sm text-gray-500">Avg. Transaction</p>
          </div>
          <p className="text-xl font-bold text-gray-900">
            ₦{(transactions.length > 0 ? totalRevenue / transactions.length : 0).toLocaleString(undefined, {
              maximumFractionDigits: 0,
            })}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        {/* Top Products */}
        <div className="bg-white rounded-xl shadow-md p-5">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Top Products by Revenue</h2>
          {topProducts.length === 0 ? (
            <p className="text-gray-500 text-center py-4">No sales data</p>
          ) : (
            <div className="space-y-3">
              {topProducts.map(([name, data], idx) => (
                <div key={name} className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-bold text-gray-400 w-5">{idx + 1}.</span>
                    <span className="font-medium text-gray-900">{name}</span>
                  </div>
                  <div className="text-right">
                    <span className="font-semibold text-gray-900">₦{data.revenue.toLocaleString()}</span>
                    <span className="text-xs text-gray-500 ml-2">({data.qty} sold)</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Low Stock Alerts */}
        <div className="bg-white rounded-xl shadow-md p-5">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">
            Low Stock Alerts
            {lowStock.length > 0 && (
              <span className="ml-2 px-2 py-0.5 bg-red-100 text-red-800 rounded-full text-xs font-medium">
                {lowStock.length}
              </span>
            )}
          </h2>
          {lowStock.length === 0 ? (
            <p className="text-green-600 text-center py-4">All products are well-stocked</p>
          ) : (
            <div className="space-y-3">
              {lowStock.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2 border-b border-gray-100">
                  <div>
                    <p className="font-medium text-gray-900">{p.name}</p>
                    <p className="text-xs text-gray-500">{p.sku}</p>
                  </div>
                  <span className="px-2 py-1 bg-red-100 text-red-800 rounded-full text-xs font-bold">
                    {p.stock_quantity} left
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Monthly Revenue */}
      <div className="bg-white rounded-xl shadow-md p-5">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Revenue by Month</h2>
        {Object.keys(monthlyRevenue).length === 0 ? (
          <p className="text-gray-500 text-center py-4">No revenue data</p>
        ) : (
          <div className="space-y-3">
            {Object.entries(monthlyRevenue)
              .sort((a, b) => b[1] - a[1])
              .map(([month, revenue]) => (
                <div key={month} className="flex items-center justify-between">
                  <span className="font-medium text-gray-900">{month}</span>
                  <div className="flex items-center gap-4">
                    <div className="w-48 bg-gray-100 rounded-full h-3">
                      <div
                        className="bg-blue-500 h-3 rounded-full"
                        style={{
                          width: `${Math.min((revenue / Math.max(...Object.values(monthlyRevenue))) * 100, 100)}%`,
                        }}
                      />
                    </div>
                    <span className="font-semibold text-gray-900 w-24 text-right">₦{revenue.toLocaleString()}</span>
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
