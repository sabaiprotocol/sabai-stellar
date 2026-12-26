/**
 * What every part of this repository has to agree on: which network it talks
 * to, what a deployment record holds, and what amounts are counted in.
 *
 * No dependencies and no I/O, on purpose. The web app's `next.config.ts` reads
 * the network from here before anything is bundled, and the scripts load it
 * without a build step.
 */
export * from './amount.ts';
export * from './deployment.ts';
export * from './network.ts';
