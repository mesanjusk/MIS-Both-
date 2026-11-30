const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const { authLimiter } = require('../middleware/rateLimit');
const { validate } = require('../middleware/validate');
const { z } = require('zod');
const Users = require("../repositories/users");
const { v4: uuid } = require("uuid");
const jwt = require('jsonwebtoken');
const { hashPassword, isHashedPassword, verifyPassword } = require("../utils/password");
const Transaction = require("../repositories/transaction");
const Order = require("../repositories/order");
const Accounts = require("../repositories/accounts");
const Customer = require("../repositories/customer");
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { requireAdminOrOwner } = require('../middleware/authorize');
const { maskMobileNumbers } = require('../utils/mobileVisibility');
const { tierFor } = require('../utils/roleHierarchy');

async function validateUserAccountLink(accountId, excludeUserId = null) {
  const cleanAccountId = String(accountId || '').trim();
  if (!cleanAccountId) return '';

  const [account, customer] = await Promise.all([
    Accounts.findOne({ Account_uuid: cleanAccountId })
      .select('Account_uuid Account_name')
      .lean(),
    Customer.findOne({ Customer_uuid: cleanAccountId })
      .select('Customer_uuid Customer_name Customer_group')
      .lean(),
  ]);
  if (!account && !customer) {
    const err = new Error('Selected ledger account was not found.');
    err.statusCode = 400;
    throw err;
  }

  const linkedFilter = { AccountID: cleanAccountId };
  if (excludeUserId && mongoose.isValidObjectId(excludeUserId)) {
    linkedFilter._id = { $ne: excludeUserId };
  }

  const alreadyLinked = await Users.findOne(linkedFilter).select('User_name').lean();
  if (alreadyLinked) {
    const err = new Error(`This ledger account is already linked to ${alreadyLinked.User_name || 'another user'}.`);
    err.statusCode = 409;
    throw err;
  }

  return cleanAccountId;
}


// LOGIN
router.post("/login", authLimiter, validate({ body: z.object({ User_name: z.string().min(1), Password: z.string().min(1) }) }), async (req, res) => {
  const { User_name, Password } = req.body;

  try {
    // Guard: ACCESS_TOKEN_SECRET must be set
    if (!process.env.ACCESS_TOKEN_SECRET) {
      logger.error("ACCESS_TOKEN_SECRET is not set in environment variables.");
      return res.status(500).json({ status: "fail", message: "Server misconfiguration. Contact admin." });
    }

    const user = await Users.findOne({ User_name });
    if (!user) return res.json({ status: "notexist" });

    const isValidPassword = verifyPassword(Password, user.Password);

    if (isValidPassword) {

      // CREATE JWT TOKEN
      const token = jwt.sign(
        {
          id: user._id,
          userName: user.User_name,
          userGroup: user.User_group,
          // The session generation this token belongs to. requireAuth refuses
          // the token once the stored value moves past it, which is how a
          // password change, a role change or a revoke ends a live session
          // without waiting out the configured token expiry.
          sv: Number(user.Session_version || 0),
        },
        process.env.ACCESS_TOKEN_SECRET,
        { expiresIn: process.env.JWT_EXPIRY || "365d" }
      );

      // Migrate plain-text passwords to scrypt on first login
      if (!isHashedPassword(user.Password)) {
        try {
          user.Password = hashPassword(Password);
          await user.save();
        } catch (hashError) {
          logger.error("Password migration failed:", hashError);
        }
      }

      req.user = { id: String(user._id), userName: user.User_name, userGroup: user.User_group };
      req.auditLogin = "success";
      res.json({
        status: "exist",
        token: token,
        userGroup: user.User_group,
        userMobile: user.Mobile_number,
        permissions: user.permissions || {},
      });

    } else {
      res.json({ status: "invalid", message: "Invalid credentials." });
    }
  } catch (e) {
    logger.error("Error during login:", e);
    res.status(500).json({ status: "fail" });
  }
});


// ADD USER — Admin/Owner only.
// User creation is account creation: the User_group in the payload is
// unrestricted, so anyone who reaches this endpoint can mint an Admin. It
// previously required only a valid token, which meant any logged-in staff
// member could do exactly that. Public registration never existed on this
// API and is not being added — staff accounts are created from Admin → Add User.
router.post("/addUser", requireAuth, requireAdminOrOwner, authLimiter, validate({ body: z.object({
  User_name:  z.string().min(1, 'User_name is required'),
  Password:   z.string().min(8, 'Password must be at least 8 characters'),
  Mobile_number: z.string().min(1, 'Mobile_number is required'),
  User_group: z.string().min(1, 'User_group is required'),
  Amount: z.any().optional(),
  AccountID: z.string().optional(),
  Allowed_Task_Groups: z.any().optional(),
  Capabilities: z.any().optional(),
}) }), async (req, res) => {
  const {
    User_name,
    Password,
    Mobile_number,
    Amount,
    AccountID,
    User_group,
    Allowed_Task_Groups,
    Capabilities,
  } = req.body;

  try {
    const cleanAccountId = await validateUserAccountLink(AccountID);
    const check = await Users.findOne({ Mobile_number });
    if (check) {
      return res.status(409).json({ success: false, message: "User with this mobile number already exists" });
    } else {
      const newUser = new Users({
        User_name,
        Password: hashPassword(Password),
        Mobile_number,
        User_group,
        Amount,
        AccountID: cleanAccountId,
        Allowed_Task_Groups,
        Capabilities: Array.isArray(Capabilities) ? Capabilities : [],
        User_uuid: uuid()
      });
      await newUser.save();
      return res.status(201).json({ success: true, result: { User_name: newUser.User_name, User_group: newUser.User_group } });
    }
  } catch (e) {
    logger.error("Error saving user:", e);
    res.status(e.statusCode || 500).json({ success: false, message: e.message || "Server error" });
  }
});

// GET USER LIST — protected, strips Password from response
router.get("/GetUserList", requireAuth, async (req, res) => {
  try {
    const [data, usedAssignees, usedCreators] = await Promise.all([
      Users.find({}).select('-Password').lean(),
      Order.distinct('Status.Assigned'),
      Transaction.distinct('Created_by'),
    ]);

    const allUsed = new Set([...usedAssignees, ...usedCreators]);

    const userWithUsage = data.map((user) => ({
      ...user,
      isUsed: allUsed.has(user.User_name),
      Allowed_Task_Groups: user.Allowed_Task_Groups || [],
    }));

    await maskMobileNumbers(userWithUsage, { role: req.user?.userGroup, entity: 'user' });

    res.json({ success: true, result: userWithUsage });
  } catch (err) {
    logger.error("Error fetching users:", err);
    res.status(500).json({ success: false, message: 'Failed to fetch users' });
  }
});

// UPDATE USER BY ID (Method 1) — protected
// UPDATE USER — Admin/Owner only: this can change User_group and set a
// password, so it is a privilege-escalation path, not a profile edit.
router.put("/updateUser/:id", requireAuth, requireAdminOrOwner, async (req, res) => {
  const { id } = req.params;
  const { User_name, Password, Mobile_number, User_group, Allowed_Task_Groups, Capabilities, AccountID } = req.body;

  try {
    const hasAccountIdUpdate = Object.prototype.hasOwnProperty.call(req.body, 'AccountID');
    const updatePayload = {
      User_name,
      Mobile_number,
      User_group,
      Allowed_Task_Groups,
    };
    if (hasAccountIdUpdate) {
      updatePayload.AccountID = await validateUserAccountLink(AccountID, id);
    }
    if (Array.isArray(Capabilities)) updatePayload.Capabilities = Capabilities;

    if (Password) {
      updatePayload.Password = isHashedPassword(Password) ? Password : hashPassword(Password);
    }

    // A new password or a different role must not leave the old tokens usable.
    const existing = await Users.findById(id).select('User_group').lean();
    const roleChanged = existing && User_group && existing.User_group !== User_group;
    const revokeSessions = Boolean(Password) || roleChanged;

    const user = await Users.findByIdAndUpdate(
      id,
      revokeSessions ? { ...updatePayload, $inc: { Session_version: 1 } } : updatePayload,
      { new: true }
    ).select('-Password');

    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    res.json({ success: true, result: user });
  } catch (error) {
    logger.error(error);
    res.status(error.statusCode || 500).json({ success: false, message: error.message || "Server error" });
  }
});

// AUTH TOKEN CHECK (local middleware kept for backward compat with GetLoggedInUser)
const authenticateToken = (req, res, next) => {
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return res.sendStatus(401);

  jwt.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
};

// UPDATE USER PERMISSIONS — admin only
router.put('/updateUserPermissions/:id', requireAuth, requireAdminOrOwner, async (req, res) => {
  const { id } = req.params;
  const { permissions } = req.body;
  if (!permissions || typeof permissions !== 'object') {
    return res.status(400).json({ success: false, message: 'permissions object required' });
  }
  try {
    const existing = await Users.findById(id).select('User_name permissions').lean();
    if (!existing) return res.status(404).json({ success: false, message: 'User not found' });

    logger.info({
      action: 'updateUserPermissions',
      changedBy: req.user?.userName,
      targetUser: existing.User_name,
      previous: existing.permissions,
      updated: permissions,
    }, 'User permissions changed');

    const user = await Users.findByIdAndUpdate(
      id,
      { $set: { permissions } },
      { new: true }
    ).select('-Password');

    res.json({ success: true, result: user });
  } catch (error) {
    logger.error('Error updating permissions:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Live, server-verified right. A change by admin does not require another login.
router.get('/my-whatsapp-send-permission', requireAuth, (req, res) => {
  const canSendWhatsapp = tierFor(req.user.userGroup) >= 4 || req._permissions?.canSendWhatsapp === true;
  res.json({ success: true, canSendWhatsapp });
});

// GET LOGGED IN USER GROUP
router.get('/GetLoggedInUser', authenticateToken, async (req, res) => {
  try {
    const user = await Users.findById(req.user.id).select('User_group');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    res.json({ success: true, result: { group: user.User_group } });
  } catch (error) {
    logger.error('Error fetching user group:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET SINGLE USER BY ID — protected, strips Password
router.get('/:id', requireAuth, async (req, res) => {
  const { id } = req.params;

  try {
    const user = await Users.findById(id).select('-Password');
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    res.status(200).json({
      success: true,
      result: user,
    });
  } catch (error) {
    logger.error('Error fetching user:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching user',
      error: error.message,
    });
  }
});

// UPDATE USER BY ID (Method 2) — protected
// Same privilege surface as /updateUser/:id above (it writes User_group), so
// it carries the same guard.
router.put('/update/:id', requireAuth, requireAdminOrOwner, async (req, res) => {
  const { id } = req.params;
  const { User_name, Mobile_number, User_group, Allowed_Task_Groups, Capabilities, AccountID } = req.body;

  try {
    const hasAccountIdUpdate = Object.prototype.hasOwnProperty.call(req.body, 'AccountID');
    const updatePayload = { User_name, Mobile_number, User_group, Allowed_Task_Groups };
    if (hasAccountIdUpdate) {
      updatePayload.AccountID = await validateUserAccountLink(AccountID, id);
    }
    if (Array.isArray(Capabilities)) updatePayload.Capabilities = Capabilities;

    // As in /updateUser/:id — a demotion has to take effect immediately.
    const existing = await Users.findById(id).select('User_group').lean();
    const roleChanged = existing && User_group && existing.User_group !== User_group;

    const updatedUser = await Users.findOneAndUpdate(
      { _id: id },
      roleChanged ? { ...updatePayload, $inc: { Session_version: 1 } } : updatePayload,
      { new: true }
    ).select('-Password');

    if (!updatedUser) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    res.status(200).json({
      success: true,
      message: 'User updated successfully',
      result: updatedUser,
    });
  } catch (error) {
    logger.error('Error updating user:', error);
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Error updating user',
      error: error.message,
    });
  }
});

// PATCH USER LEDGER ACCOUNT LINK — Admin/Owner only.
// Used by Attendance so an unmapped staff member can be linked without editing
// unrelated profile fields.
router.patch('/link-account/:userUuid', requireAuth, requireAdminOrOwner, validate({
  body: z.object({ AccountID: z.string() }),
}), async (req, res) => {
  const { userUuid } = req.params;

  try {
    const filters = [{ User_uuid: userUuid }];
    if (mongoose.isValidObjectId(userUuid)) filters.push({ _id: userUuid });

    const existing = await Users.findOne({ $or: filters }).select('_id User_name AccountID').lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const cleanAccountId = await validateUserAccountLink(req.body.AccountID, existing._id);
    const updatedUser = await Users.findByIdAndUpdate(
      existing._id,
      { $set: { AccountID: cleanAccountId } },
      { new: true }
    ).select('-Password');

    return res.json({
      success: true,
      message: cleanAccountId ? 'Ledger account linked successfully.' : 'Ledger account mapping cleared.',
      result: updatedUser,
    });
  } catch (error) {
    logger.error('Error linking user ledger account:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Could not link ledger account',
    });
  }
});

// GET USER BY NAME — protected, strips Password
router.get('/getUserByName/:username', requireAuth, async (req, res) => {
  const { username } = req.params;

  try {
    const user = await Users.findOne({ User_name: username }).select('-Password');
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    res.status(200).json({
      success: true,
      result: user,
    });
  } catch (error) {
    logger.error('Error fetching user:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching user',
      error: error.message,
    });
  }
});

// DELETE USER — protected
router.delete('/DeleteUser/:userUuid', requireAuth, requireAdminOrOwner, async (req, res) => {
  const { userUuid } = req.params;
  try {
    const filters = [{ User_uuid: userUuid }];
    if (mongoose.isValidObjectId(userUuid)) filters.push({ _id: userUuid });

    const result = await Users.findOneAndDelete({ $or: filters });
    if (!result) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    res.json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    logger.error('Error deleting user:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

module.exports = router;
