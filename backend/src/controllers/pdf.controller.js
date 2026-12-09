// src/controllers/pdf.controller.js

const {
  Invoice,
  Customer,
  InvoiceItem,
  BusinessProfile,
  Payment,
  ContactDetail,
  PaymentDetail,
  sequelize,
} = require("../models");
const pdfService = require("../services/pdf.generator");

exports.getInvoicePDF = async (req, res, next) => {
  try {

    
    // fetch the invoice, its customer & line‐items
    const invoice = await Invoice.findByPk(req.params.id, {
      include: [
        { model: Customer, as: "Customer" },
        { model: InvoiceItem, as: "items" },
      ],
    });
    if (!invoice) {
      return res.status(404).json({ message: "Invoice not found" });
    }



    // fetch global settings (company info, logo, footer text)
    const businessProfile = await BusinessProfile.findOne();
    const settings = businessProfile
      ? {
          company_name: businessProfile.company_name || "Enterprise ERP",
          company_address:
            businessProfile.company_address ||
            "123 Business Street, City, State 12345",
          company_city: businessProfile.company_city || "",
          company_country: businessProfile.company_country || "",
          company_phone: businessProfile.company_phone || "+1-555-0123",
          company_email:
            businessProfile.company_email || "info@enterprise-erp.com",
          company_website:
            businessProfile.company_website || "www.enterprise-erp.com",
          company_reg_number:
            businessProfile.company_reg_number || "TAX-123456789",
          company_logo: "",
          public_server_file: "",
          currency: businessProfile.currency || "KSh",
          invoice_footer:
            businessProfile.invoice_footer || "Thank you for your business!",
        }
      : {
          company_name: "Enterprise ERP",
          company_address: "123 Business Street, City, State 12345",
          company_city: "",
          company_country: "",
          company_phone: "+1-555-0123",
          company_email: "info@enterprise-erp.com",
          company_website: "www.enterprise-erp.com",
          company_reg_number: "TAX-123456789",
          company_logo: "",
          public_server_file: "",
          currency: "KSh",
          invoice_footer: "Thank you for your business!",
        };

    console.log("Using settings:", JSON.stringify(settings, null, 2));

    // Add logo data to settings if it exists
    if (businessProfile?.company_logo) {
      settings.company_logo = `data:${businessProfile.logo_type};base64,${businessProfile.company_logo.toString("base64")}`;
    }

    // Fetch the single active contact & payment details for getInvoicePDF function
    let contactDetail, paymentDetail;
    
    try {
      contactDetail = await ContactDetail.findOne({
        where: { isActive: true },
      });
      console.log("Contact query successful for getInvoicePDF");
    } catch (contactErr) {
      console.error("Error fetching contact details:", contactErr);
    }
    
    try {
      paymentDetail = await PaymentDetail.findOne({
        where: { isActive: true },
      });
      console.log("Payment query successful for getInvoicePDF");
    } catch (paymentErr) {
      console.error("Error fetching payment details:", paymentErr);
    }

    // If no active ones found, try to get any available
    if (!contactDetail) {
      contactDetail = await ContactDetail.findOne();
    }
    if (!paymentDetail) {
      paymentDetail = await PaymentDetail.findOne();
    }

    // generate PDF
    const pdfBuffer = await pdfService.generateInvoicePDF({
      model: invoice,
      contactDetail,
      paymentDetail,
      settings,
      dateFormat: "YYYY-MM-DD",
    });

    // stream back as download
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename=invoice-${invoice.invoiceNumber || invoice.number}.pdf`,
    });
    res.send(pdfBuffer);
  } catch (err) {
    console.error("Error generating invoice PDF:", err);
    res
      .status(500)
      .json({ message: "Failed to generate PDF", error: err.message });
  }
};

exports.getPaymentPDF = async (req, res, next) => {
  try {
    // fetch the payment with its invoice and customer
    const payment = await Payment.findByPk(req.params.id, {
      include: [
        {
          model: Invoice,
          as: "Invoice",
          attributes: ["id", "total", "number"],
          include: [
            {
              model: Customer,
              as: "Customer",
              attributes: ["id", "name", "email", "phone"],
            },
          ],
        },
      ],
    });

    if (!payment) {
      return res.status(404).json({ message: "Payment not found" });
    }

    console.log("Payment data for PDF:", JSON.stringify(payment, null, 2));

    // fetch global settings (company info, logo, footer text)
    const businessProfile = await BusinessProfile.findOne();
    const settings = businessProfile
      ? {
          company_name: businessProfile.company_name || "Enterprise ERP",
          company_address:
            businessProfile.company_address ||
            "123 Business Street, City, State 12345",
          company_city: businessProfile.company_city || "",
          company_country: businessProfile.company_country || "",
          company_phone: businessProfile.company_phone || "+1-555-0123",
          company_email:
            businessProfile.company_email || "info@enterprise-erp.com",
          company_website:
            businessProfile.company_website || "www.enterprise-erp.com",
          company_reg_number:
            businessProfile.company_reg_number || "TAX-123456789",
          company_logo: "",
          public_server_file: "",
          currency: businessProfile.currency || "KSh",
          invoice_footer:
            businessProfile.invoice_footer || "Thank you for your business!",
        }
      : {
          company_name: "Enterprise ERP",
          company_address: "123 Business Street, City, State 12345",
          company_city: "",
          company_country: "",
          company_phone: "+1-555-0123",
          company_email: "info@enterprise-erp.com",
          company_website: "www.enterprise-erp.com",
          company_reg_number: "TAX-123456789",
          company_logo: "",
          public_server_file: "",
          currency: "KSh",
          invoice_footer: "Thank you for your business!",
        };

    // Add logo data to settings if it exists
    if (businessProfile?.company_logo) {
      settings.company_logo = `data:${businessProfile.logo_type};base64,${businessProfile.company_logo.toString("base64")}`;
    }

    // generate PDF
    const pdfBuffer = await pdfService.generatePaymentPDF({
      model: payment,
      settings,
      dateFormat: "YYYY-MM-DD",
    });

    // stream back as download
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename=payment-${payment.id}.pdf`,
    });
    res.send(pdfBuffer);
  } catch (err) {
    console.error("Error generating payment PDF:", err);
    res
      .status(500)
      .json({ message: "Failed to generate PDF", error: err.message });
  }
};

exports.generateInvoiceFromData = async (req, res, next) => {
  try {
    const invoiceData = req.body;

    console.log("Received invoice data:", JSON.stringify(invoiceData, null, 2));

    if (
      !invoiceData ||
      !invoiceData.items ||
      !Array.isArray(invoiceData.items)
    ) {
      return res.status(400).json({ message: "Invalid invoice data" });
    }

    // Validate items structure
    for (let i = 0; i < invoiceData.items.length; i++) {
      const item = invoiceData.items[i];
      console.log(`Validating item ${i + 1}:`, item);

      if (!item.item && !item.name && !item.itemName) {
        return res.status(400).json({
          message: `Item ${i + 1} is missing name (item, name, or itemName)`,
          item: item,
        });
      }
      if (!item.quantity) {
        return res.status(400).json({
          message: `Item ${i + 1} is missing quantity`,
          item: item,
        });
      }
      if (!item.pricePer && !item.price) {
        return res.status(400).json({
          message: `Item ${i + 1} is missing price (pricePer or price)`,
          item: item,
        });
      }
    }

    // Log the items data specifically
    console.log(
      "Items data for PDF generation:",
      JSON.stringify(invoiceData.items, null, 2)
    );

    // fetch global settings (company info, logo, footer text)
    const businessProfile = await BusinessProfile.findOne();
    const settings = businessProfile
      ? {
          company_name: businessProfile.company_name || "Enterprise ERP",
          company_address:
            businessProfile.company_address ||
            "123 Business Street, City, State 12345",
          company_city: businessProfile.company_city || "",
          company_country: businessProfile.company_country || "",
          company_phone: businessProfile.company_phone || "+1-555-0123",
          company_email:
            businessProfile.company_email || "info@enterprise-erp.com",
          company_website:
            businessProfile.company_website || "www.enterprise-erp.com",
          company_reg_number:
            businessProfile.company_reg_number || "TAX-123456789",
          company_logo: "",
          public_server_file: "",
          currency: businessProfile.currency || "KSh",
          invoice_footer:
            businessProfile.invoice_footer || "Thank you for your business!",
        }
      : {
          company_name: "Enterprise ERP",
          company_address: "123 Business Street, City, State 12345",
          company_city: "",
          company_country: "",
          company_phone: "+1-555-0123",
          company_email: "info@enterprise-erp.com",
          company_website: "www.enterprise-erp.com",
          company_reg_number: "TAX-123456789",
          company_logo: "",
          public_server_file: "",
          currency: "KSh",
          invoice_footer: "Thank you for your business!",
        };

    // Add logo data to settings if it exists
    if (businessProfile?.company_logo) {
      settings.company_logo = `data:${businessProfile.logo_type};base64,${businessProfile.company_logo.toString("base64")}`;
    }

    // Fetch the single active contact & payment details for generateInvoiceFromData function
    let contactDetail, paymentDetail;
    
    try {
      contactDetail = await ContactDetail.findOne({
        where: { isActive: true },
      });
    } catch (contactErr) {
      console.error("Error fetching contact details:", contactErr);
    }
    
    try {
      paymentDetail = await PaymentDetail.findOne({
        where: { isActive: true },
      });
    } catch (paymentErr) {
      console.error("Error fetching payment details:", paymentErr);
    }

    // If no active ones found, try to get any available
    if (!contactDetail) {
      contactDetail = await ContactDetail.findOne();
    }
    if (!paymentDetail) {
      paymentDetail = await PaymentDetail.findOne();
    }

    // generate PDF from form data
    const pdfBuffer = await pdfService.generateInvoicePDF({
      model: invoiceData,
      contactDetail,
      paymentDetail,
      settings,
      dateFormat: "YYYY-MM-DD",
    });

    // stream back as download
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename=invoice-${invoiceData.number || "INV-001"}.pdf`,
    });
    res.send(pdfBuffer);
  } catch (err) {
    console.error("Error generating invoice PDF from data:", err);
    res
      .status(500)
      .json({ message: "Failed to generate PDF", error: err.message });
  }
};
