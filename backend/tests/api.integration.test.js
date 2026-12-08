import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { startTestReplicaSet } from './helpers/replicaSetHarness.js';
import { validateJwtSecret } from '../config/env.js';
import { detectDbTopology, ensureInitialCEO } from '../config/db.js';
import app from '../app.js';
import User from '../models/User.js';
import Product from '../models/Product.js';
import Sale from '../models/Sale.js';
import Invoice from '../models/Invoice.js';
import Counter from '../models/Counter.js';
import { ActivityLog, LoginLog } from '../models/ActivityLog.js';
import { checkOverdueInvoices } from '../utils/alertScheduler.js';

process.env.NODE_ENV = 'test';
process.env.DISABLE_RATE_LIMIT = 'true';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters-long';

let replicaSet;
let httpServer;
let baseUrl;

const api = async (path, { method = 'GET', token, body } = {}) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, data: json };
};

const createUserDirect = async ({ name, email, password, role, isActive = true }) => {
  const user = new User({ name, email, password, role, isActive });
  await user.save();
  return user;
};

const loginUser = async (email, password) => {
  const res = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password }
  });
  assert.equal(res.status, 200, `Login failed: ${JSON.stringify(res.data)}`);
  return res.data;
};

before(async () => {
  replicaSet = await startTestReplicaSet();
  await mongoose.connect(replicaSet.uri);
  const topology = await detectDbTopology(mongoose.connection);
  assert.equal(topology.isReplicaSet, true, 'Test database must be a replica set');

  await new Promise((resolve) => {
    httpServer = app.listen(0, '127.0.0.1', () => {
      const { port } = httpServer.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
  if (replicaSet) {
    await replicaSet.stop();
  }
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Product.deleteMany({}),
    Sale.deleteMany({}),
    Invoice.deleteMany({}),
    Counter.deleteMany({}),
    ActivityLog.deleteMany({}),
    LoginLog.deleteMany({})
  ]);
});

test('JWT_SECRET validation enforces presence and production strength', () => {
  const originalSecret = process.env.JWT_SECRET;
  const originalEnv = process.env.NODE_ENV;
  try {
    process.env.JWT_SECRET = '';
    assert.throws(() => validateJwtSecret(), /required/);

    process.env.JWT_SECRET = 'secret';
    assert.throws(() => validateJwtSecret(), /insecure/);

    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'short-secret-123';
    assert.throws(() => validateJwtSecret(), /at least 32/);

    process.env.JWT_SECRET = 'a-very-strong-production-secret-over-32-chars!!';
    assert.equal(validateJwtSecret(), process.env.JWT_SECRET);
  } finally {
    process.env.JWT_SECRET = originalSecret;
    process.env.NODE_ENV = originalEnv;
  }
});

test('Initial CEO seeding requires explicit env configuration and skips weak defaults in production', async () => {
  const prevEmail = process.env.DEFAULT_CEO_EMAIL;
  const prevPass = process.env.DEFAULT_CEO_PASSWORD;
  const prevEnv = process.env.NODE_ENV;
  try {
    delete process.env.DEFAULT_CEO_EMAIL;
    delete process.env.DEFAULT_CEO_PASSWORD;
    const missing = await ensureInitialCEO();
    assert.equal(missing.created, false);
    assert.equal(missing.reason, 'missing_env');

    process.env.NODE_ENV = 'production';
    process.env.DEFAULT_CEO_EMAIL = 'ceo@fadila.com';
    process.env.DEFAULT_CEO_PASSWORD = 'Admin@123';
    const weak = await ensureInitialCEO();
    assert.equal(weak.created, false);
    assert.equal(weak.reason, 'weak_password');

    process.env.DEFAULT_CEO_PASSWORD = 'Strong!CeoPassword2026';
    const created = await ensureInitialCEO();
    assert.equal(created.created, true);
    const secondRun = await ensureInitialCEO();
    assert.equal(secondRun.created, false);
    assert.equal(secondRun.reason, 'ceo_exists');
  } finally {
    process.env.DEFAULT_CEO_EMAIL = prevEmail;
    process.env.DEFAULT_CEO_PASSWORD = prevPass;
    process.env.NODE_ENV = prevEnv;
  }
});

test('Authentication, protected routes, user activation, and password hashing on updates', async () => {
  await createUserDirect({
    name: 'Fadila CEO',
    email: 'ceo@fadila.test',
    password: 'Ceo@Password1!',
    role: 'ceo'
  });

  // Unauthenticated access denied
  const unauthRes = await api('/api/products');
  assert.equal(unauthRes.status, 401);

  const ceoLogin = await loginUser('ceo@fadila.test', 'Ceo@Password1!');
  assert.ok(ceoLogin.token);
  assert.equal(ceoLogin.user._id, ceoLogin.user.id);

  // /auth/me matches login user shape
  const meRes = await api('/api/auth/me', { token: ceoLogin.token });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.data._id, ceoLogin.user._id);

  // CEO creates Manager
  const regRes = await api('/api/auth/register', {
    method: 'POST',
    token: ceoLogin.token,
    body: {
      name: 'Shop Manager',
      email: 'manager@fadila.test',
      password: 'Mgr@Password1!',
      role: 'manager'
    }
  });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.data.password, undefined);
  const managerId = regRes.data._id;

  // Manager cannot access CEO-only user management routes or activity/delete routes
  const mgrLogin = await loginUser('manager@fadila.test', 'Mgr@Password1!');
  assert.equal((await api('/api/auth/users', { token: mgrLogin.token })).status, 403);
  assert.equal(
    (
      await api('/api/auth/register', {
        method: 'POST',
        token: mgrLogin.token,
        body: { name: 'X', email: 'x@fadila.test', password: 'Mgr@Password1!', role: 'manager' }
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api(`/api/auth/users/${managerId}`, {
        method: 'PUT',
        token: mgrLogin.token,
        body: { role: 'ceo' }
      })
    ).status,
    403
  );
  assert.equal(
    (await api(`/api/auth/users/${managerId}/toggle-status`, { method: 'PATCH', token: mgrLogin.token })).status,
    403
  );
  assert.equal(
    (
      await api(`/api/auth/users/${managerId}/reset-password`, {
        method: 'PATCH',
        token: mgrLogin.token,
        body: { newPassword: 'Mgr@Password2!' }
      })
    ).status,
    403
  );
  assert.equal((await api('/api/activities', { token: mgrLogin.token })).status, 403);
  assert.equal((await api('/api/activities/logins', { token: mgrLogin.token })).status, 403);
  assert.equal((await api('/api/activities/my-activity', { token: mgrLogin.token })).status, 200);
  assert.equal((await api('/api/activities/my-logins', { token: mgrLogin.token })).status, 200);

  // Password hashes never appear in user listing
  const ceoUsersList = await api('/api/auth/users', { token: ceoLogin.token });
  assert.equal(ceoUsersList.status, 200);
  for (const u of ceoUsersList.data) {
    assert.equal('password' in u, false);
  }

  // Deactivate Manager via PATCH /api/auth/users/:id/toggle-status
  const toggleOff = await api(`/api/auth/users/${managerId}/toggle-status`, {
    method: 'PATCH',
    token: ceoLogin.token
  });
  assert.equal(toggleOff.status, 200);
  assert.equal(toggleOff.data.isActive, false);

  // Deactivated manager token is blocked with 403
  const blockedMe = await api('/api/auth/me', { token: mgrLogin.token });
  assert.equal(blockedMe.status, 403);

  // Reactivate Manager
  const toggleOn = await api(`/api/auth/users/${managerId}/toggle-status`, {
    method: 'PATCH',
    token: ceoLogin.token
  });
  assert.equal(toggleOn.status, 200);
  assert.equal(toggleOn.data.isActive, true);

  // Update user password via PUT /api/auth/users/:id — must hash via pre-save hook
  const updateRes = await api(`/api/auth/users/${managerId}`, {
    method: 'PUT',
    token: ceoLogin.token,
    body: { name: 'Updated Manager', password: 'Mgr@NewPassword2!' }
  });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.data.password, undefined);

  const dbMgr = await User.findById(managerId);
  assert.ok(dbMgr.password.startsWith('$2b$') || dbMgr.password.startsWith('$2a$'));

  const reLogin = await loginUser('manager@fadila.test', 'Mgr@NewPassword2!');
  assert.ok(reLogin.token);

  // Reset password via PATCH /api/auth/users/:id/reset-password
  const resetRes = await api(`/api/auth/users/${managerId}/reset-password`, {
    method: 'PATCH',
    token: ceoLogin.token,
    body: { newPassword: 'Mgr@ResetPass3!' }
  });
  assert.equal(resetRes.status, 200);

  const afterResetLogin = await loginUser('manager@fadila.test', 'Mgr@ResetPass3!');
  assert.ok(afterResetLogin.token);
});

test('Role protection strips costPrice and profit from all Manager API responses', async () => {
  await createUserDirect({
    name: 'Fadila CEO',
    email: 'ceo@fadila.test',
    password: 'Ceo@Password1!',
    role: 'ceo'
  });
  await createUserDirect({
    name: 'Shop Manager',
    email: 'manager@fadila.test',
    password: 'Mgr@Password1!',
    role: 'manager'
  });

  const ceo = await loginUser('ceo@fadila.test', 'Ceo@Password1!');
  const mgr = await loginUser('manager@fadila.test', 'Mgr@Password1!');

  // Create product (low stock so it also appears in alerts)
  const prodRes = await api('/api/products', {
    method: 'POST',
    token: ceo.token,
    body: {
      name: 'Liquid Detergent 5L',
      category: 'Detergents',
      costPrice: 30,
      sellingPrice: 50,
      quantityInStock: 5,
      lowStockThreshold: 10,
      unit: 'L'
    }
  });
  assert.equal(prodRes.status, 201);
  const productId = prodRes.data._id;

  // Manager product endpoints must not expose costPrice
  const mgrProducts = await api('/api/products', { token: mgr.token });
  assert.equal(mgrProducts.status, 200);
  assert.equal('costPrice' in mgrProducts.data[0], false);

  const mgrSingle = await api(`/api/products/${productId}`, { token: mgr.token });
  assert.equal(mgrSingle.status, 200);
  assert.equal('costPrice' in mgrSingle.data, false);

  const mgrLowStock = await api('/api/products/alerts/low-stock', { token: mgr.token });
  assert.equal(mgrLowStock.status, 200);
  assert.equal('costPrice' in mgrLowStock.data[0], false);

  // Manager cannot overwrite costPrice
  await api(`/api/products/${productId}`, {
    method: 'PUT',
    token: mgr.token,
    body: { name: 'Liquid Detergent 5L', category: 'Detergents', costPrice: 1, sellingPrice: 52 }
  });
  const ceoProduct = await api(`/api/products/${productId}`, { token: ceo.token });
  assert.equal(ceoProduct.data.costPrice, 30);
  assert.equal(ceoProduct.data.sellingPrice, 52);

  // Record sale as CEO & as Manager (credit)
  await api('/api/sales/checkout', {
    method: 'POST',
    token: ceo.token,
    body: { items: [{ productId, quantitySold: 1, discount: 0 }], paymentType: 'cash' }
  });

  const mgrCheckout = await api('/api/sales/checkout', {
    method: 'POST',
    token: mgr.token,
    body: {
      items: [{ productId, quantitySold: 1, discount: 2 }],
      paymentType: 'credit',
      customerName: 'Ama Enterprise'
    }
  });
  assert.equal(mgrCheckout.status, 201);
  assert.equal('costPrice' in mgrCheckout.data.sales[0], false);
  assert.equal('profit' in mgrCheckout.data.sales[0], false);
  assert.equal('totalProfit' in mgrCheckout.data.invoice.totals, false);

  // Manager sales listing is scoped to own sales and omits profit/cost
  const mgrSales = await api('/api/sales', { token: mgr.token });
  assert.equal(mgrSales.status, 200);
  assert.equal(mgrSales.data.length, 1);
  assert.equal('profit' in mgrSales.data[0], false);
  assert.equal('costPrice' in mgrSales.data[0], false);

  const mgrTop = await api('/api/sales/top-products', { token: mgr.token });
  assert.equal('totalProfit' in mgrTop.data[0], false);

  // Manager report endpoints strip profit/cost & block profit-loss
  const today = new Date().toISOString().slice(0, 10);
  const mgrDash = await api('/api/reports/dashboard', { token: mgr.token });
  assert.equal('profit' in mgrDash.data.today, false);
  assert.equal('profit' in mgrDash.data.thisMonth, false);

  const mgrDaily = await api(`/api/reports/daily/${today}`, { token: mgr.token });
  assert.equal('totalProfit' in mgrDaily.data.summary, false);
  assert.equal('totalCost' in mgrDaily.data.summary, false);

  const mgrPL = await api(`/api/reports/profit-loss?startDate=${today}&endDate=${today}`, {
    token: mgr.token
  });
  assert.equal(mgrPL.status, 403);
});

test('Discount-aware financial calculations & precision agree across sales, dashboard, and reports', async () => {
  await createUserDirect({
    name: 'Fadila CEO',
    email: 'ceo@fadila.test',
    password: 'Ceo@Password1!',
    role: 'ceo'
  });
  const ceo = await loginUser('ceo@fadila.test', 'Ceo@Password1!');

  const p1 = (
    await api('/api/products', {
      method: 'POST',
      token: ceo.token,
      body: {
        name: 'Palm Kernel Oil',
        category: 'Chemicals',
        costPrice: 6.05,
        sellingPrice: 10.1,
        quantityInStock: 20,
        unit: 'L'
      }
    })
  ).data;

  const p2 = (
    await api('/api/products', {
      method: 'POST',
      token: ceo.token,
      body: {
        name: 'Caustic Soda',
        category: 'Chemicals',
        costPrice: 12.25,
        sellingPrice: 20.5,
        quantityInStock: 10,
        unit: 'kg'
      }
    })
  ).data;

  // Attempt to pass tampered client prices/totals (server must ignore)
  const checkoutRes = await api('/api/sales/checkout', {
    method: 'POST',
    token: ceo.token,
    body: {
      items: [
        { productId: p1._id, quantitySold: 3, discount: 0.15, unitPrice: 1, finalAmount: 1 },
        { productId: p2._id, quantitySold: 2, discount: 1.0, unitPrice: 1, profit: 999 }
      ],
      paymentType: 'cash',
      idempotencyKey: 'checkout-key-1'
    }
  });
  assert.equal(checkoutRes.status, 201);

  // Item 1: 10.10*3 = 30.30, discount 0.15 => final 30.15, cost 18.15 => profit 12.00
  // Item 2: 20.50*2 = 41.00, discount 1.00 => final 40.00, cost 24.50 => profit 15.50
  // Combined: gross = 71.30, discount = 1.15, net revenue = 70.15, cost = 42.65, profit = 27.50
  const [sale1, sale2] = checkoutRes.data.sales;
  assert.equal(sale1.finalAmount, 30.15);
  assert.equal(sale1.profit, 12);
  assert.equal(sale2.finalAmount, 40);
  assert.equal(sale2.profit, 15.5);

  // Idempotency replay returns existing records without creating duplicates
  const replayRes = await api('/api/sales/checkout', {
    method: 'POST',
    token: ceo.token,
    body: {
      items: [
        { productId: p1._id, quantitySold: 3, discount: 0.15 },
        { productId: p2._id, quantitySold: 2, discount: 1.0 }
      ],
      paymentType: 'cash',
      idempotencyKey: 'checkout-key-1'
    }
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.data.duplicate, true);
  assert.equal(await Sale.countDocuments(), 2);

  // Verify sale WITHOUT discount as well (10.10 * 1 = 10.10, cost 6.05, profit 4.05)
  const noDiscountRes = await api('/api/sales/checkout', {
    method: 'POST',
    token: ceo.token,
    body: {
      items: [{ productId: p1._id, quantitySold: 1, discount: 0 }],
      paymentType: 'cash'
    }
  });
  assert.equal(noDiscountRes.status, 201);
  assert.equal(noDiscountRes.data.sales[0].totalAmount, 10.1);
  assert.equal(noDiscountRes.data.sales[0].discount, 0);
  assert.equal(noDiscountRes.data.sales[0].finalAmount, 10.1);
  assert.equal(noDiscountRes.data.sales[0].profit, 4.05);

  // Combined expected totals across both checkouts:
  // Net revenue: 70.15 + 10.10 = 80.25, Discount: 1.15, Cost: 42.65 + 6.05 = 48.70, Profit: 27.50 + 4.05 = 31.55
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const dateStr = `${yyyy}-${mm}-${dd}`;

  const dash = (await api('/api/reports/dashboard', { token: ceo.token })).data;
  assert.equal(dash.today.revenue, 'GH₵ 80.25');
  assert.equal(dash.today.profit, 'GH₵ 31.55');

  const daily = (await api(`/api/reports/daily/${dateStr}`, { token: ceo.token })).data;
  assert.equal(daily.rawData.totalRevenue, 80.25);
  assert.equal(daily.rawData.totalDiscount, 1.15);
  assert.equal(daily.rawData.totalCost, 48.7);
  assert.equal(daily.rawData.totalProfit, 31.55);

  const monthly = (await api(`/api/reports/monthly/${yyyy}/${now.getMonth() + 1}`, { token: ceo.token })).data;
  assert.equal(monthly.rawData.totalRevenue, 80.25);
  assert.equal(monthly.rawData.totalProfit, 31.55);

  const stats = (await api(`/api/reports/stats?startDate=${dateStr}&endDate=${dateStr}`, { token: ceo.token })).data;
  assert.equal(stats.totalRevenue, 'GH₵ 80.25');
  assert.equal(stats.totalProfit, 'GH₵ 31.55');

  const pl = (await api(`/api/reports/profit-loss?startDate=${dateStr}&endDate=${dateStr}&expenses=7.50`, { token: ceo.token })).data;
  assert.equal(pl.revenue.rawValue, 80.25);
  assert.equal(pl.profit.grossProfit, 'GH₵ 31.55');
  assert.equal(pl.profit.rawValue, 24.05);
});

test('Atomic checkout rollback on insufficient stock & concurrency protection', async () => {
  await createUserDirect({
    name: 'Fadila CEO',
    email: 'ceo@fadila.test',
    password: 'Ceo@Password1!',
    role: 'ceo'
  });
  const ceo = await loginUser('ceo@fadila.test', 'Ceo@Password1!');

  const pA = (
    await api('/api/products', {
      method: 'POST',
      token: ceo.token,
      body: { name: 'Item A', category: 'Soap', costPrice: 5, sellingPrice: 10, quantityInStock: 10 }
    })
  ).data;

  const pB = (
    await api('/api/products', {
      method: 'POST',
      token: ceo.token,
      body: { name: 'Item B', category: 'Soap', costPrice: 5, sellingPrice: 10, quantityInStock: 2 }
    })
  ).data;

  // Multi-item checkout where second item lacks stock must roll back Item A completely
  const failRes = await api('/api/sales/checkout', {
    method: 'POST',
    token: ceo.token,
    body: {
      items: [
        { productId: pA._id, quantitySold: 4, discount: 0 },
        { productId: pB._id, quantitySold: 5, discount: 0 }
      ],
      paymentType: 'credit',
      customerName: 'Rollback Test Customer'
    }
  });
  assert.equal(failRes.status, 400);

  const freshA = await Product.findById(pA._id);
  const freshB = await Product.findById(pB._id);
  assert.equal(freshA.quantityInStock, 10);
  assert.equal(freshB.quantityInStock, 2);
  assert.equal(await Sale.countDocuments(), 0);
  assert.equal(await Invoice.countDocuments(), 0);

  // Concurrent checkout attempts racing for 5 remaining units of pC (each requesting 4)
  const pC = (
    await api('/api/products', {
      method: 'POST',
      token: ceo.token,
      body: { name: 'Limited Soap', category: 'Soap', costPrice: 4, sellingPrice: 8, quantityInStock: 5 }
    })
  ).data;

  const [r1, r2] = await Promise.all([
    api('/api/sales/checkout', {
      method: 'POST',
      token: ceo.token,
      body: { items: [{ productId: pC._id, quantitySold: 4 }], paymentType: 'cash' }
    }),
    api('/api/sales/checkout', {
      method: 'POST',
      token: ceo.token,
      body: { items: [{ productId: pC._id, quantitySold: 4 }], paymentType: 'cash' }
    })
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 400]);

  const freshC = await Product.findById(pC._id);
  assert.equal(freshC.quantityInStock, 1);

  // Invalid quantities rejected (0, -2, 1.5) without touching stock
  for (const badQty of [0, -2, 1.5]) {
    const badRes = await api('/api/sales/checkout', {
      method: 'POST',
      token: ceo.token,
      body: { items: [{ productId: pA._id, quantitySold: badQty }], paymentType: 'cash' }
    });
    assert.equal(badRes.status, 400);
  }

  // Unavailable product (nonexistent ID + soft-deleted inactive product) rejected cleanly
  const missingProdId = new mongoose.Types.ObjectId().toString();
  const missingRes = await api('/api/sales/checkout', {
    method: 'POST',
    token: ceo.token,
    body: { items: [{ productId: missingProdId, quantitySold: 1 }], paymentType: 'cash' }
  });
  assert.equal(missingRes.status, 404);

  const delRes = await api(`/api/products/${pB._id}`, { method: 'DELETE', token: ceo.token });
  assert.equal(delRes.status, 200);
  const inactiveRes = await api('/api/sales/checkout', {
    method: 'POST',
    token: ceo.token,
    body: {
      items: [
        { productId: pA._id, quantitySold: 2 },
        { productId: pB._id, quantitySold: 1 }
      ],
      paymentType: 'cash'
    }
  });
  assert.equal(inactiveRes.status, 404);
  assert.equal((await Product.findById(pA._id)).quantityInStock, 10);

  // Simulated failed DB write mid-transaction (after stock decrement and Sale/Invoice creation) rolls back everything
  const originalActivityCreate = ActivityLog.create.bind(ActivityLog);
  ActivityLog.create = async () => {
    throw new Error('Simulated DB write failure during transaction');
  };
  try {
    const txFailRes = await api('/api/sales/checkout', {
      method: 'POST',
      token: ceo.token,
      body: {
        items: [{ productId: pA._id, quantitySold: 3 }],
        paymentType: 'credit',
        customerName: 'Simulated Write Failure'
      }
    });
    assert.equal(txFailRes.status, 500);
  } finally {
    ActivityLog.create = originalActivityCreate;
  }

  assert.equal((await Product.findById(pA._id)).quantityInStock, 10);
  assert.equal(await Invoice.countDocuments(), 0);
  assert.equal(await Sale.countDocuments({ product: pA._id }), 0);
});

test('Credit invoice partial payments precision, idempotency, activity logs, and overdue check', async () => {
  await createUserDirect({
    name: 'Fadila CEO',
    email: 'ceo@fadila.test',
    password: 'Ceo@Password1!',
    role: 'ceo'
  });
  const ceo = await loginUser('ceo@fadila.test', 'Ceo@Password1!');

  const p = (
    await api('/api/products', {
      method: 'POST',
      token: ceo.token,
      body: { name: 'Glycerin', category: 'Chemicals', costPrice: 6.05, sellingPrice: 10.1, quantityInStock: 10 }
    })
  ).data;

  const yesterday = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const checkoutRes = await api('/api/sales/checkout', {
    method: 'POST',
    token: ceo.token,
    body: {
      items: [{ productId: p._id, quantitySold: 3, discount: 0.15 }],
      paymentType: 'credit',
      customerName: 'Kofi Soapworks',
      dueDate: yesterday
    }
  });
  assert.equal(checkoutRes.status, 201);
  const invoice = checkoutRes.data.invoice;
  assert.match(invoice.receiptNumber, /^INV-\d{4}-0000001$/);
  assert.equal(invoice.remainingBalance, 30.15);
  assert.equal(invoice.status, 'pending');

  // Overdue invoice scheduler finds and logs overdue invoice
  const overdue = await checkOverdueInvoices();
  assert.equal(overdue.length, 1);
  const overdueLogs = await ActivityLog.find({ action: 'OVERDUE_ALERT' });
  assert.equal(overdueLogs.length, 1);

  // Partial payment 1 with idempotency key
  const pay1 = await api(`/api/invoices/${invoice._id}/payments`, {
    method: 'POST',
    token: ceo.token,
    body: { amount: 10.1, note: 'First installment', idempotencyKey: 'pay-1' }
  });
  assert.equal(pay1.status, 200);
  assert.equal(pay1.data.remainingBalance, 20.05);

  // Duplicate payment request with same key must not double-deduct
  const pay1Dup = await api(`/api/invoices/${invoice._id}/payments`, {
    method: 'POST',
    token: ceo.token,
    body: { amount: 10.1, note: 'First installment', idempotencyKey: 'pay-1' }
  });
  assert.equal(pay1Dup.status, 200);
  assert.equal(pay1Dup.data.payments.length, 1);
  assert.equal(pay1Dup.data.remainingBalance, 20.05);

  // Remaining payments down to exact 0 without float drift
  const pay2 = await api(`/api/invoices/${invoice._id}/payments`, {
    method: 'POST',
    token: ceo.token,
    body: { amount: 10.05, idempotencyKey: 'pay-2' }
  });
  assert.equal(pay2.data.remainingBalance, 10);

  const pay3 = await api(`/api/invoices/${invoice._id}/payments`, {
    method: 'POST',
    token: ceo.token,
    body: { amount: 10.0, idempotencyKey: 'pay-3' }
  });
  assert.equal(pay3.data.remainingBalance, 0);
  assert.equal(pay3.data.status, 'paid');

  // Paying an already-paid invoice must be rejected
  const payExtra = await api(`/api/invoices/${invoice._id}/payments`, {
    method: 'POST',
    token: ceo.token,
    body: { amount: 5, idempotencyKey: 'pay-4' }
  });
  assert.equal(payExtra.status, 400);

  const paymentLogs = await ActivityLog.find({ action: 'INVOICE_PAYMENT' });
  assert.equal(paymentLogs.length, 3);

  // Invoice query filters (?status=pending vs ?status=paid) & due date update
  const paidList = await api('/api/invoices?status=paid', { token: ceo.token });
  assert.equal(paidList.status, 200);
  assert.equal(paidList.data.length, 1);

  const pendingList = await api('/api/invoices?status=pending', { token: ceo.token });
  assert.equal(pendingList.status, 200);
  assert.equal(pendingList.data.length, 0);

  const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const updateInv = await api(`/api/invoices/${invoice._id}`, {
    method: 'PUT',
    token: ceo.token,
    body: { dueDate: futureDate, notes: 'Updated terms' }
  });
  assert.equal(updateInv.status, 200);
  assert.equal(updateInv.data.notes, 'Updated terms');
  assert.equal(await ActivityLog.countDocuments({ action: 'INVOICE_UPDATED' }), 1);

  // Delete invoice: Manager forbidden (403), CEO allowed (200) & logged
  await createUserDirect({
    name: 'Inv Manager',
    email: 'invmgr@fadila.test',
    password: 'Mgr@Password1!',
    role: 'manager'
  });
  const mgr = await loginUser('invmgr@fadila.test', 'Mgr@Password1!');
  assert.equal(
    (await api(`/api/invoices/${invoice._id}`, { method: 'DELETE', token: mgr.token })).status,
    403
  );
  assert.equal(
    (await api(`/api/invoices/${invoice._id}`, { method: 'DELETE', token: ceo.token })).status,
    200
  );
  assert.equal(await ActivityLog.countDocuments({ action: 'INVOICE_DELETED' }), 1);
});

test('Atomic checkout refuses standalone MongoDB without unsafe fallback', async () => {
  await createUserDirect({
    name: 'Fadila CEO',
    email: 'ceo@fadila.test',
    password: 'Ceo@Password1!',
    role: 'ceo'
  });
  const ceo = await loginUser('ceo@fadila.test', 'Ceo@Password1!');

  const p = (
    await api('/api/products', {
      method: 'POST',
      token: ceo.token,
      body: { name: 'Standalone Guard Product', category: 'Soap', costPrice: 5, sellingPrice: 10, quantityInStock: 10 }
    })
  ).data;

  // Simulate standalone topology temporarily using a mock connection passed to detectDbTopology
  await detectDbTopology({
    db: {
      admin: () => ({
        command: async () => ({ ok: 1, isWritablePrimary: true })
      })
    }
  });

  try {
    const res = await api('/api/sales/checkout', {
      method: 'POST',
      token: ceo.token,
      body: { items: [{ productId: p._id, quantitySold: 2 }], paymentType: 'cash' }
    });
    assert.equal(res.status, 503);
    assert.match(res.data.message, /replica set/i);

    const freshP = await Product.findById(p._id);
    assert.equal(freshP.quantityInStock, 10);
    assert.equal(await Sale.countDocuments(), 0);
  } finally {
    // Restore real test replica set topology
    await detectDbTopology(mongoose.connection);
  }
});
