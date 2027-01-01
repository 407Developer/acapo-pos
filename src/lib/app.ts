import { Capacitor } from '@capacitor/core';

const site = process.env.NEXT_PUBLIC_API_URL ?? '';

export const apiUrl = (path: string) => site + path;

export const siteUrl = () => site || window.location.origin;

function toBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function shareFile(name: string, blob: Blob) {
  const [{ Directory, Filesystem }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);
  const { uri } = await Filesystem.writeFile({
    path: name,
    data: await toBase64(blob),
    directory: Directory.Cache,
  });
  await Share.share({ files: [uri] }).catch((error) => {
    if (!/cancel/i.test(error.message)) throw error;
  });
}

export async function saveFile(name: string, blob: Blob) {
  if (Capacitor.isNativePlatform()) return shareFile(name, blob);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
