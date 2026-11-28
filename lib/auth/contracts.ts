// Boundaries for replacing identity and notification providers without changing
// application authorization. Delivery is introduced when LLM jobs are added.
export interface IdentityProvider {
  currentIdentity(): Promise<{ id: string; email: string } | null>;
  signOut(): Promise<void>;
}

export interface EmailDelivery {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
}
