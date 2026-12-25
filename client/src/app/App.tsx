import { useState } from 'react';
import { RouterProvider } from 'react-router/dom';
import { AppErrorBoundary } from '../components/AppErrorBoundary';
import { ToastProvider } from '../components/toast/Toast';
import { getEnv } from '../config/runtime';
import { logger } from '../lib/logger';
import { createAppRouter } from './router';
import { createServices } from './services';
import { ServicesProvider } from './ServicesProvider';

/** Providers and router. Created once per page load. */
export function App() {
  const [services] = useState(() => createServices({ baseUrl: getEnv().apiBaseUrl }));
  const [router] = useState(createAppRouter);
  return (
    <AppErrorBoundary>
      <ServicesProvider services={services}>
        <ToastProvider>
          <RouterProvider
            router={router}
            // Replaces React Router's default console.error, which would also run in production.
            onError={(error) => {
              logger.error('route error', error);
            }}
          />
        </ToastProvider>
      </ServicesProvider>
    </AppErrorBoundary>
  );
}
