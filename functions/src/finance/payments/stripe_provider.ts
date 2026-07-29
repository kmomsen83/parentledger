import Stripe from "stripe";

import {
  ConnectedAccountStatus,
  CreateCheckoutResult,
  CreateOnboardingResult,
  PaymentProvider,
  ProviderRefundResult,
} from "./provider";
import { financeLog } from "../guards";

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) {
    throw new Error("STRIPE_SECRET_KEY is not configured");
  }
  return new Stripe(key, {
    apiVersion: "2025-08-27.basil",
  });
}

function mapAccountStatus(account: Stripe.Account): ConnectedAccountStatus {
  if (account.requirements?.disabled_reason) return "disabled";
  if (account.charges_enabled && account.payouts_enabled) return "active";
  if ((account.requirements?.currently_due?.length ?? 0) > 0) return "restricted";
  return "onboarding";
}

/**
 * Stripe Connect marketplace-style destination charges.
 * Platform application fee is always 0 until legal review.
 * Uses controller-based connected accounts (Express dashboard).
 */
export class StripePaymentProvider implements PaymentProvider {
  readonly name = "stripe";

  async createConnectedAccountOnboarding(params: {
    userId: string;
    email?: string;
    refreshUrl: string;
    returnUrl: string;
  }): Promise<CreateOnboardingResult> {
    const stripe = stripeClient();
    const account = await stripe.accounts.create({
      controller: {
        stripe_dashboard: { type: "express" },
        fees: { payer: "account" },
        losses: { payments: "stripe" },
      },
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
      email: params.email,
      metadata: { parentledgerUserId: params.userId },
    });

    const link = await stripe.accountLinks.create({
      account: account.id,
      refresh_url: params.refreshUrl,
      return_url: params.returnUrl,
      type: "account_onboarding",
    });

    financeLog("stripe_provider", "info", "connected_account_onboarding_created", {
      userId: params.userId,
      providerAccountId: account.id,
    });

    return {
      providerAccountId: account.id,
      onboardingUrl: link.url,
      status: mapAccountStatus(account),
    };
  }

  async refreshAccountStatus(
    providerAccountId: string
  ): Promise<ConnectedAccountStatus> {
    const stripe = stripeClient();
    const account = await stripe.accounts.retrieve(providerAccountId);
    return mapAccountStatus(account);
  }

  async createReimbursementCheckout(params: {
    amountMinor: number;
    currency: string;
    destinationAccountId: string;
    successUrl: string;
    cancelUrl: string;
    idempotencyKey: string;
    metadata: Record<string, string>;
  }): Promise<CreateCheckoutResult> {
    if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
      throw new Error("amountMinor must be a positive integer");
    }
    const stripe = stripeClient();
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: params.currency.toLowerCase(),
              unit_amount: params.amountMinor,
              product_data: {
                name: "ParentLedger co-parent reimbursement",
                description:
                  "Payment processed by Stripe. ParentLedger does not hold funds.",
              },
            },
          },
        ],
        payment_intent_data: {
          // Platform fee disabled until legal review.
          application_fee_amount: 0,
          transfer_data: {
            destination: params.destinationAccountId,
          },
          metadata: params.metadata,
        },
        metadata: params.metadata,
      },
      { idempotencyKey: params.idempotencyKey }
    );

    if (!session.url) {
      throw new Error("Stripe Checkout session missing url");
    }

    financeLog("stripe_provider", "info", "checkout_created", {
      amountMinor: params.amountMinor,
      currency: params.currency,
      sessionId: session.id,
    });

    return {
      providerPaymentId: session.id,
      checkoutUrl: session.url,
      clientSecret: session.client_secret ?? undefined,
      amountMinor: params.amountMinor,
      currency: params.currency,
    };
  }

  async createRefund(params: {
    providerPaymentId: string;
    amountMinor: number;
    idempotencyKey: string;
  }): Promise<ProviderRefundResult> {
    const stripe = stripeClient();
    // Checkout session id → payment intent
    let paymentIntentId = params.providerPaymentId;
    if (params.providerPaymentId.startsWith("cs_")) {
      const session = await stripe.checkout.sessions.retrieve(
        params.providerPaymentId
      );
      paymentIntentId = String(session.payment_intent ?? "");
    }
    if (!paymentIntentId) {
      throw new Error("Unable to resolve payment intent for refund");
    }
    const refund = await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        amount: params.amountMinor,
      },
      { idempotencyKey: params.idempotencyKey }
    );
    return {
      providerRefundId: refund.id,
      amountMinor: refund.amount ?? params.amountMinor,
      status: refund.status ?? "unknown",
    };
  }
}

export function getPaymentProvider(): PaymentProvider {
  return new StripePaymentProvider();
}
