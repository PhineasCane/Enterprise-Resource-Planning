const router = require("express").Router();
const { protect } = require("../middlewares/auth.middleware");
const { restrictTo } = require("../middlewares/role.middleware");
const ctrl = require("../controllers/paymentDetail.controller");

router.get("/", protect, ctrl.list);
router.post("/", protect, restrictTo("Admin", "Manager"), ctrl.create);
router.patch("/:id", protect, restrictTo("Admin", "Manager"), ctrl.update);
router.delete("/:id", protect, restrictTo("Admin", "Manager"), ctrl.remove);

module.exports = router;


