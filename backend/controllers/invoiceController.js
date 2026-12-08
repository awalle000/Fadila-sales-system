import asyncHandler from 'express-async-handler';
import Invoice from '../models/Invoice.js';
import Counter from '../models/Counter.js';
import { ActivityLog } from '../models/ActivityLog.js';
import { formatCedis, fromCents, roundCurrency, toCents } from '../utils/calculateProfit.js';
import { isCeoUser, sanitizeInvoiceForRole } from '../utils/roleSerializer.js';

// @desc    Create new invoice
// @route   POST /api/invoices
// @access  Private (Manager or CEO)
export const createInvoice = asyncHandler(async (req, res) => {
  const {
    items,
    totals,
    saleDate,
    soldBy,
    sellerName,
    customerName,
    paymentType = 'credit',
    payments = [],
    dueDate,
    notes,
    idempotencyKey
  } = req.body;

  if (!items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: 'Invoice must include at least one item' });
  }

  if (!totals || typeof totals.finalAmount !== 'number' || Number.isNaN(totals.finalAmount) || totals.finalAmount < 0) {
    return res.status(400).json({ message: 'Invoice totals must include valid non-negative numeric finalAmount' });
  }

  if (!['cash', 'credit'].includes(paymentType)) {
    return res.status(400).json({ message: 'Payment type must be "cash" or "credit"' });
  }

  if (idempotencyKey) {
    const existing = await Invoice.findOne({ idempotencyKey })
      .populate('soldBy', 'name email')
      .populate('payments.recordedBy', 'name email');
    if (existing) {
      return res.status(200).json(sanitizeInvoiceForRole(existing, req.user));
    }
  }

  const normalizedItems = items.map((item) => {
    const qty = parseInt(item.quantity, 10) || 1;
    const unitPrice = roundCurrency(item.unitPrice || 0);
    const discount = roundCurrency(item.discount || 0);
    const computedFinal = fromCents(Math.max(0, toCents(unitPrice) * qty - toCents(discount)));
    return {
      product: item.product || item.productId || undefined,
      productName: item.productName,
      quantity: qty,
      unitPrice,
      discount,
      finalAmount: item.finalAmount !== undefined ? roundCurrency(item.finalAmount) : computedFinal,
      unit: item.unit
    };
  });

  const normalizedTotals = {
    totalAmount: roundCurrency(totals.totalAmount ?? totals.finalAmount),
    totalDiscount: roundCurrency(totals.totalDiscount ?? 0),
    finalAmount: roundCurrency(totals.finalAmount),
    totalProfit: roundCurrency(totals.totalProfit ?? 0),
    totalItems: totals.totalItems ?? normalizedItems.reduce((sum, it) => sum + it.quantity, 0)
  };

  const normalizedPayments = Array.isArray(payments)
    ? payments
        .filter((p) => Number(p?.amount) > 0)
        .map((p) => ({
          amount: roundCurrency(p.amount),
          date: p.date ? new Date(p.date) : new Date(),
          recordedBy: p.recordedBy || req.user._id,
          note: p.note || '',
          ...(p.idempotencyKey ? { idempotencyKey: p.idempotencyKey } : {})
        }))
    : [];

  const paidCents = normalizedPayments.reduce((sum, p) => sum + toCents(p.amount), 0);
  const finalCents = toCents(normalizedTotals.finalAmount);

  const remainingCents = paymentType === 'cash' ? 0 : Math.max(0, finalCents - paidCents);
  const remainingBalance = fromCents(remainingCents);
  const status = paymentType === 'cash' || remainingCents === 0 ? 'paid' : 'pending';

  const year = new Date().getFullYear();
  const counter = await Counter.findByIdAndUpdate(
    { _id: `invoice-${year}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );

  const receiptNumber = `INV-${year}-${String(counter.seq).padStart(7, '0')}`;

  const invoice = await Invoice.create({
    receiptNumber,
    items: normalizedItems,
    totals: normalizedTotals,
    saleDate: saleDate || new Date(),
    soldBy: soldBy || req.user._id,
    sellerName: sellerName || req.user.name,
    customerName: customerName || 'Walk-in',
    paymentType,
    status,
    remainingBalance,
    payments: normalizedPayments,
    dueDate: dueDate || null,
    notes: notes || '',
    ...(idempotencyKey ? { idempotencyKey } : {})
  });

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'INVOICE_CREATED',
    details: `Created invoice ${receiptNumber} - Total: ${formatCedis(normalizedTotals.finalAmount)}`,
    ipAddress: req.ip
  });

  const populated = await Invoice.findById(invoice._id)
    .populate('soldBy', 'name email')
    .populate('payments.recordedBy', 'name email');

  return res.status(201).json(sanitizeInvoiceForRole(populated, req.user));
});

// @desc    Get all invoices
// @route   GET /api/invoices
// @access  Private (Manager or CEO)
export const getInvoices = asyncHandler(async (req, res) => {
  const { status, customerName, startDate, endDate } = req.query;
  const query = {};

  if (status && ['pending', 'paid'].includes(status)) query.status = status;
  if (customerName) query.customerName = { $regex: customerName, $options: 'i' };
  if (startDate && endDate) {
    query.saleDate = { $gte: new Date(startDate), $lte: new Date(endDate) };
  }

  const findQuery = Invoice.find(query)
    .populate('soldBy', 'name email')
    .populate('payments.recordedBy', 'name email')
    .sort({ createdAt: -1 });

  if (!isCeoUser(req.user)) {
    findQuery.select('-totals.totalProfit');
  }

  const invoices = await findQuery;
  res.json(invoices);
});

// @desc    Get invoice by id
// @route   GET /api/invoices/:id
// @access  Private (Manager or CEO)
export const getInvoiceById = asyncHandler(async (req, res) => {
  const findQuery = Invoice.findById(req.params.id)
    .populate('soldBy', 'name email')
    .populate('payments.recordedBy', 'name email');

  if (!isCeoUser(req.user)) {
    findQuery.select('-totals.totalProfit');
  }

  const invoice = await findQuery;

  if (!invoice) {
    return res.status(404).json({ message: 'Invoice not found' });
  }

  res.json(invoice);
});

// @desc    Update invoice
// @route   PUT /api/invoices/:id
// @access  Private (Manager or CEO)
export const updateInvoice = asyncHandler(async (req, res) => {
  const { dueDate, notes, customerName } = req.body;
  const invoice = await Invoice.findById(req.params.id);

  if (!invoice) {
    return res.status(404).json({ message: 'Invoice not found' });
  }

  if (dueDate !== undefined) {
    if (dueDate) {
      const parsed = new Date(dueDate);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ message: 'Invalid due date' });
      }
      invoice.dueDate = parsed;
    } else {
      invoice.dueDate = null;
    }
  }

  if (notes !== undefined) invoice.notes = String(notes).trim();
  if (customerName !== undefined) {
    const trimmed = String(customerName).trim();
    if (!trimmed) {
      return res.status(400).json({ message: 'Customer name cannot be empty' });
    }
    invoice.customerName = trimmed;
  }

  await invoice.save();

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'INVOICE_UPDATED',
    details: `Updated invoice ${invoice.receiptNumber}${dueDate !== undefined ? ` (dueDate: ${dueDate || 'cleared'})` : ''}`,
    ipAddress: req.ip
  });

  const populated = await Invoice.findById(invoice._id)
    .populate('soldBy', 'name email')
    .populate('payments.recordedBy', 'name email');

  res.json(sanitizeInvoiceForRole(populated, req.user));
});

// @desc    Record invoice payment (cent-accurate & idempotent)
// @route   POST /api/invoices/:id/payments
// @access  Private (Manager or CEO)
export const recordInvoicePayment = asyncHandler(async (req, res) => {
  const { amount, note, idempotencyKey } = req.body;
  const invoice = await Invoice.findById(req.params.id);

  if (!invoice) {
    return res.status(404).json({ message: 'Invoice not found' });
  }

  if (idempotencyKey) {
    const alreadyRecorded = invoice.payments.some((p) => p.idempotencyKey === idempotencyKey);
    if (alreadyRecorded) {
      const populated = await Invoice.findById(invoice._id)
        .populate('soldBy', 'name email')
        .populate('payments.recordedBy', 'name email');
      return res.status(200).json(sanitizeInvoiceForRole(populated, req.user));
    }
  }

  const remainingCents = toCents(invoice.remainingBalance);
  if (remainingCents <= 0 || invoice.status === 'paid') {
    return res.status(400).json({ message: 'Invoice is already fully paid' });
  }

  const payAmount = Number(amount);
  const payCents = toCents(payAmount);
  if (!Number.isFinite(payAmount) || payCents <= 0) {
    return res.status(400).json({ message: 'Invalid payment amount' });
  }

  const effectiveCents = Math.min(payCents, remainingCents);
  const effectivePayment = fromCents(effectiveCents);
  const newRemainingCents = remainingCents - effectiveCents;

  invoice.payments.push({
    amount: effectivePayment,
    date: new Date(),
    recordedBy: req.user._id,
    note: note ? String(note).trim() : '',
    ...(idempotencyKey ? { idempotencyKey } : {})
  });

  invoice.remainingBalance = fromCents(newRemainingCents);
  invoice.status = newRemainingCents === 0 ? 'paid' : 'pending';

  await invoice.save();

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'INVOICE_PAYMENT',
    details: `Recorded payment of ${formatCedis(effectivePayment)} on ${invoice.receiptNumber}. Remaining: ${formatCedis(invoice.remainingBalance)}`,
    ipAddress: req.ip
  });

  const populated = await Invoice.findById(invoice._id)
    .populate('soldBy', 'name email')
    .populate('payments.recordedBy', 'name email');

  res.json(sanitizeInvoiceForRole(populated, req.user));
});

// @desc    Delete invoice (CEO only)
// @route   DELETE /api/invoices/:id
// @access  Private (CEO only)
export const deleteInvoice = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findById(req.params.id);

  if (!invoice) {
    return res.status(404).json({ message: 'Invoice not found' });
  }

  await Invoice.findByIdAndDelete(req.params.id);

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'INVOICE_DELETED',
    details: `Deleted invoice ${invoice.receiptNumber} (${invoice.customerName})`,
    ipAddress: req.ip
  });

  res.json({ message: 'Invoice deleted successfully' });
});
