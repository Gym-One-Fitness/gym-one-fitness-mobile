import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { Button } from '@/ui/Button';
import { TextField } from '@/ui/TextField';
import { useAppearance } from '@/ui/theme';
import { focus, themes } from '@/ui/tokens.json';

afterEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  useAppearance.getState().select('system');
});

test('the same control stays present but cannot fire while busy or disabled', async () => {
  const onPress = jest.fn();
  const { rerender } = await render(<Button label="Continue" onPress={onPress} />);
  const button = screen.getByRole('button', { name: 'Continue' });
  await fireEvent.press(button);
  await rerender(<Button label="Continue" onPress={onPress} busy />);
  expect(screen.getByRole('button', { name: 'Continue', busy: true })).toBe(button);
  expect(button).toBeDisabled();
  await fireEvent.press(button);
  await rerender(<Button label="Continue" onPress={onPress} disabled />);
  expect(screen.getByText('Unavailable')).toBeVisible();
  await fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test.each(['light', 'dark'] as const)('field focus and validation in %s mode', async mode => {
  useAppearance.getState().select(mode);
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const onChangeText = jest.fn();
  const props = { label: 'Repetitions', hint: 'Use whole numbers', value: '0', onChangeText };
  const { rerender } = await render(<TextField {...props} />);
  const field = screen.getByLabelText(props.label);
  expect(field).toBe(screen.getByHintText(props.hint));
  await fireEvent(field, 'focus');
  expect(field).toHaveStyle({
    outlineWidth: focus.width,
    outlineOffset: focus.offset,
    outlineColor: themes[mode].focus,
  });

  const error = 'Enter at least one repetition';
  await rerender(<TextField {...props} error={error} />);
  expect(field).toHaveDisplayValue('0');
  expect(screen.getByHintText(error)).toBe(field);
  expect(screen.getByText(`Error. ${error}`)).toBeVisible();
  await rerender(<TextField {...props} error={error} />);
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith(error);
  await fireEvent.changeText(field, '8');
  expect(onChangeText).toHaveBeenCalledWith('8');
  await fireEvent(field, 'blur');
  expect(field).not.toHaveStyle({ outlineWidth: focus.width });
});
