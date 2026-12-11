import { Redirect } from 'expo-router';

// Not a main button any more (the five are Studio, Library, Create, Packs, Community): the mixer and the session grid are part of Studio.
export default function StudioRedirect() {
  return <Redirect href="/" />;
}

export { ErrorScreen as ErrorBoundary } from '../ui/ErrorScreen';
