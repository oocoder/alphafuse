/** In-memory, append-only audit with atomic publication of associated store cells. */
export interface Clock {
  now(): number;
}

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** Strict JSON: sorted UTF-16 keys and ECMAScript's finite-number serialization. */
export function canonicalJSON(value: unknown): string {
  const ancestors = new Set<object>();
  function encode(value: unknown): string {
    if (value === null) return "null";
    if (typeof value === "string" || typeof value === "boolean") {
      return JSON.stringify(value);
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return JSON.stringify(value); // Includes normalization of -0 to 0.
    }
    if (typeof value !== "object" || value === null) {
      throw new TypeError("Audit data must be finite JSON");
    }
    if (ancestors.has(value)) throw new TypeError("Cyclic JSON");
    ancestors.add(value);
    try {
      if (Object.getOwnPropertySymbols(value).length) {
        throw new TypeError("Symbol keys are not JSON");
      }
      const descriptors = Object.getOwnPropertyDescriptors(value);
      if (Object.values(descriptors).some((d) => !("value" in d))) {
        throw new TypeError("Accessors are not JSON");
      }
      if (Array.isArray(value)) {
        if (Object.keys(descriptors).length !== value.length + 1) {
          throw new TypeError("Sparse or extended arrays are not JSON");
        }
        return "[" + Array.from({ length: value.length }, (_, i) => {
          if (!Object.hasOwn(descriptors, i)) {
            throw new TypeError("Sparse array");
          }
          return encode(descriptors[String(i)].value);
        }).join(",") + "]";
      }
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        throw new TypeError("Only plain JSON objects are accepted");
      }
      return "{" + Object.keys(descriptors).sort().map((key) => {
        if (!descriptors[key].enumerable) {
          throw new TypeError("Non-enumerable JSON property");
        }
        return JSON.stringify(key) + ":" + encode(descriptors[key].value);
      }).join(",") + "}";
    } finally {
      ancestors.delete(value);
    }
  }
  return encode(value);
}

/** Detaches caller references and recursively freezes a strictly JSON value. */
export function freezeJson<T>(value: T): T {
  const copy = JSON.parse(canonicalJSON(value));
  function freeze(value: unknown): void {
    if (value !== null && typeof value === "object") {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
  }
  freeze(copy);
  return copy;
}

export async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(
    new Uint8Array(bytes),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}

export function clockTime(clock: Clock): number {
  const now = clock.now();
  if (!Number.isSafeInteger(now) || now < 0) throw new Error("Invalid clock");
  return now;
}

export const GENESIS_PREV_HASH = "0".repeat(64);

export interface AuditInput {
  readonly kind: string;
  readonly correlationId: string;
  readonly payload: JsonValue;
}

export interface AuditEvent extends AuditInput {
  readonly _id: string;
  readonly seq: number;
  readonly ts: number;
  readonly prevHash: string;
  readonly hash: string;
}

export type ChainVerification =
  | { readonly ok: true; readonly count: number }
  | {
    readonly ok: false;
    readonly index: number;
    readonly seq: number;
    readonly reason: string;
  };

/** Hash the entire event envelope, excluding the chain metadata prevHash/hash. */
export async function verifyChain(
  events: readonly AuditEvent[],
): Promise<ChainVerification> {
  let prevHash = GENESIS_PREV_HASH;
  for (let index = 0; index < events.length; index++) {
    const fail = (reason: string): ChainVerification => ({
      ok: false,
      index,
      seq: index + 1,
      reason,
    });
    try {
      const event = events[index];
      if (event.seq !== index + 1) return fail("sequence");
      if (event._id !== `audit_${event.seq}`) return fail("id");
      if (event.prevHash !== prevHash) return fail("previous hash");
      const { hash, prevHash: _previous, ...body } = event;
      if (hash !== await sha256(prevHash + canonicalJSON(body))) {
        return fail("hash");
      }
      prevHash = hash;
    } catch {
      return fail("invalid event");
    }
  }
  return { ok: true, count: events.length };
}

/** An opaque cell; only holders of this handle can stage a replacement. */
export interface AuditCell<T> {
  read(): T;
}

export interface AuditTransaction {
  append(event: AuditInput): Promise<AuditEvent>;
  read<T>(cell: AuditCell<T>): T;
  set<T>(cell: AuditCell<T>, value: T): void;
}

export class AuditLog {
  #snapshot: {
    events: readonly AuditEvent[];
    cells: ReadonlyMap<symbol, unknown>;
  } = {
    events: Object.freeze([]),
    cells: new Map(),
  };
  #cells = new WeakMap<object, symbol>();
  #busy = false;

  constructor(private readonly clock: Clock) {}

  createCell<T>(initial: T): AuditCell<T> {
    if (this.#busy) throw new Error("Audit transaction already active");
    const value = freezeJson(initial);
    const key = Symbol("audit cell");
    const cell = Object.freeze({
      read: (): T => this.#snapshot.cells.get(key) as T,
    });
    const cells = new Map(this.#snapshot.cells);
    cells.set(key, value);
    this.#cells.set(cell, key);
    this.#snapshot = { ...this.#snapshot, cells };
    return cell;
  }

  /** Fail-fast mutex: concurrent/reentrant mutation is rejected, never queued. */
  async transaction<T>(
    work: (tx: AuditTransaction) => T | Promise<T>,
  ): Promise<T> {
    if (this.#busy) throw new Error("Audit transaction already active");
    this.#busy = true;
    const events = [...this.#snapshot.events];
    const cells = new Map(this.#snapshot.cells);
    let active = true;
    let appending = false;
    let poisoned = false;
    const assertActive = () => {
      if (!active) throw new Error("Transaction is closed");
    };
    const keyFor = <V>(cell: AuditCell<V>): symbol => {
      assertActive();
      const key = this.#cells.get(cell);
      if (!key) {
        poisoned = true;
        throw new Error("Foreign audit cell");
      }
      return key;
    };
    const tx: AuditTransaction = Object.freeze({
      append: async (input: AuditInput): Promise<AuditEvent> => {
        assertActive();
        if (appending) {
          poisoned = true;
          throw new Error("Concurrent transaction append");
        }
        appending = true;
        try {
          const data = freezeJson(input);
          if (
            typeof data.kind !== "string" || !data.kind ||
            typeof data.correlationId !== "string" || !data.correlationId
          ) throw new Error("Missing audit identity");
          const seq = events.length + 1;
          const body = freezeJson({
            _id: `audit_${seq}`,
            seq,
            ts: clockTime(this.clock),
            kind: data.kind,
            correlationId: data.correlationId,
            payload: data.payload,
          });
          const previous = events.at(-1);
          if (previous && body.ts < previous.ts) {
            throw new Error("Audit clock moved backwards");
          }
          const prevHash = previous?.hash ?? GENESIS_PREV_HASH;
          const hash = await sha256(prevHash + canonicalJSON(body));
          assertActive();
          const event = freezeJson({ ...body, prevHash, hash });
          events.push(event);
          return event;
        } catch (error) {
          poisoned = true;
          throw error;
        } finally {
          appending = false;
        }
      },
      read: <V>(cell: AuditCell<V>): V => cells.get(keyFor(cell)) as V,
      set: <V>(cell: AuditCell<V>, value: V): void => {
        try {
          const key = keyFor(cell);
          cells.set(key, freezeJson(value));
        } catch (error) {
          poisoned = true;
          throw error;
        }
      },
    });
    try {
      const result = await work(tx);
      if (poisoned || appending) {
        throw new Error("Incomplete or failed audit transaction");
      }
      // The sole publication point. No user code or fallible I/O follows it.
      this.#snapshot = { events: Object.freeze(events), cells };
      return result;
    } finally {
      active = false;
      this.#busy = false;
    }
  }

  append(event: AuditInput): Promise<AuditEvent> {
    return this.transaction((tx) => tx.append(event));
  }

  all(): readonly AuditEvent[] {
    return this.#snapshot.events;
  }

  byCid(cid: string): readonly AuditEvent[] {
    return Object.freeze(
      this.all().filter((event) => event.correlationId === cid),
    );
  }

  tail(n: number): readonly AuditEvent[] {
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new Error("Invalid tail count");
    }
    return Object.freeze(n === 0 ? [] : this.all().slice(-n));
  }

  verifyChain(): Promise<ChainVerification> {
    return verifyChain(this.all());
  }
}
