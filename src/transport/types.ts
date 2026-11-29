import type { ActionResult, PublicSnapshot } from '../core/model';

/**
 * Realtime transport. Two implementations share this contract:
 *  - LocalTransport: BroadcastChannel, same browser (demo / offline / tests)
 *  - SupabaseTransport: Supabase Realtime private channels (production, any device)
 *
 * Authority model: the presenter's screen is the single writer of the public
 * snapshot. Participants only ever send *requests* (actions) which the host
 * validates, rate-limits and applies. In production, Realtime Authorization
 * (RLS on realtime.messages) enforces that only the event owner can publish
 * on the snapshot topic, so a participant cannot forge results.
 */
export interface HostLink {
  publish(snapshot: PublicSnapshot): void;
  close(): void;
}

export interface HostHandlers {
  onAction(raw: unknown): ActionResult;
}

export interface ParticipantLink {
  send(action: unknown): Promise<ActionResult>;
  close(): void;
}

export interface ParticipantHandlers {
  onSnapshot(s: PublicSnapshot): void;
}

export interface Transport {
  readonly kind: 'local' | 'supabase';
  host(code: string, h: HostHandlers): Promise<HostLink>;
  join(code: string, h: ParticipantHandlers): Promise<ParticipantLink>;
}
