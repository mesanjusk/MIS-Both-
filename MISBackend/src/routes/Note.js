const { requireAuth } = require('../middleware/auth');
const express = require("express");
const router = express.Router();
const Note = require("../repositories/note");

router.use(requireAuth);

router.get("/:Order_uuid", async (req, res) => {
  const { Order_uuid } = req.params;
  try {
    const notes = await Note.find({ Order_uuid }).lean();
    res.status(200).json({
      success: true,
      result: notes,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching notes",
      error: error.message,
    });
  }
});



  module.exports = router;