export interface CurlExecuteRequest {
  id: string;
  rawCommand: string;
  sensitiveKey?: string;
}

export interface CurlExecuteResponse {
  id: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  time: number;
  size: number;
  parsed?: CurlParsed;
  bodyNotice?: string;
  /** Native cURL exit status, independent of the HTTP status. */
  exitCode?: number;
  error?: string;
}

export interface CurlParsed {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  flags: string[];
  removedHeaders?: string[];
}
