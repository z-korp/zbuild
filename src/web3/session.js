// Lobby wallet: an ephemeral session key per tab, optionally vouched for by the player's wallet
// with a single signature. See shared/session.js for what is signed and how the relay checks it.
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { helloMessage, grantTypedData, SESSION_TTL_S } from '../../shared/session.js';

const KEY = 'blindbrew-session-key';
const GRANT_KEY = 'blindbrew-session-grant';

/**
 * The tab's session key: kept in sessionStorage so a reload keeps the same identity, gone when
 * the tab closes. It holds no funds and can only speak for this player in the game.
 */
function sessionKey() {
  try {
    const saved = sessionStorage.getItem(KEY);
    if (saved && /^0x[0-9a-f]{64}$/.test(saved)) return saved;
  } catch {}
  const key = generatePrivateKey();
  try {
    sessionStorage.setItem(KEY, key);
  } catch {}
  return key;
}

/** EIP-6963 announced providers, in discovery order. */
const announced = [];
const walletListeners = new Set();
let promptCallback = null;

function wrapProvider(wallet, onPrompt) {
  if (!wallet?.request || wallet.__blindBrewWatched) return;
  const request = wallet.request.bind(wallet);
  wallet.request = (args) => {
    if (PROMPTS.test(args?.method ?? '')) onPrompt(args.method);
    return request(args);
  };
  wallet.__blindBrewWatched = true;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('eip6963:announceProvider', (event) => {
    const provider = event?.detail?.provider;
    if (!provider?.request || announced.some((p) => p.provider === provider)) return;
    announced.push({ info: event.detail.info ?? null, provider });
    if (promptCallback) wrapProvider(provider, promptCallback);
    for (const fn of walletListeners) fn(provider);
  });
  try {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  } catch {}
}

/** Notify `fn` if an EIP-6963 wallet announces itself asynchronously. */
export function onWalletAvailable(fn) {
  walletListeners.add(fn);
  return () => walletListeners.delete(fn);
}

/** EIP-1193 provider from EIP-6963 discovery or legacy `window.ethereum`, if any. */
export function injectedWallet() {
  if (typeof window === 'undefined') return null;
  if (!announced.length && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new Event('eip6963:requestProvider'));
    } catch {}
  }
  return announced[0]?.provider ?? window.ethereum ?? null;
}

export class SessionWallet {
  constructor() {
    this.account = privateKeyToAccount(sessionKey());
    this.address = this.account.address;
    /** Wallet that vouched for the session, with its EIP-712 grant. */
    this.owner = null;
    this.grant = null;
    this.expires = null;
    // A reload keeps the wallet's grant too, for this same session key: no second signature
    try {
      const saved = JSON.parse(sessionStorage.getItem(GRANT_KEY) ?? 'null');
      if (saved?.session === this.address && saved.expires > Date.now() / 1000 + 60) Object.assign(this, { owner: saved.owner, grant: saved.grant, expires: saved.expires });
    } catch {}
  }

  /** Whether this session already has an unexpired wallet grant. */
  hasValidGrant() {
    return Boolean(this.owner && this.grant && this.expires > Date.now() / 1000 + 60);
  }

  /**
   * Connect the injected wallet and sign the session grant: the only wallet prompts of the game.
   * Throws when there is no wallet or the player declines.
   */
  async connect() {
    const wallet = injectedWallet();
    if (!wallet) throw new Error('No browser wallet found');
    const [owner] = await wallet.request({ method: 'eth_requestAccounts' });
    if (!owner) throw new Error('No account shared');
    const expires = Math.floor(Date.now() / 1000) + SESSION_TTL_S;
    const typed = grantTypedData({ session: this.address, expires });
    const payload = JSON.stringify({
      types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }], ...typed.types },
      domain: typed.domain,
      primaryType: typed.primaryType,
      message: { ...typed.message, expires: String(expires) },
    });
    this.grant = await wallet.request({ method: 'eth_signTypedData_v4', params: [owner, payload] });
    this.owner = owner;
    this.expires = expires;
    try {
      sessionStorage.setItem(GRANT_KEY, JSON.stringify({ session: this.address, owner, grant: this.grant, expires }));
    } catch {}
  }

  /** Signed `session` field of the hello message (silent: the session key signs). */
  async handshake(room) {
    const issued = Math.floor(Date.now() / 1000);
    const sig = await this.account.signMessage({ message: helloMessage({ room, address: this.address, issued }) });
    const session = { address: this.address, issued, sig };
    if (this.owner) Object.assign(session, { owner: this.owner, expires: this.expires, grant: this.grant });
    return session;
  }
}

/** Wallet methods that open a prompt in the wallet. */
const PROMPTS = /^(eth_requestAccounts|eth_sendTransaction|eth_sign|eth_signTypedData.*|personal_sign|wallet_.*)$/;

/**
 * Count every wallet prompt from now on, whoever asks (the game or a library): the in-game HUD
 * shows this count, which must stay at 0 once the player is in the forest.
 */
export function watchWalletPrompts(onPrompt) {
  promptCallback = onPrompt;
  for (const { provider } of announced) wrapProvider(provider, onPrompt);
  if (typeof window !== 'undefined' && window.ethereum) wrapProvider(window.ethereum, onPrompt);
}
