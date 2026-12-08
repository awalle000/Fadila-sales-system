const toPlainObject = (doc) => {
  if (!doc) return doc;
  return typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
};

export const isCeoUser = (user) => user?.role === 'ceo';

export const sanitizeProductForRole = (product, user) => {
  const obj = toPlainObject(product);
  if (!obj || isCeoUser(user)) return obj;
  delete obj.costPrice;
  return obj;
};

export const sanitizeSaleForRole = (sale, user) => {
  const obj = toPlainObject(sale);
  if (!obj || isCeoUser(user)) return obj;
  delete obj.costPrice;
  delete obj.profit;
  return obj;
};

export const sanitizeInvoiceForRole = (invoice, user) => {
  const obj = toPlainObject(invoice);
  if (!obj || isCeoUser(user)) return obj;
  if (obj.totals) {
    obj.totals = { ...obj.totals };
    delete obj.totals.totalProfit;
  }
  return obj;
};

export const sanitizeReportForRole = (report, user) => {
  if (!report || isCeoUser(user)) return report;
  const copy = { ...report };

  if (copy.summary) {
    const {
      totalCost: _tc,
      totalProfit: _tp,
      profitMargin: _pm,
      isProfitable: _ip,
      ...restSummary
    } = copy.summary;
    copy.summary = restSummary;
  }

  if (Array.isArray(copy.productBreakdown)) {
    copy.productBreakdown = copy.productBreakdown.map(({ profit: _p, ...rest }) => rest);
  }

  if (Array.isArray(copy.dailyBreakdown)) {
    copy.dailyBreakdown = copy.dailyBreakdown.map(({ profit: _p, ...rest }) => rest);
  }

  if (copy.rawData) {
    const { totalCost: _tc, totalProfit: _tp, ...restRaw } = copy.rawData;
    copy.rawData = restRaw;
  }

  return copy;
};
