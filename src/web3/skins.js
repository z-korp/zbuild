// Mushy skin NFTs (contracts/contracts/MushySkins.sol, issue #44): the skins a wallet owns, read
// straight from Sepolia (no relay in between), and the end-of-round reward card where a winner
// connects a wallet, watches their skin being drawn by the FHEVM, and gets its Etherscan link.
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import SKINS_ABI from '../../contracts/abi/MushySkins.json' with { type: 'json' };
import { SKINS_CONTRACT } from '../../shared/skinsContract.js';
import { SKINS, skinOf, skinThumbUrl } from '../../shared/skins.js';
import { SEPOLIA } from '../../shared/fheTelemetry.js';

const RPC_URL = import.meta.env?.VITE_SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
let client = null;

/**
 * The skin ids `owner` holds as revealed MushySkins tokens (ownedSkins' bit mask); empty when no
 * contract is deployed or the chain does not answer.
 * @returns {Promise<Set<string>>}
 */
export async function readOwnedSkins(owner, { contract = SKINS_CONTRACT?.address, read } = {}) {
  if (!contract || !owner) return new Set();
  try {
    client ??= createPublicClient({ chain: sepolia, transport: http(RPC_URL) });
    const call = read ?? ((args) => client.readContract(args));
    const mask = BigInt(await call({ address: contract, abi: SKINS_ABI, functionName: 'ownedSkins', args: [owner] }));
    return new Set(SKINS.filter((_, i) => (mask >> BigInt(i)) & 1n).map((s) => s.id));
  } catch (err) {
    console.warn('[skins] could not read owned skins', err?.shortMessage ?? err?.message ?? err);
    return new Set();
  }
}

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const txLink = (tx, label) =>
  tx ? `<a href="${SEPOLIA.explorer}/tx/${esc(tx)}" target="_blank" rel="noopener">${esc(label)} <code>${esc(tx.slice(0, 10))}…</code></a>` : '';

/** A render of Mushy wearing the skin (or a sealed, unknown one). */
const cap = (id) => {
  if (!id) return '<div class="cap sealed" aria-label="Sealed skin"><span>?</span></div>';
  return `<img class="cap" src="${skinThumbUrl(id)}" alt="${esc(skinOf(id).name)}">`;
};

/**
 * The reward card. `wallet()` is the lobby's SessionWallet, `handshake()` signs the game room for
 * it, `send(msg)` reaches the relay. `expectingPrompt` is true while the player connects a wallet
 * here, the only wallet prompt the game asks for after the lobby.
 */
export class SkinRewardCard {
  constructor(el, { wallet, handshake, send }) {
    this.el = el;
    this.wallet = wallet;
    this.handshake = handshake;
    this.send = send;
    this.state = null;
    this.expectingPrompt = false;
    el.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (action === 'claim') this.claim();
      if (action === 'close') this.hide();
    });
  }

  /** The relay's `skinOffer`: this player won a room the chain recorded as won. */
  offer(msg) {
    this.state = { stage: 'offer', mode: msg.mode, contract: msg.contract, roomId: msg.roomId, error: null };
    this.render();
  }

  /** The relay's `skin` progress for this player's claim. */
  update(msg) {
    if (!this.state) return;
    if (msg.stage === 'failed') Object.assign(this.state, { stage: this.state.tokenId ? 'drawn' : 'offer', error: msg.reason, busy: false });
    else
      Object.assign(this.state, {
        stage: msg.stage,
        error: null,
        owner: msg.owner ?? this.state.owner,
        ...(msg.tokenId && { tokenId: msg.tokenId }),
        ...(msg.skin && { skin: msg.skin }),
        ...(msg.stage === 'minting' && msg.tx && { mintTx: msg.tx }),
        ...(msg.stage === 'drawn' && msg.tx && { mintTx: msg.tx }),
        ...(msg.stage === 'revealed' && { revealTx: msg.tx ?? null }),
      });
    this.render();
  }

  /** Connect a wallet if none vouches for the session yet, then ask the relay for the skin. */
  async claim() {
    const s = this.state;
    if (!s || s.busy) return;
    s.busy = true;
    s.error = null;
    this.render();
    const w = this.wallet();
    try {
      if (!w.owner) {
        this.expectingPrompt = true;
        await w.connect();
      }
      this.send({ t: 'claimSkin', session: await this.handshake() });
      s.owner = w.owner;
      s.stage = s.stage === 'offer' ? 'minting' : s.stage;
    } catch (err) {
      s.error = err?.code === 4001 ? 'Signature declined.' : `Wallet: ${err?.message ?? err}`;
      s.busy = false;
    } finally {
      this.expectingPrompt = false;
    }
    this.render();
  }

  /**
   * The next night began: an offer nobody took, or a skin already revealed, leaves the screen. A
   * claim still on its way (wallet prompt, mint, draw, reveal) stays, so its transactions show.
   */
  newRound() {
    const s = this.state;
    if (s && (s.stage === 'revealed' || (s.stage === 'offer' && !s.busy))) this.hide();
  }

  hide() {
    this.state = null;
    this.el.classList.remove('visible', 'is-revealed');
    this.el.innerHTML = '';
  }

  render() {
    const s = this.state;
    if (!s) return;
    const mock = s.mode === 'mock';
    const owner = s.owner ?? this.wallet()?.owner ?? null;
    // A simulated reward (ZF_DEV, no chain) names no mint, FHE or KMS step it never took
    const steps = mock
      ? [
          ['minting', 'Simulating the reward'],
          ['drawn', 'Skin drawn (simulated)'],
          ['revealing', 'Revealing'],
          ['revealed', 'Revealed (no transaction)'],
        ]
      : [
          ['minting', 'Minting your token'],
          ['drawn', 'Skin drawn in secret by FHE'],
          ['revealing', 'Decrypting with a KMS proof'],
          ['revealed', 'Revealed on chain'],
        ];
    const at = steps.findIndex(([k]) => k === s.stage);
    const revealed = s.stage === 'revealed';
    const tokenUrl = s.contract && s.tokenId ? `${SEPOLIA.explorer}/nft/${s.contract}/${s.tokenId}` : null;
    let body;
    if (s.stage === 'offer')
      body = `
        <p>${
          mock
            ? 'You won: a random Mushy skin is yours. Simulated reward: nothing is minted, no transaction is sent.'
            : 'You won on chain: a random Mushy skin is yours, minted on Sepolia as an NFT. The relay pays the gas.'
        }</p>
        <button type="button" class="btn primary" data-action="claim" ${s.busy ? 'disabled' : ''}>
          ${s.busy ? 'Check your wallet…' : owner ? `Claim to ${esc(short(owner))}` : 'Connect wallet &amp; claim'}
        </button>
        <p class="fine">${owner ? 'Your connected wallet receives it.' : 'Your session key is a burner gone with this tab: connect a real wallet to keep the skin.'}</p>`;
    else
      body = `
        <ol class="steps">${steps
          .map(([k, label], i) => `<li class="${i < at || revealed ? 'done' : i === at ? 'now' : ''}">${label}</li>`)
          .join('')}</ol>
        ${revealed ? `<p class="skin-name">${esc(skinOf(s.skin).name)}</p>` : ''}
        <p class="links">
          ${tokenUrl ? `<a href="${tokenUrl}" target="_blank" rel="noopener">Token #${esc(s.tokenId)} on Etherscan</a>` : s.tokenId ? `Token #${esc(s.tokenId)}` : ''}
          ${txLink(s.mintTx, 'mint')} ${txLink(s.revealTx, 'reveal')}
        </p>
        ${owner ? `<p class="fine">Sent to <code>${esc(short(owner))}</code>${mock ? ' · simulated, no transaction' : ''}</p>` : ''}
        ${s.error ? '<button type="button" class="btn" data-action="claim">Try again</button>' : ''}`;
    this.el.innerHTML = `
      <button type="button" class="close" data-action="close" aria-label="Close">×</button>
      <h3>${revealed ? 'Your new skin!' : 'Mushy skin reward'}${mock ? ' <span class="tag">simulated</span>' : ''}</h3>
      <div class="stage ${revealed ? 'revealed' : ''}">${cap(revealed ? s.skin : null)}</div>
      ${body}
      ${s.error ? `<p class="error">${esc(s.error)}</p>` : ''}`;
    this.el.classList.add('visible');
    this.el.classList.toggle('is-revealed', revealed);
  }
}
