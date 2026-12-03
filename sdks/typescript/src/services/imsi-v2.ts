import { MpesaApiClient } from "../client/client.js";
import type { IMSIV2Request, IMSIV2Response } from "../types/index.js";

/**
 * Repository-derived IMSI V2 lookup.
 *
 * Calls `/imsi-lookup/v1/checkATI` and returns the hashed-only V2 response. It is
 * deliberately separate from {@link IMSIService}: the V1 operation uses
 * `/imsi/v1/checkATI` and returns age/swap fields, and the two surfaces must not
 * be aliased to each other.
 */
export class IMSIV2Service {
  constructor(private readonly client: MpesaApiClient) {}

  async query(request: IMSIV2Request): Promise<IMSIV2Response> {
    return this.client.post<IMSIV2Response>(
      this.client.getEndpoint("IMSI_V2"),
      request,
    );
  }
}
