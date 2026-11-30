"use strict";
const express = require("express");
const router = express.Router();
const Orders = require("../../repositories/order");
const Customers = require("../../repositories/customer");
const Transaction = require("../../repositories/transaction");
const ProductionJob = require("../../repositories/productionJob");
const logger = require("../../utils/logger");
const { refreshOrderPaymentStatus } = require("../../services/businessWorkflowService");
const { escapeRegex, idToFilter } = require("../../utils/orderHelpers");
const { latestStatusProjectionStages } = require("./_shared");


// ─── GET /api/orders/reports/order-ledger ────────────────────────────────────
/**
 * One row per order for the home screen's Orders tab: when it was taken, its
 * number, the customer, the stage it sits at, what it is worth, and how much
 * of that has been received.
 *
 * Amount comes off the order's own lines (saleSubtotal, falling back to the
 * item lines or the legacy Amount field). Paid is the sum of customer
 * receipts and advances posted against that order, so balance is simply
 * amount − paid and an order is "paid" once nothing is left.
 *
 * Query: from, to (ISO dates on createdAt), stage, search,
 *        payment=all|paid|balance, kind=all|temp|real
 */
router.get("/reports/order-ledger", async (req, res) => {
  try {
    const { from, to, stage, search, payment, kind } = req.query;

    const filter = {};
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) {
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = end;
      }
    }
    if (stage) filter.stage = stage;
    // Placeholder orders the design flow created for a file with no number of
    // its own — worth being able to look at on their own.
    if (kind === 'temp') filter.isTemporary = true;
    if (kind === 'real') filter.isTemporary = { $ne: true };

    const orders = await Orders.find(filter, {
      Order_uuid: 1, Order_Number: 1, Customer_uuid: 1, stage: 1,
      Items: 1, saleSubtotal: 1, Amount: 1, createdAt: 1, isTemporary: 1, orderNote: 1, autoDesignName: 1, autoDesignIntake: 1,
      driveFile: 1,
    })
      .sort({ createdAt: -1 })
      .limit(5000)
      .lean();

    const customerUuids = [...new Set(orders.map((o) => o.Customer_uuid).filter(Boolean))];
    const customers = customerUuids.length
      ? await Customers.find({ Customer_uuid: { $in: customerUuids } }, { Customer_uuid: 1, Customer_name: 1 }).lean()
      : [];
    const nameByUuid = new Map(customers.map((c) => [c.Customer_uuid, c.Customer_name]));

    const orderUuids = orders.map((o) => o.Order_uuid).filter(Boolean);
    const paidRows = orderUuids.length
      ? await Transaction.aggregate([
          {
            $match: {
              Order_uuid: { $in: orderUuids },
              Source: { $regex: "^business:customer_(receipt|advance)" },
            },
          },
          { $group: { _id: "$Order_uuid", paid: { $sum: "$Total_Debit" } } },
        ])
      : [];
    const paidByOrder = new Map(paidRows.map((r) => [r._id, Number(r.paid) || 0]));

    const needle = String(search || "").trim().toLowerCase();

    let rows = orders.map((order) => {
      const lineTotal = (order.Items || []).reduce((sum, it) => sum + (Number(it.Amount) || 0), 0);
      const amount = Number(order.saleSubtotal) || lineTotal || Number(order.Amount) || 0;
      const paid = paidByOrder.get(order.Order_uuid) || 0;
      const balance = Math.max(0, +(amount - paid).toFixed(2));
      return {
        orderId: String(order._id),
        orderUuid: order.Order_uuid,
        orderDate: order.createdAt,
        orderNumber: order.Order_Number,
        customerName: (order.autoDesignIntake && order.isTemporary ? order.autoDesignName : null) || nameByUuid.get(order.Customer_uuid) || (order.isTemporary ? "Temp – Design File" : ""),
        stage: order.stage || "",
        note: order.orderNote || "",
        isTemporary: Boolean(order.isTemporary),
        // The design file the order was created from, so a placeholder order
        // can always be traced back to what produced it.
        sourceFile: order.driveFile?.name || null,
        sourceFileLink: order.driveFile?.webViewLink || null,
        amount: +amount.toFixed(2),
        paid: +paid.toFixed(2),
        balance,
        isPaid: amount > 0 && balance === 0,
      };
    });

    if (needle) {
      rows = rows.filter((r) => String(r.orderNumber || "").includes(needle)
        || r.customerName.toLowerCase().includes(needle)
        || r.note.toLowerCase().includes(needle));
    }
    if (payment === "paid") rows = rows.filter((r) => r.isPaid);
    if (payment === "balance") rows = rows.filter((r) => !r.isPaid);

    const totals = rows.reduce((acc, r) => {
      acc.amount += r.amount;
      acc.paid += r.paid;
      acc.balance += r.balance;
      return acc;
    }, { count: rows.length, amount: 0, paid: 0, balance: 0 });
    totals.amount = +totals.amount.toFixed(2);
    totals.paid = +totals.paid.toFixed(2);
    totals.balance = +totals.balance.toFixed(2);

    return res.json({ success: true, rows, totals });
  } catch (error) {
    logger.error("reports/order-ledger error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get("/all-data", async (_req, res) => {
  try {
    const [delivered, report, outstanding, allvendors, bills] = await Promise.all([
      Orders.find({ Status: { $elemMatch: { Task: "Delivered" } } }).lean(),
      Orders.find({ Status: { $elemMatch: { Task: "Delivered" } }, Items: { $exists: true, $not: { $size: 0 } } }).lean(),
      Orders.find({ Status: { $not: { $elemMatch: { Task: "Delivered" } } } }).lean(),
      Orders.aggregate([
        { $addFields: { stepsNeedingVendor: { $filter: { input: "$Steps", as: "st", cond: { $or: [{ $eq: ["$$st.vendorId", null] }, { $eq: ["$$st.vendorId", ""] }, { $eq: ["$$st.posting.isPosted", false] }] } } } } },
        { $match: { "stepsNeedingVendor.0": { $exists: true } } },
        { $project: { Order_uuid: 1, Order_Number: 1, Customer_uuid: 1, ItemsRemarks: "$Items.Remark", StepsPending: { $map: { input: "$stepsNeedingVendor", as: "s", in: { stepId: "$$s._id", label: "$$s.label", vendorId: "$$s.vendorId", vendorName: "$$s.vendorName", costAmount: "$$s.costAmount", isPosted: "$$s.posting.isPosted" } } } } },
        { $sort: { Order_Number: -1 } },
      ]),
      Orders.find({ Status: { $elemMatch: { Task: "Delivered" } }, $or: [{ Items: { $exists: false } }, { Items: { $size: 0 } }] }).lean(),
    ]);
    res.json({ delivered, report, outstanding, allvendors, bills });
  } catch (error) {
    logger.error("Error generating unified report:", error.message);
    res.status(500).json({ success: false, message: "Failed to load report data" });
  }
});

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

router.get("/GetOrderList", async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit || "500", 10), 1), 1000);
    const stage = req.query.stage ? String(req.query.stage).trim() : null;
    const matchStage = { latestTaskLower: { $nin: ["delivered", "cancel", "cancelled"] } };
    if (stage) matchStage.stage = stage;
    const rows = await Orders.aggregate([...latestStatusProjectionStages, { $match: matchStage }, { $sort: { createdAt: -1 } }, { $limit: limit }]);
    res.json({ success: true, result: rows });
  } catch (err) {
    logger.error("GetOrderList error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/GetDeliveredList", async (_req, res) => {
  try {
    const rows = await Orders.find({
      $or: [
        { stage: { $in: ["delivered", "paid"] } },
        { Status: { $elemMatch: { Task: { $regex: "delivered", $options: "i" } } } },
      ],
    }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, result: rows });
  } catch (err) {
    logger.error("GetDeliveredList error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delivered orders without any positive invoice line are awaiting a customer bill.
// Keep this server-side and paginated so the Home tab never downloads the entire
// delivery history just to display its pending work.
router.get("/GetPendingBills", async (req, res) => {
  try {
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
    const [data = {}] = await Orders.aggregate([
      {
        $match: {
          $or: [
            { stage: { $in: ["delivered", "paid"] } },
            { Status: { $elemMatch: { Task: { $regex: "delivered", $options: "i" } } } },
          ],
        },
      },
      ...latestStatusProjectionStages,
      { $match: { hasBillable: false } },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          rows: [
            { $skip: offset },
            { $limit: limit },
            {
              $lookup: {
                from: Customers.collection.name,
                localField: "Customer_uuid",
                foreignField: "Customer_uuid",
                as: "customer",
              },
            },
            {
              $addFields: {
                Customer_name: {
                  $ifNull: [{ $arrayElemAt: ["$customer.Customer_name", 0] }, "$Customer_name"],
                },
              },
            },
            {
              $project: {
                _id: 1, Order_uuid: 1, Order_Number: 1, Customer_uuid: 1,
                Customer_name: 1, Items: 1, extraCharges: 1, orderNote: 1,
                Status: 1, stage: 1, createdAt: 1, isTemporary: 1,
              },
            },
          ],
          metadata: [{ $count: "total" }],
        },
      },
    ]);
    const result = data.rows || [];
    const total = data.metadata?.[0]?.total || 0;
    res.json({ success: true, result, total, offset, hasMore: offset + result.length < total });
  } catch (err) {
    logger.error("GetPendingBills error:", err);
    res.status(500).json({ success: false, message: "Unable to load pending bills" });
  }
});

router.get("/GetBillList", async (_req, res) => {
  try {
    const rows = await Orders.aggregate([
      ...latestStatusProjectionStages,
      // Bills represent every order with a positive billable line amount.
      // Delivery is a separate workflow/report and must not gate billing.
      { $addFields: { wasDelivered: { $or: [{ $in: [{ $toLower: { $trim: { input: { $ifNull: ["$stage", ""] } } } }, ["delivered", "paid"]] }, { $anyElementTrue: { $map: { input: { $ifNull: ["$Status", []] }, as: "s", in: { $regexMatch: { input: { $ifNull: ["$$s.Task", ""] }, regex: "delivered", options: "i" } } } } }] } } },
      { $match: { hasBillable: true, archivedBillAt: null } },
    ]);
    res.json({ success: true, result: rows });
  } catch (err) {
    logger.error("GetBillList error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/GetBillListPaged", async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page || "1", 10), 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit || "50", 10), 1), 200);
    const skip = (page - 1) * limit;
    const search = String(req.query.search || "").trim();
    const billNumber = String(req.query.billNumber || "").trim();
    const paid = String(req.query.paid || "").trim().toLowerCase();
    const manual = req.query.paymentBasis === "manual";
    const manualStatus = { $ifNull: ["$manualBillStatus", { $cond: [{ $eq: ["$manualBillPaid", true] }, "paid", "balance"] }] };
    const paymentMatch = paid ? { $match: manual ? { $expr: { $eq: [manualStatus, paid === "unpaid" ? "balance" : paid] } } : { billStatusLower: paid } } : null;
    const date = String(req.query.date || "").trim();
    const rx = search ? new RegExp(escapeRegex(search), "i") : null;
    // Bill cards use Order_Number as the visible bill number. Keep legacy
    // combined-search support, and also support a dedicated Bill No. field.
    const billNumberNeedle = search.replace(/^#\s*/, "");
    const hasBillNumberNeedle = /^\d+$/.test(billNumberNeedle);
    const dedicatedBillNumberNeedle = billNumber.replace(/^#\s*/, "");
    const dedicatedBillNumberRegex = dedicatedBillNumberNeedle
      ? escapeRegex(dedicatedBillNumberNeedle)
      : "";

    let dateMatch = null;
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ success: false, message: "date must be YYYY-MM-DD" });
      }
      // Bills use the same visible calendar date convention as the Delivery tab.
      const start = new Date(`${date}T00:00:00+05:30`);
      const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
      dateMatch = { createdAt: { $gte: start, $lt: end } };
    }

    // Customer names live in the customer collection, so resolve matching
    // customer UUIDs first. This makes the "Search customer" box actually
    // search customer names instead of only raw UUIDs/order remarks.
    const matchingCustomers = rx
      ? await Customers.find({ Customer_name: rx }, { Customer_uuid: 1 }).lean()
      : [];
    const matchingCustomerUuids = matchingCustomers
      .map((row) => row.Customer_uuid)
      .filter(Boolean);

    const amountToDouble = (path) => ({
      $convert: {
        input: {
          $replaceAll: {
            input: {
              $replaceAll: {
                input: {
                  $replaceAll: {
                    input: { $toString: { $ifNull: [path, "0"] } },
                    find: "₹",
                    replacement: "",
                  },
                },
                find: ",",
                replacement: "",
              },
            },
            find: " ",
            replacement: "",
          },
        },
        to: "double",
        onError: 0,
        onNull: 0,
      },
    });

    const searchClauses = rx
      ? [
          { Customer_uuid: rx },
          ...(matchingCustomerUuids.length ? [{ Customer_uuid: { $in: matchingCustomerUuids } }] : []),
          { "Items.Remark": rx },
          ...(hasBillNumberNeedle
            ? [
                { Order_Number: Number(billNumberNeedle) },
                {
                  $expr: {
                    $regexMatch: {
                      input: { $toString: { $ifNull: ["$Order_Number", ""] } },
                      regex: escapeRegex(billNumberNeedle),
                      options: "i",
                    },
                  },
                },
              ]
            : []),
        ]
      : [];

    const pipeline = [
      {
        $addFields: {
          latestStatus: {
            $cond: [
              { $gt: [{ $size: { $ifNull: ["$Status", []] } }, 0] },
              { $arrayElemAt: ["$Status", { $subtract: [{ $size: "$Status" }, 1] }] },
              null,
            ],
          },
        },
      },
      {
        $addFields: {
          latestTaskLower: {
            $toLower: { $trim: { input: { $ifNull: ["$latestStatus.Task", ""] } } },
          },
          billStatusLower: {
            $toLower: { $trim: { input: { $ifNull: ["$billStatus", "unpaid"] } } },
          },
          wasDelivered: {
            $or: [
              {
                $in: [
                  { $toLower: { $trim: { input: { $ifNull: ["$stage", ""] } } } },
                  ["delivered", "paid"],
                ],
              },
              {
                $anyElementTrue: {
                  $map: {
                    input: { $ifNull: ["$Status", []] },
                    as: "s",
                    in: {
                      $regexMatch: {
                        input: { $ifNull: ["$$s.Task", ""] },
                        regex: "delivered",
                        options: "i",
                      },
                    },
                  },
                },
              },
            ],
          },
          hasBillable: {
            $anyElementTrue: {
              $map: {
                input: { $ifNull: ["$Items", []] },
                as: "it",
                in: { $gt: [amountToDouble("$$it.Amount"), 0] },
              },
            },
          },
        },
      },
      // A bill is eligible as soon as it has a positive billable amount;
      // delivery status remains available for display but no longer gates it.
      { $match: { hasBillable: true, archivedBillAt: null } },

      ...(rx ? [{ $match: { $or: searchClauses } }] : []),
      ...(dedicatedBillNumberRegex
        ? [{
            $match: {
              $expr: {
                $regexMatch: {
                  input: { $toString: { $ifNull: ["$Order_Number", ""] } },
                  regex: dedicatedBillNumberRegex,
                  options: "i",
                },
              },
            },
          }]
        : []),
      {
        $facet: {
          data: [
            ...(paymentMatch ? [paymentMatch] : []),
            ...(dateMatch ? [{ $match: dateMatch }] : []),
            {
              $addFields: {
                orderNumberSort: {
                  $convert: {
                    input: "$Order_Number",
                    to: "double",
                    onError: 0,
                    onNull: 0,
                  },
                },
              },
            },
            { $sort: { orderNumberSort: -1, _id: -1 } },
            { $skip: skip },
            { $limit: limit },
          ],
          total: [
            ...(paymentMatch ? [paymentMatch] : []),
            ...(dateMatch ? [{ $match: dateMatch }] : []),
            { $count: "count" },
          ],
          paymentSummary: [
            ...(dateMatch ? [{ $match: dateMatch }] : []),
            { $group: { _id: null, all: { $sum: 1 }, paid: { $sum: { $cond: [manual ? { $eq: [manualStatus, "paid"] } : { $eq: ["$billStatusLower", "paid"] }, 1, 0] } }, account: { $sum: { $cond: [manual ? { $eq: [manualStatus, "account"] } : false, 1, 0] } } } },
          ],
          dates: [
            ...(paymentMatch ? [paymentMatch] : []),
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: "%Y-%m-%d",
                    date: "$createdAt",
                    timezone: "Asia/Kolkata",
                  },
                },
                count: { $sum: 1 },
              },
            },
            { $sort: { _id: -1 } },
            { $limit: 366 },
          ],
        },
      },
    ];

    const result = await Orders.aggregate(pipeline);
    const bucket = result?.[0] || {};
    return res.json({
      success: true,
      result: bucket.data || [],
      total: bucket.total?.[0]?.count || 0,
      paymentSummary: { all: bucket.paymentSummary?.[0]?.all || 0, paid: bucket.paymentSummary?.[0]?.paid || 0, account: bucket.paymentSummary?.[0]?.account || 0, balance: (bucket.paymentSummary?.[0]?.all || 0) - (bucket.paymentSummary?.[0]?.paid || 0) - (bucket.paymentSummary?.[0]?.account || 0) },
      dates: (bucket.dates || []).map((row) => ({ date: row._id, count: row.count })),
      page,
      limit,
    });
  } catch (err) {
    logger.error("GetBillListPaged error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/CheckCustomer/:customerUuid", async (req, res) => {
  try {
    const orderExists = await Orders.findOne({ Customer_uuid: req.params.customerUuid }).lean();
    res.json({ exists: !!orderExists });
  } catch (error) {
    logger.error("Error checking orders:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

router.post("/CheckMultipleCustomers", async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ success: false, message: "ids array required" });
    const linked = await Orders.distinct("Customer_uuid", { Customer_uuid: { $in: ids } });
    res.json({ linkedIds: linked });
  } catch (err) {
    logger.error("CheckMultipleCustomers error:", err);
    res.status(500).json({ success: false, message: "Error checking linked orders" });
  }
});

router.get("/allvendors-raw", async (req, res) => {
  try {
    const deliveredOnly = String(req.query.deliveredOnly || "").toLowerCase() === "true";
    const pipeline = [
      { $project: { Order_Number: 1, Customer_uuid: 1, Items: 1, Steps: 1, Status: 1, latestStatus: { $cond: [{ $gt: [{ $size: { $ifNull: ["$Status", []] } }, 0] }, { $arrayElemAt: ["$Status", { $subtract: [{ $size: "$Status" }, 1] }] }, null] } } },
      { $addFields: { RemarkText: { $let: { vars: { rems: { $filter: { input: { $map: { input: { $ifNull: ["$Items", []] }, as: "it", in: { $trim: { input: { $ifNull: ["$$it.Remark", ""] } } } } }, as: "r", cond: { $ne: ["$$r", ""] } } } }, in: { $reduce: { input: "$$rems", initialValue: "", in: { $cond: [{ $eq: ["$$value", ""] }, "$$this", { $concat: ["$$value", " | ", "$$this"] }] } } } } } } },
      ...(deliveredOnly ? [{ $match: { "latestStatus.Task": "Delivered" } }] : []),
      { $sort: { Order_Number: -1 } },
    ];
    const rows = await Orders.aggregate(pipeline);
    res.json({ rows, total: rows.length });
  } catch (e) {
    logger.error("allvendors-raw error:", e);
    res.status(500).json({ success: false, message: e.message });
  }
});

router.get("/allvendors", async (req, res) => {
  try {
    const search = (req.query.search || "").trim();
    const match = {};
    if (search) { const num = +search; match.$or = [{ Order_Number: Number.isNaN(num) ? -1 : num }, { Customer_uuid: new RegExp(escapeRegex(search), "i") }, { "Items.Remark": new RegExp(escapeRegex(search), "i") }]; }
    const rows = await Orders.aggregate([
      { $match: Object.keys(match).length ? match : {} },
      { $addFields: { stepsNeedingVendor: { $filter: { input: "$Steps", as: "st", cond: { $or: [{ $eq: ["$$st.vendorId", null] }, { $eq: ["$$st.vendorId", ""] }, { $eq: ["$$st.posting.isPosted", false] }] } } } } },
      { $match: { "stepsNeedingVendor.0": { $exists: true } } },
      { $project: { Order_uuid: 1, Order_Number: 1, Customer_uuid: 1, Items: 1, StepsPending: { $map: { input: "$stepsNeedingVendor", as: "s", in: { stepId: "$$s._id", label: "$$s.label", vendorId: "$$s.vendorId", vendorName: "$$s.vendorName", costAmount: "$$s.costAmount", isPosted: "$$s.posting.isPosted" } } } } },
      { $sort: { Order_Number: -1 } },
    ]);
    res.json({ rows, total: rows.length });
  } catch (e) {
    logger.error("allvendors error:", e);
    res.status(500).json({ success: false, message: e.message });
  }
});

router.get("/reports/planning", async (_req, res) => {
  try {
    const [orders, jobs] = await Promise.all([
      Orders.find({}, { Order_uuid: 1, Order_Number: 1, Customer_uuid: 1, stage: 1, dueDate: 1, assignedTo: 1, vendorAssignments: 1, Steps: 1, Status: 1, createdAt: 1 }).sort({ createdAt: -1 }).lean(),
      ProductionJob.find({}).sort({ job_date: -1, createdAt: -1 }).lean(),
    ]);
    const jobsByOrder = new Map();
    for (const job of jobs) {
      const orderUuids = new Set((Array.isArray(job.linkedOrders) ? job.linkedOrders : []).map((link) => String(link?.orderUuid || '')));
      for (const uuid of orderUuids) {
        const summary = jobsByOrder.get(uuid) || { count: 0, cost: 0 };
        summary.count += 1;
        summary.cost += Number(job.jobValue || 0);
        jobsByOrder.set(uuid, summary);
      }
    }

    const orderRows = orders.map((order) => {
      const latestStatusTask = Array.isArray(order.Status) && order.Status.length ? order.Status[order.Status.length - 1] : null;
      const linkedJobs = jobsByOrder.get(String(order.Order_uuid));
      return { ...order, latestStatusTask, vendorJobCount: linkedJobs?.count ?? 0, vendorJobCost: linkedJobs?.cost ?? 0, unassignedDesign: String(latestStatusTask?.Task || order.stage || "").toLowerCase().includes("design") && (!latestStatusTask?.Assigned || String(latestStatusTask?.Assigned || "").toLowerCase() === "none") };
    });
    return res.json({ success: true, result: { orders: orderRows, jobs } });
  } catch (error) {
    logger.error("planning report error:", error);
    return res.status(500).json({ success: false, message: error.message || "Failed to load planning report" });
  }
});

router.get("/design-unassigned", async (_req, res) => {
  try {
    const { getUnassignedOrders } = require("../../services/orderTaskService");
    const rows = await getUnassignedOrders();
    return res.json({ success: true, result: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || "Failed to load unassigned orders" });
  }
});

router.get("/reports/vendor-missing", async (req, res) => {
  try {
    const page = parseInt(req.query.page || "1", 10);
    const limit = parseInt(req.query.limit || "20", 10);
    const skip = (page - 1) * limit;
    const deliveredOnly = req.query.deliveredOnly === "true";
    const search = (req.query.search || "").trim();
    const match = {};
    if (deliveredOnly) match.Status = { $elemMatch: { Task: "Delivered" } };
    if (search) { const num = +search; match.$or = [{ Order_Number: Number.isNaN(num) ? -1 : num }, { Customer_uuid: new RegExp(escapeRegex(search), "i") }, { "Items.Remark": new RegExp(escapeRegex(search), "i") }]; }
    const pipeline = [
      { $match: match },
      { $addFields: { stepsNeedingVendor: { $filter: { input: "$Steps", as: "st", cond: { $or: [{ $eq: ["$$st.vendorId", null] }, { $eq: ["$$st.vendorId", ""] }, { $eq: ["$$st.posting.isPosted", false] }] } } } } },
      { $match: { "stepsNeedingVendor.0": { $exists: true } } },
      { $project: { Order_uuid: 1, Order_Number: 1, Customer_uuid: 1, Items: 1, StepsPending: { $map: { input: "$stepsNeedingVendor", as: "s", in: { stepId: "$$s._id", label: "$$s.label", vendorId: "$$s.vendorId", vendorName: "$$s.vendorName", costAmount: "$$s.costAmount", isPosted: "$$s.posting.isPosted" } } } } },
      { $sort: { Order_Number: -1 } },
      { $facet: { data: [{ $skip: skip }, { $limit: limit }], total: [{ $count: "count" }] } },
    ];
    const result = await Orders.aggregate(pipeline);
    res.json({ page, limit, total: result?.[0]?.total?.[0]?.count || 0, rows: result?.[0]?.data || [] });
  } catch (e) {
    logger.error("reports/vendor-missing error:", e);
    res.status(500).json({ success: false, message: e.message });
  }
});

module.exports = router;
