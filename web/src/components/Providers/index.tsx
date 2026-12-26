'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { WalletProvider } from '@/components/wallet/WalletProvider';

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // One retry rides out a dropped request; more only delays the moment
        // the page admits the read failed and offers its own "Try again".
        retry: 1,
        // Long enough that a modal opening over a page reuses what the page
        // just read, short enough that nothing is acted on while stale.
        staleTime: 10_000,
      },
    },
  });
}

/** App-wide context: the chain-read cache, and the wallet session on top of it. */
export function Providers({ children }: { children: ReactNode }) {
  // In state so each browser session - and each server render - gets its own.
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <WalletProvider>{children}</WalletProvider>
    </QueryClientProvider>
  );
}
