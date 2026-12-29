const mongoose = require("mongoose");
const { v4: uuidv4 } = require("uuid");
const { ORDER_STAGES } = require("../constants/orderStages");

const statusSchema = new mongoose.Schema(
  {
    Task: { type: String, required: true },
    Assigned: { type: String, required: true },
    // 'user' (in-house employee) or 'vendor' (freelancer/vendor/contractor,
    // all stored in VendorMaster) — lets the pending-tasks overview tag each
    // assignee without re-deriving it by name lookup. Defaults to 'user' so
    // every pre-existing Status entry (written before this field existed)
    // still reads as an employee assignment.
    AssignedType: { type: String, enum: ['user', 'vendor'], default: 'user' },
    AssignedBy: { type: String, default: '' },
    Delivery_Date: { type: Date, required: true },
    Status_number: { type: Number, required: true },
    CreatedAt: { type: Date, required: true },
  },
  { _id: false }
);

const stepSchema = new mongoose.Schema(
  {
    label: { type: String, required: true },
    checked: { type: Boolean, default: false },
    vendorId: { type: String, default: null },
    vendorName: { type: String, default: null },
    costAmount: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ["pending", "done", "posted", "paid"],
      default: "pending",
    },
    posting: {
      isPosted: { type: Boolean, default: false },
      txnId: { type: mongoose.Schema.Types.Mixed, default: null },
      postedAt: { type: Date, default: null },
    },
  },
  { _id: true }
);

stepSchema.pre("validate", function (next) {
  if (["done", "posted", "paid"].includes(this.status) && !this.vendorId) {
    return next(new Error(`Vendor is required when step status is ${this.status}`));
  }
  next();
});

const workflowStepSchema = new mongoose.Schema(
  {
    stepId: { type: String, required: true },
    templateRef: { type: String, default: null },
    order: { type: Number, required: true },
    label: { type: String, required: true },
    stage: { type: String, default: null },
    autoAssignGroup: { type: String, default: null },
    requiresVendor: { type: Boolean, default: false },
    vendorWorkType: { type: String, default: null },
    preferredVendorUuid: { type: String, default: null },
    assignedTo: { type: String, default: null },
    vendorId: { type: String, default: null },
    vendorName: { type: String, default: null },
    status: { type: String, enum: ['pending', 'active', 'done', 'skipped'], default: 'pending' },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { _id: false }
);

const itemSchema = new mongoose.Schema(
  {
    lineId: { type: String, default: uuidv4 },
    Item: { type: String, required: true },
    Item_uuid: { type: String, default: "" },
    Item_group: { type: String, default: "" },
    itemType: {
      type: String,
      enum: ["finished_item", "raw_material", "service", "consumable"],
      default: "finished_item",
    },
    Quantity: { type: Number, required: true },
    Rate: { type: Number, required: true },
    Amount: { type: Number, required: true },
    Priority: { type: String, default: "Normal" },
    Remark: { type: String, default: "" },
    // Options picked from the item's "Options & prices" table and the rate the
    // price list gave (see services/linePriceCheck.js). Absent on older lines.
    priceChoice: { type: mongoose.Schema.Types.Mixed, default: undefined },
  },
  { _id: true }
);

const approvalRoundSchema = new mongoose.Schema(
  {
    roundNumber: { type: Number, required: true, min: 1 },
    sentAt: { type: Date, default: Date.now },
    decision: {
      type: String,
      enum: ["pending", "approved", "needs_update"],
      default: "pending",
    },
    feedback: { type: String, default: "" },
    decidedAt: { type: Date, default: null },
    decidedBy: { type: String, default: "" },
  },
  { _id: false }
);

const vendorAssignmentSchema = new mongoose.Schema(
  {
    assignmentId: { type: String, default: uuidv4 },
    // Kept old field name for backward compatibility with existing orders/UI.
    // It now stores VendorMaster.Vendor_uuid, not Customer_uuid.
    vendorCustomerUuid: { type: String, required: true, index: true },
    vendorUuid: { type: String, default: "", index: true },
    vendorName: { type: String, required: true },
    workType: { type: String, default: "General" },
    sequence: { type: Number, default: 1, min: 1 },
    inputItem: { type: String, default: "" },
    outputItem: { type: String, default: "" },
    jobMode: {
      type: String,
      enum: ["jobwork_only", "vendor_with_material", "own_material_sent", "mixed"],
      default: "jobwork_only",
    },
    note: { type: String, default: "" },
    qty: { type: Number, default: 0, min: 0 },
    amount: { type: Number, default: 0, min: 0 },
    advanceAmount: { type: Number, default: 0, min: 0 },
    dueDate: { type: Date, default: null },
    paymentStatus: {
      type: String,
      enum: ["pending", "partial", "paid"],
      default: "pending",
    },
    status: {
      type: String,
      enum: ["pending", "in_progress", "completed"],
      default: "pending",
    },
  },
  { _id: true }
);

const orderWorkRowSchema = new mongoose.Schema(
  {
    workRowId: { type: String, default: uuidv4 },
    sourceLineId: { type: String, default: "" },
    sourceItemUuid: { type: String, default: "" },
    sourceItemName: { type: String, default: "" },
    type: {
      type: String,
      enum: ["raw_material", "service", "consumable"],
      required: true,
    },
    itemUuid: { type: String, default: "" },
    itemName: { type: String, required: true },
    itemGroup: { type: String, default: "" },
    unit: { type: String, default: "Nos" },
    requiredQty: { type: Number, default: 0, min: 0 },
    reservedQty: { type: Number, default: 0, min: 0 },
    consumedQty: { type: Number, default: 0, min: 0 },
    executionMode: {
      type: String,
      enum: ["stock", "purchase", "in_house", "vendor", "hybrid"],
      default: "stock",
    },
    assignedVendorCustomerUuid: { type: String, default: null },
    assignedVendorName: { type: String, default: null },
    assignedUserUuid: { type: String, default: null },
    assignedUserName: { type: String, default: null },
    assignLater: { type: Boolean, default: true },
    status: {
      type: String,
      enum: ["pending", "assigned", "in_progress", "done", "cancelled"],
      default: "pending",
    },
    estimatedCost: { type: Number, default: 0, min: 0 },
    actualCost: { type: Number, default: 0, min: 0 },
    note: { type: String, default: "" },
    dueDate: { type: Date, default: null },
  },
  { _id: true }
);

const OrdersSchema = new mongoose.Schema(
  {
    Order_uuid: { type: String, required: true, unique: true },
    Order_Number: { type: Number, required: true, unique: true },
    Customer_uuid: { type: String, required: true },
    Priority: { type: String, default: undefined, select: false },
    Remark: { type: String, default: undefined, select: false },
    orderMode: { type: String, enum: ["note", "items"], default: "note", index: true },
    orderNote: { type: String, default: "" },
    vendorAssignments: { type: [vendorAssignmentSchema], default: [] },
    Items: { type: [itemSchema], default: [] },
    workRows: { type: [orderWorkRowSchema], default: [] },
    Status: { type: [statusSchema], default: [] },
    Steps: { type: [stepSchema], default: [] },
    workflowSteps: { type: [workflowStepSchema], default: [] },
    Rate: { type: Number, default: 0 },
    Quantity: { type: Number, default: 0 },
    Amount: { type: Number, default: 0 },
    saleSubtotal: { type: Number, default: 0 },
    stepsCostTotal: { type: Number, default: 0 },
    vendorAssignmentsTotal: { type: Number, default: 0 },
    workRowsEstimatedCost: { type: Number, default: 0 },
    manualBillStatus: { type: String, enum: ["balance", "paid", "account"], default: undefined },
    manualBillPaid: { type: Boolean, default: false },
    manualBillConfirmedAt: { type: Date, default: null },
    manualBillConfirmedBy: { type: String, default: null },
    billStatus: { type: String, enum: ["unpaid", "paid"], default: "unpaid", index: true },
    archivedBillAt: { type: Date, default: null },
    archivedBillBy: { type: String, default: null },
    billPaidAt: { type: Date, default: null },
    billPaidBy: { type: String, default: null },
    billPaidNote: { type: String, default: null },
    billPaidTxnUuid: { type: String, default: null },
    billPaidTxnId: { type: Number, default: null },
    // Invoice-level charges (freight, packing, …) shown on the invoice and
    // included in the sale posting raised for the order.
    extraCharges: {
      type: [new mongoose.Schema({ label: { type: String, default: "" }, amount: { type: Number, default: 0 } }, { _id: false })],
      default: [],
    },
    invoiceTxnUuid: { type: String, default: null },
    invoiceTxnId: { type: Number, default: null },
    deliveryNotifiedAt: { type: Date, default: null },
    stage: {
      type: String,
      enum: ORDER_STAGES,
      default: "enquiry",
      index: true,
    },
    stageHistory: {
      type: [new mongoose.Schema({ stage: { type: String, enum: ORDER_STAGES, required: true }, timestamp: { type: Date, default: Date.now } }, { _id: false })],
      default: () => [{ stage: "enquiry", timestamp: new Date() }],
    },
    approvalRounds: { type: [approvalRoundSchema], default: [] },
    priority: { type: String, enum: ["low", "medium", "high"], default: "medium", index: true },
    dueDate: { type: Date, default: null, index: true },
    // ref is a hint for populate() only, not an enforced constraint — when
    // assignedToType is 'vendor' this id points into vendor_masters instead
    // of Users, resolved explicitly by whichever service reads it.
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "Users", default: null, index: true },
    assignedToType: { type: String, enum: ["user", "vendor"], default: "user", index: true },
    driveFile: {
      status: { type: String, enum: ["pending", "created", "failed", "skipped"], default: "pending" },
      templateFileId: { type: String, default: null },
      fileId: { type: String, default: null },
      folderId: { type: String, default: null },
      name: { type: String, default: null },
      description: { type: String, default: null },
      webViewLink: { type: String, default: null },
      webContentLink: { type: String, default: null },
      error: { type: String, default: null },
      createdAt: { type: Date, default: null },
    },
    isTemporary: { type: Boolean, default: false, index: true },
    autoDesignIntake: { type: Boolean, default: false },
    autoDesignName: { type: String, default: '' },
    autoDesignPendingCustomer: { type: String, default: null },
    autoDesignRenameLease: { type: Date, default: null },
    autoDesignRenameToken: { type: String, default: null },
    // Placed on sanjusk.in: what the customer sent (services/websiteOrderService.js).
    source: { type: String, enum: ["website"], default: undefined },
    website: { type: mongoose.Schema.Types.Mixed, default: undefined },
  },
  { timestamps: true }
);

OrdersSchema.index({ Customer_uuid: 1 });
OrdersSchema.index({ Customer_uuid: 1, createdAt: -1 });
OrdersSchema.index({ Amount: 1 });
OrdersSchema.index({ "Items.Item": 1 });
OrdersSchema.index({ "workRows.itemName": 1 });
OrdersSchema.index({ "Steps.vendorId": 1 });
OrdersSchema.index({ "Steps.posting.isPosted": 1 });
// vendorAssignments.vendorCustomerUuid/vendorUuid already get an index from
// `index: true` on their field definitions above — do not redeclare here.
OrdersSchema.index({ createdAt: -1 });
OrdersSchema.index({ stage: 1, createdAt: -1 });
OrdersSchema.index({ stage: 1, priority: 1, dueDate: 1 });
// One MIS order per website order.
OrdersSchema.index({ "website.orderUuid": 1 }, { unique: true, partialFilterExpression: { "website.orderUuid": { $type: "string" } } });

function recalcTotals(doc) {
  doc.saleSubtotal = (doc.Items || []).reduce((s, it) => s + (+it.Amount || 0), 0);
  doc.stepsCostTotal = (doc.Steps || []).reduce((s, st) => s + (+st.costAmount || 0), 0);
  doc.vendorAssignmentsTotal = (doc.vendorAssignments || []).reduce((s, row) => s + (+row.amount || 0), 0);
  doc.workRowsEstimatedCost = (doc.workRows || []).reduce((s, row) => s + ((+row.estimatedCost || 0) * ((+row.requiredQty || 0) || 1)), 0);
}

OrdersSchema.pre("validate", function (next) {
  if (!this.Order_uuid) this.Order_uuid = uuidv4();
  if (!this.stage) this.stage = "enquiry";
  if (!this.orderMode) this.orderMode = Array.isArray(this.Items) && this.Items.length ? "items" : "note";
  if (!Array.isArray(this.stageHistory)) this.stageHistory = [];
  if (this.stageHistory.length === 0) {
    this.stageHistory.push({ stage: this.stage || "enquiry", timestamp: new Date() });
  }
  next();
});

OrdersSchema.pre("save", function (next) {
  recalcTotals(this);
  next();
});

OrdersSchema.post("findOneAndUpdate", async function (doc) {
  if (!doc) return;
  recalcTotals(doc);
  await doc.updateOne({
    $set: {
      saleSubtotal: doc.saleSubtotal,
      stepsCostTotal: doc.stepsCostTotal,
      vendorAssignmentsTotal: doc.vendorAssignmentsTotal,
      workRowsEstimatedCost: doc.workRowsEstimatedCost,
    },
  });
});

module.exports = mongoose.model("Orders", OrdersSchema);
