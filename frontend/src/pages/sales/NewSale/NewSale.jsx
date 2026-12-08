import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';
import { useAuth } from '../../../hooks/useAuth';
import { getAllProducts } from '../../../services/productService';
import { checkoutSale } from '../../../services/salesService';
import {
  calculateFinalAmount,
  calculateProfit,
  calculateTotalRevenue,
  formatCedis,
  fromCents,
  roundCurrency,
  toCents
} from '../../../utils/calculateProfit';
import Button from '../../../components/common/Button/Button';
import Loader from '../../../components/common/Loader/Loader';
import toast from 'react-hot-toast';
import './NewSale.css';

const NewSale = () => {
  const { user } = useAuth();
  const [products, setProducts] = useState([]);
  const [selectedProduct, setSelectedProduct] = useState('');
  const [quantity, setQuantity] = useState('');
  const [discount, setDiscount] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [paymentType, setPaymentType] = useState('cash');
  const [customerName, setCustomerName] = useState('Walk-in');
  const [cart, setCart] = useState([]);
  const [checkoutKey, setCheckoutKey] = useState(() => uuidv4());
  const [showReceipt, setShowReceipt] = useState(false);
  const [receiptData, setReceiptData] = useState(null);
  const receiptRef = useRef();

  const navigate = useNavigate();
  const isCEO = user?.role === 'ceo';

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getAllProducts();
      const availableProducts = data.filter((p) => p.quantityInStock > 0);
      setProducts(availableProducts);
    } catch (err) {
      console.error('Failed to load products:', err);
      toast.error('Failed to load products');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getAllProducts()
      .then((data) => {
        if (active) setProducts(data.filter((p) => p.quantityInStock > 0));
      })
      .catch((err) => {
        if (active) {
          console.error('Failed to load products:', err);
          toast.error('Failed to load products');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredProducts = useMemo(() => {
    if (!searchTerm) return products;
    const q = searchTerm.toLowerCase();
    return products.filter(
      (product) =>
        product.name.toLowerCase().includes(q) ||
        product.category.toLowerCase().includes(q)
    );
  }, [products, searchTerm]);

  const getSelectedProductDetails = () => {
    return products.find((p) => p._id === selectedProduct);
  };

  const addToCart = () => {
    if (!selectedProduct || !quantity) {
      toast.error('Please select a product and quantity');
      return;
    }

    const product = getSelectedProductDetails();
    if (!product) {
      toast.error('Selected product not found');
      return;
    }

    const qty = parseInt(quantity, 10);
    const discountAmount = roundCurrency(discount || 0);

    if (!Number.isInteger(qty) || qty <= 0) {
      toast.error('Please enter a valid positive quantity');
      return;
    }

    if (qty > product.quantityInStock) {
      toast.error(`Insufficient stock! Only ${product.quantityInStock} ${product.unit} available`);
      return;
    }

    const totalAmount = calculateTotalRevenue(product.sellingPrice, qty);

    if (discountAmount < 0) {
      toast.error('Discount cannot be negative');
      return;
    }

    if (toCents(discountAmount) > toCents(totalAmount)) {
      toast.error('Discount cannot exceed total amount');
      return;
    }

    const finalAmount = calculateFinalAmount(totalAmount, discountAmount);
    const profit =
      isCEO && product.costPrice !== undefined
        ? calculateProfit(product.costPrice, product.sellingPrice, qty, discountAmount)
        : null;

    const existingIndex = cart.findIndex((item) => item.productId === selectedProduct);
    if (existingIndex >= 0) {
      toast.error('Product already in cart. Remove it first to add with different quantity/discount.');
      return;
    }

    const cartItem = {
      productId: product._id,
      productName: product.name,
      quantity: qty,
      unitPrice: roundCurrency(product.sellingPrice),
      unit: product.unit,
      totalAmount,
      discount: discountAmount,
      finalAmount,
      profit
    };

    setCart((prev) => [...prev, cartItem]);
    setCheckoutKey(uuidv4());
    toast.success(`${product.name} added to cart`);

    setSelectedProduct('');
    setQuantity('');
    setDiscount('');
    setSearchTerm('');
  };

  const removeFromCart = (productId) => {
    setCart((prev) => prev.filter((item) => item.productId !== productId));
    setCheckoutKey(uuidv4());
    toast.success('Item removed from cart');
  };

  const getCartTotals = () => {
    const totalAmountCents = cart.reduce((sum, item) => sum + toCents(item.totalAmount), 0);
    const totalDiscountCents = cart.reduce((sum, item) => sum + toCents(item.discount), 0);
    const finalAmountCents = cart.reduce((sum, item) => sum + toCents(item.finalAmount), 0);
    const totalProfitCents = isCEO
      ? cart.reduce((sum, item) => sum + toCents(item.profit || 0), 0)
      : 0;
    const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);

    return {
      totalAmount: fromCents(totalAmountCents),
      totalDiscount: fromCents(totalDiscountCents),
      finalAmount: fromCents(finalAmountCents),
      totalProfit: fromCents(totalProfitCents),
      totalItems
    };
  };

  const completeSale = async () => {
    if (saving) return;
    if (cart.length === 0) {
      toast.error('Cart is empty!');
      return;
    }

    if (paymentType === 'credit' && (!customerName || customerName.trim() === '')) {
      toast.error('Please provide customer name for credit sales');
      return;
    }

    setSaving(true);

    try {
      const payload = {
        items: cart.map((item) => ({
          productId: item.productId,
          quantitySold: item.quantity,
          discount: item.discount
        })),
        paymentType,
        customerName: paymentType === 'credit' ? customerName.trim() : 'Walk-in',
        notes: cart.length > 1 ? `Multi-item sale - ${cart.length} products` : '',
        idempotencyKey: checkoutKey
      };

      const result = await checkoutSale(payload);
      const totals = getCartTotals();

      const newReceiptData = {
        items: cart,
        totals,
        saleDate: result?.sales?.[0]?.saleDate || new Date(),
        soldBy: user.name,
        customerName: paymentType === 'credit' ? customerName.trim() : 'Walk-in',
        paymentType,
        receiptNumber: result.receiptNumber || `RCP-${Date.now()}`
      };

      setReceiptData(newReceiptData);
      setShowReceipt(true);

      if (paymentType === 'credit') {
        toast.success(
          `Credit sale & invoice (${newReceiptData.receiptNumber}) recorded! Manage due dates and payments in Invoices.`
        );
      } else {
        toast.success('Sale completed successfully!');
      }

      setCart([]);
      setCheckoutKey(uuidv4());
      fetchProducts();
    } catch (error) {
      toast.error(error.response?.data?.message || error.message || 'Failed to complete sale');
    } finally {
      setSaving(false);
    }
  };

  const handlePrint = () => {
    const printContent = receiptRef.current;
    const windowPrint = window.open('', '', 'width=800,height=600');
    if (!windowPrint) {
      toast.error('Please allow popups to print receipts');
      return;
    }
    windowPrint.document.write(`
      <html>
        <head>
          <title>Receipt - ${receiptData?.receiptNumber}</title>
          <style>
            body { font-family: 'Courier New', monospace; padding: 20px; }
            .receipt { max-width: 400px; margin: 0 auto; }
            .header { text-align: center; border-bottom: 2px dashed #000; padding-bottom: 10px; margin-bottom: 10px; }
            .item { display: flex; justify-content: space-between; padding: 5px 0; }
            .discount-line { color: #ef4444; font-size: 0.9em; }
            .totals { border-top: 2px dashed #000; margin-top: 10px; padding-top: 10px; font-weight: bold; }
            .footer { text-align: center; margin-top: 20px; font-size: 12px; }
          </style>
        </head>
        <body>
          ${printContent.innerHTML}
        </body>
      </html>
    `);
    windowPrint.document.close();
    windowPrint.focus();
    windowPrint.print();
    windowPrint.close();
  };

  if (loading) {
    return <Loader fullScreen />;
  }

  const cartTotals = getCartTotals();

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">💰 New Sale</h1>
        <p className="page-subtitle">Add products to cart and complete sale</p>
      </div>

      <div className="sale-layout">
        <div className="sale-form-container">
          <h2 className="section-title">Add Products</h2>

          <div className="input-group">
            <label htmlFor="paymentType" className="input-label">
              Payment Type
            </label>
            <select
              id="paymentType"
              value={paymentType}
              onChange={(e) => {
                setPaymentType(e.target.value);
                setCheckoutKey(uuidv4());
              }}
              className="input-field"
            >
              <option value="cash">Cash (Paid immediately)</option>
              <option value="credit">Credit (Customer to pay later)</option>
            </select>
            <small className="help-text">Choose if the customer pays now or buys on credit.</small>
          </div>

          {paymentType === 'credit' && (
            <div className="input-group">
              <label htmlFor="customerName" className="input-label">
                Customer Name <span className="required">*</span>
              </label>
              <input
                type="text"
                id="customerName"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name (for credit records)"
                className="input-field"
              />
              <small className="help-text">Enter customer name so managers can follow up.</small>
            </div>
          )}

          <div className="input-group">
            <label htmlFor="search" className="input-label">
              🔍 Search Products
            </label>
            <input
              type="text"
              id="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by product name or category..."
              className="input-field"
            />
            {searchTerm && (
              <small className="help-text">
                {filteredProducts.length} product(s) found
              </small>
            )}
          </div>

          <div className="input-group">
            <label htmlFor="product" className="input-label">
              Select Product <span className="required">*</span>
            </label>
            <select
              id="product"
              value={selectedProduct}
              onChange={(e) => {
                setSelectedProduct(e.target.value);
                setQuantity('');
                setDiscount('');
              }}
              className="input-field"
            >
              <option value="">-- Select a product --</option>
              {filteredProducts.length > 0 ? (
                filteredProducts.map((product) => (
                  <option key={product._id} value={product._id}>
                    {product.name} - {formatCedis(product.sellingPrice)} ({product.quantityInStock} {product.unit} available)
                  </option>
                ))
              ) : (
                <option value="" disabled>No products found</option>
              )}
            </select>
          </div>

          {selectedProduct && (
            <>
              <div className="input-group">
                <label htmlFor="quantity" className="input-label">
                  Quantity <span className="required">*</span>
                </label>
                <input
                  type="number"
                  id="quantity"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder="Enter quantity"
                  min="1"
                  max={getSelectedProductDetails()?.quantityInStock}
                  className="input-field"
                />
                <small className="help-text">
                  Available: {getSelectedProductDetails()?.quantityInStock} {getSelectedProductDetails()?.unit}
                </small>
              </div>

              <div className="input-group">
                <label htmlFor="discount" className="input-label">
                  💸 Discount (Optional)
                </label>
                <input
                  type="number"
                  id="discount"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  placeholder="Enter discount amount (GH₵)"
                  min="0"
                  max={
                    quantity
                      ? calculateTotalRevenue(getSelectedProductDetails()?.sellingPrice, parseInt(quantity, 10) || 0)
                      : 0
                  }
                  step="0.01"
                  className="input-field"
                />
                <small className="help-text">
                  {discount && quantity
                    ? `You're giving ${formatCedis(parseFloat(discount))} discount`
                    : 'Enter amount to reduce from total (e.g., 20 for GH₵ 20 off)'}
                </small>
              </div>

              {quantity && (
                <div className="sale-preview">
                  <div className="preview-row">
                    <span>Subtotal:</span>
                    <span>
                      {formatCedis(
                        calculateTotalRevenue(
                          getSelectedProductDetails()?.sellingPrice,
                          parseInt(quantity, 10) || 0
                        )
                      )}
                    </span>
                  </div>
                  {discount && parseFloat(discount) > 0 && (
                    <div className="preview-row discount">
                      <span>Discount:</span>
                      <span>- {formatCedis(parseFloat(discount))}</span>
                    </div>
                  )}
                  <div className="preview-row final">
                    <span>Final Price:</span>
                    <span>
                      {formatCedis(
                        calculateFinalAmount(
                          calculateTotalRevenue(
                            getSelectedProductDetails()?.sellingPrice,
                            parseInt(quantity, 10) || 0
                          ),
                          parseFloat(discount) || 0
                        )
                      )}
                    </span>
                  </div>
                </div>
              )}
            </>
          )}

          <Button
            type="button"
            variant="primary"
            onClick={addToCart}
            disabled={!selectedProduct || !quantity}
            fullWidth
          >
            ➕ Add to Cart
          </Button>
        </div>

        <div className="cart-container">
          <h2 className="section-title">Shopping Cart ({cart.length})</h2>

          {cart.length === 0 ? (
            <div className="empty-cart">
              <p>🛒 Cart is empty</p>
              <small>Add products to start a sale</small>
            </div>
          ) : (
            <>
              <div className="cart-items">
                {cart.map((item) => (
                  <div key={item.productId} className="cart-item">
                    <div className="item-details">
                      <h4>{item.productName}</h4>
                      <p>{item.quantity} {item.unit} × {formatCedis(item.unitPrice)}</p>
                      {item.discount > 0 && (
                        <p className="item-discount">Discount: -{formatCedis(item.discount)}</p>
                      )}
                    </div>
                    <div className="item-actions">
                      <div className="item-pricing">
                        {item.discount > 0 && (
                          <span className="original-price">{formatCedis(item.totalAmount)}</span>
                        )}
                        <span className="item-total">{formatCedis(item.finalAmount)}</span>
                      </div>
                      <button
                        className="remove-btn"
                        onClick={() => removeFromCart(item.productId)}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="cart-summary">
                <div className="summary-row">
                  <span>Total Items:</span>
                  <span>{cartTotals.totalItems}</span>
                </div>
                <div className="summary-row">
                  <span>Subtotal:</span>
                  <span>{formatCedis(cartTotals.totalAmount)}</span>
                </div>
                {cartTotals.totalDiscount > 0 && (
                  <div className="summary-row discount">
                    <span>Total Discount:</span>
                    <span>-{formatCedis(cartTotals.totalDiscount)}</span>
                  </div>
                )}
                <div className="summary-row total">
                  <span>Final Amount:</span>
                  <span>{formatCedis(cartTotals.finalAmount)}</span>
                </div>
                {isCEO && (
                  <div className="summary-row profit">
                    <span>Expected Profit:</span>
                    <span>{formatCedis(cartTotals.totalProfit)}</span>
                  </div>
                )}
              </div>

              <div className="cart-actions">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCart([]);
                    setCheckoutKey(uuidv4());
                  }}
                >
                  Clear Cart
                </Button>
                <Button
                  variant="success"
                  onClick={completeSale}
                  loading={saving}
                >
                  Complete Sale
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      {showReceipt && receiptData && (
        <div className="modal-overlay" onClick={() => setShowReceipt(false)}>
          <div className="modal-content receipt-modal" onClick={(e) => e.stopPropagation()}>
            <div ref={receiptRef} className="receipt">
              <div className="header">
                <h2>{receiptData.paymentType === 'credit' ? 'CREDIT INVOICE' : 'SALES RECEIPT'}</h2>
                <p><strong>Fadila Enterprise</strong></p>
                <p>Receipt #: {receiptData.receiptNumber}</p>
                <p>{new Date(receiptData.saleDate).toLocaleString()}</p>
                <p>Sold by: {receiptData.soldBy}</p>
                {receiptData.paymentType === 'credit' && (
                  <p>Customer: {receiptData.customerName}</p>
                )}
              </div>

              <div className="items">
                {receiptData.items.map((item) => (
                  <div key={item.productId}>
                    <div className="item">
                      <div>
                        <strong>{item.productName}</strong>
                        <br />
                        <small>{item.quantity} {item.unit} × {formatCedis(item.unitPrice)}</small>
                      </div>
                      <div>{formatCedis(item.totalAmount)}</div>
                    </div>
                    {item.discount > 0 && (
                      <div className="item discount-line">
                        <div>Discount</div>
                        <div>-{formatCedis(item.discount)}</div>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="totals">
                <div className="item">
                  <span>Total Items:</span>
                  <span>{receiptData.totals.totalItems}</span>
                </div>
                <div className="item">
                  <span>Subtotal:</span>
                  <span>{formatCedis(receiptData.totals.totalAmount)}</span>
                </div>
                {receiptData.totals.totalDiscount > 0 && (
                  <div className="item discount-line">
                    <span>Total Discount:</span>
                    <span>-{formatCedis(receiptData.totals.totalDiscount)}</span>
                  </div>
                )}
                <div className="item">
                  <span><strong>TOTAL AMOUNT:</strong></span>
                  <span><strong>{formatCedis(receiptData.totals.finalAmount)}</strong></span>
                </div>
                {receiptData.totals.totalDiscount > 0 && (
                  <div className="item" style={{ fontSize: '0.9em', color: '#10b981' }}>
                    <span>You Saved:</span>
                    <span>{formatCedis(receiptData.totals.totalDiscount)}</span>
                  </div>
                )}
              </div>

              <div className="footer">
                <p>Thank you for doing business with us!</p>
                <p>Visit us again soon 😊</p>
              </div>
            </div>

            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setShowReceipt(false)}>
                Close
              </Button>
              <Button variant="primary" onClick={handlePrint}>
                🖨️ Print Receipt
              </Button>
              <Button
                variant="success"
                onClick={() => {
                  setShowReceipt(false);
                  navigate('/sales/history');
                }}
              >
                View Sales History
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default NewSale;
