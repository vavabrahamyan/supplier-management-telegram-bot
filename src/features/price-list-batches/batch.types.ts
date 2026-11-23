export interface BatchFile {
  telegramUniqueId: string;
  telegramFileId: string;
  filename: string;
  mimeType: string;
  size: number;
}
export interface BatchVersion {
  id: number;
  supplierId: number;
  brand: string;
  folderId: string;
  folderName: string;
  status: 'uploading' | 'current' | 'archived';
}
