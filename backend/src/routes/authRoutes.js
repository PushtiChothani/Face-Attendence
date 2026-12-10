const express = require("express");
const {
  signup,
  signin,
  getProfile,
  updateProfile,
} = require("../controllers/authController");
const { protectFaculty } = require("../middlewares/authMiddleware");

const router = express.Router();

router.post("/signup", signup);
router.post("/signin", signin);
router.get("/profile", protectFaculty, getProfile);
router.put("/profile", protectFaculty, updateProfile);

module.exports = router;
