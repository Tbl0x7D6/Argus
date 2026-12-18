import { Directory, File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import type { Client } from '../core/rpc';
import { ConnectionError } from '../core/transport';
import {
  downloadRemote,
  exportName,
  type ExportSource,
  type DownloadStatus,
} from '../core/download';
import { inlineImage } from '../core/media';
import { exportFile } from './native';

const cache = () => new Directory(Paths.cache, 'ArgusDownloads');

// If the OS terminated Argus while a picker was open, only discard our
// private staging directories. Saved copies belong to the user's provider.
export function clearAbandonedExports() {
  try {
    const root = cache();
    if (!root.exists) return;
    for (const dir of root.list()) {
      if (dir instanceof Directory && /^[a-f\d-]{36}$/i.test(dir.name)) dir.delete();
    }
  } catch {
    /* cache may already have been purged */
  }
}

export async function saveFile(
  source: ExportSource,
  client: Client | undefined,
  signal: AbortSignal,
  update: (value: DownloadStatus) => void,
) {
  const name = exportName(source);
  const folder = new Directory(cache(), randomUUID());
  const report = (bytes: number, total?: number, saving = false) =>
    update({ name, bytes, total, saving });
  report(0);
  try {
    folder.create({ intermediates: true });
    // Paths.join already escapes file names. Derive the native path from the
    // same File so Chinese names, spaces, # and literal % round-trip once.
    const file = new File(folder, name);
    if (!file.uri.startsWith('file://')) throw new ConnectionError('localFile');
    const local = decodeURIComponent(file.uri.slice('file://'.length));
    let bytes: number;
    if ('image' in source) {
      const data = inlineImage(source.image).split(',')[1]!;
      await file.write(data, { encoding: 'base64' });
      bytes = file.size;
    } else {
      if (!client) throw new ConnectionError('closed');
      bytes = await downloadRemote(
        client,
        source.path,
        local,
        Paths.availableDiskSpace,
        signal,
        report,
      );
    }
    if (signal.aborted) throw new ConnectionError('cancelled');
    report(bytes, bytes, true);
    // Keep the cache until the system either confirms a copy or cancels.
    return await exportFile(local);
  } finally {
    try {
      if (folder.exists) folder.delete();
    } catch {
      /* reclaimed on the next cold launch */
    }
  }
}
