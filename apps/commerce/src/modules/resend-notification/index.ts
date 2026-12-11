import { ModuleProvider, Modules } from "@medusajs/framework/utils";
import { ResendNotificationProviderService } from "./service.js";

export default ModuleProvider(Modules.NOTIFICATION, {
  services: [ResendNotificationProviderService],
});
