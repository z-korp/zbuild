// Which grimoire a room plays with, from the environment. Kept apart from server/fhevmGrimoire.js
// so the default local mode loads nothing of the chain side.

import { createGrimoire } from './grimoire.js';
import { GRIMOIRE_CONTRACT } from '../shared/contract.js';
import { SKINS_CONTRACT } from '../shared/skinsContract.js';

/**
 * The grimoire factory selected by the environment: GRIMOIRE_MODE=fhevm plays against the
 * Sepolia contract, anything else (the default) the local sealed grimoire.
 * @param {Record<string, string | undefined>} env
 * @returns {Promise<(options?: { onChange?: () => void, onTelemetry?: (event: object) => void, onRevoked?: (ev: object) => void, local?: boolean }) => ReturnType<typeof createGrimoire> | ReturnType<typeof import('./fhevmGrimoire.js').createFhevmGrimoire>>}
 */
export async function grimoireFactory(env = process.env) {
  const mode = env.GRIMOIRE_MODE || 'local';
  if (mode === 'local') return ({ onTelemetry } = {}) => createGrimoire({ onTelemetry });
  if (mode !== 'fhevm') throw new Error(`GRIMOIRE_MODE must be local or fhevm, not ${mode}`);
  const missing = ['SEPOLIA_RPC_URL', 'GRIMOIRE_PRIVATE_KEY'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`GRIMOIRE_MODE=fhevm needs ${missing.join(', ')} (see server/.env.example)`);
  // Loaded only here: they import contracts/src/*.ts (Node >= 22.18, or --experimental-strip-types)
  const [{ createFhevmGrimoire }, { connectSepolia }] = await Promise.all([import('./fhevmGrimoire.js'), import('./sepoliaChain.js')]);
  const chain = await connectSepolia({
    rpcUrl: env.SEPOLIA_RPC_URL,
    privateKey: env.GRIMOIRE_PRIVATE_KEY,
    // The deployed contract, written by contracts/scripts/deploy.ts
    address: GRIMOIRE_CONTRACT.address,
    // MushySkins, written by contracts/scripts/deploy-skins.ts (null: no skin rewards)
    skinsAddress: SKINS_CONTRACT?.address ?? null,
    relayerApiKey: env.RELAYER_API_KEY || undefined,
  });
  // `local`: a room not allowed to spend the wallet (server/chainBudget.js) plays the local grimoire
  const factory = ({ onChange, onTelemetry, onRevoked, local } = {}) =>
    local ? createGrimoire({ onTelemetry }) : createFhevmGrimoire({ chain, onChange, onTelemetry, onRevoked });
  factory.onChain = true;
  factory.chain = chain;
  return factory;
}
