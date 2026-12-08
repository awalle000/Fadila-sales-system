import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../../hooks/useAuth';
import { getAllSales, getMySales } from '../../../services/salesService';
import { formatDateTime } from '../../../utils/formatDate';
import { formatCedis, fromCents, toCents } from '../../../utils/calculateProfit';
import Loader from '../../../components/common/Loader/Loader';
import toast from 'react-hot-toast';
import './SalesHistory.css';

const SalesHistory = () => {
  const { user } = useAuth();
  const [sales, setSales] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [dateFilter, setDateFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(20);

  const isCEO = user?.role === 'ceo';

  useEffect(() => {
    let active = true;
    const loader = isCEO ? getAllSales : getMySales;
    loader()
      .then((data) => {
        if (active) setSales(data);
      })
      .catch((err) => {
        if (active) {
          console.error('Failed to load sales history:', err);
          toast.error('Failed to load sales history');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isCEO]);

  const filteredSales = useMemo(() => {
    let filtered = [...sales];

    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      filtered = filtered.filter(
        (sale) =>
          sale.productName.toLowerCase().includes(q) ||
          sale.sellerName?.toLowerCase().includes(q)
      );
    }

    const now = new Date();
    if (dateFilter === 'today') {
      filtered = filtered.filter((sale) => {
        const saleDate = new Date(sale.saleDate);
        return saleDate.toDateString() === now.toDateString();
      });
    } else if (dateFilter === 'week') {
      const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      filtered = filtered.filter((sale) => new Date(sale.saleDate) >= weekAgo);
    } else if (dateFilter === 'month') {
      const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      filtered = filtered.filter((sale) => new Date(sale.saleDate) >= monthAgo);
    }

    return filtered;
  }, [sales, searchTerm, dateFilter]);

  const totals = useMemo(() => {
    const totalRevenueCents = filteredSales.reduce(
      (sum, sale) => sum + toCents(sale.finalAmount ?? sale.totalAmount),
      0
    );
    const totalProfitCents = isCEO
      ? filteredSales.reduce((sum, sale) => sum + toCents(sale.profit || 0), 0)
      : 0;
    const totalItems = filteredSales.reduce((sum, sale) => sum + sale.quantitySold, 0);

    return {
      totalRevenue: fromCents(totalRevenueCents),
      totalProfit: fromCents(totalProfitCents),
      totalItems
    };
  }, [filteredSales, isCEO]);

  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentSales = filteredSales.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredSales.length / itemsPerPage);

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
      for (let i = 1; i <= totalPages; i++) {
        pages.push(i);
      }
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

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">📝 Sales History</h1>
          <p className="page-subtitle">
            {isCEO ? 'All sales transactions' : 'Your sales transactions'}
          </p>
        </div>
      </div>

      <div className="summary-cards">
        <div className="summary-card">
          <div className="summary-icon">💰</div>
          <div className="summary-content">
            <h3>Total Revenue</h3>
            <div className="summary-value">{formatCedis(totals.totalRevenue)}</div>
          </div>
        </div>
        {isCEO && (
          <div className="summary-card">
            <div className="summary-icon">📈</div>
            <div className="summary-content">
              <h3>Total Profit</h3>
              <div className="summary-value profit">{formatCedis(totals.totalProfit)}</div>
            </div>
          </div>
        )}
        <div className="summary-card">
          <div className="summary-icon">📦</div>
          <div className="summary-content">
            <h3>Items Sold</h3>
            <div className="summary-value">{totals.totalItems}</div>
          </div>
        </div>
        <div className="summary-card">
          <div className="summary-icon">🧾</div>
          <div className="summary-content">
            <h3>Transactions</h3>
            <div className="summary-value">{filteredSales.length}</div>
          </div>
        </div>
      </div>

      <div className="filters-section">
        <div className="search-box">
          <input
            type="text"
            placeholder="🔍 Search by product or seller..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            className="search-input"
          />
        </div>

        <div className="date-filters">
          <button
            className={`filter-btn ${dateFilter === 'all' ? 'active' : ''}`}
            onClick={() => {
              setDateFilter('all');
              setCurrentPage(1);
            }}
          >
            All Time
          </button>
          <button
            className={`filter-btn ${dateFilter === 'today' ? 'active' : ''}`}
            onClick={() => {
              setDateFilter('today');
              setCurrentPage(1);
            }}
          >
            Today
          </button>
          <button
            className={`filter-btn ${dateFilter === 'week' ? 'active' : ''}`}
            onClick={() => {
              setDateFilter('week');
              setCurrentPage(1);
            }}
          >
            Last 7 Days
          </button>
          <button
            className={`filter-btn ${dateFilter === 'month' ? 'active' : ''}`}
            onClick={() => {
              setDateFilter('month');
              setCurrentPage(1);
            }}
          >
            Last 30 Days
          </button>
        </div>
      </div>

      {filteredSales.length > 0 && (
        <div className="results-info">
          Showing {indexOfFirstItem + 1} to {Math.min(indexOfLastItem, filteredSales.length)} of {filteredSales.length} sales
        </div>
      )}

      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Date & Time</th>
              <th>Product</th>
              <th>Quantity</th>
              <th>Unit Price</th>
              <th>Discount</th>
              <th>Final Amount</th>
              {isCEO && <th>Profit</th>}
              {isCEO && <th>Sold By</th>}
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {currentSales.length > 0 ? (
              currentSales.map((sale) => (
                <tr key={sale._id}>
                  <td className="date-cell">{formatDateTime(sale.saleDate)}</td>
                  <td className="product-name">{sale.productName}</td>
                  <td>{sale.quantitySold}</td>
                  <td>{formatCedis(sale.unitPrice)}</td>
                  <td>{sale.discount > 0 ? `-${formatCedis(sale.discount)}` : '-'}</td>
                  <td className="revenue">{formatCedis(sale.finalAmount ?? sale.totalAmount)}</td>
                  {isCEO && <td className="profit">{formatCedis(sale.profit)}</td>}
                  {isCEO && <td>{sale.sellerName}</td>}
                  <td className="notes-cell">{sale.notes || '-'}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={isCEO ? '9' : '7'} className="no-data">
                  No sales found
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {filteredSales.length > itemsPerPage && (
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

export default SalesHistory;
