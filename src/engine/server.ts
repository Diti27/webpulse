// Backend business logic (pure, framework-free). Used by the Next.js API route and by the benchmark.
// Key idea: endpoints accept an Idempotency-Key, so a retried request is applied at most once.

export interface Order {
  id: string;
  customer: string;
  address: string;
  items: string;
  amount: number;
}

// Fictional demo data.
export const ORDERS: Order[] = [
  { id: "1", customer: "Aarav S.", address: "B-204, Green Park Residency", items: "Groceries (6 items)", amount: 450 },
  { id: "2", customer: "Meera K.", address: "Tower C, Basement Lobby, Lake View", items: "Medicines", amount: 320 },
  { id: "3", customer: "Rohan D.", address: "Shop 12, Underpass Market", items: "Phone charger", amount: 799 },
  { id: "4", customer: "Fatima Z.", address: "Flat 9, Riverside Lane", items: "Dinner for 2", amount: 560 },
];

interface Payment {
  paymentId: string;
  orderId: string;
  amount: number;
}

export interface LaneStats {
  deliveries: Record<string, number>; // times each order was recorded as delivered
  charges: Record<string, number>; // times each order's customer was charged
  locationPoints: number;
  analyticsEvents: number;
}

interface LaneState extends LaneStats {
  deliveryKeys: Record<string, true>;
  paymentsByKey: Record<string, Payment>;
  batchKeys: Record<string, true>;
  notes: { key: string; text: string; at: number; saves: number }[]; // used by the separate example app
  seq: number;
  touched: number;
}

type Body = Record<string, unknown>;

export class ServerCore {
  private lanes = new Map<string, LaneState>();

  private state(body: Body): LaneState {
    const key = `${String(body.session ?? "local")}:${String(body.lane ?? "default")}`;
    let s = this.lanes.get(key);
    if (!s) {
      s = {
        deliveries: {},
        charges: {},
        locationPoints: 0,
        analyticsEvents: 0,
        deliveryKeys: {},
        notes: [],
        paymentsByKey: {},
        batchKeys: {},
        seq: 0,
        touched: Date.now(),
      };
      this.lanes.set(key, s);
      if (this.lanes.size > 400) {
        const oldest = [...this.lanes.entries()].sort((a, b) => a[1].touched - b[1].touched)[0];
        this.lanes.delete(oldest[0]);
      }
    }
    s.touched = Date.now();
    return s;
  }

  handle(op: string, body: Body): unknown {
    const s = this.state(body);
    const key = typeof body.key === "string" ? body.key : undefined;
    const orderId = String(body.orderId ?? "");

    switch (op) {
      case "orders":
        return ORDERS.map(({ id, customer, amount }) => ({ id, customer, amount }));

      case "order":
        return ORDERS.find((o) => o.id === orderId) ?? null;

      case "deliver": {
        if (key && s.deliveryKeys[key]) return { ok: true, replay: true };
        if (key) s.deliveryKeys[key] = true;
        s.deliveries[orderId] = (s.deliveries[orderId] ?? 0) + 1;
        return { ok: true, replay: false };
      }

      case "pay": {
        if (key && s.paymentsByKey[key]) return { ok: true, replay: true, ...s.paymentsByKey[key] };
        const p: Payment = { paymentId: `PAY-${++s.seq}`, orderId, amount: Number(body.amount ?? 0) };
        if (key) s.paymentsByKey[key] = p;
        s.charges[orderId] = (s.charges[orderId] ?? 0) + 1;
        return { ok: true, replay: false, ...p };
      }

      case "payStatus": {
        const p = key ? s.paymentsByKey[key] : undefined;
        return p ? { status: "success", ...p } : { status: "not_found" };
      }

      case "ping": {
        if (key && s.batchKeys[key]) return { ok: true, replay: true };
        if (key) s.batchKeys[key] = true;
        s.locationPoints += Number(body.points ?? 1);
        return { ok: true };
      }

      case "analytics": {
        if (key && s.batchKeys[key]) return { ok: true, replay: true };
        if (key) s.batchKeys[key] = true;
        s.analyticsEvents += Number(body.events ?? 1);
        return { ok: true };
      }

      case "note": {
        // Example app: save a note at most once per Idempotency-Key ("saves" counts how often it was applied).
        const existing = key ? s.notes.find((n) => n.key === key) : undefined;
        if (existing) return { ok: true, replay: true };
        s.notes.push({ key: key ?? `n-${++s.seq}`, text: String(body.text ?? "").slice(0, 500), at: Date.now(), saves: 1 });
        if (s.notes.length > 200) s.notes.shift();
        return { ok: true, replay: false };
      }

      case "notes":
        return s.notes.map(({ key: k, text, at, saves }) => ({ key: k, text, at, saves }));

      case "stats": {
        const { deliveries, charges, locationPoints, analyticsEvents } = s;
        return { deliveries: { ...deliveries }, charges: { ...charges }, locationPoints, analyticsEvents } satisfies LaneStats;
      }

      default:
        throw new Error(`Unknown operation: ${op}`);
    }
  }
}

export interface Transport {
  call<T = unknown>(op: string, body?: Body): Promise<T>;
}

/** In-process transport (benchmark / tests): calls the same server logic directly. */
export class LocalTransport implements Transport {
  constructor(
    private core: ServerCore,
    private session: string,
    private lane: string,
  ) {}

  async call<T>(op: string, body: Body = {}): Promise<T> {
    return this.core.handle(op, { ...body, session: this.session, lane: this.lane }) as T;
  }
}
