import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import { requireNativeModule, requireNativeView } from 'expo';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { File, Paths } from 'expo-file-system';
import { maxImageBytes } from '../core/files';
import { inlineImage } from '../core/media';
import { imageBytes, maxAttachments, type PickedImage } from '../core/resources';

type ClipboardResult = { data: string[] } | { error: 'read' | 'size' | 'count' };
export type ImagePasteEvent = NativeSyntheticEvent<{ pending: true } | ClipboardResult>;

const images = requireNativeModule<{
  readPhoto(uri: string): Promise<string | null>;
  readClipboardImages(): Promise<ClipboardResult>;
}>('ArgusImages');

export const ImagePasteView = requireNativeView<
  ViewProps & { onImagePaste: (event: ImagePasteEvent) => void }
>('ArgusImages');

export function pastedImages(result: ClipboardResult): PickedImage[] {
  if ('error' in result) {
    if (result.error === 'count') throw new Error('每条消息最多添加 12 项。');
    if (result.error === 'size') throw new Error('粘贴的图片合计超过 8 MB，请减少选择。');
    throw new Error('无法读取粘贴的图片，请重新复制或从相册选择。');
  }
  if (!result.data.length) throw new Error('剪贴板里没有图片。');
  return result.data.map((data, i) => ({
    kind: 'image',
    name: result.data.length > 1 ? '粘贴的图片 ' + (i + 1) : '粘贴的图片',
    uri: inlineImage(data),
  }));
}

// Only delete the private copies made by the pickers, never the original asset.
function discardCopy(uri: string) {
  try {
    const file = new File(uri);
    if (file.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/')) && file.exists) file.delete();
  } catch {
    // The system may already have evicted a cached copy.
  }
}

export type ImageSource = 'image' | 'image-file' | 'paste';

export async function pickImages(source: ImageSource, count: number): Promise<PickedImage[]> {
  const remaining = maxAttachments - count;
  if (remaining <= 0) throw new Error('每条消息最多添加 12 项。');
  if (source === 'paste') {
    return pastedImages(
      await images.readClipboardImages().catch(() => ({ error: 'read' }) as const),
    );
  }
  if (source === 'image-file') {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) return [];
    const asset = result.assets[0]!;
    try {
      const file = new File(asset.uri);
      if (file.size > maxImageBytes) throw new Error('请选择 8 MB 以内的图片。');
      return [{ kind: 'image', name: asset.name, uri: inlineImage(await file.base64()) }];
    } finally {
      discardCopy(asset.uri);
    }
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: false,
    allowsMultipleSelection: remaining > 1,
    selectionLimit: remaining,
    orderedSelection: true,
    quality: 1,
  }).catch(() => {
    throw new Error('无法从相册读取图片，请重试或从文件选取。');
  });
  if (result.canceled) return [];
  const photos: PickedImage[] = [];
  try {
    // Process the originals one at a time to bound peak memory on phones.
    let bytes = 0;
    for (const asset of result.assets) {
      const data = await images.readPhoto(asset.uri).catch(() => null);
      if (!data) throw new Error('无法读取所选照片，请换一张图片。');
      const uri = inlineImage(data);
      bytes += imageBytes(uri);
      if (bytes > maxImageBytes) throw new Error('所选图片合计超过 8 MB，请减少选择。');
      photos.push({ kind: 'image', name: asset.fileName || '相册图片', uri });
    }
    return photos;
  } finally {
    result.assets.forEach((asset) => discardCopy(asset.uri));
  }
}
