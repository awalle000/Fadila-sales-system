import { formatCedis, fromCents, toCents } from './calculateProfit.js';

const getNetSaleAmount = (sale) =>
  sale.finalAmount !== undefined && sale.finalAmount !== null
    ? sale.finalAmount
    : sale.totalAmount;

// Generate daily sales report (discount-aware using finalAmount)
export const generateDailyReport = (sales) => {
  const totalSales = sales.length;
  let revenueCents = 0;
  let grossRevenueCents = 0;
  let discountCents = 0;
  let profitCents = 0;
  let costCents = 0;
  let totalItemsSold = 0;

  const productBreakdown = {};

  sales.forEach((sale) => {
    const netAmountCents = toCents(getNetSaleAmount(sale));
    const grossCents = toCents(sale.totalAmount ?? netAmountCents);
    const saleDiscountCents = toCents(sale.discount || 0);
    const saleCostCents = toCents(sale.costPrice) * Number(sale.quantitySold || 0);
    const saleProfitCents =
      sale.profit !== undefined && sale.profit !== null
        ? toCents(sale.profit)
        : netAmountCents - saleCostCents;

    revenueCents += netAmountCents;
    grossRevenueCents += grossCents;
    discountCents += saleDiscountCents;
    costCents += saleCostCents;
    profitCents += saleProfitCents;
    totalItemsSold += Number(sale.quantitySold || 0);

    const productId = sale.product ? sale.product.toString() : sale.productName;
    if (!productBreakdown[productId]) {
      productBreakdown[productId] = {
        productName: sale.productName,
        quantitySold: 0,
        revenueCents: 0,
        profitCents: 0
      };
    }
    productBreakdown[productId].quantitySold += Number(sale.quantitySold || 0);
    productBreakdown[productId].revenueCents += netAmountCents;
    productBreakdown[productId].profitCents += saleProfitCents;
  });

  const totalRevenue = fromCents(revenueCents);
  const grossRevenue = fromCents(grossRevenueCents);
  const totalDiscount = fromCents(discountCents);
  const totalCost = fromCents(costCents);
  const totalProfit = fromCents(profitCents);

  return {
    summary: {
      totalTransactions: totalSales,
      totalItemsSold,
      grossRevenue: formatCedis(grossRevenue),
      totalDiscount: formatCedis(totalDiscount),
      totalRevenue: formatCedis(totalRevenue),
      totalCost: formatCedis(totalCost),
      totalProfit: formatCedis(totalProfit),
      profitMargin: totalRevenue > 0 ? ((totalProfit / totalRevenue) * 100).toFixed(2) + '%' : '0%',
      isProfitable: totalProfit > 0
    },
    productBreakdown: Object.values(productBreakdown).map((p) => ({
      productName: p.productName,
      quantitySold: p.quantitySold,
      revenue: formatCedis(fromCents(p.revenueCents)),
      profit: formatCedis(fromCents(p.profitCents))
    })),
    rawData: {
      grossRevenue,
      totalDiscount,
      totalRevenue,
      totalCost,
      totalProfit
    }
  };
};

// Generate monthly sales report (discount-aware using finalAmount)
export const generateMonthlyReport = (sales) => {
  const dailyReport = generateDailyReport(sales);

  const dailyBreakdown = {};
  sales.forEach((sale) => {
    const date = new Date(sale.saleDate).toISOString().split('T')[0];
    const netAmountCents = toCents(getNetSaleAmount(sale));
    const saleCostCents = toCents(sale.costPrice) * Number(sale.quantitySold || 0);
    const saleProfitCents =
      sale.profit !== undefined && sale.profit !== null
        ? toCents(sale.profit)
        : netAmountCents - saleCostCents;

    if (!dailyBreakdown[date]) {
      dailyBreakdown[date] = {
        date,
        transactions: 0,
        revenueCents: 0,
        profitCents: 0
      };
    }
    dailyBreakdown[date].transactions += 1;
    dailyBreakdown[date].revenueCents += netAmountCents;
    dailyBreakdown[date].profitCents += saleProfitCents;
  });

  return {
    ...dailyReport,
    dailyBreakdown: Object.values(dailyBreakdown).map((d) => ({
      date: d.date,
      transactions: d.transactions,
      revenue: formatCedis(fromCents(d.revenueCents)),
      profit: formatCedis(fromCents(d.profitCents))
    }))
  };
};

// Generate profit/loss statement (discount-aware using finalAmount)
export const generateProfitLossStatement = (sales, expenses = 0) => {
  let revenueCents = 0;
  let grossRevenueCents = 0;
  let discountCents = 0;
  let costCents = 0;

  sales.forEach((sale) => {
    revenueCents += toCents(getNetSaleAmount(sale));
    grossRevenueCents += toCents(sale.totalAmount ?? getNetSaleAmount(sale));
    discountCents += toCents(sale.discount || 0);
    costCents += toCents(sale.costPrice) * Number(sale.quantitySold || 0);
  });

  const expensesCents = toCents(expenses);
  const grossProfitCents = revenueCents - costCents;
  const netProfitCents = grossProfitCents - expensesCents;

  const totalRevenue = fromCents(revenueCents);
  const grossRevenue = fromCents(grossRevenueCents);
  const totalDiscount = fromCents(discountCents);
  const totalCost = fromCents(costCents);
  const operatingExpenses = fromCents(expensesCents);
  const totalCosts = fromCents(costCents + expensesCents);
  const grossProfit = fromCents(grossProfitCents);
  const netProfit = fromCents(netProfitCents);

  return {
    revenue: {
      grossSales: formatCedis(grossRevenue),
      totalDiscounts: formatCedis(totalDiscount),
      totalSales: formatCedis(totalRevenue),
      rawValue: totalRevenue
    },
    costs: {
      costOfGoodsSold: formatCedis(totalCost),
      operatingExpenses: formatCedis(operatingExpenses),
      totalCosts: formatCedis(totalCosts),
      rawValue: totalCosts
    },
    profit: {
      grossProfit: formatCedis(grossProfit),
      netProfit: formatCedis(netProfit),
      profitMargin: totalRevenue > 0 ? ((netProfit / totalRevenue) * 100).toFixed(2) + '%' : '0%',
      isProfitable: netProfit > 0,
      status: netProfit > 0 ? 'PROFIT' : netProfit < 0 ? 'LOSS' : 'BREAK-EVEN',
      rawValue: netProfit
    }
  };
};
