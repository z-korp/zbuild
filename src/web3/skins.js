// Mushy skin NFTs (contracts/contracts/MushySkins.sol, issue #44): the skins a wallet owns, read
// straight from Sepolia (no relay in between), and the end-of-round reward card where a winner
// connects a wallet, watches their skin being drawn by the FHEVM, and gets its Etherscan link.
import { createPublicClient, getAddress, http, isAddress, zeroAddress } from 'viem';
import { sepolia } from 'viem/chains';
import SKINS_ABI from '../../contracts/abi/MushySkins.json' with { type: 'json' };
import { SKINS_CONTRACT } from '../../shared/skinsContract.js';
import { SKINS, skinOf, skinThumbUrl } from '../../shared/skins.js';
import { SEPOLIA } from '../../shared/fheTelemetry.js';
import { injectedWallet } from './session.js';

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
  constructor(el, { wallet, handshake, send, hasWallet = () => Boolean(injectedWallet()) }) {
    this.el = el;
    this.wallet = wallet;
    this.handshake = handshake;
    this.send = send;
    this.hasWallet = hasWallet;
    this.state = null;
    this.expectingPrompt = false;
    el.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (action === 'claim') this.claim(this.state?.manualTo || null);
      if (action === 'close') this.hide();
    });
    el.addEventListener('keydown', (e) => {
      if (e.target.closest('input')) e.stopPropagation();
    });
    el.addEventListener('submit', (e) => {
      if (!e.target.closest('[data-action="claim-manual"]')) return;
      e.preventDefault();
      const input = el.querySelector('input[name="wallet"]');
      this.claim(input?.value ?? '');
    });
  }

  /** Victory arrives before RoomWon is confirmed. Local/offline rounds never promise an NFT. */
  begin(reward) {
    if (!reward || !['fhevm', 'mock'].includes(reward.mode)) return;
    if (this.state && !['offer', 'revealed', 'unavailable'].includes(this.state.stage)) return;
    this.state = { mode: reward.mode, stage: reward.stage === 'unavailable' ? 'unavailable' : 'confirming' };
    this.render();
  }

  unavailable() {
    if (this.state?.stage !== 'confirming') return;
    this.state.stage = 'unavailable';
    this.render();
  }

  connectionStatus(status) {
    if (!this.state || ['revealed', 'unavailable'].includes(this.state.stage)) return;
    const offline = !/^\d+ players?$/.test(status);
    if (Boolean(this.state.offline) === offline) return;
    this.state.offline = offline;
    this.render();
  }

  /** The relay's `skinOffer`: this player won a room the chain recorded as won. */
  offer(msg) {
    if (this.state && this.state.roomId === msg.roomId && (this.state.stage !== 'offer' || this.state.busy)) return;
    this.state = { stage: 'offer', mode: msg.mode, contract: msg.contract, roomId: msg.roomId, error: null, manualTo: '' };
    this.render();
  }

  /** The relay's `skin` progress for this player's claim. */
  update(msg) {
    if (!this.state) return;
    if (msg.roomId && this.state.roomId !== msg.roomId) return;
    if (msg.stage === 'failed') {
      console.warn('[skins] reward failed:', msg.reason);
      Object.assign(this.state, { stage: this.state.tokenId ? 'drawn' : 'offer', error: 'Your reward could not be collected. Please try again.', busy: false });
    } else
      Object.assign(this.state, {
        stage: msg.stage,
        error: null,
        owner: msg.owner ?? this.state.owner,
        ...(msg.tokenId && { tokenId: msg.tokenId }),
        ...(msg.skin && { skin: msg.skin }),
        ...(msg.stage === 'minting' && msg.tx && { mintTx: msg.tx }),
        ...(msg.stage === 'drawn' && msg.tx && { mintTx: msg.tx }),
        ...(msg.stage === 'revealing' && msg.tx && { revealTx: msg.tx }),
        ...(msg.stage === 'revealed' && { revealTx: msg.tx ?? this.state.revealTx ?? null, busy: false }),
      });
    this.render();
  }

  /**
   * Connect a browser wallet (if none vouches for the session yet) — or validate a pasted 0x address
   * when no browser wallet is installed — then ask the relay to mint and reveal the skin.
   */
  async claim(manualAddress = null) {
    const s = this.state;
    if (!s || s.busy || s.offline || (!s.error && s.stage !== 'offer')) return;
    const w = this.wallet();
    let recipient = null;
    if (manualAddress !== null) {
      const raw = String(manualAddress).trim();
      s.manualTo = raw;
      if (!isAddress(raw)) {
        s.error = 'Enter a valid wallet address starting with 0x.';
        this.render();
        return;
      }
      const parsed = getAddress(raw);
      if (parsed === zeroAddress || (w?.address && parsed.toLowerCase() === w.address.toLowerCase())) {
        s.error = 'Use the address of a wallet you own to keep your skin.';
        this.render();
        return;
      }
      recipient = parsed;
    }
    s.busy = true;
    s.error = null;
    this.render();
    try {
      const validGrant = w.hasValidGrant ? w.hasValidGrant() : Boolean(w.owner);
      if (!recipient && !validGrant) {
        this.expectingPrompt = true;
        await w.connect();
      }
      if (this.state !== s) return;
      const payload = { t: 'claimSkin', session: await this.handshake(), ...(recipient ? { to: recipient } : {}) };
      if (this.state !== s) return;
      if (this.send(payload) === false) {
        s.error = 'Connection lost. Wait a moment and try again.';
        s.busy = false;
      } else {
        s.owner = recipient ?? w.owner;
        s.stage = s.stage === 'offer' ? 'minting' : s.stage;
      }
    } catch (err) {
      console.warn('[skins] claim failed:', err?.message ?? err);
      s.error = err?.code === 4001 ? 'Claim cancelled. Try again when you are ready.' : 'Could not collect your reward. Please try again.';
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
    this.el.ownerDocument?.body.append(this.el);
    if (s && (['confirming', 'revealed', 'unavailable'].includes(s.stage) || (s.stage === 'offer' && !s.busy))) this.hide();
  }

  hide() {
    this.state = null;
    this.el.classList.remove('visible', 'is-revealed', 'is-pending');
    this.el.innerHTML = '';
  }

  render() {
    const s = this.state;
    if (!s) return;
    const mock = s.mode === 'mock';
    const owner = s.owner ?? this.wallet()?.owner ?? null;
    const browserWallet = this.hasWallet();
    const revealed = s.stage === 'revealed';
    const pending = !s.error && (s.busy || ['confirming', 'minting', 'drawn', 'revealing'].includes(s.stage));
    // SkinDrawn comes from mintSkin: the encrypted draw and mint are one transaction.
    const steps = mock
      ? [
          ['confirming', 'Preparing your practice reward…'],
          ['minting', 'Drawing your practice skin…'],
          ['drawn', 'Unwrapping your practice skin…'],
        ]
      : [
          ['confirming', 'Confirming your escape…'],
          ['minting', 'Drawing your mystery skin…'],
          ['drawn', 'Unwrapping your mystery skin…'],
        ];
    const at = ['revealing', 'revealed'].includes(s.stage) ? 2 : s.stage === 'offer' ? 1 : steps.findIndex(([k]) => k === s.stage);
    const tokenUrl = !mock && s.contract && s.tokenId ? `${SEPOLIA.explorer}/nft/${esc(s.contract)}/${esc(s.tokenId)}` : null;
    const progress = `<ol class="steps">${steps.map(([, label], i) =>
      `<li class="${i < at || revealed ? 'done' : i === at && pending ? 'now' : ''}"${i === at && pending ? ' aria-current="step"' : ''}>${label}</li>`).join('')}</ol>`;
    let title = mock ? 'Your practice skin preview' : 'Wait for your mystery skin…';
    let body;
    if (s.stage === 'unavailable') {
      title = 'Skin reward unavailable';
      body = '<p>Your escape counts! We could not prepare a reward for this round.</p><p class="fine">You can play again or return to the lobby.</p>';
    } else if (s.stage === 'offer') {
      title = mock ? 'Try a practice skin preview' : s.busy ? 'Confirm in your wallet' : 'Your mystery skin awaits';
      const intro = mock
        ? 'You won! Try a mystery Mushy skin. Practice rewards are previews and cannot be kept.'
        : 'You escaped the night! Claim a mystery Mushy skin to keep. No fee to collect it.';
      if (owner || browserWallet) {
        body = `
          <p>${intro}</p>
          <button type="button" class="btn primary" data-action="claim" ${s.busy || s.offline ? 'disabled' : ''}>
            ${s.busy ? 'Check your wallet…' : owner ? mock ? 'Try practice skin' : 'Claim skin to your wallet' : mock ? 'Connect wallet for a preview' : 'Connect wallet to claim skin'}
          </button>
          <p class="fine">${owner ? `Recipient: ${esc(short(owner))}.` : mock ? 'Connect a wallet to try a practice preview.' : 'Connect your wallet to keep the skin after you leave.'}</p>`;
      } else {
        body = `
          <p>${intro}</p>
          <form class="manual-claim" data-action="claim-manual" novalidate>
            <input type="text" name="wallet" value="${esc(s.manualTo ?? '')}" placeholder="Your wallet address (0x…)" autocomplete="off" spellcheck="false" ${s.busy ? 'disabled' : ''} aria-label="Wallet address" />
            <button type="submit" class="btn primary" ${s.busy || s.offline ? 'disabled' : ''}>${s.busy ? 'Claiming…' : 'Claim to this address'}</button>
          </form>
          <p class="fine">No wallet found in this browser. Paste your wallet address to keep the skin.</p>`;
      }
    } else
      body = `
        ${revealed ? `<p class="skin-name">${esc(skinOf(s.skin).name)}</p><p>${mock ? 'Practice preview complete. This skin cannot be kept.' : 'Your mystery skin is revealed and ready to keep.'}</p>` : progress}
        ${pending ? `<p class="reward-reassurance">${mock ? 'Practice preview in progress · this reward cannot be kept.' : 'Keep this page open until your reward arrives.'}</p><p class="fine">${mock ? 'No fee for this preview.' : 'Usually 10–25 seconds; busy periods can take longer. No fee to collect your reward.'}</p>` : ''}
        <p class="links">
          ${tokenUrl ? `<a href="${tokenUrl}" target="_blank" rel="noopener">Token #${esc(s.tokenId)} on Etherscan</a>` : s.tokenId ? `Token #${esc(s.tokenId)}` : ''}
          ${mock ? '' : `${txLink(s.mintTx, 'Reward record')} ${txLink(s.revealTx, 'Reveal record')}`}
        </p>
        ${owner && !mock ? `<p class="${revealed ? 'reward-delivery' : 'fine'}">${revealed ? 'Sent to your wallet' : 'Recipient'}: <code>${esc(short(owner))}</code>${revealed ? ' · No further claim needed.' : ''}</p>` : ''}
        ${s.error ? '<button type="button" class="btn primary" data-action="claim">Try again</button>' : ''}`;
    if (revealed) title = mock ? 'Practice reward revealed' : 'Reward Unlocked';
    if (s.error) title = 'Your reward needs attention';
    if (s.offline) title = 'Connection lost · reconnecting…';
    this.el.innerHTML = `
      ${pending ? '' : '<button type="button" class="close" data-action="close" aria-label="Dismiss reward card">×</button>'}
      <div class="stage ${revealed ? 'revealed' : ''}" aria-hidden="true">${cap(revealed ? s.skin : null)}${pending ? '<span class="reward-spinner"></span>' : ''}</div>
      <div class="reward-content">
        <p class="reward-eyebrow">${mock ? 'Practice reward · preview' : 'Victory reward · mystery skin'}</p>
        <h3>${title}</h3>
        ${s.offline ? '<p role="status">Reward updates are paused. Keep this page open while we reconnect; your reward may still arrive.</p>' : ''}
        ${body}
        ${s.error ? `<p class="error" role="alert">${esc(s.error)}</p>` : ''}
      </div>`;
    this.el.classList.add('visible');
    this.el.classList.toggle('is-revealed', revealed);
    this.el.classList.toggle('is-pending', Boolean(pending && !mock));
    this.el.ownerDocument?.querySelector('#reveal.visible [data-reward-slot]')?.append(this.el);
  }
}
