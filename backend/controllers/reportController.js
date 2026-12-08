import asyncHandler from 'express-async-handler';
import Sale from '../models/Sale.js';
import Product from '../models/Product.js';
import { generateDailyReport, generateMonthlyReport, generateProfitLossStatement } from '../utils/generateReport.js';
import { formatCedis, roundCurrency } from '../utils/calculateProfit.js';
import { isCeoUser, sanitizeReportForRole } from '../utils/roleSerializer.js';

const parseDateParts = (dateStr) => {
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return parts;
};

// @desc    Get daily report
// @route   GET /api/reports/daily/:date
// @access  Private
export const getDailyReport = asyncHandler(async (req, res) => {
  const parts = parseDateParts(req.params.date);
  if (!parts) {
    res.status(400);
    throw new Error('Invalid date format. Expected YYYY-MM-DD');
  }

  const [year, month, day] = parts;
  const startDate = new Date(year, month - 1, day, 0, 0, 0, 0);
  const endDate = new Date(year, month - 1, day, 23, 59, 59, 999);

  const sales = await Sale.find({
    saleDate: { $gte: startDate, $lte: endDate }
  });

  const report = sanitizeReportForRole(generateDailyReport(sales), req.user);

  res.json({
    date: req.params.date,
    ...report
  });
});

// @desc    Get monthly report
// @route   GET /api/reports/monthly/:year/:month
// @access  Private
export const getMonthlyReport = asyncHandler(async (req, res) => {
  const year = parseInt(req.params.year, 10);
  const month = parseInt(req.params.month, 10);

  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    res.status(400);
    throw new Error('Invalid year or month');
  }

  const startDate = new Date(year, month - 1, 1, 0, 0, 0, 0);
  const endDate = new Date(year, month, 0, 23, 59, 59, 999);

  const sales = await Sale.find({
    saleDate: { $gte: startDate, $lte: endDate }
  });

  const report = sanitizeReportForRole(generateMonthlyReport(sales), req.user);

  res.json({
    year: req.params.year,
    month: req.params.month,
    ...report
  });
});

// @desc    Get profit/loss statement
// @route   GET /api/reports/profit-loss
// @access  Private/CEO
export const getProfitLossReport = asyncHandler(async (req, res) => {
  const { startDate, endDate, expenses } = req.query;

  if (!startDate || !endDate) {
    res.status(400);
    throw new Error('Please provide start date and end date');
  }

  const startParts = parseDateParts(startDate);
  const endParts = parseDateParts(endDate);
  if (!startParts || !endParts) {
    res.status(400);
    throw new Error('Invalid date format. Expected YYYY-MM-DD');
  }

  const [startYear, startMonth, startDay] = startParts;
  const [endYear, endMonth, endDay] = endParts;

  const start = new Date(startYear, startMonth - 1, startDay, 0, 0, 0, 0);
  const end = new Date(endYear, endMonth - 1, endDay, 23, 59, 59, 999);

  const sales = await Sale.find({
    saleDate: { $gte: start, $lte: end }
  });

  const statement = generateProfitLossStatement(sales, parseFloat(expenses) || 0);

  res.json({
    period: { startDate, endDate },
    ...statement
  });
});

// @desc    Get sales statistics (discount-aware using finalAmount)
// @route   GET /api/reports/stats
// @access  Private
export const getSalesStatistics = asyncHandler(async (req, res) => {
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    res.status(400);
    throw new Error('Please provide start date and end date');
  }

  const startParts = parseDateParts(startDate);
  const endParts = parseDateParts(endDate);
  if (!startParts || !endParts) {
    res.status(400);
    throw new Error('Invalid date format. Expected YYYY-MM-DD');
  }

  const [startYear, startMonth, startDay] = startParts;
  const [endYear, endMonth, endDay] = endParts;

  const start = new Date(startYear, startMonth - 1, startDay, 0, 0, 0, 0);
  const end = new Date(endYear, endMonth - 1, endDay, 23, 59, 59, 999);

  const stats = await Sale.aggregate([
    {
      $match: {
        saleDate: { $gte: start, $lte: end }
      }
    },
    {
      $group: {
        _id: null,
        totalTransactions: { $sum: 1 },
        totalItemsSold: { $sum: '$quantitySold' },
        totalRevenue: { $sum: { $ifNull: ['$finalAmount', '$totalAmount'] } },
        totalDiscount: { $sum: { $ifNull: ['$discount', 0] } },
        totalProfit: { $sum: '$profit' },
        totalCost: { $sum: { $multiply: ['$costPrice', '$quantitySold'] } }
      }
    }
  ]);

  const result = stats[0] || {
    totalTransactions: 0,
    totalItemsSold: 0,
    totalRevenue: 0,
    totalDiscount: 0,
    totalProfit: 0,
    totalCost: 0
  };

  const totalRevenue = roundCurrency(result.totalRevenue);
  const totalProfit = roundCurrency(result.totalProfit);
  const totalCost = roundCurrency(result.totalCost);

  const response = {
    period: { startDate, endDate },
    totalTransactions: result.totalTransactions,
    totalItemsSold: result.totalItemsSold,
    totalDiscount: formatCedis(result.totalDiscount),
    totalRevenue: formatCedis(totalRevenue)
  };

  if (isCeoUser(req.user)) {
    response.totalProfit = formatCedis(totalProfit);
    response.totalCost = formatCedis(totalCost);
    response.profitMargin =
      totalRevenue > 0 ? `${((totalProfit / totalRevenue) * 100).toFixed(2)}%` : '0%';
    response.isProfitable = totalProfit > 0;
  }

  res.json(response);
});

// @desc    Get inventory alerts
// @route   GET /api/reports/inventory-alerts
// @access  Private
export const getInventoryAlerts = asyncHandler(async (req, res) => {
  const lowStockProducts = await Product.find({
    $expr: { $lte: ['$quantityInStock', '$lowStockThreshold'] },
    isActive: true
  }).sort({ quantityInStock: 1 });

  const alerts = lowStockProducts.map((product) => ({
    id: product._id,
    name: product.name,
    category: product.category,
    currentStock: product.quantityInStock,
    threshold: product.lowStockThreshold,
    unit: product.unit,
    alertLevel: product.quantityInStock === 0 ? 'CRITICAL' : 'LOW',
    message:
      product.quantityInStock === 0
        ? `${product.name} is OUT OF STOCK!`
        : `${product.name} is running low (${product.quantityInStock} ${product.unit} remaining)`
  }));

  res.json({
    totalAlerts: alerts.length,
    criticalAlerts: alerts.filter((a) => a.alertLevel === 'CRITICAL').length,
    alerts
  });
});

// @desc    Get dashboard overview (discount-aware; strips profit for non-CEO)
// @route   GET /api/reports/dashboard
// @access  Private
export const getDashboardOverview = asyncHandler(async (req, res) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59, 999);

  const [todayStats, monthStats, lowStock] = await Promise.all([
    Sale.aggregate([
      { $match: { saleDate: { $gte: today, $lt: tomorrow } } },
      {
        $group: {
          _id: null,
          transactions: { $sum: 1 },
          revenue: { $sum: { $ifNull: ['$finalAmount', '$totalAmount'] } },
          profit: { $sum: '$profit' },
          itemsSold: { $sum: '$quantitySold' }
        }
      }
    ]),
    Sale.aggregate([
      { $match: { saleDate: { $gte: monthStart, $lte: monthEnd } } },
      {
        $group: {
          _id: null,
          transactions: { $sum: 1 },
          revenue: { $sum: { $ifNull: ['$finalAmount', '$totalAmount'] } },
          profit: { $sum: '$profit' },
          itemsSold: { $sum: '$quantitySold' }
        }
      }
    ]),
    Product.find({
      $expr: { $lte: ['$quantityInStock', '$lowStockThreshold'] },
      isActive: true
    })
  ]);

  const todayData = todayStats[0] || { transactions: 0, revenue: 0, profit: 0, itemsSold: 0 };
  const monthData = monthStats[0] || { transactions: 0, revenue: 0, profit: 0, itemsSold: 0 };
  const ceo = isCeoUser(req.user);

  res.json({
    today: {
      transactions: todayData.transactions,
      revenue: formatCedis(todayData.revenue),
      ...(ceo ? { profit: formatCedis(todayData.profit) } : {}),
      itemsSold: todayData.itemsSold
    },
    thisMonth: {
      transactions: monthData.transactions,
      revenue: formatCedis(monthData.revenue),
      ...(ceo ? { profit: formatCedis(monthData.profit) } : {}),
      itemsSold: monthData.itemsSold
    },
    alerts: {
      lowStockCount: lowStock.length,
      criticalCount: lowStock.filter((p) => p.quantityInStock === 0).length
    }
  });
});
