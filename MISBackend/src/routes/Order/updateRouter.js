"use strict";
const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const Orders = require("../../repositories/order");
const { validate } = require("../../middleware/validate");
const schemas = require("../../validation/writeSchemas");
const { assignOrderToUser } = require("../../services/orderTaskService");
const logger = require("../../utils/logger");
const { refreshOrderPaymentStatus } = require("../../services/businessWorkflowService");
const { requireAdminOrOwner } = require("../../middleware/authorize");
const { tierFor } = require("../../utils/roleHierarchy");
const { requirePermission } = require("../../middleware/requirePermission");
const { norm, toDate, idToFilter, normalizeItems, normalizeSteps } = require("../../utils/orderHelpers");
const { checkLinePrices, isPriceAdmin, LinePriceError } = require("../../services/linePriceCheck");
const priceCtx = (req, previous = []) => ({ admin: isPriceAdmin(req), user: req.user?.userName || req.user?.User_name || "", previous });
const {
  resolveOfficeAssignee,
  normalizeVendorAssignments,
  enrichOrderItemsAndBuildWorkRows,
  syncVendorJobsForOrder,
} = require("./_shared");

const hasBill = (order) => Boolean(order?.invoiceTxnUuid) || (order?.Items || []).some(
  (item) => Number(String(item?.Amount ?? "").replace(/[₹,\s]/g, "")) > 0
);
const canEditBills = (req) => tierFor(req.user?.userGroup || req.user?.User_group) >= 4;
const billFields = ["Customer_uuid", "Items", "Amount", "extraCharges", "invoiceTxnUuid", "invoiceTxnId",
  "saleSubtotal", "totalAmount", "finalAmount", "grandTotal", "billStatus", "billPaidAt",
  "billPaidBy", "billPaidNote", "billPaidTxnUuid", "billPaidTxnId"];

function changesBill(req, order) {
  return billFields.some((field) => {
    if (!Object.hasOwn(req.body, field)) return false;
    if (field === "Items") return JSON.stringify(normalizeItems(req.body.Items)) !== JSON.stringify(normalizeItems(order.Items));
    if (field === "extraCharges") {
      const charges = (value) => (Array.isArray(value) ? value : []).map(({ label, amount }) => [label, Number(amount)]);
      return JSON.stringify(charges(req.body.extraCharges)) !== JSON.stringify(charges(order.extraCharges));
    }
    return String(req.body[field] ?? "") !== String(order[field] ?? "");
  });
}

router.delete("/bills/:id", requireAdminOrOwner, async (req, res) => {
  try {
    const filter = idToFilter(req.params.id);
    if (!filter) return res.status(400).json({ success: false, message: "Invalid bill ID" });
    const order = await Orders.findOne(filter).lean();
    if (!hasBill(order)) return res.status(404).json({ success: false, message: "Bill not found" });
    await Orders.updateOne({ _id: order._id, archivedBillAt: null }, { $set: {
      archivedBillAt: new Date(), archivedBillBy: req.user?.userName || req.user?.User_name || req.user?.id,
    } });
    return res.json({ success: true });
  } catch (error) {
    logger.error("Error archiving bill:", error);
    return res.status(500).json({ success: false, message: "Could not remove the bill." });
  }
});

// Manual office confirmation only; never post receipts or refresh the ledger.
router.patch("/bills/:id/manual-confirmation", requirePermission("canViewAccounts"), async (req, res) => {
  try {
    const filter = idToFilter(req.params.id);
    const status = req.body?.status ?? (typeof req.body?.paid === "boolean" ? (req.body.paid ? "paid" : "balance") : null);
    const role = String(req.user?.userGroup || req.user?.User_group || "").toLowerCase().replace(/\s+/g, "");
    if (!canEditBills(req) && !["accounts", "accountant", "accountsuser"].includes(role)) return res.status(403).json({ success: false, message: "Accounts access required." });
    if (!filter || !["balance", "paid", "account"].includes(status)) return res.status(400).json({ success: false, message: "Valid bill ID and manual status required." });
    const order = await Orders.findOne(filter).lean();
    if (!hasBill(order) || order.archivedBillAt) return res.status(404).json({ success: false, message: "Bill not found" });
    const patch = {
      manualBillStatus: status,
      manualBillPaid: status === "paid",
      manualBillConfirmedAt: new Date(),
      manualBillConfirmedBy: String(req.user?.userName || req.user?.User_name || req.user?.id || ""),
    };
    const updated = await Orders.updateOne({ _id: order._id, archivedBillAt: null }, { $set: patch });
    if (!updated.matchedCount) return res.status(404).json({ success: false, message: "Bill not found" });
    return res.json({ success: true, result: patch });
  } catch (error) {
    logger.error("Manual bill confirmation failed:", error);
    return res.status(500).json({ success: false, message: "Could not save manual confirmation." });
  }
});

/* ----------------------- UPDATE ORDER (generic) ----------------------- */
router.put("/updateOrder/:id", requirePermission("canEditOrders"), validate({ body: schemas.order }), async (req, res) => {
  try {
    const {
      Delivery_Date, Items, Steps, vendorAssignments, orderMode, orderNote,
      assignedTo, assignToUserId, assignToUserUuid, stage, productionStepsEnabled,
      createdAt: rawCreatedAt,
      ...otherFields
    } = req.body;

    const filter = mongoose.isValidObjectId(req.params.id)
      ? { _id: req.params.id }
      : { Order_uuid: req.params.id };
    const order = await Orders.findOne(filter);
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });
    if (!canEditBills(req) && hasBill(order) && changesBill(req, order)) {
      return res.status(403).json({ success: false, message: "Only admins and owners can edit existing bill details." });
    }
    delete otherFields.archivedBillAt;
    delete otherFields.archivedBillBy;
    delete otherFields.manualBillStatus;
    delete otherFields.manualBillPaid;
    delete otherFields.manualBillConfirmedAt;
    delete otherFields.manualBillConfirmedBy;
    delete otherFields.source;
    delete otherFields.website;


    if (Items) {
      const incomingItems = await checkLinePrices(normalizeItems(Items), priceCtx(req, order.Items));
      const { enrichedItems, workRows } = await enrichOrderItemsAndBuildWorkRows(incomingItems, order.dueDate || null);
      order.Items = enrichedItems;
      order.workRows = workRows;
      order.orderMode = String(orderMode || (incomingItems.length ? "items" : "note")).toLowerCase() === "items" ? "items" : "note";
    }

    if (typeof orderNote !== "undefined") {
      order.orderNote = norm(orderNote);
      order.Remark = norm(orderNote);
    }

    if (typeof otherFields.Remark !== "undefined" && typeof orderNote === "undefined") {
      order.orderNote = norm(otherFields.Remark);
      order.Remark = norm(otherFields.Remark);
      delete otherFields.Remark;
    }

    if (productionStepsEnabled === false) {
      order.Steps = [];
    } else if (Array.isArray(Steps)) {
      order.Steps = normalizeSteps(Steps);
    }

    if (Array.isArray(vendorAssignments)) {
      order.vendorAssignments = await normalizeVendorAssignments(vendorAssignments);
    }

    if (otherFields.dueDate) {
      order.dueDate = toDate(otherFields.dueDate, order.dueDate || new Date());
      delete otherFields.dueDate;
    }

    if (otherFields.priority) {
      const p = String(otherFields.priority).toLowerCase();
      if (["low", "medium", "high"].includes(p)) order.priority = p;
      delete otherFields.priority;
    }

    if (Delivery_Date) {
      const lastIndex = (order.Status?.length || 1) - 1;
      if (lastIndex >= 0) {
        order.Status[lastIndex].Delivery_Date = toDate(Delivery_Date, order.Status[lastIndex].Delivery_Date);
      }
      order.dueDate = toDate(Delivery_Date, order.dueDate || new Date());
    }

    if (stage) {
      order.stage = String(stage).trim().toLowerCase();
      order.stageHistory = Array.isArray(order.stageHistory) ? order.stageHistory : [];
      const latestStage = order.stageHistory[order.stageHistory.length - 1]?.stage;
      if (latestStage !== order.stage) {
        order.stageHistory.push({ stage: order.stage, timestamp: new Date() });
      }
    }

    Object.assign(order, otherFields);

    const requestedAssignee = assignedTo || assignToUserId || assignToUserUuid;
    // Resolved here (not inside assignOrderToUser) so the "Office User group
    // only" restriction for generic order-save reassignment is preserved.
    const assignedUser = requestedAssignee ? await resolveOfficeAssignee(requestedAssignee) : null;
    const previousAssigneeId = order.assignedTo ? String(order.assignedTo) : null;

    const saved = await order.save();

    // Every edit-and-save from the order form resends the current assignee,
    // so only route through assignOrderToUser (and its WhatsApp notify) when
    // the assignee actually changed — otherwise every unrelated edit would
    // re-notify the same person.
    if (assignedUser && String(assignedUser._id) !== previousAssigneeId) {
      // Routed through the same service the dedicated /:id/assign endpoint
      // uses, so this write path also notifies the assignee + admins on
      // WhatsApp instead of silently changing assignedTo.
      try {
        await assignOrderToUser({
          orderId: saved._id,
          userId: assignedUser._id,
          assignedBy: req.body?.assignedBy || req.user?.userName || "System",
          via: "app",
        });
      } catch (assignErr) {
        logger.error("updateOrder assignment error:", assignErr);
      }
    }

    // Update createdAt directly — Mongoose timestamps option must be bypassed
    if (rawCreatedAt) {
      const newCreatedAt = toDate(rawCreatedAt, null);
      if (newCreatedAt) {
        await Orders.collection.updateOne(
          { _id: saved._id },
          { $set: { createdAt: newCreatedAt } }
        );
      }
    }

    let vendorJobs = [];
    if (Array.isArray(saved.vendorAssignments) && saved.vendorAssignments.length) {
      vendorJobs = await syncVendorJobsForOrder(
        saved,
        saved.vendorAssignments,
        req.body?.updatedBy || req.user?.userName || "system"
      );
    } else {
      // Run the same canonical cleanup path used by normal assignment sync so
      // stale vendor bills/advances are reversed from the unified ledger too.
      await syncVendorJobsForOrder(
        saved,
        [],
        req.body?.updatedBy || req.user?.userName || "system"
      );
    }

    const refreshed = await Orders.findById(saved._id).lean();
    return res.json({ success: true, result: refreshed, vendorJobs, message: "Order updated successfully" });
  } catch (err) {
    if (err instanceof LinePriceError) return res.status(err.statusCode).json({ success: false, message: err.message });
    logger.error("Update error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

/* ----------------------- UPDATE DELIVERY (Items only) ----------------------- */
router.put("/updateDelivery/:id", validate({ body: schemas.orderDelivery }), async (req, res) => {
  const { id } = req.params;
  const { Customer_uuid, Items, extraCharges, invoiceTxnUuid, invoiceTxnId } = req.body;
  try {
    const isObjectId = mongoose.isValidObjectId(id);
    const filter = isObjectId ? { _id: id } : { Order_uuid: id };
    const normalized = normalizeItems(Items || []);
    const hasCharges = Array.isArray(extraCharges);
    if (!Customer_uuid && normalized.length === 0 && !invoiceTxnUuid && !hasCharges) {
      return res.status(400).json({ success: false, message: "Nothing to update" });
    }
    let prior = null;
    if (!canEditBills(req)) {
      prior = await Orders.findOne(filter).lean();
      if (!prior) return res.status(404).json({ success: false, message: "Order not found" });
      if (hasBill(prior)) {
        return res.status(403).json({ success: false, message: "Only admins and owners can edit existing bill details." });
      }
    }
    if (normalized.length && !prior) prior = await Orders.findOne(filter).select("Items").lean();
    const incoming = await checkLinePrices(normalized, priceCtx(req, prior?.Items || []));
    const update = {};
    const setFields = {};
    if (Customer_uuid) setFields.Customer_uuid = Customer_uuid;
    if (invoiceTxnUuid) setFields.invoiceTxnUuid = String(invoiceTxnUuid);
    if (invoiceTxnId != null) setFields.invoiceTxnId = Number(invoiceTxnId);
    if (incoming.length > 0) setFields.Items = incoming;
    // An empty array is meaningful here: it clears charges removed on the invoice.
    if (hasCharges) {
      setFields.extraCharges = extraCharges
        .filter((c) => c && String(c.label || "").trim() && Number(c.amount) > 0)
        .map((c) => ({ label: String(c.label).trim(), amount: Number(c.amount) }));
    }
    if (Object.keys(setFields).length) update.$set = setFields;
    const result = await Orders.updateOne(filter, update, { runValidators: false });
    if (result.matchedCount === 0) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    const refreshed = await Orders.findOne(filter).lean();
    return res.status(200).json({ success: true, message: "Order updated successfully", result: refreshed });
  } catch (error) {
    if (error instanceof LinePriceError) return res.status(error.statusCode).json({ success: false, message: error.message });
    logger.error("Error updating order:", error);
    res.status(500).json({ success: false, message: "Error updating order", error: error.message });
  }
});

/* ------------------ BILL STATUS (Paid/Unpaid) ------------------ */
router.patch("/bills/:id/status", async (req, res) => {
  try {
    const id = String(req.params.id || "").trim();
    const filter = idToFilter(id);
    if (!filter) return res.status(400).json({ success: false, message: "Invalid Order id" });

    const incoming = String(req.body?.billStatus || "").toLowerCase().trim();
    if (!["paid", "unpaid"].includes(incoming)) {
      return res.status(400).json({ success: false, message: "billStatus must be 'paid' or 'unpaid'" });
    }

    const order = await Orders.findOne(filter).lean();
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });

    // Payment state is derived exclusively from the unified ledger. This route
    // no longer allows a UI flag to claim Paid without the matching receipt.
    const refreshed = await refreshOrderPaymentStatus({ orderId: order._id });
    const actual = String(refreshed?.billStatus || "unpaid").toLowerCase();

    if (actual !== incoming) {
      return res.status(409).json({
        success: false,
        message: incoming === "paid"
          ? "Order cannot be marked paid until ledger receipts/advances cover the order total."
          : "Order has enough ledger receipts to remain paid; reverse/edit the receipt first.",
        result: refreshed,
      });
    }

    return res.json({ success: true, result: refreshed });
  } catch (e) {
    logger.error("PATCH /order/bills/:id/status error:", e);
    return res.status(e?.statusCode || 500).json({ success: false, message: e.message });
  }
});

module.exports = router;
