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

// Calculate total cost in currency (rounded to 2 decimals)
export const calculateTotalCost = (costPrice, quantity) => {
  return fromCents(toCents(costPrice) * Number(quantity || 0));
};

// Calculate gross revenue before discount (rounded to 2 decimals)
export const calculateTotalRevenue = (sellingPrice, quantity) => {
  return fromCents(toCents(sellingPrice) * Number(quantity || 0));
};

// Calculate final payable amount after discount
export const calculateFinalAmount = (totalAmount, discount = 0) => {
  return fromCents(toCents(totalAmount) - toCents(discount));
};

// Calculate profit for a sale (after discount)
export const calculateProfit = (costPrice, sellingPrice, quantity, discount = 0) => {
  const revenueCents = toCents(sellingPrice) * Number(quantity || 0);
  const discountCents = toCents(discount);
  const costCents = toCents(costPrice) * Number(quantity || 0);
  return fromCents(revenueCents - discountCents - costCents);
};

// Calculate profit margin percentage relative to cost price
export const calculateProfitMargin = (costPrice, sellingPrice) => {
  if (!costPrice || Number(costPrice) === 0) return 0;
  const margin = ((Number(sellingPrice) - Number(costPrice)) / Number(costPrice)) * 100;
  return parseFloat(margin.toFixed(2));
};

// Format amount in Ghana Cedis
export const formatCedis = (amount) => {
  const safeAmount = roundCurrency(amount);
  return `GH₵ ${safeAmount.toLocaleString('en-GH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};

// Determine if profit or loss
export const isProfitable = (costPrice, sellingPrice) => {
  return Number(sellingPrice) > Number(costPrice);
};
