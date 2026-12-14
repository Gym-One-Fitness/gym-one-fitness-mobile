import { act, fireEvent, renderRouter, screen, testRouter } from 'expo-router/testing-library';

function press(name: string) {
  return fireEvent.press(screen.getByRole('button', { name }));
}

async function finishPreview() {
  await act(() => jest.advanceTimersByTime(2000));
}

afterEach(() => {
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
