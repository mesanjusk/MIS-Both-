"use strict";
const express = require("express");
const router = express.Router();
const logger = require("../../utils/logger");
const { requirePermission } = require("../../middleware/requirePermission");
const { validate } = require("../../middleware/validate");
const schemas = require("../../validation/writeSchemas");
const { isPriceAdmin, LinePriceError } = require("../../services/linePriceCheck");
const { createOrder } = require("../../services/orderCreateService");

/* ----------------------- CREATE NEW ORDER ----------------------- */
router.post("/addOrder", requirePermission("canCreateOrders"), validate({ body: schemas.order }), async (req, res) => {
  try {
    const { status, data } = await createOrder(req.body || {}, {
      admin: isPriceAdmin(req),
      user: req.user?.userName || req.user?.User_name || "",
    });
    return res.status(status).json(data);
  } catch (error) {
    if (error instanceof LinePriceError) return res.status(error.statusCode).json({ success: false, message: error.message });
    logger.error("Error saving order:", error);
    return res.status(500).json({ success: false, message: "Failed to add order", error: error.message });
  }
});

module.exports = router;
