import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { ActionResult, PublicSnapshot } from '../core/model';
import { randomId } from '../core/ids';
import type { HostHandlers, HostLink, ParticipantHandlers, ParticipantLink, Transport } from './types';

/**
 * Production transport on Supabase Realtime (private broadcast channels).
 *
 * Topics per event (see supabase/migrations/0001_init.sql for the RLS):
 *   pulse:<code>:snap  - only the event owner may SEND; any signed-in (incl. anonymous) user may RECEIVE
 *   pulse:<code>:act   - any signed-in user may SEND; only the owner may RECEIVE
 *   pulse:<code>:ack:<uid> - per participant acknowledgements (owner sends, that user receives)
 *
 * Participants are signed in with Supabase anonymous auth: no signup, but a
 * real JWT, so Realtime Authorization and rate limits apply per user.
 * Status: written against supabase-js v2 Realtime Authorization; it has not
 * yet been run against a live project from this repo. Run the E2E suite with
 * VITE_TRANSPORT=supabase against a staging project before production use.
 */
export class SupabaseTransport implements Transport {
  readonly kind = 'supabase' as const;
  constructor(private readonly sb: SupabaseClient) {}

  private async ensureSession(): Promise<string> {
    const { data } = await this.sb.auth.getSession();
    if (data.session) return data.session.user.id;
    const { data: anon, error } = await this.sb.auth.signInAnonymously();
    if (error || !anon.user) throw new Error('Could not start an anonymous session');
    return anon.user.id;
  }

  private channel(topic: string): RealtimeChannel {
    return this.sb.channel(topic, { config: { private: true, broadcast: { self: false, ack: true } } });
  }

  private async subscribe(ch: RealtimeChannel): Promise<void> {
    await this.sb.realtime.setAuth();
    await new Promise<void>((resolve, reject) => {
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') resolve();
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(new Error(`Realtime: ${status}`));
      });
    });
  }

  async host(code: string, h: HostHandlers): Promise<HostLink> {
    await this.ensureSession();
    const snap = this.channel(`pulse:${code}:snap`);
    const act = this.channel(`pulse:${code}:act`);
    const ackChannels = new Map<string, RealtimeChannel>();
    let last: PublicSnapshot | null = null;

    act.on('broadcast', { event: 'act' }, async ({ payload }) => {
      const p = payload as { rid?: unknown; a?: unknown; uid?: unknown };
      if (typeof p?.rid !== 'string' || typeof p?.uid !== 'string' || p.uid.length > 64) return;
      const r = h.onAction(p.a);
      let ack = ackChannels.get(p.uid);
      if (!ack) {
        ack = this.channel(`pulse:${code}:ack:${p.uid}`);
        ackChannels.set(p.uid, ack);
        await this.subscribe(ack).catch(() => undefined);
      }
      void ack.send({ type: 'broadcast', event: 'ack', payload: { rid: p.rid, r } });
    });
    act.on('broadcast', { event: 'hello' }, () => {
      if (last) void snap.send({ type: 'broadcast', event: 'snap', payload: last });
    });

    await Promise.all([this.subscribe(snap), this.subscribe(act)]);
    return {
      publish(s) {
        last = s;
        void snap.send({ type: 'broadcast', event: 'snap', payload: s });
      },
      close: () => {
        void snap.unsubscribe();
        void act.unsubscribe();
        ackChannels.forEach((c) => void c.unsubscribe());
      },
    };
  }

  async join(code: string, h: ParticipantHandlers): Promise<ParticipantLink> {
    const uid = await this.ensureSession();
    const snap = this.channel(`pulse:${code}:snap`);
    const act = this.channel(`pulse:${code}:act`);
    const ack = this.channel(`pulse:${code}:ack:${uid}`);
    const pending = new Map<string, (r: ActionResult) => void>();

    snap.on('broadcast', { event: 'snap' }, ({ payload }) => h.onSnapshot(payload as PublicSnapshot));
    ack.on('broadcast', { event: 'ack' }, ({ payload }) => {
      const p = payload as { rid?: string; r?: ActionResult };
      if (p?.rid && p.r) pending.get(p.rid)?.(p.r);
    });
    await Promise.all([this.subscribe(snap), this.subscribe(act), this.subscribe(ack)]);
    void act.send({ type: 'broadcast', event: 'hello', payload: {} });

    return {
      send(a) {
        const rid = randomId(16);
        return new Promise<ActionResult>((resolve) => {
          const timer = setTimeout(() => {
            pending.delete(rid);
            resolve({ ok: false, reason: 'no_host' });
          }, 6000);
          pending.set(rid, (r) => {
            clearTimeout(timer);
            pending.delete(rid);
            resolve(r);
          });
          void act.send({ type: 'broadcast', event: 'act', payload: { rid, uid, a } });
        });
      },
      close() {
        void snap.unsubscribe();
        void act.unsubscribe();
        void ack.unsubscribe();
      },
    };
  }
}
