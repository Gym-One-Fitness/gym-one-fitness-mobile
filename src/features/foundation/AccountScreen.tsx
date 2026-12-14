import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { accountStorage, type StorageStatus } from '@/database/accountStorage';
import { Button } from '@/ui/Button';

import { ShellScreen } from './ShellScreen';

const first = '01a27100-0000-7000-8000-000000000001';
const second = '01a27100-0000-7000-8000-000000000002';

const messages = {
  loading: 'Checking encrypted storage…',
  empty: 'No pending entries on this device.',
  pending: 'One example entry is waiting to sync. This preview never uploads it.',
  locked: 'This device cannot unlock the saved data. Try again before discarding it.',
  error: 'Couldn’t access local storage. Try again.',
};

type Props = { onExit: () => void };
type Operation = 'status' | 'save' | 'signOut' | 'discard';

export function AccountScreen({ onExit }: Props) {
  const [id, setId] = useState(first);
  return (
    <FictionalAccount
      key={id}
      id={id}
      onSwitch={() => setId(id === first ? second : first)}
      onExit={onExit}
    />
  );
}

function FictionalAccount({ id, onSwitch, onExit }: Props & { id: string; onSwitch: () => void }) {
  const [status, setStatus] = useState<StorageStatus | 'loading' | 'error'>('loading');
  const [confirm, setConfirm] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const storage = accountStorage('preview', id);
    void storage.status().then(setStatus, () => setStatus('error'));
    return () => { mounted.current = false; };
  }, [id]);

  async function run(operation: Operation) {
    if (busy.current) return;
    busy.current = true;
    setStatus('loading');
    setConfirm(false);
    try {
      const storage = accountStorage('preview', id);
      const result = operation === 'status' ? await storage.status()
        : operation === 'save' ? await storage.saveExample()
          : await storage.signOut(operation === 'discard');
      if (!mounted.current) return;
      if (result === 'signedOut') return onExit();
      setStatus(result);
      setConfirm(operation === 'signOut');
    } catch {
      setStatus('error');
    } finally {
      busy.current = false;
    }
  }

  if (confirm) {
    const warning = status === 'locked'
      ? 'Saved data is locked and may include unsynchronised entries.'
      : 'One entry has not synced.';
    return (
      <ShellScreen
        title="Check before signing out"
        error={`${warning} Signing out will permanently delete this account’s local data.`}
        action="Keep data and stay signed in"
        onPress={() => setConfirm(false)}
        onBack={() => setConfirm(false)}
      >
        <Button variant="secondary" label="Discard and sign out" onPress={() => run('discard')} />
      </ShellScreen>
    );
  }

  const loading = status === 'loading';
  return (
    <ShellScreen
      title="Account loaded"
      description="This fictional account is for testing only."
      onBack={onExit}
    >
      <View className="gap-xs rounded-2xl bg-surface p-md">
        <Text className="text-label text-text">Account ID</Text>
        <Text selectable className="text-body text-muted">{id}</Text>
        <Text accessibilityLiveRegion="polite" className="text-body text-text">
          {messages[status]}
        </Text>
      </View>
      <View className="gap-sm">
        {status === 'empty' && (
          <Button variant="secondary" label="Save example entry" onPress={() => run('save')} />
        )}
        {(status === 'locked' || status === 'error') && (
          <Button variant="secondary" label="Try again" onPress={() => run('status')} />
        )}
        <Button variant="secondary" label="Switch fictional account" disabled={loading} onPress={onSwitch} />
        <Button label="Sign out" busy={loading} onPress={() => run('signOut')} />
      </View>
    </ShellScreen>
  );
}
