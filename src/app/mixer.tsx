import { Redirect } from 'expo-router';
import { NATIVE_TABS } from '../lib/nativeTabs';
import { TabScreen } from '../ui/TabScreen';

// A tab of the iPhone's system tab bar; on other platforms this address just opens the app.
export default function MixerTab() {
  return NATIVE_TABS ? <TabScreen tab="mixer" /> : <Redirect href="/" />;
}

export { ErrorScreen as ErrorBoundary } from '../ui/ErrorScreen';
