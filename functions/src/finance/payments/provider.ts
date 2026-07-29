/**
 * Payment-provider abstraction. ParentLedger never holds user funds.
 * Stripe is the initial provider; swap implementations without changing callables.
 */

export type ConnectedAccountStatus =
  | "not_started"
  | "onboarding"
  | "restricted"
  | "active"
  | "disabled";

export type CreateOnboardingResult = {
  providerAccountId: string;
  onboardingUrl: string;
  status: ConnectedAccountStatus;
};

export type CreateCheckoutResult = {
  providerPaymentId: string;
  checkoutUrl: string;
  clientSecret?: string;
  amountMinor: number;
  currency: string;
};

export type ProviderRefundResult = {
  providerRefundId: string;
  amountMinor: number;
  status: string;
};

export interface PaymentProvider {
  readonly name: string;

  createConnectedAccountOnboarding(params: {
    userId: string;
    email?: string;
    refreshUrl: string;
    returnUrl: string;
  }): Promise<CreateOnboardingResult>;

  refreshAccountStatus(providerAccountId: string): Promise<ConnectedAccountStatus>;

  /**
   * Creates a hosted checkout for destination charge to [destinationAccountId].
   * Amount must already be server-validated. Platform application fee must be 0
   * until legal review enables fees.
   */
  createReimbursementCheckout(params: {
    amountMinor: number;
    currency: string;
    destinationAccountId: string;
    successUrl: string;
    cancelUrl: string;
    idempotencyKey: string;
    metadata: Record<string, string>;
  }): Promise<CreateCheckoutResult>;

  createRefund(params: {
    providerPaymentId: string;
    amountMinor: number;
    idempotencyKey: string;
  }): Promise<ProviderRefundResult>;
}
