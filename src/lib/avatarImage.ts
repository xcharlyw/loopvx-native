import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';

const MAX_BYTES = 1024 * 1024;

/** Native: no image scaling module in this build, so the picture is uploaded as it is (max 1 MB). */
export async function pickAvatarImage(): Promise<{ data: ArrayBuffer; type: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'image/webp'], multiple: false, copyToCacheDirectory: true });
  if (result.canceled || !result.assets[0]) return null;
  const picked = result.assets[0];
  if ((picked.size ?? 0) > MAX_BYTES) throw new Error('Das Bild ist größer als 1 MB. Wähle ein kleineres Bild oder setze es im Browser.');
  const type = picked.mimeType && /^image\/(jpeg|png|webp)$/.test(picked.mimeType) ? picked.mimeType : 'image/jpeg';
  return { data: await new File(picked.uri).arrayBuffer(), type };
}
