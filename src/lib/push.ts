// Native app: no Web Push (it would need expo-notifications and a development build). The web build uses push.web.ts.
import { PUSH_HINT, type PushStatus } from './pushMath';

export { PUSH_HINT, type PushStatus };

export async function pushStatus(): Promise<PushStatus> {
  return 'unsupported';
}

export async function enablePush(): Promise<PushStatus> {
  return 'unsupported';
}

export async function disablePush(): Promise<void> {}

export function watchNotificationTaps(_open: (roomId: string) => void): void {}
