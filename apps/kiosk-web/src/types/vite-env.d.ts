/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
}

interface Window {
  AVBP_CONFIG?: {
    /** Short-lived tenant token supplied by the trusted kiosk host at runtime. */
    tenantToken?: string;
  };
}
