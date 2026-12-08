import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(frontendDir, '..');

// Provide minimal browser sessionStorage polyfill for service module tests
const createMemoryStorage = () => {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };
};
globalThis.sessionStorage = createMemoryStorage();

import api, { resolveBaseURL } from '../src/services/api.js';
import {
  toCents,
  fromCents,
  roundCurrency,
  calculateTotalRevenue,
  calculateFinalAmount,
  calculateProfit,
  formatCedis,
  parseCedis
} from '../src/utils/calculateProfit.js';
import {
  ROLES,
  isCEO,
  isManager,
  canManageUsers,
  canDeleteProducts,
  canViewProfitLoss,
  canViewAllActivities
} from '../src/utils/roles.js';
import { createInvoiceCache } from '../src/services/invoiceService.js';
import { login, toggleUserStatus, resetUserPassword } from '../src/services/authService.js';
import { getAllProducts } from '../src/services/productService.js';
import { checkoutSale } from '../src/services/salesService.js';

test('Financial precision helpers avoid IEEE-754 floating-point drift', () => {
  assert.equal(toCents(10.1), 1010);
  assert.equal(fromCents(1010 - 5), 10.05);
  assert.equal(roundCurrency(0.1 + 0.2), 0.3);

  const gross = calculateTotalRevenue(10.1, 3); // 30.30
  assert.equal(gross, 30.3);

  const finalAmt = calculateFinalAmount(gross, 0.15); // 30.15
  assert.equal(finalAmt, 30.15);

  const profit = calculateProfit(6.05, 10.1, 3, 0.15); // 30.15 - 18.15 = 12.00
  assert.equal(profit, 12);

  const formatted = formatCedis(1234.5);
  assert.match(formatted, /^GH₵/);
  assert.equal(parseCedis('GH₵ 70.15'), 70.15);
});

test('Role permission helpers enforce CEO vs Manager boundaries', () => {
  const ceo = { role: ROLES.CEO };
  const manager = { role: ROLES.MANAGER };

  assert.equal(isCEO(ceo), true);
  assert.equal(isManager(ceo), false);
  assert.equal(canManageUsers(ceo), true);
  assert.equal(canDeleteProducts(ceo), true);
  assert.equal(canViewProfitLoss(ceo), true);
  assert.equal(canViewAllActivities(ceo), true);

  assert.equal(isCEO(manager), false);
  assert.equal(isManager(manager), true);
  assert.equal(canManageUsers(manager), false);
  assert.equal(canDeleteProducts(manager), false);
  assert.equal(canViewProfitLoss(manager), false);
  assert.equal(canViewAllActivities(manager), false);
});

test('API baseURL resolution fails safely in production without VITE_API_URL', () => {
  assert.equal(resolveBaseURL({ PROD: false }), '/api');
  assert.equal(
    resolveBaseURL({ PROD: true, VITE_API_URL: 'https://api.fadila.example/api/' }),
    'https://api.fadila.example/api'
  );
  assert.throws(() => resolveBaseURL({ PROD: true }), /VITE_API_URL/);
});

test('Invoice cache separates entries by query parameters and clears on invalidation', () => {
  const cache = createInvoiceCache();
  const pendingData = [{ _id: '1', status: 'pending' }];
  const paidData = [{ _id: '2', status: 'paid' }];

  cache.set({ status: 'pending' }, pendingData);
  cache.set({ status: 'paid' }, paidData);

  assert.deepEqual(cache.get({ status: 'pending' }), pendingData);
  assert.deepEqual(cache.get({ status: 'paid' }), paidData);
  assert.equal(cache.get({}), null);

  cache.clear();
  assert.equal(cache.get({ status: 'pending' }), null);
});

test('authService uses PATCH for toggleUserStatus/resetUserPassword and stores consistent user IDs', async () => {
  const calls = [];
  const origPost = api.post;
  const origPatch = api.patch;

  api.post = async (url, body) => {
    calls.push({ method: 'POST', url, body });
    return {
      data: {
        token: 'jwt-123',
        loginLogId: 'log-1',
        user: { _id: 'u1', id: 'u1', name: 'CEO', email: 'ceo@test.com', role: 'ceo' }
      }
    };
  };
  api.patch = async (url, body) => {
    calls.push({ method: 'PATCH', url, body });
    return { data: { ok: true } };
  };

  try {
    const user = await login('ceo@test.com', 'Password!1');
    assert.equal(user._id, 'u1');
    assert.equal(user.id, 'u1');
    assert.equal(JSON.parse(sessionStorage.getItem('user'))._id, 'u1');

    await toggleUserStatus('u2');
    await resetUserPassword('u2', 'NewPass!123');

    assert.equal(calls[1].method, 'PATCH');
    assert.equal(calls[1].url, '/auth/users/u2/toggle-status');
    assert.equal(calls[2].method, 'PATCH');
    assert.equal(calls[2].url, '/auth/users/u2/reset-password');
  } finally {
    api.post = origPost;
    api.patch = origPatch;
    sessionStorage.clear();
  }
});

test('checkoutSale invalidates productService cache so post-checkout stock is fresh', async () => {
  const origGet = api.get;
  const origPost = api.post;
  let productCalls = 0;

  api.get = async (url) => {
    if (url === '/products') {
      productCalls += 1;
      return {
        data: [{ _id: 'p1', name: 'Soap', quantityInStock: productCalls === 1 ? 10 : 7 }]
      };
    }
    return { data: [] };
  };

  api.post = async (url) => {
    if (url === '/sales/checkout') {
      return { data: { sales: [], receiptNumber: 'RCP-1' } };
    }
    return { data: {} };
  };

  try {
    const first = await getAllProducts();
    assert.equal(first[0].quantityInStock, 10);

    // Cached hit
    const second = await getAllProducts();
    assert.equal(second[0].quantityInStock, 10);
    assert.equal(productCalls, 1);

    // Checkout must invalidate product cache
    await checkoutSale({ items: [{ productId: 'p1', quantitySold: 3 }] });

    const afterCheckout = await getAllProducts();
    assert.equal(productCalls, 2);
    assert.equal(afterCheckout[0].quantityInStock, 7);
  } finally {
    api.get = origGet;
    api.post = origPost;
  }
});

test('Configuration, PWA manifest icons, Vercel SPA rewrites, and defect-closure source checks', () => {
  // Vercel SPA rewrite
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(frontendDir, 'vercel.json'), 'utf8'));
  assert.deepEqual(vercelConfig.rewrites, [{ source: '/(.*)', destination: '/index.html' }]);

  // PWA manifest icons all exist on disk and no shortcut points to /dashboard
  const manifest = JSON.parse(
    fs.readFileSync(path.join(frontendDir, 'public', 'manifest.json'), 'utf8')
  );
  for (const icon of manifest.icons) {
    const iconFile = path.join(frontendDir, 'public', icon.src.replace(/^\//, ''));
    assert.equal(fs.existsSync(iconFile), true, `Missing PWA icon: ${icon.src}`);
  }
  for (const shortcut of manifest.shortcuts || []) {
    assert.notEqual(shortcut.url, '/dashboard');
  }
  assert.equal(fs.existsSync(path.join(frontendDir, 'public', 'sw.js')), false);

  // .env.example files contain placeholders only, not real Atlas/JWT secrets
  const backendEnvEx = fs.readFileSync(path.join(repoDir, 'backend', '.env.example'), 'utf8');
  assert.equal(backendEnvEx.includes('mongodb+srv://'), false);
  assert.match(backendEnvEx, /JWT_SECRET=replace-with/);

  const frontendEnvEx = fs.readFileSync(path.join(repoDir, 'frontend', '.env.example'), 'utf8');
  assert.match(frontendEnvEx, /VITE_API_URL=/);

  // Previously identified frontend defects remain fixed
  const monthlySrc = fs.readFileSync(
    path.join(frontendDir, 'src', 'pages', 'reports', 'MonthlyReport', 'MonthlyReport.jsx'),
    'utf8'
  );
  const plSrc = fs.readFileSync(
    path.join(frontendDir, 'src', 'pages', 'reports', 'ProfitLoss', 'ProfitLoss.jsx'),
    'utf8'
  );
  const loginSrc = fs.readFileSync(
    path.join(frontendDir, 'src', 'pages', 'auth', 'Login', 'Login.jsx'),
    'utf8'
  );
  assert.equal(monthlySrc.includes('toast.info'), false);
  assert.equal(plSrc.includes('toast.info'), false);
  assert.equal(loginSrc.includes('window.location.reload'), false);
  assert.equal(loginSrc.includes("'/dashboard'"), false);
});
