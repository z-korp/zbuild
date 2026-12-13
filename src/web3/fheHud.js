// FHE HUD: shows players that the grimoire is encrypted and what the chain is doing with it,
// without ever showing a secret (shared/fheTelemetry.js decides which fields can come through).
//
//   #fhe-pill    top centre: sealed grimoire, chain mode, pending operations. [I] opens:
//   #fhe-drawer  inspector: contract, room ciphertext handle, session wallet, every operation
//                with its ciphertext handle, transaction and KMS proof (explorer links on chain)
//   #fhe-status  diegetic pill over the cauldron while a brew is sealed, at the bottom while a
//                decryption is pending: the chain latency reads as part of the brewing
import * as THREE from 'three/webgpu';
import { normalize, reduce, emptyTelemetry, isPending, txUrl, addressUrl, short, SEPOLIA } from '../../shared/fheTelemetry.js';

/** On chain the room's seal is its createRoom transaction hash, not a SHA-256 commitment. */
const isTxHash = (seal) => /^0x[0-9a-f]{64}$/i.test(String(seal));
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const OP_LABEL = { createRoom: 'Create room', brew: 'Brew', drink: 'Drink', unlock: 'Stone opened', reveal: 'Reveal grimoire', clue: 'Private clue' };
const STAGE_LABEL = { pending: 'sending', sealed: 'sealed', decrypting: 'decrypting', verified: 'verified', failed: 'failed' };
/** A relay-kept grimoire ('local' mode) proves nothing on chain: its stages say what the relay did. */
const LOCAL_STAGE_LABEL = { ...STAGE_LABEL, sealed: 'kept by the relay', verified: 'computed by the relay, off chain' };
/** What the status pill says while an operation waits on the chain. */
const WAITING = {
  clue: 'Sealing private clue on FHEVM…',
  brew: 'Sealing encrypted brew on FHEVM…',
  drink: 'Decrypting effect via Zama KMS…',
  unlock: 'Recording the stone on chain…',
  reveal: 'Revealing the grimoire via Zama KMS…',
};
/** The step a pending operation is at (shared/fheTelemetry.js STEPS), for the progress line. */
const STEP_LABEL = {
  sending: 'preparing the transaction',
  mining: 'waiting for its Sepolia block',
  kms: 'Zama KMS decrypting',
  proving: 'KMS proof checked, finalizing on chain',
};
const MODE_LABEL = { fhevm: `FHEVM · ${SEPOLIA.name}`, local: 'Sealed in relay', mock: 'Simulated chain' };

const _v = new THREE.Vector3();

export class FheHud {
  /**
   * @param {{ pill: HTMLElement, drawer: HTMLElement, status: HTMLElement }} el
   * @param {THREE.Vector3} cauldron anchor of the brew status pill
   */
  constructor(el, cauldron) {
    this.el = el;
    this.cauldron = cauldron;
    this.state = emptyTelemetry();
    this.session = null;
    /** SHA-256 seal of the relay's grimoire (checked against the reveal at the end). */
    this.seal = null;
    this.walletPrompts = 0;
    this.open = false;
    this.render();
  }

  /** A `{ t: 'fhe' }` relay message (or one from the mock). */
  receive(msg) {
    const ev = normalize(msg);
    if (!ev) return;
    this.state = reduce(this.state, ev, performance.now());
    this.render();
  }

  setSeal(seal) {
    if (seal === this.seal) return;
    this.seal = seal;
    this.render();
  }

  /** @param {{ address: string, owner?: string }} session */
  setSession(session) {
    this.session = session;
    this.render();
  }

  /** A wallet prompt after the lobby: counted in the inspector (should never happen). */
  walletPrompt() {
    this.walletPrompts++;
    this.render();
  }

  toggle(open = !this.open) {
    this.open = open;
    this.el.drawer.classList.toggle('open', open);
  }

  get pending() {
    return this.state.ops.filter(isPending);
  }

  /** A brew is being sealed (the cauldron keeps bubbling meanwhile). */
  get brewing() {
    return this.pending.some((o) => o.op === 'brew');
  }

  /** Per frame: keep the brew pill over the cauldron. */
  update(camera, width, height) {
    const s = this.el.status;
    if (!s.classList.contains('on')) return;
    // Seconds since the operation started: the chain is slow, the counter shows it is moving
    const elapsed = s.querySelector('.elapsed');
    const secs = `${Math.max(0, Math.floor((performance.now() - Number(s.dataset.started)) / 1000))} s`;
    if (elapsed && elapsed.textContent !== secs) elapsed.textContent = secs;
    if (s.dataset.anchor !== 'cauldron') {
      s.style.transform = '';
      return;
    }
    _v.copy(this.cauldron).project(camera);
    const visible = _v.z < 1 && Math.abs(_v.x) < 0.95 && Math.abs(_v.y) < 0.95;
    s.classList.toggle('docked', !visible);
    if (visible) s.style.transform = `translate(${((_v.x + 1) / 2) * width}px, ${((1 - _v.y) / 2) * height}px) translate(-50%, -100%)`;
    else s.style.transform = '';
  }

  render() {
    const { room, ops } = this.state;
    const pending = ops.filter(isPending);

    // Top pill
    const mode = room ? MODE_LABEL[room.mode] : 'Connecting…';
    this.el.pill.innerHTML =
      `<img class="hud-icon seal-icon" src="/ui/hud/seal.webp" alt="" /><b>Grimoire sealed</b><span class="mode mode-${esc(room?.mode ?? 'none')}">${esc(mode)}</span>` +
      (pending.length ? `<span class="busy">${pending.length} encrypted op${pending.length > 1 ? 's' : ''}</span>` : '') +
      `<kbd class="keycap">I</kbd>`;

    // Status pill: newest pending operation
    const current = pending[0];
    const s = this.el.status;
    s.classList.toggle('on', !!current);
    if (current) {
      s.dataset.anchor = current.op === 'brew' ? 'cauldron' : 'bottom';
      s.dataset.started = String(current.started);
      const url = current.step === 'mining' || current.step === 'proving' ? txUrl(room, current.tx) : null;
      s.innerHTML =
        `<span class="spin"></span><b>${esc(WAITING[current.op] ?? 'Waiting for the chain…')}</b>` +
        (current.step ? `<span class="step">${esc(STEP_LABEL[current.step])}</span>` : '') +
        (url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(short(current.tx))} ↗</a>` : '') +
        `<span class="elapsed"></span>`;
    }

    // Inspector
    const link = (url, label) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>` : `<span>${esc(label)}</span>`);
    const hash = (h) => (h ? `<code title="${esc(h)}">${esc(short(h, 10, 8))}</code>` : '<i>—</i>');
    const tx = (h) => (h ? link(txUrl(room, h), short(h, 10, 6)) : '<i>—</i>');
    const offChain = room?.mode === 'local';
    const stages = offChain ? LOCAL_STAGE_LABEL : STAGE_LABEL;
    const rows = ops
      .map(
        (o) => `<li class="op st-${o.stage}">
          <div class="op-head"><b>${esc(OP_LABEL[o.op])}</b>${o.by ? ` <span class="by">${esc(o.by)}</span>` : ''}
            <span class="stage">${esc(stages[o.stage])}${isPending(o) && o.step ? ` · ${esc(STEP_LABEL[o.step])}` : ''}${o.result ? ` · ${o.result === 'yes' ? 'opens' : 'stays shut'}` : ''}</span></div>
          ${offChain ? '' : `<div class="kv"><span>ciphertext</span>${hash(o.handle)}</div>
          <div class="kv"><span>tx</span>${tx(o.tx)}</div>`}
          ${o.proof ? `<div class="kv"><span>KMS proof</span>${hash(o.proof)}</div>` : ''}
        </li>`,
      )
      .join('');
    const sim = room?.mode === 'mock' ? '<p class="note">Simulated until the Sepolia adapter is live: handles and hashes are placeholders, no explorer links.</p>' : '';
    const local = room?.mode === 'local' ? '<p class="note">This relay keeps the grimoire itself, sealed by a SHA-256 commitment checked at the end.</p>' : '';
    const contract = room?.contract ? link(addressUrl(room, room.contract), short(room.contract, 10, 6)) : '<i>—</i>';
    this.el.drawer.innerHTML = `
      <header><span class="lock"></span><b>Encrypted state</b><span class="hint">Esc, then click a link · I to close</span></header>
      ${sim}${local}
      <section>
        <h4>Room grimoire</h4>
        <div class="kv"><span>mode</span>${esc(mode)}</div>
        <div class="kv"><span>contract</span>${contract}</div>
        <div class="kv"><span>room</span>${room?.roomId ? `<code>${esc(short(room.roomId, 10, 6))}</code>` : '<i>—</i>'}</div>
        <div class="kv"><span>ciphertext</span>${hash(room?.handle)}</div>
        <div class="kv"><span>createRoom</span>${tx(room?.tx)}</div>
        ${this.seal && !isTxHash(this.seal) /* on chain the seal is the createRoom tx, shown above */ ? `<div class="kv"><span>SHA-256 seal</span><code title="${esc(this.seal)}">${esc(short(this.seal, 10, 8))}</code></div>` : ''}
        <p class="secret">8 ingredients × 4 properties stay encrypted. Publicly, only a drunk potion's effect is ever decrypted; each player's private clue and a brewer's tasting note are user-decrypted for that session alone. A stone opens by a public rule on a proven effect, which the contract checks again when it records the stone.</p>
      </section>
      <section>
        <h4>Session wallet</h4>
        <div class="kv"><span>session key</span>${this.session ? `<code>${esc(short(this.session.address))}</code>` : '<i>—</i>'}</div>
        <div class="kv"><span>wallet</span>${this.session?.owner ? `<code>${esc(short(this.session.owner))}</code>` : '<i>guest (no wallet)</i>'}</div>
        <div class="kv"><span>wallet pop-ups in game</span><b class="${this.walletPrompts ? 'bad' : 'ok'}">${this.walletPrompts}</b></div>
      </section>
      <section>
        <h4>Encrypted operations</h4>
        ${rows ? `<ul class="ops">${rows}</ul>` : '<p class="note">Brew or drink a potion to see its ciphertext here.</p>'}
      </section>`;
  }
}
