import { call } from './ipc';
import type { SavedImage } from './types';

export const savePastedImage = (docPath: string, dataBase64: string, ext: string) =>
  call<SavedImage>('save_pasted_image', { docPath, data: dataBase64, ext });

export const allowAssetDir = (dir: string) => call<void>('allow_asset_dir', { dir });

/** 覆盖写回压缩后的图片字节（功能组5-20）：前端 Canvas 重编码后的 Base64 原地覆盖既有图片文件 */
export const writeImageBytes = (targetPath: string, dataBase64: string) =>
  call<void>('write_image_bytes', { targetPath, data: dataBase64 });

/** 读取本地图片为 data URI（功能组5-20）：「本地 → Base64 内嵌」互转读字节用 */
export const imageToBase64 = (absPath: string) =>
  call<string>('image_to_base64', { absPath });
