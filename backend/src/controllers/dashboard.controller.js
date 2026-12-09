const {
  Invoice,
  InvoiceItem,
  Payment,
  Expense,
  Customer,
  Product,
  Inventory,
  BusinessProfile,
  sequelize,
} = require("../models");
const { Op } = require("sequelize");
const { ensureNumeric } = require("../utils/formatter");

// Simple in-memory cache for dashboard data
const dashboardCache = new Map();

exports.clearDashboardCache = () => {
  dashboardCache.clear();
};

const getCurrencyLabel = async () => {
  try {
    const profile = await BusinessProfile.findOne({ attributes: ["currency"] });
    return profile?.currency || "KSh";
  } catch {
    return "KSh";
  }
};

const buildDateFilter = (timeFilter, startDate, endDate, dateField = "date") => {
  if (timeFilter === "total") return {};
  const startDateStr = startDate.toISOString().split("T")[0];
  const endDateStr = endDate.toISOString().split("T")[0];
  return {
    [Op.or]: [
      { [dateField]: { [Op.between]: [startDateStr, endDateStr] } },
      {
        [dateField]: null,
        createdAt: { [Op.between]: [startDate, endDate] },
      },
    ],
  };
};

const buildChartData = async (timeFilter, startDate, endDate) => {
  const startDateStr = startDate.toISOString().split("T")[0];
  const endDateStr = endDate.toISOString().split("T")[0];

  if (timeFilter === "day") {
    const dailyRevenue = await safeSum(Payment, "amount", {
      where: buildDateFilter(timeFilter, startDate, endDate),
    });
    return [{ date: formatDateNicely(startDate), revenue: dailyRevenue }];
  }

  if (timeFilter === "week") {
    const payments = await Payment.findAll({
      attributes: ["amount", "date", "createdAt"],
      where: buildDateFilter(timeFilter, startDate, endDate),
      raw: true,
    });
    const dayMap = new Map();
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      const key = d.toISOString().split("T")[0];
      dayMap.set(key, 0);
      days.push({
        key,
        label: d.toLocaleDateString("en-US", { weekday: "short" }),
      });
    }
    for (const p of payments) {
      const key = (p.date || new Date(p.createdAt).toISOString().split("T")[0]);
      if (dayMap.has(key)) {
        dayMap.set(key, dayMap.get(key) + (parseFloat(p.amount) || 0));
      }
    }
    return days.map(({ key, label }) => ({ date: label, revenue: dayMap.get(key) || 0 }));
  }

  if (timeFilter === "month") {
    const payments = await Payment.findAll({
      attributes: ["amount", "date", "createdAt"],
      where: buildDateFilter(timeFilter, startDate, endDate),
      raw: true,
    });
    const weeks = [0, 0, 0, 0, 0];
    for (const p of payments) {
      const d = new Date(p.date || p.createdAt);
      const weekIdx = Math.min(4, Math.floor((d.getUTCDate() - 1) / 7));
      weeks[weekIdx] += parseFloat(p.amount) || 0;
    }
    const maxWeek = Math.min(5, Math.ceil(new Date(endDate).getDate() / 7));
    return Array.from({ length: Math.max(4, maxWeek) }, (_, idx) => ({
      date: `Week ${idx + 1}`,
      revenue: weeks[idx] || 0,
    }));
  }

  if (timeFilter === "year") {
    const payments = await Payment.findAll({
      attributes: ["amount", "date", "createdAt"],
      where: {
        [Op.or]: [
          { date: { [Op.between]: [startDateStr, endDateStr] } },
          { date: null, createdAt: { [Op.between]: [startDate, endDate] } },
        ],
      },
      raw: true,
    });
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthTotals = new Array(12).fill(0);
    for (const p of payments) {
      const d = new Date(p.date || p.createdAt);
      const monthIdx = d.getUTCMonth();
      if (monthIdx >= 0 && monthIdx < 12) {
        monthTotals[monthIdx] += parseFloat(p.amount) || 0;
      }
    }
    return monthNames.map((monthName, index) => ({
      date: monthName,
      revenue: monthTotals[index] || 0,
    }));
  }

  // total
  const payments = await Payment.findAll({
    attributes: ["amount", "date", "createdAt"],
    raw: true,
  });
  const yearMap = new Map();
  for (const p of payments) {
    const y = new Date(p.date || p.createdAt).getUTCFullYear();
    if (!Number.isNaN(y)) {
      yearMap.set(y, (yearMap.get(y) || 0) + (parseFloat(p.amount) || 0));
    }
  }
  const years = Array.from(yearMap.keys()).sort((a, b) => a - b);
  const maxYear = new Date().getFullYear();
  const minYear = years.length > 0 ? years[0] : maxYear - 2;
  const chartData = [];
  for (let year = minYear; year <= maxYear; year++) {
    chartData.push({
      date: year.toString(),
      revenue: yearMap.get(year) || 0,
    });
  }
  return chartData;
};

// Helper function to get date range based on time filter
const getDateRange = (timeFilter) => {
  const now = new Date();
  const startDate = new Date();
  
  switch (timeFilter) {
    case 'day':
      startDate.setHours(0, 0, 0, 0);
      break;
    case 'week':
      startDate.setDate(now.getDate() - 6); // Last 7 days including today
      startDate.setHours(0, 0, 0, 0);
      break;
    case 'month':
      startDate.setDate(1); // Start of current month
      startDate.setHours(0, 0, 0, 0);
      break;
    case 'year':
      startDate.setMonth(0, 1); // Start of current year
      startDate.setHours(0, 0, 0, 0);
      break;
    case 'total':
      // For total, we want all data from the beginning
      startDate.setFullYear(1900, 0, 1); // Set to a very early date
      startDate.setHours(0, 0, 0, 0);
      break;
    default:
      startDate.setDate(1); // Default to start of current month
      startDate.setHours(0, 0, 0, 0);
  }
  
  return { startDate, endDate: now };
};

// Helper function to safely get sum with fallback to 0
const safeSum = async (model, field, options = {}) => {
  try {
    const result = await model.sum(field, options);
    return ensureNumeric(result) || 0;
  } catch (error) {
    console.error(`Error calculating sum for ${model.name}.${field}:`, error.message);
    return 0;
  }
};

// Helper function to format dates nicely
const formatDateNicely = (date) => {
  const options = { 
    month: 'long', 
    day: 'numeric' 
  };
  const formatted = date.toLocaleDateString('en-US', options);
  const day = date.getDate();
  const suffix = day === 1 || day === 21 || day === 31 ? 'st' : 
                day === 2 || day === 22 ? 'nd' : 
                day === 3 || day === 23 ? 'rd' : 'th';
  return formatted.replace(day.toString(), day + suffix);
};

// Test endpoint to check basic functionality
exports.test = async (req, res) => {
  try {
    console.log('Dashboard test endpoint called');
    
    // Test basic model access
    const customerCount = await Customer.count() || 0;
    const invoiceCount = await Invoice.count() || 0;
    const paymentCount = await Payment.count() || 0;
    
    res.json({
      message: 'Dashboard test successful',
      counts: {
        customers: customerCount,
        invoices: invoiceCount,
        payments: paymentCount
      },
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Dashboard test error:', error);
    res.status(500).json({
      error: 'Dashboard test failed',
      details: error.message,
      stack: error.stack
    });
  }
};

// Phase 1: Basic Stats Endpoint (FAST - 1-2 seconds)
exports.getBasicStats = async (req, res) => {
  try {
    console.log('Basic stats request received:', req.query);
    const { timeFilter = 'month' } = req.query;
    const { startDate, endDate } = getDateRange(timeFilter);

    // Check cache first
    const cacheKey = `basic:${timeFilter}`;
    if (dashboardCache.has(cacheKey)) {
      const cachedData = dashboardCache.get(cacheKey);
      // Return cached data if it's less than 2 minutes old
      if (Date.now() - cachedData.timestamp < 2 * 60 * 1000) {
        console.log('Returning cached basic stats');
        return res.json(cachedData.data);
      }
    }

    console.log('Date range:', { 
      startDate: startDate.toISOString(), 
      endDate: endDate.toISOString(),
      startDateLocal: startDate.toLocaleString(),
      endDateLocal: endDate.toLocaleString()
    });

    const dateFilter = buildDateFilter(timeFilter, startDate, endDate);

    const customerDateFilter = timeFilter === 'total' ? {} : {
      createdAt: { [Op.between]: [startDate, endDate] }
    };

    // Execute multiple queries in parallel
    const [
      totalRevenue,
      totalExpenses,
      invoiceCounts,
      newCustomers,
      lowStock
    ] = await Promise.all([
      // Total Revenue (collected payments)
      safeSum(Payment, "amount", { where: dateFilter }),
      
      // Total Expenses
      safeSum(Expense, "amount", { where: dateFilter }),
      
      // Invoice counts by status
      Invoice.findAll({
        attributes: [
          'status',
          [sequelize.fn('COUNT', sequelize.col('id')), 'count']
        ],
        where: dateFilter,
        group: ['status'],
        raw: true
      }),
      
      // New customers
      Customer.count({ where: customerDateFilter }),
      
      // Low stock items
      Inventory.count({
        where: { quantity: { [Op.lte]: sequelize.col('reorderLevel') } }
      })
    ]);

    // Process invoice counts including draft and sent
    const getCount = (statusName) => {
      const match = invoiceCounts.find(i => (i.status || '').toLowerCase() === statusName.toLowerCase());
      return parseInt(match?.count || match?.dataValues?.count || 0);
    };

    const paid = getCount('paid');
    const pending = getCount('pending');
    const sent = getCount('sent');
    const draft = getCount('draft');
    const overdue = getCount('overdue');
    const unpaid = pending + sent + draft;
    const totalInvoices = paid + unpaid + overdue;

    const response = {
      timeFilter,
      totalRevenue,
      totalExpenses,
      invoiceStats: { paid, unpaid, overdue, totalInvoices, draft, sent, pending },
      newCustomers,
      lowStock,
      dateRange: {
        start: startDate.toISOString(),
        end: endDate.toISOString()
      }
    };

    // Cache the result
    dashboardCache.set(cacheKey, {
      timestamp: Date.now(),
      data: response
    });

    console.log('Basic stats response prepared successfully:', response.invoiceStats);
    res.json(response);

  } catch (error) {
    console.error('Basic stats error:', error);
    res.status(500).json({ 
      error: 'Failed to fetch basic stats',
      details: error.message 
    });
  }
};

// Phase 1: Detailed Stats Endpoint
exports.getDetailedStats = async (req, res) => {
  try {
    console.log('Detailed stats request received:', req.query);
    const { timeFilter = 'month' } = req.query;
    const { startDate, endDate } = getDateRange(timeFilter);
    // Check cache first
    const cacheKey = `detailed:${timeFilter}`;
    if (dashboardCache.has(cacheKey)) {
      const cachedData = dashboardCache.get(cacheKey);
      if (Date.now() - cachedData.timestamp < 30 * 1000) {
        return res.json(cachedData.data);
      }
    }

    const dateFilter = buildDateFilter(timeFilter, startDate, endDate);
    const currencyLabel = await getCurrencyLabel();

    // 1. Recent invoices
    const recentInvoices = await Invoice.findAll({
      order: [["createdAt", "DESC"]],
      limit: 5,
      attributes: ["id", "number", "status", "createdAt", "total"],
      include: [{ 
        model: Customer, 
        as: "Customer",
        attributes: ["name"],
        required: false 
      }]
    }).catch(err => {
      console.warn("Recent invoices query error:", err.message);
      return [];
    });
    
    // 2. Recent payments
    const recentPayments = await Payment.findAll({
      order: [["createdAt", "DESC"]],
      limit: 5,
      attributes: ["id", "method", "amount", "createdAt"],
    }).catch(err => {
      console.warn("Recent payments query error:", err.message);
      return [];
    });
    
    // 3. Recent customers
    const recentCustomers = await Customer.findAll({
      order: [["createdAt", "DESC"]],
      limit: 3,
      attributes: ["id", "name", "createdAt"],
    }).catch(err => {
      console.warn("Recent customers query error:", err.message);
      return [];
    });
    
    // 4. Top products by quantity sold (resilient decoupled query)
    let processedTopProducts = [];
    try {
      const itemDateFilter = timeFilter === 'total' ? {} : {
        createdAt: { [Op.between]: [startDate, endDate] }
      };

      const productSales = await InvoiceItem.findAll({
        attributes: [
          "productId", 
          [sequelize.fn('SUM', sequelize.col('quantity')), 'totalSold']
        ],
        where: itemDateFilter,
        group: ['productId'],
        order: [[sequelize.literal('"totalSold"'), 'DESC']],
        limit: 5,
        raw: true
      });

      if (productSales.length > 0) {
        const productIds = productSales.map(item => item.productId);
        const products = await Product.findAll({
          where: { id: productIds },
          attributes: ["id", "name"],
          raw: true
        });

        processedTopProducts = productSales.map(sale => {
          const product = products.find(p => p.id === sale.productId);
          return {
            name: product ? product.name : `Product #${sale.productId}`,
            sold: parseInt(sale.totalSold) || 0
          };
        });
      }
    } catch (productError) {
      console.warn("⚠️ Could not fetch top products:", productError.message);
      processedTopProducts = [];
    }
    
    // 5. Top customers by invoice total (resilient decoupled query)
    let processedTopCustomers = [];
    try {
      const customerSales = await Invoice.findAll({
        attributes: [
          "customerId", 
          [sequelize.fn('SUM', sequelize.col('total')), 'totalSpent']
        ],
        where: dateFilter,
        group: ['customerId'],
        order: [[sequelize.literal('"totalSpent"'), 'DESC']],
        limit: 5,
        raw: true
      });

      if (customerSales.length > 0) {
        const customerIds = customerSales.map(item => item.customerId);
        const customers = await Customer.findAll({
          where: { id: customerIds },
          attributes: ["id", "name"],
          raw: true
        });

        processedTopCustomers = customerSales.map(sale => {
          const customer = customers.find(c => c.id === sale.customerId);
          return {
            name: customer ? customer.name : `Customer #${sale.customerId}`,
            spent: parseFloat(sale.totalSpent) || 0
          };
        });
      }
    } catch (customerError) {
      console.warn("⚠️ Could not fetch top customers:", customerError.message);
      processedTopCustomers = [];
    }
    
    // 6. Overdue invoices
    const overdueInvoices = await Invoice.findAll({
      where: { status: "overdue" },
      attributes: ["id", "number", "total", "dueDate", "createdAt"],
      include: [{ 
        model: Customer, 
        as: "Customer",
        attributes: ["name"],
        required: false 
      }],
      order: [["dueDate", "ASC"]],
      limit: 10
    }).catch(err => {
      console.warn("Overdue invoices query error:", err.message);
      return [];
    });

    // Combine and sort recent activities
    const allActivities = [
      ...recentInvoices.map((i) => ({
        type: 'invoice',
        id: i.id,
        text: `Invoice #${i.number || i.id} ${i.status} - ${currencyLabel} ${(parseFloat(i.total) || 0).toLocaleString()}`,
        customer: i.Customer?.name,
        date: i.createdAt,
        status: i.status
      })),
      ...recentPayments.map((p) => ({
        type: 'payment',
        id: p.id,
        text: `Payment #${p.id} ${currencyLabel} ${(parseFloat(p.amount) || 0).toLocaleString()} received`,
        method: p.method,
        date: p.createdAt,
        amount: p.amount
      })),
      ...recentCustomers.map((c) => ({
        type: 'customer',
        id: c.id,
        text: `New customer: ${c.name}`,
        name: c.name,
        date: c.createdAt
      }))
    ].sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 10);

    // Chart data generation consistent with basic stats
    let chartData = [];
    try {
      chartData = await buildChartData(timeFilter, startDate, endDate);
    } catch (error) {
      console.error('❌ Error calculating chart data:', error);
      chartData = [{ date: 'Error', revenue: 0 }];
    }

    const response = {
      timeFilter,
      recentActivity: allActivities,
      chartData,
      topProducts: processedTopProducts,
      topCustomers: processedTopCustomers,
      overdueInvoices,
      dateRange: {
        start: startDate.toISOString(),
        end: endDate.toISOString()
      }
    };

    // Cache the result
    dashboardCache.set(cacheKey, {
      timestamp: Date.now(),
      data: response
    });

    console.log('Detailed stats response prepared successfully');
    res.json(response);

                } catch (error) {
    console.error('Detailed stats error:', error);
    res.status(500).json({ 
      error: 'Failed to fetch detailed stats',
      details: error.message 
    });
  }
};

// Legacy endpoint - kept for backward compatibility but optimized
exports.getStats = async (req, res) => {
  try {
    console.log('Legacy dashboard request received:', req.query);
    const { timeFilter = 'month' } = req.query;
    
    // Check cache first
    const cacheKey = `legacy:${timeFilter}`;
    if (dashboardCache.has(cacheKey)) {
      const cachedData = dashboardCache.get(cacheKey);
      // Return cached data if it's less than 2 minutes old
      if (Date.now() - cachedData.timestamp < 2 * 60 * 1000) {
        console.log('Returning cached legacy dashboard data');
        return res.json(cachedData.data);
      }
    }

    const { startDate, endDate } = getDateRange(timeFilter);
    const currencyLabel = await getCurrencyLabel();

    console.log('Date range:', { startDate, endDate });
    if (timeFilter === 'total') {
      console.log('📊 Processing TOTAL time filter - showing all-time data');
    }

    // Execute multiple queries in parallel instead of sequentially
    const [
      totalRevenue,
      totalExpenses,
      invoiceCounts,
      newCustomers,
      lowStock,
      recentInvoices,
      recentPayments,
      recentCustomers,
      topProducts,
      topCustomers,
      overdueInvoices
    ] = await Promise.all([
      // Total Revenue
      safeSum(Payment, "amount", {
        where: { createdAt: { [Op.between]: [startDate, endDate] } }
      }),
      
      // Total Expenses
      safeSum(Expense, "amount", {
        where: { createdAt: { [Op.between]: [startDate, endDate] } }
      }),
      
      // Invoice counts (all in one query)
      Invoice.findAll({
        attributes: [
          'status',
          [sequelize.fn('COUNT', sequelize.col('id')), 'count']
        ],
        where: { createdAt: { [Op.between]: [startDate, endDate] } },
        group: ['status']
      }),
      
      // New customers
      Customer.count({
        where: { createdAt: { [Op.between]: [startDate, endDate] } }
      }),
      
      // Low stock items
      Inventory.count({
        where: { quantity: { [Op.lte]: sequelize.col('reorderLevel') } }
      }),
      
      // Recent invoices (limit to what's needed)
      Invoice.findAll({
        order: [["createdAt", "DESC"]],
        limit: 5,
        attributes: ["id", "status", "createdAt", "total"],
        include: [{ 
          model: Customer, 
          as: "Customer",
          attributes: ["name"],
          required: true 
        }]
      }),
      
      // Recent payments
      Payment.findAll({
        order: [["createdAt", "DESC"]],
        limit: 3,
        attributes: ["id", "method", "amount", "createdAt"],
      }),
      
      // Recent customers
      Customer.findAll({
        order: [["createdAt", "DESC"]],
        limit: 2,
        attributes: ["id", "name", "createdAt"],
      }),
      
      // Top products by quantity sold
      InvoiceItem.findAll({
        attributes: [
          "productId", 
          [sequelize.fn('SUM', sequelize.col('InvoiceItem.quantity')), 'totalSold']
        ],
        include: [{ 
          model: Product, 
          as: "Product",
          attributes: ["name"],
          required: true 
        }],
        where: timeFilter !== 'total' ? {
          createdAt: {
            [Op.between]: [startDate, endDate]
          }
        } : {},
        group: ['InvoiceItem.productId', 'Product.id', 'Product.name'],
        order: [[sequelize.fn('SUM', sequelize.col('InvoiceItem.quantity')), 'DESC']],
        limit: 5,
      }),
      
      // Top customers by invoice total
      Invoice.findAll({
        attributes: [
          "customerId", 
          [sequelize.fn('SUM', sequelize.col('Invoice.total')), 'totalSpent']
        ],
        include: [{ 
          model: Customer, 
          as: "Customer",
          attributes: ["name"],
          required: true 
        }],
        where: {
          createdAt: {
            [Op.between]: [startDate, endDate]
          }
        },
        group: ['Invoice.customerId', 'Customer.id', 'Customer.name'],
        order: [[sequelize.fn('SUM', sequelize.col('Invoice.total')), 'DESC']],
        limit: 5,
      }),

    // Overdue invoices
      Invoice.findAll({
        where: { status: "overdue" },
        attributes: ["id", "total", "dueDate", "createdAt"],
        include: [{ 
          model: Customer, 
          as: "Customer",
          attributes: ["name"],
          required: true 
        }],
        order: [["dueDate", "ASC"]],
      })
    ]);

    // Process invoice counts
    const paid = parseInt(invoiceCounts.find(i => i.status === 'paid')?.count || 0);
    const unpaid = parseInt(invoiceCounts.find(i => i.status === 'pending')?.count || 0);
    const overdue = parseInt(invoiceCounts.find(i => i.status === 'overdue')?.count || 0);
    const totalInvoices = paid + unpaid + overdue;
    const totalInvoicesOverall = await Invoice.count() || 0;

    // Combine and sort recent activities
    const allActivities = [
      ...recentInvoices.map((i) => ({
        type: 'invoice',
        id: i.id,
        text: `Invoice #${i.id} ${i.status} - ${currencyLabel} ${i.total}`,
        customer: i.Customer?.name,
        date: i.createdAt,
        status: i.status
      })),
      ...recentPayments.map((p) => ({
        type: 'payment',
        id: p.id,
        text: `Payment #${p.id} ${currencyLabel} ${p.amount} received`,
        method: p.method,
        date: p.createdAt,
        amount: p.amount
      })),
      ...recentCustomers.map((c) => ({
        type: 'customer',
        id: c.id,
        text: `New customer: ${c.name}`,
        name: c.name,
        date: c.createdAt
      }))
    ].sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 10);

    // Simplified chart data generation (same as detailed endpoint)
    let chartData = [];
    try {
      chartData = await buildChartData(timeFilter, startDate, endDate);
    } catch (error) {
      console.error('Error calculating simplified chart data:', error);
      chartData = [];
    }

    // Process top products
    const processedTopProducts = topProducts.map(item => ({
      name: item.Product?.name || 'Unknown Product',
      sold: parseInt(item.dataValues.totalSold) || 0
    }));

    // Process top customers
    const processedTopCustomers = topCustomers.map(invoice => ({
      name: invoice.Customer?.name || 'Unknown Customer',
      spent: parseFloat(invoice.dataValues.totalSpent) || 0
    }));

    // Format the response to match frontend expectations
    const response = {
      timeFilter,
      totalRevenue,
      totalExpenses,
      invoiceStats: { paid, unpaid, overdue, totalInvoices, totalInvoicesOverall },
      newCustomers,
      lowStock,
      recentActivity: allActivities,
      chartData,
      topProducts: processedTopProducts,
      topCustomers: processedTopCustomers,
      overdueInvoices,
      dateRange: {
        start: startDate.toISOString(),
        end: endDate.toISOString()
      }
    };

    // Cache the result
    dashboardCache.set(cacheKey, {
      timestamp: Date.now(),
      data: response
    });

    console.log('Legacy dashboard response prepared successfully');
    res.json(response);

  } catch (error) {
    console.error('Legacy dashboard error:', error);
    res.status(500).json({ 
      error: 'Failed to fetch dashboard data',
      details: error.message 
    });
  }
};
