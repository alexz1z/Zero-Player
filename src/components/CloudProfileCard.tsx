import React, {useState} from 'react';
import {TextInput, View} from 'react-native';
import {Toast} from '../platform/feedback';
import AppText from './ui/Text';
import Button from './ui/Button';
import SettingsSection from './ui/SettingsSection';
import {useM3Colors} from '../theme/M3PaletteContext';
import {
  createCloudProfile,
  getCloudProfileSession,
  isCloudProfileConfigured,
  loginCloudProfile,
  logoutCloudProfile,
  pullCloudProfile,
  pushCloudProfile,
  type CloudProfileSession,
} from '../lib/sync/cloudProfileSync';

export default function CloudProfileCard() {
  const colors = useM3Colors();
  const configured = isCloudProfileConfigured();
  const [session, setSession] = useState<CloudProfileSession | null>(() =>
    getCloudProfileSession(),
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const handleCreate = () => {
    if (busy) return;
    setBusy(true);
    createCloudProfile(username, password)
      .then(created => {
        setSession(created);
        setUsername('');
        setPassword('');
        Toast.show(`Profile "${created.username}" created`, Toast.SHORT);
      })
      .catch(err => {
        Toast.show(
          err instanceof Error ? err.message : 'Failed to create profile',
          Toast.LONG,
        );
      })
      .finally(() => setBusy(false));
  };

  const handleLogin = () => {
    if (busy) return;
    setBusy(true);
    loginCloudProfile(username, password)
      .then(loggedIn => {
        setSession(loggedIn);
        setUsername('');
        setPassword('');
        Toast.show(`Logged in as ${loggedIn.username}`, Toast.SHORT);
      })
      .catch(err => {
        Toast.show(
          err instanceof Error ? err.message : 'Login failed',
          Toast.LONG,
        );
      })
      .finally(() => setBusy(false));
  };

  const handleSyncNow = () => {
    if (busy) return;
    setBusy(true);
    pullCloudProfile()
      .then(() => pushCloudProfile())
      .then(() => {
        setSession(getCloudProfileSession());
        Toast.show('Synced across devices', Toast.SHORT);
      })
      .catch(() => {
        Toast.show('Sync failed', Toast.SHORT);
      })
      .finally(() => setBusy(false));
  };

  const handleLogout = () => {
    logoutCloudProfile();
    setSession(null);
    Toast.show('Logged out of Cloud Profile', Toast.SHORT);
  };

  return (
    <SettingsSection title="Cloud Profile">
      <View style={{padding: 16, gap: 12}}>
        {session ? (
          <>
            <AppText role="titleMedium" style={{color: colors.onSurface}}>
              Signed in as {session.username}
            </AppText>
            <AppText
              role="bodyMedium"
              style={{color: colors.onSurfaceVariant}}>
              Continue watching, playback timestamps, watchlist, and extensions
              sync automatically when you pause, exit the player, or open the app
              on another device.
            </AppText>
            {session.lastSyncedAt ? (
              <AppText
                role="labelMedium"
                style={{color: colors.onSurfaceVariant}}>
                Last synced:{' '}
                {new Date(session.lastSyncedAt).toLocaleTimeString()}
              </AppText>
            ) : null}
            <View style={{flexDirection: 'row', gap: 10, marginTop: 4}}>
              <View style={{flex: 1}}>
                <Button
                  variant="filled"
                  disabled={busy}
                  onPress={handleSyncNow}>
                  {busy ? 'Syncing...' : 'Sync Now'}
                </Button>
              </View>
              <View style={{flex: 1}}>
                <Button
                  variant="tonal"
                  disabled={busy}
                  onPress={handleLogout}>
                  Logout
                </Button>
              </View>
            </View>
          </>
        ) : (
          <>
            <AppText
              role="bodyMedium"
              style={{color: colors.onSurfaceVariant}}>
              Create a profile or log in with the same username and password on
              your other devices to sync playback progress, continue watching,
              watchlist, and extensions.
            </AppText>
            {!configured ? (
              <AppText role="labelMedium" style={{color: colors.error}}>
                Cloud sync token not configured in this build.
              </AppText>
            ) : null}
            <TextInput
              value={username}
              onChangeText={setUsername}
              placeholder="Username"
              placeholderTextColor={colors.onSurfaceVariant}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy && configured}
              style={{
                backgroundColor: colors.surfaceContainerHighest,
                color: colors.onSurface,
                borderColor: colors.outlineVariant,
                borderWidth: 1,
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 12,
                fontSize: 15,
              }}
            />
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder="Password"
              placeholderTextColor={colors.onSurfaceVariant}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy && configured}
              style={{
                backgroundColor: colors.surfaceContainerHighest,
                color: colors.onSurface,
                borderColor: colors.outlineVariant,
                borderWidth: 1,
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 12,
                fontSize: 15,
              }}
            />
            <View style={{flexDirection: 'row', gap: 10, marginTop: 4}}>
              <View style={{flex: 1}}>
                <Button
                  variant="filled"
                  disabled={busy || !configured}
                  onPress={handleLogin}>
                  {busy ? 'Please wait...' : 'Login'}
                </Button>
              </View>
              <View style={{flex: 1}}>
                <Button
                  variant="tonal"
                  disabled={busy || !configured}
                  onPress={handleCreate}>
                  Create Profile
                </Button>
              </View>
            </View>
          </>
        )}
      </View>
    </SettingsSection>
  );
}
