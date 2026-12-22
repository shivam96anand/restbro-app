export type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'HEAD'
  | 'OPTIONS';

export interface KeyValuePair {
  key: string;
  value: string;
  enabled: boolean;
}

export type RequestMode = 'rest' | 'soap';

export interface SoapRequestConfig {
  version: '1.1' | '1.2';
  action?: string;
}

export interface SoapCertEntry {
  source: 'text' | 'file';
  content: string; // PEM text for certs/keys, base64 for PFX/P12 binary
  filePath?: string; // display only
}

export interface SoapCerts {
  mode: 'jks' | 'pem';
  // JKS mode
  keystoreJks?: string; // base64-encoded .jks binary
  keystoreSource?: 'text' | 'file';
  keystorePassword?: string;
  keystoreFilePath?: string; // display only (file mode)
  truststoreJks?: string; // base64-encoded .jks binary
  truststoreSource?: 'text' | 'file';
  truststorePassword?: string;
  truststoreFilePath?: string; // display only (file mode)
  // PEM mode
  clientCert?: SoapCertEntry;
  clientKey?: SoapCertEntry;
  caCert?: SoapCertEntry;
  pfx?: SoapCertEntry; // base64-encoded binary
  passphrase?: string;
}

export interface FormDataField {
  key: string;
  value: string; // text value or file path
  type: 'text' | 'file';
  enabled: boolean;
  fileName?: string; // original filename for display
  contentType?: string; // MIME type for file fields
}

export interface ApiRequest {
  id: string;
  name: string;
  method: HttpMethod;
  url: string;
  params?: KeyValuePair[] | Record<string, string>; // Support both formats for backward compatibility
  headers: KeyValuePair[] | Record<string, string>; // Support both formats for backward compatibility
  body?: {
    type: 'none' | 'json' | 'raw' | 'form-data' | 'form-urlencoded';
    content: string;
    format?: 'json' | 'xml' | 'yaml' | 'text' | 'form-urlencoded' | 'form-data';
    contentType?: string;
    formDataFields?: FormDataField[];
  };
  auth?: {
    type: 'none' | 'basic' | 'bearer' | 'api-key' | 'oauth2';
    config: Record<string, string>;
  };
  soap?: SoapRequestConfig;
  soapCerts?: SoapCerts;
  /**
   * Send-time development exception. Main prompts for the resolved HTTPS
   * host and never follows redirects. Never persist this option.
   */
  allowInsecureTls?: boolean;
  /**
   * Send the body even though the method (GET/HEAD) has no defined body
   * semantics. Off by default because many proxies and servers drop or reject
   * such requests, which makes them behave differently from plain `curl`.
   */
  allowBodyOnBodylessMethod?: boolean;
  variables?: Record<string, string>; // request-local variables
  collectionId?: string; // track which collection/folder this request belongs to
}

export interface ApiResponse {
  /** Synthetic responses carry no HTTP status from the target. */
  clientFailure?: 'validation' | 'timeout' | 'network' | 'decoding';
  certificateError?: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  time: number;
  size: number;
  timestamp: number; // Unix timestamp in milliseconds when response was received
  /**
   * Set to true when the response body was cut off because it exceeded the
   * configured size limit. The renderer should surface a non-destructive
   * banner instead of mutating `body` (mutation would corrupt JSON/XML).
   */
  truncated?: boolean;
  /** Original (uncompressed) body size when `truncated` is true. */
  truncatedSize?: number;
  /**
   * Id of this body in the main-process response body store. Persisted copies
   * of large responses carry only this reference and an empty `body`.
   */
  bodyRef?: string;
}
