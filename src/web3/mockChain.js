// Stand-in for the Sepolia FHEVM adapter (issue #4) until the relay sends real `fhe` telemetry:
// it watches the game messages the relay already sends and emits the telemetry events the
// adapter will send (shared/fheTelemetry.js), with chain-like delays and random handles. The
// room is marked 'mock', so the HUD says "simulated" and never links to an explorer.
//
// It switches itself off for good as soon as the relay sends one real `fhe` message.

/** Simulated chain delays (ms): the real ones are a few seconds (block + Zama KMS). */
export const MOCK_DELAYS = { block: 2400, kms: 1800 };

const randomHash = () => `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

export class MockChain {
  /**
   * @param {(msg: object) => void} emit receives `{ t: 'fhe', ... }` messages, as from the relay
   * @param {(id: number) => string | undefined} nameOf player name from a player id
   */
  constructor(emit, nameOf = () => undefined, delays = MOCK_DELAYS) {
    this.emit = emit;
    this.nameOf = nameOf;
    this.delays = delays;
    this.live = true;
    this.seq = 0;
    this.commitment = null;
    this.timers = new Set();
  }

  /** Feed every relay message. */
  observe(msg) {
    if (msg.t === 'fhe') return this.stop(); // the real adapter is here
    if (!this.live) return;
    switch (msg.t) {
      case 'lab':
        if (msg.commitment && msg.commitment !== this.commitment) {
          this.commitment = msg.commitment;
          this.emit({ t: 'fhe', kind: 'room', mode: 'mock', handle: randomHash(), tx: randomHash() });
        }
        break;
      case 'brewing':
        this.op('brew', msg.by, [['pending', 0], ['sealed', this.delays.block]]);
        break;
      case 'drank':
        this.op('drink', this.nameOf(msg.target), [['decrypting', 0], ['verified', this.delays.kms]], { proof: true });
        break;
      case 'locked':
        this.op('unlock', undefined, [['decrypting', 0], ['verified', this.delays.kms]], { result: 'no' });
        break;
      case 'victory':
      case 'midnight':
        this.op('reveal', undefined, [['pending', 0], ['decrypting', this.delays.block], ['verified', this.delays.block + this.delays.kms]], { proof: true });
        break;
    }
  }

  op(op, by, stages, { proof = false, result } = {}) {
    const id = `mock-${++this.seq}`;
    const handle = randomHash();
    for (const [stage, delay] of stages) {
      const done = stage === 'verified';
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        if (!this.live) return;
        this.emit({
          t: 'fhe',
          kind: 'op',
          id,
          op,
          stage,
          by,
          handle,
          tx: randomHash(),
          ...(done && proof ? { proof: randomHash() } : {}),
          ...(done && result ? { result } : {}),
        });
      }, delay);
      this.timers.add(timer);
    }
  }

  stop() {
    this.live = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
