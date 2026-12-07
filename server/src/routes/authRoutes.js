import { Router } from "express";
import {
  loginController,
  logoutController,
  meController,
  refreshController,
  registerController,
  switchOrganizationController,
} from "../controllers/authController.js";
import { authenticate } from "../middleware/authenticate.js";
import { authRateLimit } from "../middleware/rateLimits.js";
import { requireClientOrigin } from "../middleware/requireClientOrigin.js";
import { validateBody } from "../validators/validate.js";
import {
  loginSchema,
  registerSchema,
  switchOrganizationSchema,
} from "../validators/authValidators.js";

const router = Router();

router.post("/register", authRateLimit, validateBody(registerSchema), registerController);
router.post("/login", authRateLimit, validateBody(loginSchema), loginController);
router.post("/refresh", authRateLimit, requireClientOrigin, refreshController);
router.post("/logout", requireClientOrigin, logoutController);
router.post(
  "/switch-org",
  authenticate,
  authRateLimit,
  validateBody(switchOrganizationSchema),
  switchOrganizationController
);
router.get("/me", authenticate, meController);

export default router;
