export type NotepadEncoding = 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be';
export interface NotepadFileInfo {
  encoding?: NotepadEncoding;
  diskRevision?: string;
}
export interface NotepadSaveRequest extends NotepadFileInfo {
  filePath?: string;
  originalPath?: string;
  originalContent?: string;
  otherOpenPaths?: string[];
  content: string;
  defaultName?: string;
}
export interface NotepadFileResult extends NotepadFileInfo {
  filePath?: string;
  content?: string;
  canceled?: boolean;
  ok?: boolean;
  error?: string;
  code?: string;
}
