import {
  chainReads,
  contractCalls,
  fetchActivity as readActivity,
  fetchAllActivity as readAllActivity,
  fetchRecentBuys as readRecentBuys,
  fetchXlmBalance as readXlmBalance,
  sorobanClients,
} from '@sabai/soroban';
import { DEPLOYMENT } from '@/config/deployment';
import { HORIZON_URL, NETWORK } from '@/config/network';
import { formatPayment } from './format';

/** `@sabai/soroban` for the network and the deployment of this build. */
const { contracts } = DEPLOYMENT;
const clients = sorobanClients(NETWORK, contracts);

export type {
  ActivityRecord,
  AdminState,
  ContractCall,
  GateStatus,
  Order,
  RawActivity,
} from '@sabai/soroban';

export const rpcServer = clients.rpc;

export const { saleCall, exchangeCall, rewardsCall, registryCall } = contractCalls(clients);

export const {
  fetchOrders,
  fetchHeldShares,
  fetchExchangeConfig,
  fetchSaleState,
  fetchShareBalance,
  fetchGateStatus,
  fetchBuybackPool,
  fetchBuybackQuote,
  fetchTerms,
  fetchAdminState,
  fetchRewards,
} = chainReads(clients);

export const fetchXlmBalance = (address: string) => readXlmBalance(HORIZON_URL, address);

export const fetchRecentBuys = () => readRecentBuys(rpcServer(), contracts);
export const fetchActivity = (address: string) => readActivity(rpcServer(), contracts, address);
export const fetchAllActivity = () => readAllActivity(rpcServer(), contracts, formatPayment);
