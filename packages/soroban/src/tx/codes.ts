import type { xdr } from '@stellar/stellar-sdk';

/** `txBadAuth`, `txFailed`, ... - the result code of a decoded transaction result. */
export function resultCode(result: xdr.TransactionResult | undefined): string {
  return result ? result.result.type : 'unknown';
}

/**
 * For a transaction that was included and failed: the code of the operation
 * that failed it, such as `invokeHostFunctionTrapped`.
 *
 * `txFailed` alone says only that something inside went wrong. Whether it
 * trapped, ran out of budget or hit an archived entry is one level down, and
 * those are three different stories about the same contract call.
 */
export function operationCode(result: xdr.TransactionResult | undefined): string | undefined {
  if (result?.result.type !== 'txFailed') return undefined;
  for (const operation of result.result.results) {
    if (operation.type !== 'opInner') return operation.type;
    const code = operation.tr.value.type;
    if (!code.endsWith('Success')) return code;
  }
  return undefined;
}

const CAPITAL = /^sce?c?([A-Z])/;

/** `sceAuth` -> `Auth`, `scecInvalidAction` -> `InvalidAction`. */
function hostName(xdrName: string): string {
  return xdrName.replace(CAPITAL, '$1');
}

function describeScError(error: xdr.ScError): string {
  return error.type === 'sceContract'
    ? `Error(Contract, #${error.contractCode})`
    : `Error(${hostName(error.type)}, ${hostName(error.code.name)})`;
}

/**
 * The errors the host reported while running a transaction, in the notation
 * the host itself prints: `Error(Auth, InvalidAction)`, `Error(Contract, #306)`.
 *
 * This is the only place a failed on-chain transaction says WHY it failed. The
 * result code stops at "trapped", which is what a refused signature, a
 * contract panic and an arithmetic overflow all look like from outside.
 */
export function hostErrors(events: xdr.DiagnosticEvent[] | undefined): string[] {
  const found: string[] = [];
  for (const diagnostic of events ?? []) {
    const body = diagnostic.event.body.v0;
    for (const value of [...body.topics, body.data]) {
      if (value.type !== 'scvError') continue;
      const text = describeScError(value.error);
      if (!found.includes(text)) found.push(text);
    }
  }
  return found;
}
