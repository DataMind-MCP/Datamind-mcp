import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { RouterProvider } from 'react-router/dom';
import { AppErrorBoundary } from '../components/AppErrorBoundary';
import { ToastProvider } from '../components/toast/Toast';
import { logger } from '../lib/logger';
import { createQueryClient } from './queryClient';
import { createAppRouter } from './router';

/** Providers and router. Created once per page load. */
export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(createAppRouter);
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <RouterProvider
            router={router}
            // Replaces React Router's default console.error, which would also run in production.
            onError={(error) => {
              logger.error('route error', error);
            }}
          />
        </ToastProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
