import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { AuthProvider, useAuth } from '@/auth/AuthProvider';
import type { AuthSnapshot, AuthService, SignOutResult } from '@/auth/authService';
import { useGetCurrentAccount } from '@/api/generated/gymOne';
import { accountStorage } from '@/database/accountStorage';

const mockServices: MockService[] = [];
let mockPublicConfig: ReturnType<typeof configFixture> | null = null;
let mockInitialSnapshot: AuthSnapshot | null = null;

function configFixture() {
  return {
    environment: 'development' as const,
    apiOrigin: 'http://localhost:5100',
    issuer: 'http://localhost:5101',
    clientId: 'gym-mobile',
    redirectUri: 'gymonefitness://oidc/callback',
    postLogoutRedirectUri: 'gymonefitness://oidc/signed-out',
  };
}

class MockService {
  snapshot: AuthSnapshot = { status: 'signed-out' };
  listeners = new Set<() => void>();
  signIn = jest.fn(async () => this.snapshot);
  cancelSignIn = jest.fn(async () => { this.setSnapshot({ status: 'signed-out', reason: 'cancelled' }); return this.snapshot; });
  restore = jest.fn(async () => this.snapshot);
  retry = jest.fn(async () => this.snapshot);
  signOut = jest.fn(async (): Promise<SignOutResult> => {
    this.setSnapshot({ status: 'signed-out' });
    return { kind: 'signed-out' };
  });
  confirmSignOut = jest.fn(async (): Promise<SignOutResult> => {
    this.setSnapshot({ status: 'signed-out' });
    return { kind: 'signed-out' };
  });
  clearDenied = jest.fn(async () => {
    this.setSnapshot({ status: 'signed-out' });
    return { kind: 'signed-out' as const };
  });
  loadAccount = jest.fn(async () => ({ kind: 'signed-in' as const, accountId: '01a27100-0000-7000-8000-000000000001' }));
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = () => this.snapshot;
  setSnapshot(snapshot: AuthSnapshot) {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}

jest.mock('@/config/publicConfig', () => ({
  getPublicConfig: () => mockPublicConfig,
}));

jest.mock('@/database/accountStorage', () => ({
  accountStorage: jest.fn(),
}));

const previewStorage = {
  status: jest.fn(async () => 'empty' as const),
  saveExample: jest.fn(async () => 'pending' as const),
  signOut: jest.fn(async () => 'signedOut' as const),
  readRefreshToken: jest.fn(async () => null),
  saveRefreshToken: jest.fn(async () => undefined),
  clearRefreshToken: jest.fn(async () => undefined),
  clearRefreshTokenIfMatches: jest.fn(async () => undefined),
};

jest.mock('@/auth/authService', () => ({
  createAuthService: jest.fn(() => {
    const service = new MockService();
    if (mockInitialSnapshot) service.snapshot = mockInitialSnapshot;
    mockServices.push(service);
    return service as unknown as AuthService;
  }),
}));

function service() {
  const current = mockServices.at(-1);
  if (!current) throw new Error('Auth service was not created.');
  return current;
}

beforeEach(() => {
  mockServices.length = 0;
  mockInitialSnapshot = null;
  mockPublicConfig = configFixture();
  previewStorage.status.mockResolvedValue('empty');
  previewStorage.saveExample.mockResolvedValue('pending');
  previewStorage.signOut.mockResolvedValue('signedOut');
  jest.mocked(accountStorage).mockReturnValue(previewStorage as never);
});

afterEach(() => {
  jest.clearAllMocks();
});

async function settle() {
  await act(async () => { await Promise.resolve(); });
}

test('live sign-in shows loading, allows cancellation, and never exposes an account', async () => {
  mockInitialSnapshot = { status: 'signed-out' };
  await renderRouter('./src/app');
  await settle();
  expect(screen.getByRole('header', { name: 'You’re signed out' })).toBeVisible();
  expect(screen.queryByText('Account ID')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  expect(service().signIn).toHaveBeenCalledTimes(1);
  await act(async () => { service().setSnapshot({ status: 'signing-in' }); });
  expect(screen.getByRole('header', { name: 'Loading your account' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(service().cancelSignIn).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('header', { name: 'You’re signed out' })).toBeVisible();
  expect(screen.getByText(/Sign-in was cancelled/)).toBeVisible();
  expect(screen.queryByText('Account ID', { includeHiddenElements: true })).toBeNull();
});

test('denial clears the private view and offers a safe sign-out without exposing an account', async () => {
  mockInitialSnapshot = { status: 'denied', traceId: 'trace-1' };
  await renderRouter('./src/app');
  await settle();
  expect(screen.getByRole('header', { name: 'You don’t have access to this account' })).toBeVisible();
  expect(screen.queryByText('Account ID', { includeHiddenElements: true })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
  await settle();
  expect(service().clearDenied).toHaveBeenCalledTimes(1);
});

test('unavailable service offers one actionable retry', async () => {
  mockInitialSnapshot = { status: 'unavailable' };
  await renderRouter('./src/app');
  await settle();
  expect(screen.getByRole('header', { name: /We couldn’t reach the service/ })).toBeVisible();
  const retry = screen.getByRole('button', { name: 'Try again' });
  await fireEvent.press(retry);
  expect(service().retry).toHaveBeenCalledTimes(1);
});

test('signed-in account shows only the opaque account ID and preserves pending work confirmation', async () => {
  const accountId = '01a27100-0000-7000-8000-000000000001';
  mockInitialSnapshot = { status: 'signed-in', accountId, sessionId: 'session-1' };
  await renderRouter('./src/app', { initialUrl: '/account' });
  await settle();
  expect(screen.getByRole('header', { name: 'Account loaded' })).toBeVisible();
  expect(screen.getByText(accountId)).toBeVisible();
  expect(screen.queryByText(/role|membership|email/i)).toBeNull();
  service().signOut.mockResolvedValueOnce({ kind: 'confirmation-needed', reason: 'pending' });
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
  await settle();
  expect(screen.getByRole('header', { name: /Check before signing out/ })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Keep data and stay signed in' }));
  expect(screen.getByRole('header', { name: 'Account loaded' })).toBeVisible();
  service().signOut.mockResolvedValueOnce({ kind: 'confirmation-needed', reason: 'pending' });
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
  await settle();
  await fireEvent.press(screen.getByRole('button', { name: 'Discard and sign out' }));
  await settle();
  expect(service().confirmSignOut).toHaveBeenCalledWith(true);
  expect(screen.getByRole('header', { name: 'You’re signed out' })).toBeVisible();
  expect(screen.queryByText(accountId, { includeHiddenElements: true })).toBeNull();
});

test('sign-out removes private account query data and late sign-in state cannot refill it', async () => {
  const accountId = '01a27100-0000-7000-8000-000000000001';
  mockInitialSnapshot = { status: 'signed-in', accountId, sessionId: 'session-1' };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Probe() {
    const auth = useAuth();
    return <Text>{auth.snapshot.status}</Text>;
  }
  await render(
    <QueryClientProvider client={client}>
      <AuthProvider><Probe /></AuthProvider>
    </QueryClientProvider>,
  );
  await settle();
  const key = ['account', 'development', 'session-1'];
  expect(client.getQueryData(key)).toEqual({ kind: 'signed-in', accountId });
  await act(async () => { service().setSnapshot({ status: 'signed-out' }); });
  expect(client.getQueryData(key)).toBeUndefined();
  expect(client.getQueryCache().findAll({ queryKey: ['account'] })).toEqual([]);
});

test('preview mode keeps the fictional local account flow available without live auth', async () => {
  mockPublicConfig = null;
  await renderRouter('./src/app');
  expect(screen.getByRole('header', { name: 'You’re signed out' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Preview options' })).toBeVisible();
});

test('live builds keep the fictional preview journey and offline example available without live auth', async () => {
  mockPublicConfig = configFixture();
  await renderRouter('./src/app');
  await settle();
  expect(screen.getByRole('button', { name: 'Preview options' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Preview options' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Connection error' }));
  await act(() => { jest.advanceTimersByTime(2000); });
  expect(screen.getByRole('header', { name: /Check your connection and try again/ })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await act(() => { jest.advanceTimersByTime(2000); });
  expect(screen.getByRole('header', { name: 'Account loaded' })).toBeVisible();
  expect(screen.getByText('This fictional account is for testing only.')).toBeVisible();
  expect(screen.queryByText(/This account is signed in for this environment/)).toBeNull();
  expect(service().signIn).not.toHaveBeenCalled();
  expect(service().loadAccount).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Save example entry' }));
  await settle();
  expect(screen.getByText(/waiting to sync/)).toBeVisible();
  expect(service().loadAccount).not.toHaveBeenCalled();
});

test('signing out hides the signed-in account immediately and reports local cleanup that remains', async () => {
  const accountId = '01a27100-0000-7000-8000-000000000001';
  mockInitialSnapshot = { status: 'signed-in', accountId, sessionId: 'session-1' };
  await renderRouter('./src/app', { initialUrl: '/account' });
  await settle();
  await act(async () => { service().setSnapshot({ status: 'signing-out' }); });
  expect(screen.getByRole('header', { name: 'Signing you out' })).toBeVisible();
  expect(screen.queryByText(accountId, { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  await act(async () => {
    service().setSnapshot({
      status: 'signed-out',
      reason: 'signout-revoke-failed',
      localDataRemaining: 'pending',
    });
  });
  expect(screen.getByRole('header', { name: /^You’re signed out/ })).toBeVisible();
  expect(screen.getByText(/server could not confirm sign-out/)).toBeVisible();
  expect(screen.getByText(/Some saved local data could not be removed/)).toBeVisible();
  expect(screen.queryByText(accountId, { includeHiddenElements: true })).toBeNull();
});

test('sign-out navigation keeps cleanup warnings visible instead of presenting a plain success', async () => {
  const accountId = '01a27100-0000-7000-8000-000000000001';
  mockInitialSnapshot = { status: 'signed-in', accountId, sessionId: 'session-1' };
  await renderRouter('./src/app', { initialUrl: '/account' });
  await settle();
  service().signOut.mockImplementationOnce(async () => {
    service().setSnapshot({
      status: 'signed-out',
      reason: 'signout-cleanup-failed',
      localDataRemaining: 'locked',
    });
    return { kind: 'signed-out', remoteRevocationFailed: false, localDataRemaining: 'locked' };
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
  await settle();
  expect(screen.getByRole('header', { name: /^You’re signed out/ })).toBeVisible();
  expect(screen.getByText(/Saved local data is locked and could not be removed/)).toBeVisible();
  expect(screen.queryByText(accountId, { includeHiddenElements: true })).toBeNull();
});

test.each([
  [{ status: 'denied' as const, traceId: 'trace-denied-1' }, /You don’t have access to this account/],
  [{ status: 'sign-in-required' as const, traceId: 'trace-required-2' }, /Sign in to view your account/],
  [{ status: 'unavailable' as const, traceId: 'trace-unavailable-3' }, /We couldn’t reach the service/],
])('live failure state displays its sanitized support trace ID: $0', async (snapshot, heading) => {
  mockInitialSnapshot = snapshot;
  await renderRouter('./src/app');
  await settle();
  expect(screen.getByRole('header', { name: heading })).toBeVisible();
  expect(screen.getByText(`Support reference: ${snapshot.traceId}`)).toBeVisible();
  expect(screen.queryByText('Account ID', { includeHiddenElements: true })).toBeNull();
});

test('generated account hook renders with the validated scope on the first signed-in AuthProvider render', async () => {
  const accountId = '01a27100-0000-7000-8000-000000000001';
  mockInitialSnapshot = { status: 'signed-out' };
  function GeneratedAccountQuery() {
    const query = useGetCurrentAccount({ query: { enabled: false } });
    return <Text>{JSON.stringify(query.queryKey)}</Text>;
  }
  function GeneratedProbe() {
    const auth = useAuth();
    if (auth.snapshot.status !== 'signed-in') return <Text>not signed in</Text>;
    return <GeneratedAccountQuery />;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <AuthProvider><GeneratedProbe /></AuthProvider>
    </QueryClientProvider>,
  );
  await settle();
  expect(screen.getByText('not signed in')).toBeVisible();
  await act(async () => {
    service().setSnapshot({ status: 'signed-in', accountId, sessionId: 'session-first-render' });
  });
  expect(screen.getByText(JSON.stringify(['account', 'development', 'session-first-render']))).toBeVisible();
});
