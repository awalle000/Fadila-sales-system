import asyncHandler from 'express-async-handler';
import Product from '../models/Product.js';
import { ActivityLog } from '../models/ActivityLog.js';
import { isCeoUser, sanitizeProductForRole } from '../utils/roleSerializer.js';

// @desc    Create new product
// @route   POST /api/products
// @access  Private/CEO or Manager
export const addProduct = asyncHandler(async (req, res) => {
  const { name, category, costPrice, sellingPrice, quantityInStock, lowStockThreshold, unit, description } = req.body;

  if (!name || !category || costPrice === undefined || sellingPrice === undefined) {
    res.status(400);
    throw new Error('Please provide name, category, cost price, and selling price');
  }

  if (Number(costPrice) < 0 || Number(sellingPrice) < 0) {
    res.status(400);
    throw new Error('Prices cannot be negative');
  }

  const product = await Product.create({
    name,
    category,
    costPrice: Number(costPrice),
    sellingPrice: Number(sellingPrice),
    quantityInStock: quantityInStock !== undefined ? Number(quantityInStock) : 0,
    lowStockThreshold: lowStockThreshold !== undefined ? Number(lowStockThreshold) : 10,
    unit: unit || 'pcs',
    description
  });

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'PRODUCT_CREATED',
    details: `Created product: ${name} - GH₵${sellingPrice}`,
    ipAddress: req.ip
  });

  res.status(201).json(sanitizeProductForRole(product, req.user));
});

// @desc    Get all active products
// @route   GET /api/products
// @access  Private
export const getProducts = asyncHandler(async (req, res) => {
  const query = Product.find({ isActive: true }).sort({ name: 1 });
  if (!isCeoUser(req.user)) {
    query.select('-costPrice');
  }
  const products = await query;
  res.json(products);
});

// @desc    Get single product
// @route   GET /api/products/:id
// @access  Private
export const getProduct = asyncHandler(async (req, res) => {
  const query = Product.findById(req.params.id);
  if (!isCeoUser(req.user)) {
    query.select('-costPrice');
  }
  const product = await query;

  if (!product || !product.isActive) {
    res.status(404);
    throw new Error('Product not found');
  }

  res.json(product);
});

// @desc    Update product
// @route   PUT /api/products/:id
// @access  Private/CEO or Manager
export const updateProductById = asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id);

  if (!product || !product.isActive) {
    res.status(404);
    throw new Error('Product not found');
  }

  const allowedFields = ['name', 'category', 'sellingPrice', 'lowStockThreshold', 'unit', 'description'];
  if (isCeoUser(req.user)) {
    allowedFields.push('costPrice', 'quantityInStock');
  }

  const updates = {};
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      updates[field] = req.body[field];
    }
  }

  const updatedProduct = await Product.findByIdAndUpdate(
    req.params.id,
    updates,
    { new: true, runValidators: true }
  );

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'PRODUCT_UPDATED',
    details: `Updated product: ${updatedProduct.name}`,
    ipAddress: req.ip
  });

  res.json(sanitizeProductForRole(updatedProduct, req.user));
});

// @desc    Soft-delete product (CEO only)
// @route   DELETE /api/products/:id
// @access  Private/CEO
export const deleteProductById = asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id);

  if (!product || !product.isActive) {
    res.status(404);
    throw new Error('Product not found');
  }

  product.isActive = false;
  await product.save();

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'PRODUCT_DELETED',
    details: `Deleted product: ${product.name}`,
    ipAddress: req.ip
  });

  res.json({ message: 'Product deleted successfully' });
});

// @desc    Adjust product stock atomically
// @route   PUT /api/products/:id/stock
// @access  Private/CEO or Manager
export const adjustStock = asyncHandler(async (req, res) => {
  const parsedChange = parseInt(req.body.quantityChange, 10);
  const { reason } = req.body;

  if (!Number.isInteger(parsedChange) || parsedChange === 0) {
    res.status(400);
    throw new Error('Please provide a valid non-zero integer quantity change');
  }

  const existing = await Product.findById(req.params.id);
  if (!existing || !existing.isActive) {
    res.status(404);
    throw new Error('Product not found');
  }

  const filter = {
    _id: req.params.id,
    isActive: true,
    ...(parsedChange < 0 ? { quantityInStock: { $gte: Math.abs(parsedChange) } } : {})
  };

  const updatedProduct = await Product.findOneAndUpdate(
    filter,
    { $inc: { quantityInStock: parsedChange } },
    { new: true }
  );

  if (!updatedProduct) {
    res.status(400);
    throw new Error(`Insufficient stock. Current stock: ${existing.quantityInStock}`);
  }

  await ActivityLog.create({
    user: req.user._id,
    userName: req.user.name,
    action: 'STOCK_ADJUSTED',
    details: `${updatedProduct.name}: ${parsedChange > 0 ? '+' : ''}${parsedChange} ${updatedProduct.unit} (Reason: ${reason || 'Manual adjustment'})`,
    ipAddress: req.ip
  });

  res.json(sanitizeProductForRole(updatedProduct, req.user));
});

// @desc    Get low stock products
// @route   GET /api/products/alerts/low-stock
// @access  Private
export const getLowStock = asyncHandler(async (req, res) => {
  const query = Product.find({
    $expr: { $lte: ['$quantityInStock', '$lowStockThreshold'] },
    isActive: true
  }).sort({ quantityInStock: 1 });

  if (!isCeoUser(req.user)) {
    query.select('-costPrice');
  }

  const lowStockProducts = await query;
  res.json(lowStockProducts);
});

// @desc    Get product categories
// @route   GET /api/products/categories
// @access  Private
export const getCategories = asyncHandler(async (req, res) => {
  const categories = await Product.distinct('category', { isActive: true });
  res.json(categories.sort());
});
