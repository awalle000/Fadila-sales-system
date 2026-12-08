export const toCents = (amount) => {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
};

export const fromCents = (cents) => {
  return Math.round(cents) / 100;
};

export const roundCurrency = (amount) => {
  return fromCents(toCents(amount));
};

export const calculateProfit = (costPrice, sellingPrice, quantity, discount = 0) => {
  const revenueCents = toCents(sellingPrice) * Number(quantity || 0);
  const discountCents = toCents(discount);
  const costCents = toCents(costPrice) * Number(quantity || 0);
  return fromCents(revenueCents - discountCents - costCents);
};

export const calculateTotalCost = (costPrice, quantity) => {
  return fromCents(toCents(costPrice) * Number(quantity || 0));
};

export const calculateTotalRevenue = (sellingPrice, quantity) => {
  return fromCents(toCents(sellingPrice) * Number(quantity || 0));
};

export const calculateFinalAmount = (totalAmount, discount = 0) => {
  return fromCents(toCents(totalAmount) - toCents(discount));
};

export const calculateProfitMargin = (costPrice, sellingPrice) => {
  if (!costPrice || Number(costPrice) === 0) return 0;
  const margin = ((Number(sellingPrice) - Number(costPrice)) / Number(costPrice)) * 100;
  return parseFloat(margin.toFixed(2));
};

export const formatCedis = (amount) => {
  if (typeof amount === 'string' && amount.includes('GH₵')) {
    return amount;
  }
  const safeAmount = roundCurrency(amount || 0);
  return `GH₵ ${safeAmount.toLocaleString('en-GH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};

export const parseCedis = (cedisString) => {
  if (typeof cedisString === 'number') return cedisString;
  if (!cedisString) return 0;
  return parseFloat(String(cedisString).replace(/[^0-9.-]+/g, '')) || 0;
};

export const isProfitable = (costPrice, sellingPrice) => {
  return Number(sellingPrice) > Number(costPrice);
};
