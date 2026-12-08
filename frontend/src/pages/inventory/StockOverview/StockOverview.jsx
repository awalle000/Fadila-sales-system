import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../hooks/useAuth';
import { getAllProducts } from '../../../services/productService';
import { formatCedis, fromCents, toCents } from '../../../utils/calculateProfit';
import Loader from '../../../components/common/Loader/Loader';
import toast from 'react-hot-toast';
import './StockOverview.css';

const StockOverview = () => {
  const { isCEO } = useAuth();
  const [products, setProducts] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(20);

  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    getAllProducts()
      .then((data) => {
        if (active) setProducts(data);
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
    if (filter === 'low') {
      return products.filter((p) => p.quantityInStock <= p.lowStockThreshold && p.quantityInStock > 0);
    }
    if (filter === 'out') {
      return products.filter((p) => p.quantityInStock === 0);
    }
    if (filter === 'good') {
      return products.filter((p) => p.quantityInStock > p.lowStockThreshold);
    }
    return products;
  }, [products, filter]);

  const inventoryValue = useMemo(() => {
    const totalValueCents = isCEO
      ? filteredProducts.reduce((sum, p) => sum + toCents(p.costPrice || 0) * p.quantityInStock, 0)
      : 0;
    const potentialRevenueCents = filteredProducts.reduce(
      (sum, p) => sum + toCents(p.sellingPrice || 0) * p.quantityInStock,
      0
    );
    return {
      totalValue: fromCents(totalValueCents),
      potentialRevenue: fromCents(potentialRevenueCents),
      potentialProfit: fromCents(potentialRevenueCents - totalValueCents)
    };
  }, [filteredProducts, isCEO]);

  const getStockStatus = (product) => {
    if (product.quantityInStock === 0) return 'out-of-stock';
    if (product.quantityInStock <= product.lowStockThreshold) return 'low-stock';
    return 'in-stock';
  };

  const getStockStatusText = (product) => {
    if (product.quantityInStock === 0) return '🔴 Out of Stock';
    if (product.quantityInStock <= product.lowStockThreshold) return '🟡 Low Stock';
    return '🟢 In Stock';
  };

  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentProducts = filteredProducts.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredProducts.length / itemsPerPage);

  const handlePageChange = (pageNumber) => {
    setCurrentPage(pageNumber);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePrevious = () => {
    if (currentPage > 1) handlePageChange(currentPage - 1);
  };

  const handleNext = () => {
    if (currentPage < totalPages) handlePageChange(currentPage + 1);
  };

  const getPageNumbers = () => {
    const pages = [];
    const maxPagesToShow = 5;

    if (totalPages <= maxPagesToShow) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else if (currentPage <= 3) {
      for (let i = 1; i <= 4; i++) pages.push(i);
      pages.push('...');
      pages.push(totalPages);
    } else if (currentPage >= totalPages - 2) {
      pages.push(1);
      pages.push('...');
      for (let i = totalPages - 3; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      pages.push('...');
      for (let i = currentPage - 1; i <= currentPage + 1; i++) pages.push(i);
      pages.push('...');
      pages.push(totalPages);
    }

    return pages;
  };

  if (loading) {
    return <Loader fullScreen />;
  }

  const lowStockCount = products.filter(
    (p) => p.quantityInStock <= p.lowStockThreshold && p.quantityInStock > 0
  ).length;
  const outOfStockCount = products.filter((p) => p.quantityInStock === 0).length;

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">📋 Stock Overview</h1>
        <p className="page-subtitle">Monitor your inventory levels</p>
      </div>

      <div className="inventory-summary">
        {isCEO && (
          <div className="summary-card">
            <div className="summary-icon">💰</div>
            <div className="summary-content">
              <h3>Inventory Value</h3>
              <div className="summary-value">{formatCedis(inventoryValue.totalValue)}</div>
              <small>Cost price of stock</small>
            </div>
          </div>
        )}

        <div className="summary-card">
          <div className="summary-icon">📈</div>
          <div className="summary-content">
            <h3>Potential Revenue</h3>
            <div className="summary-value">{formatCedis(inventoryValue.potentialRevenue)}</div>
            <small>If all stock sold</small>
          </div>
        </div>

        {isCEO && (
          <div className="summary-card">
            <div className="summary-icon">💵</div>
            <div className="summary-content">
              <h3>Potential Profit</h3>
              <div className="summary-value profit">{formatCedis(inventoryValue.potentialProfit)}</div>
              <small>Gross profit margin</small>
            </div>
          </div>
        )}

        <div className="summary-card">
          <div className="summary-icon">⚠️</div>
          <div className="summary-content">
            <h3>Stock Alerts</h3>
            <div className="summary-value alert">{lowStockCount + outOfStockCount}</div>
            <small>{outOfStockCount} out, {lowStockCount} low</small>
          </div>
        </div>
      </div>

      <div className="stock-filters">
        <button
          className={`stock-filter-btn ${filter === 'all' ? 'active' : ''}`}
          onClick={() => {
            setFilter('all');
            setCurrentPage(1);
          }}
        >
          All Products ({products.length})
        </button>
        <button
          className={`stock-filter-btn ${filter === 'good' ? 'active' : ''}`}
          onClick={() => {
            setFilter('good');
            setCurrentPage(1);
          }}
        >
          🟢 In Stock
        </button>
        <button
          className={`stock-filter-btn ${filter === 'low' ? 'active' : ''}`}
          onClick={() => {
            setFilter('low');
            setCurrentPage(1);
          }}
        >
          🟡 Low Stock ({lowStockCount})
        </button>
        <button
          className={`stock-filter-btn ${filter === 'out' ? 'active' : ''}`}
          onClick={() => {
            setFilter('out');
            setCurrentPage(1);
          }}
        >
          🔴 Out of Stock ({outOfStockCount})
        </button>
      </div>

      {filteredProducts.length > 0 && (
        <div className="results-info">
          Showing {indexOfFirstItem + 1} to {Math.min(indexOfLastItem, filteredProducts.length)} of {filteredProducts.length} products
        </div>
      )}

      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Category</th>
              <th>Current Stock</th>
              <th>Threshold</th>
              <th>Status</th>
              {isCEO && <th>Cost Value</th>}
              <th>Selling Value</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {currentProducts.length > 0 ? (
              currentProducts.map((product) => (
                <tr key={product._id} className={getStockStatus(product)}>
                  <td className="product-name">{product.name}</td>
                  <td>{product.category}</td>
                  <td className="stock-qty">
                    {product.quantityInStock} {product.unit}
                  </td>
                  <td>{product.lowStockThreshold} {product.unit}</td>
                  <td>
                    <span className={`status-badge ${getStockStatus(product)}`}>
                      {getStockStatusText(product)}
                    </span>
                  </td>
                  {isCEO && (
                    <td>{formatCedis(fromCents(toCents(product.costPrice || 0) * product.quantityInStock))}</td>
                  )}
                  <td className="revenue">
                    {formatCedis(fromCents(toCents(product.sellingPrice || 0) * product.quantityInStock))}
                  </td>
                  <td>
                    <button
                      className="btn-edit-stock"
                      onClick={() => navigate(`/products/edit/${product._id}`)}
                    >
                      Manage
                    </button>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={isCEO ? '8' : '7'} className="no-data">No products found</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {filteredProducts.length > itemsPerPage && (
        <div className="pagination">
          <button
            className="pagination-btn"
            onClick={handlePrevious}
            disabled={currentPage === 1}
          >
            ← Previous
          </button>

          <div className="pagination-numbers">
            {getPageNumbers().map((page, index) => (
              page === '...' ? (
                <span key={`ellipsis-${index}`} className="pagination-ellipsis">...</span>
              ) : (
                <button
                  key={page}
                  className={`pagination-number ${currentPage === page ? 'active' : ''}`}
                  onClick={() => handlePageChange(page)}
                >
                  {page}
                </button>
              )
            ))}
          </div>

          <button
            className="pagination-btn"
            onClick={handleNext}
            disabled={currentPage === totalPages}
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
};

export default StockOverview;
