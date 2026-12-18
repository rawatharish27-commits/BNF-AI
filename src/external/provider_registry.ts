export type ExternalProviderId =
  | "ANGEL_ONE_SMARTAPI"
  | "LOCAL_FILE_FEED"
  | "MANUAL_INGEST"
  | "UPSTOX_MARKET_DATA";

export interface ExternalProviderDescriptor {
  id: ExternalProviderId;
  display_name: string;
  supports_gift_nifty: boolean;
  supports_macro: boolean;
  requires_separate_auth: boolean;
  capability_note: string;
}

export const EXTERNAL_PROVIDER_REGISTRY: Record<ExternalProviderId, ExternalProviderDescriptor> = {
  ANGEL_ONE_INSTRUMENT_CHECK: undefined as never,
  ANGEL_ONE_SMARTAPI: {
    id: "ANGEL_ONE_SMARTAPI",
    display_name: "Angel One SmartAPI",
    supports_gift_nifty: false,
    supports_macro: false,
    requires_separate_auth: false,
    capability_note:
      "Angel One SmartAPI covers NSE/NFO/BSE/MCX domestic instruments; GIFT NIFTY is only marked supported if explicitly present in verified OpenAPIScripMaster.",
  },
  LOCAL_FILE_FEED: {
    id: "LOCAL_FILE_FEED",
    display_name: "Workspace Local JSON Feed (BNF_GIFT_NIFTY_FILE / BNF_MACRO_FEED_FILE)",
    supports_gift_nifty: true,
    supports_macro: true,
    requires_separate_auth: false,
    capability_note: "Reads validated JSON payloads confined inside the project workspace.",
  },
  MANUAL_INGEST: {
    id: "MANUAL_INGEST",
    display_name: "Authorized In-Memory Feed Ingest (/external-feeds/ingest)",
    supports_gift_nifty: true,
    supports_macro: true,
    requires_separate_auth: false,
    capability_note: "Accepts validated live adapter pushes without fabricating missing metrics.",
  },
  UPSTOX_MARKET_DATA: {
    id: "UPSTOX_MARKET_DATA",
    display_name: "Upstox Market Data API (Optional External Provider)",
    supports_gift_nifty: true,
    supports_macro: true,
    requires_separate_auth: true,
    capability_note:
      "Requires dedicated Upstox authorization token (UPSTOX_ACCESS_TOKEN); Angel One credentials do not substitute for Upstox auth.",
  },
} as Record<ExternalProviderId, ExternalProviderDescriptor>;

// Clean remove unused placeholder key safely
delete (EXTERNAL_PROVIDER_REGISTRY as Record<string, unknown>).ANGEL_ONE_INSTRUMENT_CHECK;

export function getExternalProviderRegistryList(): ExternalProviderDescriptor[] {
  return Object.values(EXTERNAL_PROVIDER_REGISTRY);
}
