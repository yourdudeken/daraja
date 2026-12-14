import { MpesaApiClient } from "../client/client.js";
import { ValidationError } from "../errors/index.js";
import {
  BillManagerOptInRequest,
  BillManagerOptInResponse,
  BillManagerSingleInvoiceRequest,
  BillManagerBulkInvoiceRequest,
  BillManagerReconciliationRequest,
  BillManagerCancelSingleRequest,
  BillManagerCancelBulkRequest,
  BillManagerChangeOptInRequest,
  BillManagerResponse,
} from "../types/index.js";

export class BillManagerService {
  constructor(
    private readonly client: MpesaApiClient,
    private readonly appKey?: string,
  ) {}

  /**
   * Resolve the mandatory Bill Manager `appKey` header. Bill Manager
   * authenticates with this header on every request, so a missing key fails
   * before any network attempt instead of sending an unauthenticated request
   * (FR-05, AC-09).
   */
  private headers(): Record<string, string> {
    if (!this.appKey || !this.appKey.trim()) {
      throw new ValidationError(
        "Bill Manager appKey is required; set billManagerAppKey in the configuration",
      );
    }
    return { appKey: this.appKey };
  }

  async optIn(request: BillManagerOptInRequest): Promise<BillManagerOptInResponse> {
    const headers = this.headers();
    return this.client.post<BillManagerOptInResponse>(
      this.client.getEndpoint("BILL_MANAGER_OPTIN"), request, undefined, headers,
    );
  }

  async sendSingleInvoice(request: BillManagerSingleInvoiceRequest): Promise<BillManagerResponse> {
    const headers = this.headers();
    return this.client.post<BillManagerResponse>(
      this.client.getEndpoint("BILL_MANAGER_SINGLE_INVOICE"), request, undefined, headers,
    );
  }

  async sendBulkInvoice(request: BillManagerBulkInvoiceRequest): Promise<BillManagerResponse> {
    const headers = this.headers();
    return this.client.post<BillManagerResponse>(
      this.client.getEndpoint("BILL_MANAGER_BULK_INVOICE"), request, undefined, headers,
    );
  }

  async reconciliation(request: BillManagerReconciliationRequest): Promise<BillManagerResponse> {
    const headers = this.headers();
    return this.client.post<BillManagerResponse>(
      this.client.getEndpoint("BILL_MANAGER_RECONCILIATION"), request, undefined, headers,
    );
  }

  async cancelSingleInvoice(request: BillManagerCancelSingleRequest): Promise<BillManagerResponse> {
    const headers = this.headers();
    return this.client.post<BillManagerResponse>(
      this.client.getEndpoint("BILL_MANAGER_CANCEL_SINGLE"), request, undefined, headers,
    );
  }

  async cancelBulkInvoices(request: BillManagerCancelBulkRequest): Promise<BillManagerResponse> {
    const headers = this.headers();
    return this.client.post<BillManagerResponse>(
      this.client.getEndpoint("BILL_MANAGER_CANCEL_BULK"), request, undefined, headers,
    );
  }

  async changeOptIn(request: BillManagerChangeOptInRequest): Promise<BillManagerResponse> {
    const headers = this.headers();
    return this.client.post<BillManagerResponse>(
      this.client.getEndpoint("BILL_MANAGER_CHANGE_OPTIN"), request, undefined, headers,
    );
  }
}
