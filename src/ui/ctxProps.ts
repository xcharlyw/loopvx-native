import { Platform } from 'react-native';
import type { CtxKind } from '../lib/contextMenu';

/** Marks a view as a target of the context menu (web: `data-ctx` / `data-ctxid`, read by `ContextMenuHost`). */
export function ctxProps(kind: CtxKind, id: string): object {
  return Platform.OS === 'web' ? { dataSet: { ctx: kind, ctxid: id } } : {};
}
