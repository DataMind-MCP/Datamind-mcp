import { render, screen, within } from '@testing-library/react';
import type { RequestHandler } from 'msw';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import type { Role } from '../api/schemas/common';
import { buildRoutes } from '../app/router';
import { createServices, type Services } from '../app/services';
import { ServicesProvider } from '../app/ServicesProvider';
import { ToastProvider } from '../components/toast/Toast';
import { FakeHost, accountFor } from './fakeHost';
import { server } from './msw';

export interface RenderAppOptions {
  /** Signed in as this role through the normal cookie restore; omit for a signed-out browser. */
  readonly role?: Role;
  readonly routes?: RouteObject[];
  readonly host?: FakeHost;
  /** Extra MSW handlers that take precedence over the fake Host's. */
  readonly overrides?: RequestHandler[];
}

/** The whole app (providers, guards, router) against the MSW fake Host. */
export function renderApp(path: string, options: RenderAppOptions = {}) {
  const host = options.host ?? new FakeHost();
  server.use(...host.handlers());
  if (options.overrides && options.overrides.length > 0) server.use(...options.overrides);
  if (options.role) host.cookie = accountFor(options.role).email;
  const services = createServices({ baseUrl: '/api/v1' });
  const router = createMemoryRouter(options.routes ?? buildRoutes(), { initialEntries: [path] });
  const view = render(
    <Providers services={services}>
      <RouterProvider router={router} onError={() => undefined} />
    </Providers>,
  );
  return { host, services, router, ...view };
}

export function Providers({
  services,
  children,
}: {
  readonly services: Services;
  readonly children: ReactNode;
}) {
  return (
    <ServicesProvider services={services}>
      <ToastProvider>{children}</ToastProvider>
    </ServicesProvider>
  );
}

/** The alert inside <main> (the toast region outside it is a permanent, empty alert container). */
export async function findMainAlert(): Promise<HTMLElement> {
  const main = await screen.findByRole('main');
  return within(main).findByRole('alert');
}

/**
 * Renders `ui` with the providers, signed in as `role` through the fake Host's
 * login. `overrides` take precedence over the fake Host's handlers.
 */
export async function renderSignedIn(
  ui: ReactNode,
  role: Role = 'DATA_ANALYST',
  { host = new FakeHost(), overrides = [] }: { host?: FakeHost; overrides?: RequestHandler[] } = {},
) {
  server.use(...host.handlers());
  if (overrides.length > 0) server.use(...overrides);
  const services = createServices({ baseUrl: '/api/v1' });
  const account = accountFor(role);
  await services.session.login(account.email, account.password);
  const view = render(<Providers services={services}>{ui}</Providers>);
  return { host, services, ...view };
}
