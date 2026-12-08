import validator from 'validator';

const STRONG_PASSWORD_OPTS = {
  minLength: 8,
  minLowercase: 1,
  minUppercase: 1,
  minNumbers: 1,
  minSymbols: 1
};

const cleanText = (val) => (typeof val === 'string' ? validator.trim(val) : val);

// Sanitize and validate product input
export const validateProductInput = (req, res, next) => {
  if (req.body.name !== undefined) req.body.name = cleanText(req.body.name);
  if (req.body.category !== undefined) req.body.category = cleanText(req.body.category);
  if (req.body.description !== undefined) req.body.description = cleanText(req.body.description);
  if (req.body.unit !== undefined) req.body.unit = cleanText(req.body.unit);

  const { name, category, costPrice, sellingPrice, quantityInStock, lowStockThreshold } = req.body;

  if (!name || typeof name !== 'string' || name.length < 2 || name.length > 100) {
    return res.status(400).json({ message: 'Product name must be between 2 and 100 characters' });
  }

  if (!category || typeof category !== 'string' || category.length < 2 || category.length > 50) {
    return res.status(400).json({ message: 'Category must be between 2 and 50 characters' });
  }

  if (costPrice !== undefined && !validator.isFloat(String(costPrice), { min: 0 })) {
    return res.status(400).json({ message: 'Cost price must be a valid non-negative number' });
  }

  if (sellingPrice !== undefined && !validator.isFloat(String(sellingPrice), { min: 0 })) {
    return res.status(400).json({ message: 'Selling price must be a valid non-negative number' });
  }

  if (quantityInStock !== undefined && !validator.isInt(String(quantityInStock), { min: 0 })) {
    return res.status(400).json({ message: 'Quantity must be a valid non-negative integer' });
  }

  if (lowStockThreshold !== undefined && !validator.isInt(String(lowStockThreshold), { min: 0 })) {
    return res.status(400).json({ message: 'Low stock threshold must be a valid non-negative integer' });
  }

  next();
};

// Validate single sale input
export const validateSaleInput = (req, res, next) => {
  const { productId, quantitySold, discount } = req.body;

  if (!productId || !validator.isMongoId(String(productId))) {
    return res.status(400).json({ message: 'Invalid product ID' });
  }

  if (quantitySold === undefined || !validator.isInt(String(quantitySold), { min: 1, max: 10000 })) {
    return res.status(400).json({ message: 'Quantity sold must be between 1 and 10,000' });
  }

  if (discount !== undefined && !validator.isFloat(String(discount), { min: 0, max: 1000000 })) {
    return res.status(400).json({ message: 'Invalid discount amount' });
  }

  next();
};

// Validate multi-item cart checkout input
export const validateCheckoutInput = (req, res, next) => {
  const { items, paymentType, customerName, dueDate } = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: 'Cart must include at least one item' });
  }

  if (items.length > 100) {
    return res.status(400).json({ message: 'Cart cannot exceed 100 items per checkout' });
  }

  const seenProducts = new Set();
  for (const item of items) {
    if (!item || !item.productId || !validator.isMongoId(String(item.productId))) {
      return res.status(400).json({ message: 'Each cart item must have a valid product ID' });
    }

    const pid = String(item.productId);
    if (seenProducts.has(pid)) {
      return res.status(400).json({
        message: 'Duplicate product in cart. Combine quantities into a single line item.'
      });
    }
    seenProducts.add(pid);

    if (
      item.quantitySold === undefined ||
      !validator.isInt(String(item.quantitySold), { min: 1, max: 10000 })
    ) {
      return res.status(400).json({ message: 'Quantity sold must be an integer between 1 and 10,000' });
    }

    if (
      item.discount !== undefined &&
      !validator.isFloat(String(item.discount), { min: 0, max: 1000000 })
    ) {
      return res.status(400).json({ message: 'Invalid discount amount' });
    }
  }

  if (paymentType !== undefined && !['cash', 'credit'].includes(paymentType)) {
    return res.status(400).json({ message: 'Payment type must be "cash" or "credit"' });
  }

  if (paymentType === 'credit') {
    const cleanCustomer = cleanText(customerName);
    if (!cleanCustomer || cleanCustomer.length === 0) {
      return res.status(400).json({ message: 'Customer name is required for credit sales' });
    }
    req.body.customerName = cleanCustomer;
  } else if (customerName !== undefined) {
    req.body.customerName = cleanText(customerName);
  }

  if (dueDate) {
    const parsed = new Date(dueDate);
    if (Number.isNaN(parsed.getTime())) {
      return res.status(400).json({ message: 'Invalid due date' });
    }
  }

  next();
};

// Validate user registration (all fields required)
export const validateUserRegistration = (req, res, next) => {
  if (req.body.name !== undefined) req.body.name = cleanText(req.body.name);
  if (req.body.email !== undefined) {
    req.body.email = validator.normalizeEmail(String(req.body.email)) || cleanText(req.body.email);
  }

  const { name, email, password, role } = req.body;

  if (!name || typeof name !== 'string' || name.length < 2 || name.length > 50) {
    return res.status(400).json({ message: 'Name must be between 2 and 50 characters' });
  }

  if (!email || !validator.isEmail(String(email))) {
    return res.status(400).json({ message: 'Please provide a valid email address' });
  }

  if (!password || !validator.isStrongPassword(String(password), STRONG_PASSWORD_OPTS)) {
    return res.status(400).json({
      message: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character'
    });
  }

  if (!role || !['ceo', 'manager'].includes(role)) {
    return res.status(400).json({ message: 'Invalid role' });
  }

  next();
};

// Validate user update (fields optional, strong password if provided)
export const validateUserUpdate = (req, res, next) => {
  if (req.body.name !== undefined) req.body.name = cleanText(req.body.name);
  if (req.body.email !== undefined) {
    req.body.email = validator.normalizeEmail(String(req.body.email)) || cleanText(req.body.email);
  }

  const { name, email, password, role } = req.body;

  if (name !== undefined && (typeof name !== 'string' || name.length < 2 || name.length > 50)) {
    return res.status(400).json({ message: 'Name must be between 2 and 50 characters' });
  }

  if (email !== undefined && !validator.isEmail(String(email))) {
    return res.status(400).json({ message: 'Please provide a valid email address' });
  }

  if (password !== undefined && password !== '') {
    if (!validator.isStrongPassword(String(password), STRONG_PASSWORD_OPTS)) {
      return res.status(400).json({
        message: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character'
      });
    }
  }

  if (role !== undefined && !['ceo', 'manager'].includes(role)) {
    return res.status(400).json({ message: 'Invalid role' });
  }

  next();
};

// Validate password reset
export const validatePasswordReset = (req, res, next) => {
  const { newPassword } = req.body;

  if (!newPassword || !validator.isStrongPassword(String(newPassword), STRONG_PASSWORD_OPTS)) {
    return res.status(400).json({
      message: 'New password must be at least 8 characters with uppercase, lowercase, number, and special character'
    });
  }

  next();
};

// Validate login
export const validateLogin = (req, res, next) => {
  const { email, password } = req.body;

  if (email) {
    req.body.email = validator.normalizeEmail(String(email)) || cleanText(String(email)).toLowerCase();
  }

  if (!req.body.email || !validator.isEmail(String(req.body.email))) {
    return res.status(400).json({ message: 'Please provide a valid email address' });
  }

  if (!password || String(password).length < 6) {
    return res.status(400).json({ message: 'Password is required' });
  }

  next();
};
