import { Router } from "express";
import { organizationController } from "../controllers/organizationController.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/requireRole.js";
import { requireTenantParam } from "../middleware/tenantAccess.js";

const router = Router();

router.get(
  "/:orgId",
  authenticate,
  requireTenantParam(),
  requireRole("owner", "manager"),
  organizationController
);

export default router;
