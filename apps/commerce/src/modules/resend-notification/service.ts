import type {
  ProviderSendNotificationDTO,
  ProviderSendNotificationResultsDTO,
} from "@medusajs/framework/types";
import {
  AbstractNotificationProviderService,
  MedusaError,
} from "@medusajs/framework/utils";
import {
  isShowcaseEnabled,
  readArtisanEmailConfig,
  readInviteCode,
} from "./config.js";
import { sendResendEmail } from "./resend-client.js";
import { isArtisanEmailTemplate, renderArtisanEmail } from "./templates.js";

/**
 * Medusa persists every notification (`to`, `template`, `data`) in its own
 * table. The invite code is therefore read here at send time instead of being
 * passed in `data`, and the password-reset email does not use this provider.
 */
export class ResendNotificationProviderService extends AbstractNotificationProviderService {
  static identifier = "resend";

  override async send(
    notification: ProviderSendNotificationDTO,
  ): Promise<ProviderSendNotificationResultsDTO> {
    const config = readArtisanEmailConfig();
    if (!config) {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "resend_not_configured",
      );
    }
    if (!isArtisanEmailTemplate(notification.template)) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "resend_unknown_template",
      );
    }

    const { idempotency_key: idempotencyKey } =
      notification as ProviderSendNotificationDTO & {
        idempotency_key?: string | null;
      };
    return await sendResendEmail({
      apiKey: config.apiKey,
      from: config.from,
      to: notification.to,
      ...renderArtisanEmail(notification.template, notification.data ?? {}, {
        storefrontUrl: config.storefrontUrl,
        inviteCode: readInviteCode(),
        showcaseEnabled: isShowcaseEnabled(),
      }),
      idempotencyKey: idempotencyKey ?? undefined,
    });
  }
}
