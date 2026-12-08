import api from './api.js';

const CACHE_TTL = 15000; // 15 seconds

export const createInvoiceCache = () => {
  const entries = new Map();

  const keyFor = (params = {}) => {
    const sorted = Object.keys(params)
      .sort()
      .reduce((acc, k) => {
        if (params[k] !== undefined && params[k] !== '') {
          acc[k] = params[k];
        }
        return acc;
      }, {});
    return JSON.stringify(sorted);
  };

  return {
    get(params = {}) {
      const key = keyFor(params);
      const entry = entries.get(key);
      if (entry && Date.now() - entry.time < CACHE_TTL) {
        return entry.data;
      }
      return null;
    },
    set(params = {}, data) {
      entries.set(keyFor(params), { data, time: Date.now() });
    },
    clear() {
      entries.clear();
    }
  };
};

const invoiceCache = createInvoiceCache();

export const createInvoice = async (payload) => {
  const res = await api.post('/invoices', payload);
  invoiceCache.clear();
  return res.data;
};

export const getInvoices = async (params = {}, options = {}) => {
  if (!options.bypassCache) {
    const cached = invoiceCache.get(params);
    if (cached) return cached;
  }

  const res = await api.get('/invoices', { params });
  const data = res.data || [];
  invoiceCache.set(params, data);
  return data;
};

export const clearInvoicesCache = () => invoiceCache.clear();

export const getInvoiceById = async (id) => {
  const res = await api.get(`/invoices/${id}`);
  return res.data;
};

export const recordInvoicePayment = async (id, amount, note = '', idempotencyKey) => {
  const res = await api.post(`/invoices/${id}/payments`, {
    amount,
    note,
    ...(idempotencyKey ? { idempotencyKey } : {})
  });
  invoiceCache.clear();
  return res.data;
};

export const updateInvoice = async (id, updates) => {
  const res = await api.put(`/invoices/${id}`, updates);
  invoiceCache.clear();
  return res.data;
};

export const deleteInvoice = async (id) => {
  const res = await api.delete(`/invoices/${id}`);
  invoiceCache.clear();
  return res.data;
};
