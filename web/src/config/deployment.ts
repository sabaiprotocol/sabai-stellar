import { type Deployment, forNetwork, paymentAssetOf } from '@sabai/chain';
import testnet from '../../../deployments/testnet.json';
import { NETWORK } from './network';

/** What is deployed on the network this build talks to. */
export const DEPLOYMENT: Deployment = forNetwork<Deployment>({ testnet }, NETWORK.name);

/** What shares are priced, traded and paid out in. Network fees are always XLM. */
export const PAYMENT_ASSET = paymentAssetOf(DEPLOYMENT);
