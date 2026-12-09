/** A file the user opened in the Google Picker. Native has no Picker; the document picker is used instead. */
export interface PickedDriveFile {
  id: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
}

/** Native stub: the web build is the only one that can open the Google Picker. */
export async function pickWithGooglePicker(_accessToken: string, _appId: string): Promise<PickedDriveFile[] | null> {
  return null;
}
