import type { ActionResult, PublicSnapshot } from '../core/model';
import { randomId } from '../core/ids';
import type { HostHandlers, HostLink, ParticipantHandlers, ParticipantLink, Transport } from './types';

/**
 * Same-browser realtime via BroadcastChannel. Every tab of the app on this
 * origin can talk to every other: perfect for a demo laptop with the
 * presenter screen on a projector and the participant view in another tab,
 * and for deterministic E2E tests. It does NOT cross devices; use the
 * Supabase transport for that.
 */

type Msg =
  | { t: 'snap'; s: PublicSnapshot }
  | { t: 'hello' }
  | { t: 'act'; rid: string; a: unknown }
  | { t: 'ack'; rid: string; r: ActionResult };

function isMsg(x: unknown): x is Msg {
  if (!x || typeof x !== 'object') return false;
  const t = (x as { t?: unknown }).t;
  return t === 'snap' || t === 'hello' || t === 'act' || t === 'ack';
}

const channelName = (code: string) => `rydetech-pulse:${code}`;
const ACK_TIMEOUT_MS = 4000;

export class LocalTransport implements Transport {
  readonly kind = 'local' as const;

  async host(code: string, h: HostHandlers): Promise<HostLink> {
    const ch = new BroadcastChannel(channelName(code));
    let last: PublicSnapshot | null = null;
    ch.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (!isMsg(m)) return; // ignore anything not shaped like our protocol
      if (m.t === 'hello' && last) ch.postMessage({ t: 'snap', s: last } satisfies Msg);
      if (m.t === 'act' && typeof m.rid === 'string' && m.rid.length < 64) {
        let r: ActionResult;
        try {
          r = h.onAction(m.a);
        } catch {
          r = { ok: false, reason: 'error' };
        }
        ch.postMessage({ t: 'ack', rid: m.rid, r } satisfies Msg);
      }
    };
    return {
      publish(s) {
        last = s;
        ch.postMessage({ t: 'snap', s } satisfies Msg);
      },
      close: () => ch.close(),
    };
  }

  async join(code: string, h: ParticipantHandlers): Promise<ParticipantLink> {
    const ch = new BroadcastChannel(channelName(code));
    const pending = new Map<string, (r: ActionResult) => void>();
    ch.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (!isMsg(m)) return;
      if (m.t === 'snap' && m.s && typeof m.s === 'object') h.onSnapshot(m.s);
      if (m.t === 'ack') pending.get(m.rid)?.(m.r);
    };
    ch.postMessage({ t: 'hello' } satisfies Msg);
    // Ask again shortly in case the presenter tab was still booting.
    const retry = setInterval(() => ch.postMessage({ t: 'hello' } satisfies Msg), 2500);
    return {
      send(a) {
        const rid = randomId(16);
        return new Promise<ActionResult>((resolve) => {
          const timer = setTimeout(() => {
            pending.delete(rid);
            resolve({ ok: false, reason: 'no_host' });
          }, ACK_TIMEOUT_MS);
          pending.set(rid, (r) => {
            clearTimeout(timer);
            pending.delete(rid);
            resolve(r);
          });
          ch.postMessage({ t: 'act', rid, a } satisfies Msg);
        });
      },
      close() {
        clearInterval(retry);
        ch.close();
      },
    };
  }
}
