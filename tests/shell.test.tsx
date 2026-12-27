import { act, fireEvent, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { AccessibilityInfo } from 'react-native';

import { accountStorage } from '@/database/accountStorage';

jest.mock('@/database/accountStorage', () => ({ accountStorage: jest.fn() }));

const storage = {
  status: jest.fn(),
  saveExample: jest.fn(),
  signOut: jest.fn(),
  readRefreshToken: jest.fn(),
  saveRefreshToken: jest.fn(),
  clearRefreshToken: jest.fn(),
  clearRefreshTokenIfMatches: jest.fn(),
};

beforeEach(() => {
  for (const method of Object.values(storage)) method.mockReset();
  jest.mocked(accountStorage).mockReturnValue(storage);
  storage.status.mockResolvedValue('empty');
  storage.saveExample.mockResolvedValue('pending');
  storage.signOut.mockResolvedValue('signedOut');
});

function press(name: string) {
  return fireEvent.press(screen.getByRole('button', { name }));
}

async function finishPreview() {
  await act(() => jest.advanceTimersByTime(2000));
}

afterEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('a fresh launch opens sign-in and sign-out removes the preview from history', async () => {
  await renderRouter('./src/app');
  expect(screen.getByRole('header', { name: 'You’re signed out' })).toBeVisible();
  await press('Sign in');
  expect(screen.getByRole('header', { name: 'Loading your account' })).toBeVisible();
  await finishPreview();
  expect(screen.getByText('Account ID')).toBeVisible();
  await press('Sign out');
  expect(screen).toHavePathname('/');
  expect(screen.queryByText('Account ID')).toBeNull();
  expect(testRouter.canGoBack()).toBe(false);
});

test('cancelling a pending preview prevents delayed navigation', async () => {
  await renderRouter('./src/app');
  await press('Sign in');
  await press('Back');
  await finishPreview();
  expect(screen).toHavePathname('/');
  expect(screen.queryByText('Account ID')).toBeNull();
});

test('system back skips the completed loading screen', async () => {
  await renderRouter('./src/app');
  await press('Sign in');
  await finishPreview();
  await testRouter.back('/');
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('an unknown deep link has a labelled route home', async () => {
  await renderRouter('./src/app', { initialUrl: '/missing' });
  expect(screen.getByRole('header', { name: 'Page not found' })).toBeVisible();
  await press('Return to sign in');
  expect(screen).toHavePathname('/');
});

test('preview options expose the selected appearance and retain it on return', async () => {
  await renderRouter('./src/app');
  await press('Preview options');
  expect(screen.getByRole('button', { name: 'Follow system', selected: true })).toBeVisible();
  await press('Dark');
  await press('Back');
  await press('Preview options');
  expect(screen.getByRole('button', { name: 'Dark', selected: true })).toBeVisible();
  await press('Light');
  expect(screen.getByRole('button', { name: 'Light', selected: true })).toBeVisible();
  await press('Follow system');
});

test('a connection failure permits only one retry before success', async () => {
  await renderRouter('./src/app');
  await press('Preview options');
  await press('Connection error');
  await finishPreview();
  expect(screen.getByRole('header', { name: /Check your connection and try again/ })).toBeVisible();
  expect(screen.queryByText('Account ID')).toBeNull();
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockClear();
  const retry = screen.getByRole('button', { name: 'Try again' });
  await fireEvent.press(retry);
  expect(screen.getByRole('button', { name: 'Try again', busy: true })).toBe(retry);
  expect(retry).toBeDisabled();
  await fireEvent.press(retry);
  await finishPreview();
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith('Loading your account');
  expect(screen.getByRole('header', { name: 'Account loaded' })).toBeVisible();
  await testRouter.back('/');
});

test.each([
  ['Sign-in required', 'Sign in to view your account', 'Sign in', '/account'],
  ['Access denied', 'You don’t have access to this account', 'Sign out', '/'],
])('%s offers the correct recovery without exposing the account', async (option, message, action, path) => {
  await renderRouter('./src/app');
  await press('Preview options');
  await press(option);
  await finishPreview();
  expect(screen.getByRole('header', { name: message })).toBeVisible();
  expect(screen.queryByText('Account ID', { includeHiddenElements: true })).toBeNull();
  await press(action);
  await finishPreview();
  expect(screen).toHavePathname(path);
});

test('cancelling restores Sign in focus, then loading and success each receive focus once', async () => {
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
  const lastFocus = () => {
    const call = focus.mock.calls.at(-1);
    expect(call?.[1]).toBe('focus');
    return (call?.[0] as { props?: { accessibilityLabel?: string } })?.props?.accessibilityLabel;
  };
  const frame = () => act(() => jest.advanceTimersByTime(32));
  await renderRouter('./src/app');
  await frame();
  focus.mockClear();
  await press('Sign in');
  await frame();
  expect(focus).toHaveBeenCalledTimes(1);
  expect(lastFocus()).toBe('Loading your account');
  await press('Back');
  await frame();
  expect(lastFocus()).toBe('Sign in');
  focus.mockClear();
  await press('Sign in');
  await finishPreview();
  await frame();
  expect(focus).toHaveBeenCalledTimes(2);
  expect(lastFocus()).toBe('Account loaded');
});

test('pending work requires explicit discard and cancelling keeps the preview open', async () => {
  await renderRouter('./src/app', { initialUrl: '/account' });
  await press('Save example entry');
  expect(screen.getByText(/waiting to sync/)).toBeVisible();
  storage.signOut.mockResolvedValueOnce('pending').mockResolvedValueOnce('pending');
  await press('Sign out');
  expect(screen.getByRole('header', { name: /One entry has not synced/ })).toBeVisible();
  await press('Keep data and stay signed in');
  expect(screen.getByText(/waiting to sync/)).toBeVisible();
  expect(storage.signOut).toHaveBeenCalledTimes(1);
  expect(storage.signOut).toHaveBeenCalledWith(false);
  await press('Sign out');
  await press('Discard and sign out');
  expect(storage.signOut).toHaveBeenLastCalledWith(true);
  expect(screen).toHavePathname('/');
});

test('switching accounts hides pending work and a locked account offers retry before discard', async () => {
  storage.status.mockResolvedValueOnce('pending').mockResolvedValueOnce('locked');
  storage.signOut.mockResolvedValueOnce('locked');
  await renderRouter('./src/app', { initialUrl: '/account' });
  expect(screen.getByText(/waiting to sync/)).toBeVisible();
  await press('Switch fictional account');
  expect(screen.queryByText(/waiting to sync/)).toBeNull();
  expect(screen.getByText(/cannot unlock/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Save example entry' })).toBeNull();
  await press('Sign out');
  expect(screen.getByRole('header', { name: /may include unsynchronised entries/ })).toBeVisible();
  await press('Back');
  await press('Try again');
  expect(screen.getByText(/No pending entries/)).toBeVisible();
});
