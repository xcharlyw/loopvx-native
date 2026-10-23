import * as DocumentPicker from 'expo-document-picker';
import { coverCrop } from './avatarMath';

/** Pick a picture and make a 256 x 256 JPEG of its centre (a phone photo is several MB, the bucket takes 1 MB). */
export async function pickAvatarImage(): Promise<{ data: Blob; type: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'image/*', multiple: false });
  if (result.canceled || !result.assets[0]) return null;
  const picked = result.assets[0];
  const file: Blob = picked.file ?? (await (await fetch(picked.uri)).blob());
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Dieses Bildformat kann der Browser nicht lesen (bitte JPG oder PNG)');
  }
  const size = 256;
  const c = coverCrop(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas.getContext('2d')!.drawImage(bitmap, c.x, c.y, c.size, c.size, 0, 0, size, size);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Bild konnte nicht verkleinert werden');
  return { data: blob, type: 'image/jpeg' };
}
