// Doble de prueba de SupabaseService para tests unitarios (sin red).
//
//   const fake = new FakeSupabase();
//   fake.onTable('users', { data: [...] });          // próxima consulta a `users`
//   fake.onRpc('admin_delete_user', { data: null }); // próxima llamada a la RPC
//   TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: fake }] });
//   ...
//   fake.calls  → qué tabla/RPC se pidió y con qué cadena (.select, .eq, .range…)
//
// Las respuestas se consumen en orden; si no hay ninguna preparada se responde
// { data: null, error: null } (o la respuesta "por defecto" de onTable(..., { sticky: true })).

export interface FakeResult {
  data?: unknown;
  error?: { message: string } | null;
  count?: number | null;
}

export interface FakeCall {
  kind: 'table' | 'rpc';
  name: string;
  args?: Record<string, unknown>;
  chain: { method: string; args: unknown[] }[];
}

export class FakeSupabase {
  readonly calls: FakeCall[] = [];
  private readonly queues = new Map<string, FakeResult[]>();
  private readonly sticky = new Map<string, FakeResult>();

  onTable(table: string, result: FakeResult, opts: { sticky?: boolean } = {}): this {
    return this.enqueue(`table:${table}`, result, opts.sticky);
  }

  onRpc(fn: string, result: FakeResult, opts: { sticky?: boolean } = {}): this {
    return this.enqueue(`rpc:${fn}`, result, opts.sticky);
  }

  /** Llamadas a una tabla o RPC, en orden. */
  callsTo(kind: 'table' | 'rpc', name: string): FakeCall[] {
    return this.calls.filter((c) => c.kind === kind && c.name === name);
  }

  /** Argumentos de un método de la cadena (p. ej. 'range' → [0, 9]). */
  static chainArgs(call: FakeCall, method: string): unknown[] | undefined {
    return call.chain.find((c) => c.method === method)?.args;
  }

  from(table: string) {
    const call: FakeCall = { kind: 'table', name: table, chain: [] };
    this.calls.push(call);
    return this.builder(call, () => this.next(`table:${table}`));
  }

  rpc(fn: string, args?: Record<string, unknown>) {
    const call: FakeCall = { kind: 'rpc', name: fn, args, chain: [] };
    this.calls.push(call);
    return this.builder(call, () => this.next(`rpc:${fn}`));
  }

  channel() {
    const ch: Record<string, unknown> = {};
    ch['on'] = () => ch;
    ch['subscribe'] = () => ch;
    ch['unsubscribe'] = () => Promise.resolve('ok');
    return ch;
  }

  subscribeToChannel() {
    return this.channel();
  }

  removeChannel() {
    return Promise.resolve('ok');
  }

  private enqueue(key: string, result: FakeResult, sticky?: boolean): this {
    if (sticky) {
      this.sticky.set(key, result);
    } else {
      const q = this.queues.get(key) ?? [];
      q.push(result);
      this.queues.set(key, q);
    }
    return this;
  }

  private next(key: string): Required<FakeResult> {
    const r = this.queues.get(key)?.shift() ?? this.sticky.get(key) ?? {};
    return { data: r.data ?? null, error: r.error ?? null, count: r.count ?? null };
  }

  // Cadena tipo PostgREST: cualquier método devuelve la misma cadena y
  // `await` (then) entrega el resultado preparado.
  private builder(call: FakeCall, resolve: () => Required<FakeResult>): any {
    let result: Promise<Required<FakeResult>> | null = null;
    const proxy: any = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then') {
            result ??= Promise.resolve().then(resolve);
            return result.then.bind(result);
          }
          if (typeof prop === 'symbol') return undefined;
          return (...args: unknown[]) => {
            call.chain.push({ method: prop, args });
            return proxy;
          };
        },
      },
    );
    return proxy;
  }
}
