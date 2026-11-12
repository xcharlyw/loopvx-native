import { App } from '../ui/App';
import { NATIVE_TABS } from '../lib/nativeTabs';
import { TabScreen } from '../ui/TabScreen';

// iPhone: the first tab of the system tab bar (Arrange); everywhere else the one-screen app.
export default function Index() {
  return NATIVE_TABS ? <TabScreen tab="arrange" /> : <App />;
}

// expo-router renders this instead of the screen when rendering throws.
export { ErrorScreen as ErrorBoundary } from '../ui/ErrorScreen';
