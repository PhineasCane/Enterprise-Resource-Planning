const { Op } = require("sequelize");
const { Product, Inventory, InventoryMovement, InvoiceItem, sequelize } = require("../models");
const { getPagination, getPagingData } = require("../utils/pagination");
const InventoryService = require("../services/inventory.service");
const { clearDashboardCache } = require("./dashboard.controller");

// GET /api/products
exports.fetchProducts = async (req, res) => {
  const { page = 1, pageSize = 10, search = "" } = req.query;
  const trimmedSearch = String(search || "").trim();
  const where = trimmedSearch
    ? {
        [Op.or]: [
          { name: { [Op.iLike]: `%${trimmedSearch}%` } },
          { sku: { [Op.iLike]: `%${trimmedSearch}%` } },
          { description: { [Op.iLike]: `%${trimmedSearch}%` } },
          ...(/^\d+$/.test(trimmedSearch) ? [{ id: parseInt(trimmedSearch, 10) }] : [])
        ]
      }
    : {};
  const { limit, offset } = getPagination(page, pageSize);

  const data = await Product.findAndCountAll({
    where,
    limit,
    offset,
    order: [["name", "ASC"]],
    include: [
      { 
        model: Inventory, 
        as: 'inventory',
        attributes: ['quantity', 'reorderLevel', 'lastUpdated'],
        required: false
      }
    ]
  });

  // Transform the data to include inventory information
  const transformedRows = data.rows.map(product => {
    const productData = product.get();
    const inventoryData = product.inventory ? product.inventory.get() : null;
    const quantity = inventoryData ? parseInt(inventoryData.quantity) || 0 : 0;
    const pricePer = parseFloat(productData.pricePer) || 0;
    const totalPrice = quantity * pricePer;
    
    return {
      ...productData,
      quantity: quantity,
      totalPrice: totalPrice,
      reorderLevel: inventoryData ? inventoryData.reorderLevel : 5,
      lastUpdated: inventoryData ? inventoryData.lastUpdated : null,
      isLowStock: quantity <= (inventoryData ? inventoryData.reorderLevel : 5)
    };
  });

  res.json(getPagingData({ ...data, rows: transformedRows }, +page, +pageSize));
};

// GET /api/products/:id
exports.getProduct = async (req, res) => {
  const product = await Product.findByPk(req.params.id, {
    include: [
      { 
        model: Inventory, 
        as: 'inventory',
        attributes: ['quantity', 'reorderLevel', 'lastUpdated'],
        required: false
      }
    ]
  });
  
  if (!product) {
    return res.status(404).json({ message: "Product not found" });
  }

  const productData = product.get();
  const inventoryData = product.inventory ? product.inventory.get() : null;
  const quantity = inventoryData ? parseInt(inventoryData.quantity) || 0 : 0;
  const pricePer = parseFloat(productData.pricePer) || 0;
  const totalPrice = quantity * pricePer;
  
  const transformedProduct = {
    ...productData,
    quantity: quantity,
    totalPrice: totalPrice,
    reorderLevel: inventoryData ? inventoryData.reorderLevel : 5,
    lastUpdated: inventoryData ? inventoryData.lastUpdated : null,
    isLowStock: quantity <= (inventoryData ? inventoryData.reorderLevel : 5)
  };

  res.json(transformedProduct);
};

// POST /api/products
exports.createProduct = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { name, sku, description, pricePer, costPrice, unit, status } = req.body;

    // Validate required fields
    if (!name || pricePer === undefined) {
      await transaction.rollback();
      return res.status(400).json({ 
        message: "Missing required fields: name and pricePer are required" 
      });
    }

    // Create product
    const product = await Product.create({
      name,
      sku: sku || null,
      description,
      pricePer,
      costPrice: costPrice || 0,
      unit: unit || "pcs",
      status: status || 'active'
    }, { transaction });

    // Create initial inventory record with 0 quantity
    await InventoryService.getOrCreateInventory(product.id, product.name, { transaction });

    // Fetch the complete product with inventory
    const fullProduct = await Product.findByPk(product.id, {
      include: [
        { 
          model: Inventory, 
          as: 'inventory',
          attributes: ['quantity', 'reorderLevel', 'lastUpdated'],
          required: false
        }
      ],
      transaction
    });

    await transaction.commit();
    clearDashboardCache();

    // Transform the data manually instead of calling toJSON() which might fail
    const productData = fullProduct.get();
    const inventoryData = fullProduct.inventory ? fullProduct.inventory.get() : null;
    
    const transformedProduct = {
      ...productData,
      quantity: inventoryData ? parseInt(inventoryData.quantity) || 0 : 0,
      totalPrice: (inventoryData ? parseInt(inventoryData.quantity) || 0 : 0) * parseFloat(productData.pricePer || 0),
      reorderLevel: inventoryData ? inventoryData.reorderLevel : 5,
      lastUpdated: inventoryData ? inventoryData.lastUpdated : null,
      isLowStock: (inventoryData ? parseInt(inventoryData.quantity) || 0 : 0) <= (inventoryData ? inventoryData.reorderLevel : 5)
    };

    res.status(201).json(transformedProduct);
  } catch (error) {
    await transaction.rollback();
    console.error('Error creating product:', error);
    res.status(500).json({ message: "Error creating product", error: error.message });
  }
};

// PUT /api/products/:id
exports.updateProduct = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { name, sku, description, pricePer, costPrice, unit, status } = req.body;
    const product = await Product.findByPk(req.params.id, { transaction });
    
    if (!product) {
      await transaction.rollback();
      return res.status(404).json({ message: "Product not found" });
    }

    const previousName = product.name;

    // Update product
    await product.update({
      name,
      sku,
      description,
      pricePer,
      costPrice,
      unit,
      status
    }, { transaction });

    // Update product name in inventory if it changed
    if (name && name !== previousName) {
      await Inventory.update(
        { productName: name },
        { where: { productId: product.id }, transaction }
      );
    }

    // Fetch the complete product with inventory
    const fullProduct = await Product.findByPk(product.id, {
      include: [
        { 
          model: Inventory, 
          as: 'inventory',
          attributes: ['quantity', 'reorderLevel', 'lastUpdated'],
          required: false
        }
      ],
      transaction
    });

    await transaction.commit();
    clearDashboardCache();

    // Transform the data manually instead of calling toJSON() which might fail
    const productData = fullProduct.get();
    const inventoryData = fullProduct.inventory ? fullProduct.inventory.get() : null;
    
    const transformedProduct = {
      ...productData,
      quantity: inventoryData ? parseInt(inventoryData.quantity) || 0 : 0,
      totalPrice: (inventoryData ? parseInt(inventoryData.quantity) || 0 : 0) * parseFloat(productData.pricePer || 0),
      reorderLevel: inventoryData ? inventoryData.reorderLevel : 5,
      lastUpdated: inventoryData ? inventoryData.lastUpdated : null,
      isLowStock: (inventoryData ? parseInt(inventoryData.quantity) || 0 : 0) <= (inventoryData ? inventoryData.reorderLevel : 5)
    };

    res.json(transformedProduct);
  } catch (error) {
    await transaction.rollback();
    console.error('Error updating product:', error);
    res.status(500).json({ message: "Error updating product", error: error.message });
  }
};

// DELETE /api/products/:id
exports.deleteProduct = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const product = await Product.findByPk(req.params.id, { transaction });
    
    if (!product) {
      await transaction.rollback();
      return res.status(404).json({ message: "Product not found" });
    }

    // Check if product is referenced by any invoice items
    const invoiceItemCount = await InvoiceItem.count({ where: { productId: product.id }, transaction });
    if (invoiceItemCount > 0) {
      await transaction.rollback();
      return res.status(400).json({
        message: `Cannot delete product used in ${invoiceItemCount} invoice line item(s). Mark it inactive or discontinued instead.`
      });
    }

    // Check if product has inventory
    const inventory = await Inventory.findOne({ where: { productId: product.id }, transaction });
    if (inventory && inventory.quantity > 0) {
      await transaction.rollback();
      return res.status(400).json({ 
        message: "Cannot delete product with existing stock. Please clear inventory first." 
      });
    }

    // Delete inventory movements and inventory record first
    await InventoryMovement.destroy({ where: { productId: product.id }, transaction });
    if (inventory) {
      await inventory.destroy({ transaction });
    }

    // Delete product
    await product.destroy({ transaction });

    await transaction.commit();
    clearDashboardCache();
    
    res.json({ message: "Product deleted successfully" });
  } catch (error) {
    await transaction.rollback();
    console.error('Error deleting product:', error);
    res.status(500).json({ message: "Error deleting product", error: error.message });
  }
};
