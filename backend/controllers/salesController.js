import mongoose from 'mongoose';
import crypto from 'crypto';
import asyncHandler from 'express-async-handler';
import Sale from '../models/Sale.js';
import Product from '../models/Product.js';
import Invoice from '../models/Invoice.js';
import Counter from '../models/Counter.js';
import { ActivityLog } from '../models/ActivityLog.js';
import { isTransactionSupported } from '../config/db.js';
import {
  calculateFinalAmount,
  calculateProfit,
  calculateTotalRevenue,
  formatCedis,
  fromCents,
  roundCurrency,
  toCents
} from '../utils/calculateProfit.js';
import { isCeoUser, sanitizeInvoiceForRole, sanitizeSaleForRole } from '../utils/roleSerializer.js';

const parseDayRange = (dateStr) => {
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return null;
  }
  const [year, month, day] = parts;
  return {
    startDate: new Date(year, month - 1, day, 0, 0, 0, 0),
    endDate: new Date(year, month - 1, day, 23, 59, 59, 999)
  };
};

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

// @desc    Atomic multi-item POS checkout (records sales, updates stock, optionally creates credit invoice)
// @route   POST /api/sales/checkout
// @access  Private/Manager or CEO
export const checkoutCart = asyncHandler(async (req, res) => {
  const {
    items,
    paymentType = 'cash',
    customerName = 'Walk-in',
    dueDate = null,
    notes = '',
    idempotencyKey
  } = req.body;

  const txSupported = await isTransactionSupported();
  if (!txSupported) {
    res.status(503);
    throw new Error(
      'Atomic checkout requires a MongoDB replica set (transactions are not supported on standalone MongoDB).'
    );
  }

  // Idempotency replay protection
  if (idempotencyKey) {
    const existingSales = await Sale.find({ idempotencyKey })
      .populate('product', 'name category unit')
      .populate('soldBy', 'name email');

    if (existingSales.length > 0) {
      const existingInvoice = existingSales[0].invoice
        ? await Invoice.findById(existingSales[0].invoice)
            .populate('soldBy', 'name email')
            .populate('payments.recordedBy', 'name email')
        : null;

      return res.status(200).json({
        duplicate: true,
        sales: existingSales.map((s) => sanitizeSaleForRole(s, req.user)),
        invoice: sanitizeInvoiceForRole(existingInvoice, req.user),
        receiptNumber: existingInvoice?.receiptNumber || `RCP-${existingSales[0].checkoutBatchId}`
      });
    }
  }

  const session = await mongoose.startSession();
  const checkoutBatchId = crypto.randomUUID();
  const now = new Date();
  let createdSaleIds = [];
  let createdInvoiceId = null;

  try {
    await session.withTransaction(async () => {
      const salesPayload = [];
      const invoiceItems = [];
      let totalAmountCents = 0;
      let totalDiscountCents = 0;
      let finalAmountCents = 0;
      let totalProfitCents = 0;
      let totalItems = 0;

      for (const item of items) {
        const qty = parseInt(item.quantitySold, 10);
        const discountAmount = roundCurrency(item.discount || 0);

        if (!Number.isInteger(qty) || qty <= 0) {
          throw new HttpError(400, 'Quantity sold must be a positive integer');
        }
        if (discountAmount < 0) {
          throw new HttpError(400, 'Discount cannot be negative');
        }

        // Atomic conditional stock decrement within the transaction
        const updatedProduct = await Product.findOneAndUpdate(
          {
            _id: item.productId,
            isActive: true,
            quantityInStock: { $gte: qty }
          },
          { $inc: { quantityInStock: -qty } },
          { new: true, session }
        );

        if (!updatedProduct) {
          const existingProduct = await Product.findById(item.productId).session(session);
          if (!existingProduct || !existingProduct.isActive) {
            throw new HttpError(404, `Product not found (${item.productId})`);
          }
          throw new HttpError(
            400,
            `Insufficient stock for ${existingProduct.name}. Available: ${existingProduct.quantityInStock} ${existingProduct.unit}`
          );
        }

        const unitPrice = roundCurrency(updatedProduct.sellingPrice);
        const costPrice = roundCurrency(updatedProduct.costPrice);
        const lineTotal = calculateTotalRevenue(unitPrice, qty);

        if (toCents(discountAmount) > toCents(lineTotal)) {
          throw new HttpError(
            400,
            `Discount (${formatCedis(discountAmount)}) cannot exceed total amount (${formatCedis(lineTotal)}) for ${updatedProduct.name}`
          );
        }

        const lineFinal = calculateFinalAmount(lineTotal, discountAmount);
        const lineProfit = calculateProfit(costPrice, unitPrice, qty, discountAmount);

        totalAmountCents += toCents(lineTotal);
        totalDiscountCents += toCents(discountAmount);
        finalAmountCents += toCents(lineFinal);
        totalProfitCents += toCents(lineProfit);
        totalItems += qty;

        salesPayload.push({
          product: updatedProduct._id,
          productName: updatedProduct.name,
          quantitySold: qty,
          unitPrice,
          totalAmount: lineTotal,
          discount: discountAmount,
          finalAmount: lineFinal,
          costPrice,
          profit: lineProfit,
          soldBy: req.user._id,
          sellerName: req.user.name,
          saleDate: now,
          paymentType,
          checkoutBatchId,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          notes:
            notes ||
            (items.length > 1 ? `Multi-item sale - ${items.length} products` : '')
        });

        invoiceItems.push({
          product: updatedProduct._id,
          productName: updatedProduct.name,
          quantity: qty,
          unitPrice,
          discount: discountAmount,
          finalAmount: lineFinal,
          unit: updatedProduct.unit
        });
      }

      const createdSales = await Sale.create(salesPayload, { session, ordered: true });
      createdSaleIds = createdSales.map((s) => s._id);

      const totals = {
        totalAmount: fromCents(totalAmountCents),
        totalDiscount: fromCents(totalDiscountCents),
        finalAmount: fromCents(finalAmountCents),
        totalProfit: fromCents(totalProfitCents),
        totalItems
      };

      if (paymentType === 'credit') {
        const year = now.getFullYear();
        const counter = await Counter.findByIdAndUpdate(
          { _id: `invoice-${year}` },
          { $inc: { seq: 1 } },
          { new: true, upsert: true, session }
        );

        const receiptNumber = `INV-${year}-${String(counter.seq).padStart(7, '0')}`;
        const remainingBalance = totals.finalAmount;
        const status = remainingBalance === 0 ? 'paid' : 'pending';

        const [createdInvoice] = await Invoice.create(
          [
            {
              receiptNumber,
              items: invoiceItems,
              sales: createdSaleIds,
              totals,
              saleDate: now,
              soldBy: req.user._id,
              sellerName: req.user.name,
              customerName: customerName || 'Walk-in',
              paymentType: 'credit',
              status,
              remainingBalance,
              payments: [],
              dueDate: dueDate ? new Date(dueDate) : null,
              notes: notes || `Credit sale recorded by ${req.user.name}`,
              ...(idempotencyKey ? { idempotencyKey } : {})
            }
          ],
          { session }
        );

        createdInvoiceId = createdInvoice._id;

        await Sale.updateMany(
          { _id: { $in: createdSaleIds } },
          { $set: { invoice: createdInvoice._id } },
          { session }
        );

        await ActivityLog.create(
          [
            {
              user: req.user._id,
              userName: req.user.name,
              action: 'INVOICE_CREATED',
              details: `Created credit invoice ${receiptNumber} for ${customerName || 'Walk-in'} - Total: ${formatCedis(totals.finalAmount)}`,
              ipAddress: req.ip
            }
          ],
          { session }
        );
      }

      const itemSummary = salesPayload
        .map((s) => `${s.quantitySold}x ${s.productName}`)
        .join(', ');

      await ActivityLog.create(
        [
          {
            user: req.user._id,
            userName: req.user.name,
            action: 'SALE_RECORDED',
            details: `Checkout (${paymentType}): ${itemSummary} - Final: ${formatCedis(totals.finalAmount)}${totals.totalDiscount > 0 ? ` (Discount: ${formatCedis(totals.totalDiscount)})` : ''}`,
            ipAddress: req.ip
          }
        ],
        { session }
      );
    });
  } catch (error) {
    if (error instanceof HttpError) {
      res.status(error.statusCode);
      throw new Error(error.message);
    }
    if (error?.code === 11000 && idempotencyKey) {
      const existingSales = await Sale.find({ idempotencyKey })
        .populate('product', 'name category unit')
        .populate('soldBy', 'name email');
      if (existingSales.length > 0) {
        const existingInvoice = existingSales[0].invoice
          ? await Invoice.findById(existingSales[0].invoice)
          : null;
        return res.status(200).json({
          duplicate: true,
          sales: existingSales.map((s) => sanitizeSaleForRole(s, req.user)),
          invoice: sanitizeInvoiceForRole(existingInvoice, req.user),
          receiptNumber: existingInvoice?.receiptNumber || `RCP-${existingSales[0].checkoutBatchId}`
        });
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }

  const populatedSales = await Sale.find({ _id: { $in: createdSaleIds } })
    .populate('product', 'name category unit')
    .populate('soldBy', 'name email');

  const populatedInvoice = createdInvoiceId
    ? await Invoice.findById(createdInvoiceId)
        .populate('soldBy', 'name email')
        .populate('payments.recordedBy', 'name email')
    : null;

  res.status(201).json({
    sales: populatedSales.map((s) => sanitizeSaleForRole(s, req.user)),
    invoice: sanitizeInvoiceForRole(populatedInvoice, req.user),
    receiptNumber: populatedInvoice?.receiptNumber || `RCP-${checkoutBatchId.slice(0, 8).toUpperCase()}`
  });
});

// @desc    Record single sale (atomic conditional stock update)
// @route   POST /api/sales
// @access  Private/Manager or CEO
export const recordSale = asyncHandler(async (req, res) => {
  const { productId, quantitySold, notes, discount = 0, paymentType = 'cash' } = req.body;
  const qty = parseInt(quantitySold, 10);
  const discountAmount = roundCurrency(discount);

  if (!productId || !Number.isInteger(qty) || qty <= 0) {
    res.status(400);
    throw new Error('Please provide valid product ID and quantity');
  }

  if (discountAmount < 0) {
    res.status(400);
    throw new Error('Discount cannot be negative');
  }

  const existingProduct = await Product.findById(productId);
  if (!existingProduct || !existingProduct.isActive) {
    res.status(404);
    throw new Error('Product not found');
  }

  const unitPrice = roundCurrency(existingProduct.sellingPrice);
  const costPrice = roundCurrency(existingProduct.costPrice);
  const totalAmount = calculateTotalRevenue(unitPrice, qty);

  if (toCents(discountAmount) > toCents(totalAmount)) {
    res.status(400);
    throw new Error('Discount cannot exceed total amount');
  }

  // Atomic stock check & decrement prevents negative inventory under concurrency
  const updatedProduct = await Product.findOneAndUpdate(
    { _id: productId, isActive: true, quantityInStock: { $gte: qty } },
    { $inc: { quantityInStock: -qty } },
    { new: true }
  );

  if (!updatedProduct) {
    const latest = await Product.findById(productId);
    res.status(400);
    throw new Error(
      `Insufficient stock. Available: ${latest?.quantityInStock ?? 0} ${existingProduct.unit}`
    );
  }

  const finalAmount = calculateFinalAmount(totalAmount, discountAmount);
  const profit = calculateProfit(costPrice, unitPrice, qty, discountAmount);
  const now = new Date();

  let sale;
  try {
    sale = await Sale.create({
      product: updatedProduct._id,
      productName: updatedProduct.name,
      quantitySold: qty,
      unitPrice,
      totalAmount,
      discount: discountAmount,
      finalAmount,
      costPrice,
      profit,
      soldBy: req.user._id,
      sellerName: req.user.name,
      saleDate: now,
      paymentType,
      notes
    });
  } catch (err) {
    // Compensate stock if sale persistence fails
    await Product.findByIdAndUpdate(productId, { $inc: { quantityInStock: qty } });
    throw err;
  }

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'SALE_RECORDED',
    details:
      discountAmount > 0
        ? `Sold ${qty} ${updatedProduct.unit} of ${updatedProduct.name} - Total: ${formatCedis(totalAmount)}, Discount: ${formatCedis(discountAmount)}, Final: ${formatCedis(finalAmount)}`
        : `Sold ${qty} ${updatedProduct.unit} of ${updatedProduct.name} - Total: ${formatCedis(finalAmount)}`,
    ipAddress: req.ip
  });

  const populatedSale = await Sale.findById(sale._id)
    .populate('product', 'name category unit')
    .populate('soldBy', 'name email');

  res.status(201).json(sanitizeSaleForRole(populatedSale, req.user));
});

// @desc    Get sales (CEO sees all; Manager sees own sales without profit/cost)
// @route   GET /api/sales
// @access  Private
export const getSales = asyncHandler(async (req, res) => {
  const { startDate, endDate, userId } = req.query;

  const query = {};
  if (startDate && endDate) {
    query.saleDate = {
      $gte: new Date(startDate),
      $lte: new Date(endDate)
    };
  }

  if (isCeoUser(req.user)) {
    if (userId) query.soldBy = userId;
  } else {
    query.soldBy = req.user._id;
  }

  const findQuery = Sale.find(query)
    .populate('product', 'name category unit')
    .populate('soldBy', 'name email')
    .sort({ saleDate: -1 });

  if (!isCeoUser(req.user)) {
    findQuery.select('-costPrice -profit');
  }

  const sales = await findQuery;
  res.json(sales);
});

// @desc    Get sales by current user
// @route   GET /api/sales/my-sales
// @access  Private
export const getMySales = asyncHandler(async (req, res) => {
  const findQuery = Sale.find({ soldBy: req.user._id })
    .populate('product', 'name category unit')
    .sort({ saleDate: -1 });

  if (!isCeoUser(req.user)) {
    findQuery.select('-costPrice -profit');
  }

  const sales = await findQuery;
  res.json(sales);
});

// @desc    Get daily sales
// @route   GET /api/sales/daily/:date
// @access  Private
export const getDailySalesReport = asyncHandler(async (req, res) => {
  const range = parseDayRange(req.params.date);
  if (!range) {
    res.status(400);
    throw new Error('Invalid date format. Expected YYYY-MM-DD');
  }

  const query = {
    saleDate: { $gte: range.startDate, $lte: range.endDate },
    ...(isCeoUser(req.user) ? {} : { soldBy: req.user._id })
  };

  const findQuery = Sale.find(query)
    .populate('product', 'name category unit')
    .populate('soldBy', 'name email')
    .sort({ saleDate: -1 });

  if (!isCeoUser(req.user)) {
    findQuery.select('-costPrice -profit');
  }

  const sales = await findQuery;
  res.json(sales);
});

// @desc    Get monthly sales
// @route   GET /api/sales/monthly/:year/:month
// @access  Private
export const getMonthlySalesReport = asyncHandler(async (req, res) => {
  const year = parseInt(req.params.year, 10);
  const month = parseInt(req.params.month, 10);

  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    res.status(400);
    throw new Error('Invalid year or month');
  }

  const startDate = new Date(year, month - 1, 1, 0, 0, 0, 0);
  const endDate = new Date(year, month, 0, 23, 59, 59, 999);

  const query = {
    saleDate: { $gte: startDate, $lte: endDate },
    ...(isCeoUser(req.user) ? {} : { soldBy: req.user._id })
  };

  const findQuery = Sale.find(query)
    .populate('product', 'name category unit')
    .populate('soldBy', 'name email')
    .sort({ saleDate: -1 });

  if (!isCeoUser(req.user)) {
    findQuery.select('-costPrice -profit');
  }

  const sales = await findQuery;
  res.json(sales);
});

// @desc    Get top selling products
// @route   GET /api/sales/top-products
// @access  Private
export const getTopProducts = asyncHandler(async (req, res) => {
  const limit = parseInt(req.query.limit, 10) || 10;

  const projectStage = {
    productName: 1,
    totalSold: 1,
    totalRevenue: { $round: ['$totalRevenue', 2] },
    ...(isCeoUser(req.user) ? { totalProfit: { $round: ['$totalProfit', 2] } } : {})
  };

  const topProducts = await Sale.aggregate([
    {
      $group: {
        _id: '$product',
        productName: { $first: '$productName' },
        totalSold: { $sum: '$quantitySold' },
        totalRevenue: { $sum: { $ifNull: ['$finalAmount', '$totalAmount'] } },
        totalProfit: { $sum: '$profit' }
      }
    },
    { $project: projectStage },
    { $sort: { totalRevenue: -1 } },
    { $limit: limit }
  ]);

  res.json(topProducts);
});
