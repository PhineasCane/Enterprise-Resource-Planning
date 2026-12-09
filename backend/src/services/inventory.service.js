const { Inventory, InventoryMovement, Product, sequelize } = require("../models");
const { ensureNumeric } = require("../utils/formatter");

class InventoryService {
  /**
   * Get or create inventory record for a product
   */
  static async getOrCreateInventory(productId, productName, options = {}) {
    try {
      let inventory = await Inventory.findOne({ where: { productId }, transaction: options.transaction });
      
      if (!inventory) {
        inventory = await Inventory.create({
          productId,
          productName,
          quantity: 0,
          reorderLevel: 5
        }, { transaction: options.transaction });
      }
      
      return inventory;
    } catch (error) {
      console.error('Error getting/creating inventory:', error);
      throw error;
    }
  }

  /**
   * Add stock to inventory (Stock In)
   */
  static async stockIn(productId, productName, amount, reason = 'Stock In', reference = null, notes = null, options = {}) {
    const isInternalTx = !options.transaction;
    const transaction = options.transaction || (await sequelize.transaction());
    
    try {
      const numericAmount = ensureNumeric(amount);
      if (!numericAmount || numericAmount <= 0) {
        throw new Error('Stock-in amount must be greater than zero');
      }

      // Get or create inventory record with row lock
      let inventory = await Inventory.findOne({
        where: { productId },
        transaction,
        lock: transaction.LOCK.UPDATE
      });
      if (!inventory) {
        inventory = await Inventory.create({
          productId,
          productName,
          quantity: 0,
          reorderLevel: 5
        }, { transaction });
      }
      
      const previousQuantity = inventory.quantity;
      const newQuantity = previousQuantity + numericAmount;
      
      // Update inventory
      await inventory.update({
        quantity: newQuantity,
        productName: productName || inventory.productName
      }, { transaction });
      
      // Record movement
      const movement = await InventoryMovement.create({
        productId,
        productName: productName || inventory.productName,
        type: 'in',
        amount: numericAmount,
        reason,
        reference,
        notes,
        previousQuantity,
        newQuantity,
        date: new Date()
      }, { transaction });
      
      if (isInternalTx) {
        await transaction.commit();
      }
      
      return {
        success: true,
        inventory: inventory.toJSON(),
        movement: movement.toJSON()
      };
    } catch (error) {
      if (isInternalTx) {
        await transaction.rollback();
      }
      console.error('Error in stock in operation:', error);
      throw error;
    }
  }

  /**
   * Remove stock from inventory (Stock Out)
   */
  static async stockOut(productId, productName, amount, reason = 'Stock Out', reference = null, notes = null, options = {}) {
    const isInternalTx = !options.transaction;
    const transaction = options.transaction || (await sequelize.transaction());
    
    try {
      const requestedAmount = ensureNumeric(amount);
      if (!requestedAmount || requestedAmount <= 0) {
        throw new Error('Stock-out amount must be greater than zero');
      }

      // Get inventory record with row lock
      const inventory = await Inventory.findOne({
        where: { productId },
        transaction,
        lock: transaction.LOCK.UPDATE
      });
      
      if (!inventory) {
        throw new Error(`No inventory record found for product ${productId}`);
      }
      
      const previousQuantity = inventory.quantity;
      
      // Check if enough stock available
      if (previousQuantity < requestedAmount) {
        throw new Error(`Insufficient stock. Available: ${previousQuantity}, Requested: ${requestedAmount}`);
      }
      
      const newQuantity = previousQuantity - requestedAmount;
      
      // Update inventory
      await inventory.update({
        quantity: newQuantity,
        productName: productName || inventory.productName
      }, { transaction });
      
      // Record movement
      const movement = await InventoryMovement.create({
        productId,
        productName: productName || inventory.productName,
        type: 'out',
        amount: requestedAmount,
        reason,
        reference,
        notes,
        previousQuantity,
        newQuantity,
        date: new Date()
      }, { transaction });
      
      if (isInternalTx) {
        await transaction.commit();
      }
      
      return {
        success: true,
        inventory: inventory.toJSON(),
        movement: movement.toJSON()
      };
    } catch (error) {
      if (isInternalTx) {
        await transaction.rollback();
      }
      console.error('Error in stock out operation:', error);
      throw error;
    }
  }

  /**
   * Get current stock level for a product
   */
  static async getCurrentStock(productId, options = {}) {
    try {
      const inventory = await Inventory.findOne({
        where: { productId },
        transaction: options.transaction
      });
      return inventory ? inventory.quantity : 0;
    } catch (error) {
      console.error('Error getting current stock:', error);
      return 0;
    }
  }

  /**
   * Check if product has sufficient stock
   */
  static async hasSufficientStock(productId, requestedAmount, options = {}) {
    try {
      const currentStock = await this.getCurrentStock(productId, options);
      return currentStock >= ensureNumeric(requestedAmount);
    } catch (error) {
      console.error('Error checking stock sufficiency:', error);
      return false;
    }
  }

  /**
   * Get inventory summary for all products
   */
  static async getInventorySummary() {
    try {
      const inventory = await Inventory.findAll({
        include: [{
          model: Product,
          as: 'product',
          attributes: ['id', 'name', 'description', 'pricePer', 'status']
        }],
        order: [['productName', 'ASC']]
      });
      
      return inventory.map(item => ({
        id: item.id,
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        reorderLevel: item.reorderLevel,
        lastUpdated: item.lastUpdated,
        product: item.product,
        isLowStock: item.quantity <= item.reorderLevel
      }));
    } catch (error) {
      console.error('Error getting inventory summary:', error);
      return [];
    }
  }

  /**
   * Get inventory movements for a product
   */
  static async getProductMovements(productId, limit = 50) {
    try {
      const movements = await InventoryMovement.findAll({
        where: { productId },
        order: [['createdAt', 'DESC']],
        limit
      });
      
      return movements;
    } catch (error) {
      console.error('Error getting product movements:', error);
      return [];
    }
  }

  /**
   * Update reorder level for a product
   */
  static async updateReorderLevel(productId, newReorderLevel, options = {}) {
    try {
      const inventory = await Inventory.findOne({
        where: { productId },
        transaction: options.transaction
      });
      
      if (!inventory) {
        throw new Error(`No inventory record found for product ${productId}`);
      }
      
      await inventory.update({
        reorderLevel: ensureNumeric(newReorderLevel)
      }, { transaction: options.transaction });
      
      return inventory;
    } catch (error) {
      console.error('Error updating reorder level:', error);
      throw error;
    }
  }
}

module.exports = InventoryService;
