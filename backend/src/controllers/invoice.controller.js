const { Op } = require("sequelize");
const { Invoice, InvoiceItem, Product, Customer, Payment, sequelize } = require("../models");
const { getPagination, getPagingData } = require("../utils/pagination");
const InventoryService = require("../services/inventory.service");
const { clearDashboardCache } = require("./dashboard.controller");

// Helper function to generate next invoice number
const generateNextInvoiceNumber = async (transaction) => {
  try {
    const invoices = await Invoice.findAll({
      attributes: ["number"],
      transaction,
      raw: true,
    });

    let maxNum = 0;
    for (const inv of invoices) {
      const match = String(inv.number || "").match(/^INV-(\d+)$/i);
      if (match) {
        const parsed = parseInt(match[1], 10);
        if (parsed > maxNum) maxNum = parsed;
      }
    }

    return `INV-${(maxNum + 1).toString().padStart(3, "0")}`;
  } catch (error) {
    console.error("Error generating invoice number:", error);
    return `INV-${Date.now()}`;
  }
};

// GET /api/invoices
exports.fetchInvoices = async (req, res) => {
  const { page = 1, pageSize = 10, search = "" } = req.query;
  const trimmedSearch = String(search || "").trim();
  const where = trimmedSearch
    ? {
        [Op.or]: [
          { number: { [Op.iLike]: `%${trimmedSearch}%` } },
          ...(/^\d+$/.test(trimmedSearch) ? [{ id: parseInt(trimmedSearch, 10) }] : []),
        ],
      }
    : {};
  const { limit, offset } = getPagination(page, pageSize);

  const data = await Invoice.findAndCountAll({
    where,
    limit,
    offset,
    order: [["date", "DESC"]],
    include: [
      { model: Customer, as: "Customer", attributes: ["id", "name", "email", "address", "phone", "country"] },
      { 
        model: InvoiceItem, 
        as: 'items',
        include: [
          { model: Product, as: "Product", attributes: ["id", "name", "description", "pricePer"] }
        ]
      }
    ],
  });
  
  // Transform the data to include computed fields
  const transformedRows = data.rows.map(invoice => ({
    ...invoice.toJSON(),
    items: (invoice.items || []).map(item => {
      const pricePer = parseFloat(item.pricePer ?? item.unitPrice ?? item.Product?.pricePer ?? 0);
      const total = parseFloat(item.total ?? (item.quantity * pricePer));
      return {
        id: item.id,
        productId: item.productId,
        quantity: item.quantity,
        item: item.productName || item.Product?.name || 'Item',
        name: item.productName || item.Product?.name || 'Item',
        description: item.description || item.Product?.description || '',
        pricePer,
        unitPrice: pricePer,
        total
      };
    })
  }));
  

  
  res.json(getPagingData({ ...data, rows: transformedRows }, +page, +pageSize));
};

// GET /api/invoices/:id
exports.getInvoice = async (req, res) => {
  const invoice = await Invoice.findByPk(req.params.id, {
    include: [
      { model: Customer, as: "Customer", attributes: ["id", "name", "email", "address", "phone", "country"] },
      { 
        model: InvoiceItem, 
        as: 'items',
        include: [
          { model: Product, as: "Product", attributes: ["id", "name", "description", "pricePer"] }
        ]
      }
    ],
  });
  if (!invoice) {
    return res.status(404).json({ message: "Invoice not found" });
  }

  // Transform the data to include computed fields
  const transformedInvoice = {
    ...invoice.toJSON(),
    items: (invoice.items || []).map(item => {
      const pricePer = parseFloat(item.pricePer ?? item.unitPrice ?? item.Product?.pricePer ?? 0);
      const total = parseFloat(item.total ?? (item.quantity * pricePer));
      return {
        id: item.id,
        productId: item.productId,
        quantity: item.quantity,
        item: item.productName || item.Product?.name || 'Item',
        name: item.productName || item.Product?.name || 'Item',
        description: item.description || item.Product?.description || '',
        pricePer,
        unitPrice: pricePer,
        total
      };
    })
  };

  res.json(transformedInvoice);
};

// POST /api/invoices
exports.createInvoice = async (req, res) => {
  const transaction = await sequelize.transaction();
  
  try {
    const { 
      customerId, 
      number, 
      year, 
      date, 
      dueDate, 
      status, 
      notes, 
      items, 
      taxRate 
    } = req.body;

    // Validate required fields
    if (!customerId || !year || !date || !dueDate || !items || !Array.isArray(items) || items.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ 
        message: "Missing required fields: customerId, year, date, dueDate, and at least one item" 
      });
    }

    const parsedItems = items.map(item => ({
      ...item,
      productId: parseInt(item.productId, 10),
      quantity: parseInt(item.quantity, 10) || 1,
    }));

    if (parsedItems.some(item => !Number.isInteger(item.productId) || item.productId <= 0 || item.quantity <= 0)) {
      await transaction.rollback();
      return res.status(400).json({
        message: "Each item must have a valid productId and positive quantity"
      });
    }

    // Deduplicate product IDs so repeated products on multiple lines don't fail length check
    const productIds = [...new Set(parsedItems.map(item => item.productId))];
    const products = await Product.findAll({ where: { id: productIds }, transaction });
    
    if (products.length !== productIds.length) {
      await transaction.rollback();
      return res.status(400).json({ 
        message: "One or more products not found" 
      });
    }

    const productMap = new Map(products.map(p => [p.id, p]));
    const nextStatus = status || 'draft';

    // Check aggregated stock availability for non-draft/non-cancelled invoices
    if (nextStatus !== 'draft' && nextStatus !== 'cancelled') {
      const requestedByProduct = new Map();
      for (const item of parsedItems) {
        requestedByProduct.set(item.productId, (requestedByProduct.get(item.productId) || 0) + item.quantity);
      }

      for (const [productId, requestedQuantity] of requestedByProduct.entries()) {
        const product = productMap.get(productId);
        const hasStock = await InventoryService.hasSufficientStock(productId, requestedQuantity, { transaction });
        if (!hasStock) {
          const currentStock = await InventoryService.getCurrentStock(productId, { transaction });
          await transaction.rollback();
          return res.status(400).json({ 
            message: `Insufficient stock for ${product.name}. Available: ${currentStock}, Requested: ${requestedQuantity}` 
          });
        }
      }
    }

    // Generate invoice number if not provided
    const invoiceNumber = number || await generateNextInvoiceNumber(transaction);

    // Calculate totals using item-specific price or current product price
    let subtotal = 0;
    const validatedItems = parsedItems.map(item => {
      const product = productMap.get(item.productId);
      const hasCustomPrice = item.pricePer !== undefined && item.pricePer !== null && item.pricePer !== '';
      const pricePer = parseFloat(hasCustomPrice ? item.pricePer : product.pricePer) || 0;
      const total = item.quantity * pricePer;
      subtotal += total;
      
      return {
        productId: item.productId,
        quantity: item.quantity,
        pricePer,
        total,
        productName: product.name,
        description: item.description || product.description || ''
      };
    });

    const parsedTaxRate = parseFloat(taxRate || 0) || 0;
    const taxAmount = subtotal * (parsedTaxRate / 100);
    const total = subtotal + taxAmount;

    // Create invoice
    const invoice = await Invoice.create({
      customerId,
      number: invoiceNumber,
      year,
      date,
      dueDate,
      status: nextStatus,
      notes,
      taxRate: parsedTaxRate,
      subtotal,
      taxAmount,
      total,
      paidAmount: 0
    }, { transaction });

    // Create invoice items and decrease inventory atomically
    for (const item of validatedItems) {
      const product = productMap.get(item.productId);
      
      await InvoiceItem.create({
        invoiceId: invoice.id,
        productId: item.productId,
        productName: item.productName,
        description: item.description,
        unitPrice: item.pricePer,
        pricePer: item.pricePer,
        total: item.total,
        quantity: item.quantity
      }, { transaction });
      
      if (invoice.status !== 'draft' && invoice.status !== 'cancelled') {
        await InventoryService.stockOut(
          product.id,
          product.name,
          item.quantity,
          'Invoice Sale',
          `Invoice #${invoiceNumber}`,
          `Sold ${item.quantity} units in invoice ${invoiceNumber}`,
          { transaction }
        );
      }
    }

    // Fetch the complete invoice with computed data
    const fullInvoice = await Invoice.findByPk(invoice.id, {
      include: [
        { 
          model: InvoiceItem, 
          as: 'items',
          include: [
            { model: Product, as: "Product", attributes: ["id", "name", "description", "pricePer"] }
          ]
        },
        { model: Customer, as: "Customer", attributes: ["id", "name", "email", "address", "phone", "country"] }
      ],
      transaction
    });

    const transformedInvoice = {
      ...fullInvoice.toJSON(),
      items: fullInvoice.items.map(item => {
        const pricePer = parseFloat(item.pricePer ?? item.unitPrice ?? item.Product?.pricePer ?? 0);
        return {
          id: item.id,
          productId: item.productId,
          quantity: item.quantity,
          item: item.productName || item.Product?.name || 'Item',
          name: item.productName || item.Product?.name || 'Item',
          description: item.description || item.Product?.description || '',
          pricePer,
          unitPrice: pricePer,
          total: parseFloat(item.total ?? (item.quantity * pricePer))
        };
      })
    };

    await transaction.commit();
    clearDashboardCache();
    res.status(201).json(transformedInvoice);
  } catch (error) {
    await transaction.rollback();
    console.error('Error creating invoice:', error);
    const status = error.message?.includes('Insufficient stock') ? 400 : 500;
    res.status(status).json({ message: error.message || "Error creating invoice", error: error.message });
  }
};

// PUT /api/invoices/:id
exports.updateInvoice = async (req, res) => {
  const transaction = await sequelize.transaction();
  
  try {
    const { id } = req.params;
    const { 
      customerId, 
      number, 
      year, 
      date, 
      dueDate, 
      status, 
      notes, 
      items, 
      taxRate 
    } = req.body;

    const invoice = await Invoice.findByPk(id, {
      include: [
        { 
          model: InvoiceItem, 
          as: 'items',
          include: [
            { model: Product, as: "Product", attributes: ["id", "name", "description", "pricePer"] }
          ]
        }
      ],
      transaction
    });
    
    if (!invoice) {
      await transaction.rollback();
      return res.status(404).json({ message: "Invoice not found" });
    }

    const prevStatus = invoice.status;
    const nextStatus = status !== undefined ? status : prevStatus;
    const originalItems = invoice.items || [];

    const hasItemsPayload = Array.isArray(items);
    let productMap = new Map();
    let parsedItems = [];

    // Preserve existing totals unless items or taxRate changed
    let subtotal = parseFloat(invoice.subtotal) || 0;
    const effectiveTaxRate = taxRate !== undefined ? (parseFloat(taxRate) || 0) : (parseFloat(invoice.taxRate) || 0);
    let taxAmount = parseFloat(invoice.taxAmount) || 0;
    let total = parseFloat(invoice.total) || 0;

    if (hasItemsPayload) {
      if (items.length === 0) {
        await transaction.rollback();
        return res.status(400).json({ message: "Invoice must contain at least one item" });
      }

      parsedItems = items.map(item => ({
        ...item,
        productId: parseInt(item.productId, 10),
        quantity: parseInt(item.quantity, 10) || 1,
      }));

      if (parsedItems.some(item => !Number.isInteger(item.productId) || item.productId <= 0 || item.quantity <= 0)) {
        await transaction.rollback();
        return res.status(400).json({ message: "Each item must have a valid productId and positive quantity" });
      }

      const productIds = [...new Set(parsedItems.map(item => item.productId))];
      const products = await Product.findAll({ where: { id: productIds }, transaction });
      
      if (products.length !== productIds.length) {
        await transaction.rollback();
        return res.status(400).json({ 
          message: "One or more products not found" 
        });
      }

      productMap = new Map(products.map(p => [p.id, p]));

      // Calculate totals consistently using item.pricePer when provided, else product.pricePer
      subtotal = 0;
      parsedItems = parsedItems.map(item => {
        const product = productMap.get(item.productId);
        const hasCustomPrice = item.pricePer !== undefined && item.pricePer !== null && item.pricePer !== '';
        const pricePer = parseFloat(hasCustomPrice ? item.pricePer : product.pricePer) || 0;
        const lineTotal = item.quantity * pricePer;
        subtotal += lineTotal;
        return {
          ...item,
          pricePer,
          lineTotal,
          productName: product.name,
          description: item.description || product.description || '',
        };
      });

      taxAmount = subtotal * (effectiveTaxRate / 100);
      total = subtotal + taxAmount;
    } else if (taxRate !== undefined) {
      taxAmount = subtotal * (effectiveTaxRate / 100);
      total = subtotal + taxAmount;
    }

    // Reconcile inventory across status changes, added/removed items, and quantity changes
    const prevActive = prevStatus !== 'draft' && prevStatus !== 'cancelled';
    const nextActive = nextStatus !== 'draft' && nextStatus !== 'cancelled';

    const prevQtyMap = new Map();
    const prevNameMap = new Map();
    for (const oi of originalItems) {
      prevQtyMap.set(oi.productId, (prevQtyMap.get(oi.productId) || 0) + (parseInt(oi.quantity, 10) || 0));
      prevNameMap.set(oi.productId, oi.productName || oi.Product?.name || `Product #${oi.productId}`);
    }

    const nextQtyMap = new Map();
    const nextSourceItems = hasItemsPayload ? parsedItems : originalItems;
    for (const ni of nextSourceItems) {
      const pid = parseInt(ni.productId, 10);
      nextQtyMap.set(pid, (nextQtyMap.get(pid) || 0) + (parseInt(ni.quantity, 10) || 0));
    }

    const allProductIds = new Set([...prevQtyMap.keys(), ...nextQtyMap.keys()]);
    const effectiveNumber = number !== undefined ? number : invoice.number;

    for (const pid of allProductIds) {
      const prevQty = prevActive ? (prevQtyMap.get(pid) || 0) : 0;
      const nextQty = nextActive ? (nextQtyMap.get(pid) || 0) : 0;
      const delta = nextQty - prevQty;

      if (delta > 0) {
        const product = productMap.get(pid) || await Product.findByPk(pid, { transaction });
        const productName = product?.name || prevNameMap.get(pid) || `Product #${pid}`;
        const hasStock = await InventoryService.hasSufficientStock(pid, delta, { transaction });
        if (!hasStock) {
          const currentStock = await InventoryService.getCurrentStock(pid, { transaction });
          await transaction.rollback();
          return res.status(400).json({
            message: `Insufficient stock for ${productName}. Available: ${currentStock}, Additional needed: ${delta}`
          });
        }
        await InventoryService.stockOut(
          pid,
          productName,
          delta,
          'Invoice Update - Stock Deduction',
          `Invoice #${effectiveNumber}`,
          `Deducted ${delta} units on update of invoice ${effectiveNumber}`,
          { transaction }
        );
      } else if (delta < 0) {
        const product = productMap.get(pid) || await Product.findByPk(pid, { transaction });
        const productName = product?.name || prevNameMap.get(pid) || `Product #${pid}`;
        await InventoryService.stockIn(
          pid,
          productName,
          Math.abs(delta),
          'Invoice Update - Stock Restoration',
          `Invoice #${effectiveNumber}`,
          `Restored ${Math.abs(delta)} units on update of invoice ${effectiveNumber}`,
          { transaction }
        );
      }
    }

    // Update invoice
    await invoice.update({
      ...(customerId !== undefined && { customerId }),
      ...(number !== undefined && { number }),
      ...(year !== undefined && { year }),
      ...(date !== undefined && { date }),
      ...(dueDate !== undefined && { dueDate }),
      status: nextStatus,
      ...(notes !== undefined && { notes }),
      taxRate: effectiveTaxRate,
      subtotal,
      taxAmount,
      total
    }, { transaction });

    // Replace invoice items if provided
    if (hasItemsPayload) {
      await InvoiceItem.destroy({ where: { invoiceId: id }, transaction });
      
      const invoiceItems = parsedItems.map((item) => ({
        invoiceId: id,
        productId: item.productId,
        productName: item.productName,
        description: item.description,
        unitPrice: item.pricePer,
        pricePer: item.pricePer,
        total: item.lineTotal,
        quantity: item.quantity
      }));

      await InvoiceItem.bulkCreate(invoiceItems, { transaction });
    }

    // Fetch the updated invoice with computed data
    const updatedInvoice = await Invoice.findByPk(id, {
      include: [
        { 
          model: InvoiceItem, 
          as: 'items',
          include: [
            { model: Product, as: "Product", attributes: ["id", "name", "description", "pricePer"] }
          ]
        },
        { model: Customer, as: "Customer", attributes: ["id", "name", "email", "address", "phone", "country"] }
      ],
      transaction
    });

    // Transform the data to include computed fields
    const transformedInvoice = {
      ...updatedInvoice.toJSON(),
      items: updatedInvoice.items.map(item => {
        const pricePer = parseFloat(item.pricePer ?? item.unitPrice ?? item.Product?.pricePer ?? 0);
        return {
          id: item.id,
          productId: item.productId,
          quantity: item.quantity,
          item: item.productName || item.Product?.name || 'Item',
          name: item.productName || item.Product?.name || 'Item',
          description: item.description || item.Product?.description || '',
          pricePer,
          unitPrice: pricePer,
          total: parseFloat(item.total ?? (item.quantity * pricePer))
        };
      })
    };

    await transaction.commit();
    clearDashboardCache();
    res.json(transformedInvoice);
  } catch (error) {
    await transaction.rollback();
    console.error('Error updating invoice:', error);
    const status = error.message?.includes('Insufficient stock') ? 400 : 500;
    res.status(status).json({ message: error.message || "Error updating invoice", error: error.message });
  }
};

// PATCH /api/invoices/:id - Update invoice status only
exports.updateInvoiceStatus = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const { status } = req.body;

    const validStatuses = ['draft', 'pending', 'sent', 'paid', 'overdue', 'cancelled'];
    if (!status || !validStatuses.includes(status)) {
      await transaction.rollback();
      return res.status(400).json({ message: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
    }

    const invoice = await Invoice.findByPk(id, {
      include: [{ model: InvoiceItem, as: 'items', include: [{ model: Product, as: 'Product' }] }],
      transaction
    });
    if (!invoice) {
      await transaction.rollback();
      return res.status(404).json({ message: "Invoice not found" });
    }

    const prevStatus = invoice.status;
    const prevActive = prevStatus !== 'draft' && prevStatus !== 'cancelled';
    const nextActive = status !== 'draft' && status !== 'cancelled';

    if (prevActive && !nextActive) {
      // Active -> draft or cancelled: restore stock
      for (const item of (invoice.items || [])) {
        await InventoryService.stockIn(
          item.productId,
          item.productName || item.Product?.name || 'Item',
          item.quantity,
          status === 'cancelled' ? 'Invoice Cancellation - Stock Restoration' : 'Invoice Reverted to Draft - Stock Restoration',
          `Invoice #${invoice.number}`,
          `Restored ${item.quantity} units due to invoice ${invoice.number} status change to ${status}`,
          { transaction }
        );
      }
    } else if (!prevActive && nextActive) {
      // Draft or cancelled -> active: deduct stock
      for (const item of (invoice.items || [])) {
        await InventoryService.stockOut(
          item.productId,
          item.productName || item.Product?.name || 'Item',
          item.quantity,
          prevStatus === 'cancelled' ? 'Invoice Reactivation - Stock Deduction' : 'Invoice Approval - Stock Deduction',
          `Invoice #${invoice.number}`,
          `Deducted ${item.quantity} units upon activating invoice ${invoice.number}`,
          { transaction }
        );
      }
    }

    // Update the status
    await invoice.update({ status }, { transaction });

    // Fetch the updated invoice with computed data
    const updatedInvoice = await Invoice.findByPk(id, {
      include: [
        { 
          model: InvoiceItem, 
          as: 'items',
          include: [
            { model: Product, as: "Product", attributes: ["id", "name", "description", "pricePer"] }
          ]
        },
        { model: Customer, as: "Customer", attributes: ["id", "name", "email", "address", "phone", "country"] }
      ],
      transaction
    });

    const transformedInvoice = {
      ...updatedInvoice.toJSON(),
      items: updatedInvoice.items.map(item => {
        const pricePer = parseFloat(item.pricePer ?? item.unitPrice ?? item.Product?.pricePer ?? 0);
        return {
          id: item.id,
          productId: item.productId,
          quantity: item.quantity,
          item: item.productName || item.Product?.name || 'Item',
          name: item.productName || item.Product?.name || 'Item',
          description: item.description || item.Product?.description || '',
          pricePer,
          unitPrice: pricePer,
          total: parseFloat(item.total ?? (item.quantity * pricePer))
        };
      })
    };

    await transaction.commit();
    clearDashboardCache();
    res.json(transformedInvoice);
  } catch (error) {
    await transaction.rollback();
    console.error('Error updating invoice status:', error);
    const status = error.message?.includes('Insufficient stock') ? 400 : 500;
    res.status(status).json({ message: error.message || "Error updating invoice status", error: error.message });
  }
};

// DELETE /api/invoices/:id
exports.deleteInvoice = async (req, res) => {
  const transaction = await sequelize.transaction();
  
  try {
    const { id } = req.params;
    
    // Get the invoice with items before deletion for inventory restoration
    const invoice = await Invoice.findByPk(id, {
      include: [
        { 
          model: InvoiceItem, 
          as: 'items',
          include: [
            { model: Product, as: "Product", attributes: ["id", "name", "description", "pricePer"] }
          ]
        }
      ],
      transaction
    });
    
    if (!invoice) {
      await transaction.rollback();
      return res.status(404).json({ message: "Invoice not found" });
    }

    // Restore inventory for all items in the invoice if it was an active stock-holding invoice
    if (invoice.status !== 'draft' && invoice.status !== 'cancelled' && invoice.items && invoice.items.length > 0) {
      for (const item of invoice.items) {
        const product = item.Product;
        const quantity = item.quantity;
        
        // Restore inventory (Stock In) atomically
        await InventoryService.stockIn(
          product ? product.id : item.productId,
          item.productName || (product ? product.name : 'Product'),
          quantity,
          'Invoice Deletion - Stock Restoration',
          `Invoice #${invoice.number}`,
          `Restored ${quantity} units from deleted invoice ${invoice.number}`,
          { transaction }
        );
      }
    }
    
    // Delete payments associated with this invoice
    await Payment.destroy({ where: { invoiceId: id }, transaction });

    // Delete invoice items first (due to foreign key constraint)
    await InvoiceItem.destroy({ where: { invoiceId: id }, transaction });
    
    // Delete invoice
    const deleted = await Invoice.destroy({ where: { id }, transaction });
    if (!deleted) {
      await transaction.rollback();
      return res.status(404).json({ message: "Invoice not found" });
    }
    
    await transaction.commit();
    clearDashboardCache();
    res.status(204).send();
  } catch (error) {
    await transaction.rollback();
    console.error('Error deleting invoice:', error);
    res.status(500).json({ message: "Error deleting invoice", error: error.message });
  }
};
