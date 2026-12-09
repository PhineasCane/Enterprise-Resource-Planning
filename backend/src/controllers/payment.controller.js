const { Op } = require("sequelize");
const { Payment, Invoice, Customer, sequelize } = require("../models");
const { getPagination, getPagingData } = require("../utils/pagination");
const { clearDashboardCache } = require("./dashboard.controller");

// GET /api/payments
exports.fetchPayments = async (req, res) => {
  const { page = 1, pageSize = 10, search = "" } = req.query;
  const { limit, offset } = getPagination(page, pageSize);
  const trimmedSearch = String(search || "").trim();

  // Build search conditions
  let where = {};
  if (trimmedSearch) {
    where = {
      [Op.or]: [
        { method: { [Op.iLike]: `%${trimmedSearch}%` } },
        { '$Invoice.Customer.name$': { [Op.iLike]: `%${trimmedSearch}%` } },
        { '$Invoice.Customer.email$': { [Op.iLike]: `%${trimmedSearch}%` } }
      ]
    };
  }

  const data = await Payment.findAndCountAll({
    where,
    limit,
    offset,
    subQuery: false,
    order: [["date", "DESC"]],
    include: [
      { 
        model: Invoice, 
        as: "Invoice",
        attributes: ["id", "total", "number"], 
        include: [{ 
          model: Customer, 
          as: "Customer",
          attributes: ["id", "name", "email", "phone"] 
        }] 
      },
    ],
  });

  // Transform the data to flatten customer information
  const transformedData = {
    ...data,
    rows: data.rows.map(payment => ({
      ...payment.toJSON(),
      Customer: payment.Invoice?.Customer || null
    }))
  };

  res.json(getPagingData(transformedData, +page, +pageSize));
};

// GET /api/payments/:id
exports.getPayment = async (req, res) => {
  const payment = await Payment.findByPk(req.params.id, {
    include: [
      { 
        model: Invoice, 
        as: "Invoice",
        attributes: ["id", "total", "number"], 
        include: [{ 
          model: Customer, 
          as: "Customer",
          attributes: ["id", "name", "email", "phone"] 
        }] 
      }
    ],
  });
  if (!payment) {
    return res.status(404).json({ message: "Payment not found" });
  }

  // Transform the data to flatten customer information
  const transformedPayment = {
    ...payment.toJSON(),
    Customer: payment.Invoice?.Customer || null
  };

  res.json(transformedPayment);
};

// Helper function to sync invoice payment status and paidAmount
const syncInvoicePaymentStatus = async (invoiceId, options = {}) => {
  if (!invoiceId) return;
  const { transaction } = options;
  const invoice = await Invoice.findByPk(invoiceId, { transaction });
  if (!invoice) return;

  const totalPaid = (await Payment.sum("amount", { where: { invoiceId }, transaction })) || 0;
  const invoiceTotal = parseFloat(invoice.total) || 0;

  let newStatus = invoice.status;
  if (newStatus !== "cancelled") {
    if (totalPaid >= invoiceTotal && invoiceTotal > 0) {
      newStatus = "paid";
    } else if (totalPaid > 0) {
      newStatus = "pending";
    } else if (invoice.status === "paid") {
      newStatus = "pending";
    }
  }

  await invoice.update(
    {
      paidAmount: totalPaid,
      status: newStatus,
    },
    { transaction }
  );
};

const pickPaymentFields = (body = {}) => {
  const allowed = ["invoiceId", "customerId", "amount", "method", "reference", "notes", "date"];
  const result = {};
  for (const key of allowed) {
    if (body[key] !== undefined) {
      result[key] = body[key];
    }
  }
  return result;
};

// POST /api/payments
exports.createPayment = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const payload = pickPaymentFields(req.body);
    const payment = await Payment.create(payload, { transaction });

    // Sync invoice paidAmount and status
    if (payment.invoiceId) {
      await syncInvoicePaymentStatus(payment.invoiceId, { transaction });
    }

    // Fetch the created payment with customer information
    const createdPayment = await Payment.findByPk(payment.id, {
      include: [
        {
          model: Invoice,
          as: "Invoice",
          attributes: ["id", "total", "number", "status", "paidAmount"],
          include: [{
            model: Customer,
            as: "Customer",
            attributes: ["id", "name", "email", "phone"]
          }]
        }
      ],
      transaction
    });

    await transaction.commit();
    clearDashboardCache();

    const transformedPayment = {
      ...createdPayment.toJSON(),
      Customer: createdPayment.Invoice?.Customer || null
    };

    res.status(201).json(transformedPayment);
  } catch (error) {
    await transaction.rollback();
    console.error("Error creating payment:", error);
    res.status(500).json({ message: "Error creating payment", error: error.message });
  }
};

// PUT /api/payments/:id
exports.updatePayment = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const payment = await Payment.findByPk(id, { transaction });
    if (!payment) {
      await transaction.rollback();
      return res.status(404).json({ message: "Payment not found" });
    }

    const oldInvoiceId = payment.invoiceId;
    await payment.update(pickPaymentFields(req.body), { transaction });

    // Sync invoice paidAmount and status for old and new invoice if changed
    if (payment.invoiceId) {
      await syncInvoicePaymentStatus(payment.invoiceId, { transaction });
    }
    if (oldInvoiceId && oldInvoiceId !== payment.invoiceId) {
      await syncInvoicePaymentStatus(oldInvoiceId, { transaction });
    }

    // Fetch the updated payment with customer information
    const updatedPayment = await Payment.findByPk(id, {
      include: [
        {
          model: Invoice,
          as: "Invoice",
          attributes: ["id", "total", "number", "status", "paidAmount"],
          include: [{
            model: Customer,
            as: "Customer",
            attributes: ["id", "name", "email", "phone"]
          }]
        }
      ],
      transaction
    });

    await transaction.commit();
    clearDashboardCache();

    const transformedPayment = {
      ...updatedPayment.toJSON(),
      Customer: updatedPayment.Invoice?.Customer || null
    };

    res.json(transformedPayment);
  } catch (error) {
    await transaction.rollback();
    console.error("Error updating payment:", error);
    res.status(500).json({ message: "Error updating payment", error: error.message });
  }
};

// DELETE /api/payments/:id
exports.deletePayment = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const payment = await Payment.findByPk(id, { transaction });
    if (!payment) {
      await transaction.rollback();
      return res.status(404).json({ message: "Payment not found" });
    }

    const invoiceId = payment.invoiceId;
    const deleted = await Payment.destroy({ where: { id }, transaction });
    if (!deleted) {
      await transaction.rollback();
      return res.status(404).json({ message: "Payment not found" });
    }

    if (invoiceId) {
      await syncInvoicePaymentStatus(invoiceId, { transaction });
    }

    await transaction.commit();
    clearDashboardCache();
    res.status(204).send();
  } catch (error) {
    await transaction.rollback();
    console.error("Error deleting payment:", error);
    res.status(500).json({ message: "Error deleting payment", error: error.message });
  }
};
