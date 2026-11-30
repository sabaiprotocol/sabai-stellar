import { Buffer } from "buffer";
import { Client as ContractClient, Spec as ContractSpec, } from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";
if (typeof window !== "undefined") {
    //@ts-ignore Buffer exists
    window.Buffer = window.Buffer || Buffer;
}
/**
 * Codes are unique across every contract in this deployment (registry 1xx,
 * share-token 2xx, sale 3xx, exchange 4xx, rewards 5xx). A cross-contract
 * call surfaces the INNER contract's code, and a shared numbering is what
 * lets the UI turn that code into the right sentence instead of guessing
 * from whichever contract it happened to call.
 */
export const Errors = {
    /**
     * Trading is switched off by the admin (`set_available(false)`).
     */
    401: { message: "ExchangeNotAvailable" },
    /**
     * `amount` must be a positive whole number of shares.
     */
    402: { message: "InvalidAmount" },
    /**
     * `rate` must sit inside the `[min_rate, max_rate]` band.
     */
    403: { message: "RateOutOfBand" },
    /**
     * No active order with this id (never existed, filled, or cancelled).
     */
    404: { message: "OrderNotFound" },
    /**
     * Buying from your own order is pointless, and blocked.
     */
    405: { message: "OwnOrder" },
    /**
     * Requested more shares than the order still holds.
     */
    406: { message: "ExceedsOrderSize" },
    /**
     * Only the seller who placed the order may cancel it this way.
     */
    407: { message: "NotOrderSeller" },
    /**
     * The buyer is not cleared by the compliance registry.
     */
    408: { message: "NotWhitelisted" },
    /**
     * amount * rate overflowed i128. Practically unreachable, checked anyway.
     */
    409: { message: "Overflow" },
    /**
     * Constructor got an invalid config value (rate band or commission).
     */
    410: { message: "InvalidConfig" },
    /**
     * The order's seller is no longer cleared by the registry, so the fill
     * would pay proceeds to a revoked address. Their escrow stays frozen
     * until the KYC provider admits them again.
     */
    411: { message: "SellerNotWhitelisted" },
    /**
     * The book already holds the most open orders it will carry.
     */
    412: { message: "BookFull" },
    /**
     * This seller already has the most open orders one address may have.
     */
    413: { message: "TooManyOrders" },
    /**
     * Nothing is being held for this address from a force-closed order.
     */
    414: { message: "NothingHeld" }
};
/**
 * Named apart from each contract's own `Error` so the two never collide in
 * the contract spec the bindings are generated from.
 *
 * 9xx is reserved for governance in every contract of this deployment
 * (registry 1xx, share-token 2xx, sale 3xx, exchange 4xx, rewards 5xx), so a
 * code arriving from a cross-contract call still says what happened without
 * the caller having to know which contract produced it.
 */
export const AccessError = {
    /**
     * The caller holds neither the admin nor the operator role.
     */
    901: { message: "NotAuthorized" },
    /**
     * `accept_admin` was called with no handover in progress.
     */
    902: { message: "NoHandoverPending" }
};
export class Client extends ContractClient {
    options;
    static async deploy(
    /** Constructor/Initialization Args for the contract's `__constructor` method */
    { admin, share_token, payment_token, registry, fee_to, commission_bps, min_rate, max_rate }, 
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options) {
        return ContractClient.deploy({ admin, share_token, payment_token, registry, fee_to, commission_bps, min_rate, max_rate }, options);
    }
    constructor(options) {
        super(new ContractSpec(["AAAAAQAAAGRBbiBvcGVuIHNlbGwgb3JkZXIuIGByZW1haW5pbmdgIHNocmlua3Mgb24gcGFydGlhbCBmaWxsczsgdGhlIG9yZGVyIGlzCmRlbGV0ZWQgd2hlbiBpdCByZWFjaGVzIHplcm8uAAAAAAAAAAVPcmRlcgAAAAAAAAYAAAAZU2hhcmVzIG9yaWdpbmFsbHkgbGlzdGVkLgAAAAAAAAZhbW91bnQAAAAAAAsAAAArTGVkZ2VyIHRpbWVzdGFtcCB3aGVuIHRoZSBvcmRlciB3YXMgcGxhY2VkLgAAAAAKY3JlYXRlZF9hdAAAAAAABgAAAAAAAAACaWQAAAAAAAYAAAA5UHJpY2Ugb2YgT05FIHNoYXJlIGluIG1pbmltYWwgdW5pdHMgb2YgdGhlIHBheW1lbnQgdG9rZW4uAAAAAAAABHJhdGUAAAALAAAAJVNoYXJlcyBzdGlsbCBhdmFpbGFibGUgaW4gdGhpcyBvcmRlci4AAAAAAAAJcmVtYWluaW5nAAAAAAAACwAAAAAAAAAGc2VsbGVyAAAAAAAT",
            "AAAAAAAAAE9TaGFyZXMgaGVsZCBmb3IgYHNlbGxlcmAgZnJvbSBmb3JjZS1jbG9zZWQgb3JkZXJzLCB3YWl0aW5nIGZvcgpgd2l0aGRyYXdfaGVsZGAuAAAAAARoZWxkAAAAAQAAAAAAAAAGc2VsbGVyAAAAAAATAAAAAQAAAAs=",
            "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAABM=",
            "AAAAAAAAACJBIHNpbmdsZSBvcGVuIG9yZGVyLCBpZiBpdCBleGlzdHMuAAAAAAAFb3JkZXIAAAAAAAABAAAAAAAAAAhvcmRlcl9pZAAAAAYAAAABAAAD6AAAB9AAAAAFT3JkZXIAAAA=",
            "AAAAAAAAAAAAAAAGZmVlX3RvAAAAAAAAAAAAAQAAABM=",
            "AAAAAAAAAGFFdmVyeSBvcGVuIG9yZGVyLCBvbGRlc3QgZmlyc3QuIEJvdW5kZWQgYnkgYE1BWF9PUEVOX09SREVSU2AsIHNvIHRoZQp3aG9sZSBib29rIGZpdHMgaW4gb25lIGNhbGwuAAAAAAAABm9yZGVycwAAAAAAAAAAAAEAAAPqAAAH0AAAAAVPcmRlcgAAAA==",
            "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAAA",
            "AAAAAAAAAAAAAAAIbWF4X3JhdGUAAAAAAAAAAQAAAAs=",
            "AAAAAAAAAAAAAAAIbWluX3JhdGUAAAAAAAAAAQAAAAs=",
            "AAAAAAAAADxUaGUgaG90IGtleSB0aGF0IG1heSBoYWx0IHRyYWRpbmcgYW5kIGZvcmNlLWNhbmNlbCBhbiBvcmRlci4AAAAIb3BlcmF0b3IAAAAAAAAAAQAAABM=",
            "AAAAAAAAADpUaGUgY29tcGxpYW5jZSByZWdpc3RyeSB0aGlzIG1hcmtldCBkZWZlcnMgZWxpZ2liaWxpdHkgdG8uAAAAAAAIcmVnaXN0cnkAAAAAAAAAAQAAABM=",
            "AAAAAAAAAetMaXN0IGBhbW91bnRgIHNoYXJlcyBmb3Igc2FsZSBhdCBgcmF0ZWAgcGVyIHNoYXJlLCBpbiBtaW5pbWFsIHVuaXRzIG9mCnRoZSBwYXltZW50IHRva2VuLiBUaGUgc2hhcmVzIG1vdmUgaW50byBjb250cmFjdCBlc2Nyb3cgaW4gdGhlIHNhbWUKdHJhbnNhY3Rpb24sIGJlZm9yZSB0aGUgb3JkZXIgaXMgdmlzaWJsZSB0byBhbnlvbmUuIFJldHVybnMgdGhlIG5ldwpvcmRlciBpZC4KCldoaWxlIGxpc3RlZCwgdGhlIHNoYXJlcyBhcmUgaGVsZCBieSB0aGlzIGNvbnRyYWN0LCBzbyB0aGUgaW5jb21lIG9uCnRoZW0gYWNjcnVlcyB0byB0aGlzIGNvbnRyYWN0J3MgYWRkcmVzcywgd2hpY2ggaGFzIG5vIHdheSB0byBjbGFpbSBpdC4KV2hhdCB0aGUgc2VsbGVyIGhhZCBhbHJlYWR5IGVhcm5lZCBpcyBiYW5rZWQgZm9yIHRoZW0gYXMgdGhlIHNoYXJlcwpsZWF2ZTsgY2FuY2VsbGluZyB0aGUgb3JkZXIgbWFrZXMgdGhlIHNoYXJlcyBlYXJuIGZvciB0aGVtIGFnYWluLgAAAAAJYWRkX29yZGVyAAAAAAAAAwAAAAAAAAAGc2VsbGVyAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAABHJhdGUAAAALAAAAAQAAAAY=",
            "AAAAAAAAAAAAAAAJYXZhaWxhYmxlAAAAAAAAAAAAAAEAAAAB",
            "AAAAAAAAAfFCdXkgYGFtb3VudGAgc2hhcmVzIGZyb20gb3JkZXIgYG9yZGVyX2lkYC4gUGFydGlhbCBmaWxscyBhbGxvd2VkLgoKT25lIGJ1eWVyIGF1dGhvcml6YXRpb24gY292ZXJzIHRoZSB3aG9sZSBhdG9taWMgZXhjaGFuZ2U6IHBheW1lbnQgdG8KdGhlIHNlbGxlciAobmV0KSBhbmQgdG8gYGZlZV90b2AgKGNvbW1pc3Npb24pLCB0aGVuIHNoYXJlcyBvdXQgb2YKZXNjcm93IHRvIHRoZSBidXllci4gVGhlIGJ1eWVyIHBheXMgdGhlIGZ1bGwgYXNraW5nIHByaWNlIGFuZCB0aGUKY29tbWlzc2lvbiBjb21lcyBvdXQgb2YgdGhlIHNlbGxlcidzIHByb2NlZWRzLgoKTm8gc2xpcHBhZ2UgYm91bmQgaXMgbmVlZGVkIGhlcmU6IHRoZSBwcmljZSBpcyBgb3JkZXIucmF0ZWAsIGZpeGVkIHdoZW4KdGhlIG9yZGVyIHdhcyBwbGFjZWQgYW5kIG5vdCBzb21ldGhpbmcgdGhlIGFkbWluIG9yIHRoZSBzZWxsZXIgY2FuIG1vdmUKdW5kZXIgYSBidXllciB3aG8gaXMgbWlkLXRyYW5zYWN0aW9uLgAAAAAAAApzd2FwX29yZGVyAAAAAAADAAAAAAAAAAVidXllcgAAAAAAABMAAAAAAAAACG9yZGVyX2lkAAAABgAAAAAAAAAGYW1vdW50AAAAAAALAAAAAA==",
            "AAAAAAAAAIRDYW5jZWwgeW91ciBvd24gb3JkZXI6IHRoZSByZW1haW5pbmcgZXNjcm93ZWQgc2hhcmVzIHJldHVybiB0byB5b3UuCkFsbG93ZWQgZXZlbiB3aGVuIHRyYWRpbmcgaXMgZGlzYWJsZWQgLSBzZWxsZXJzIGNhbiBhbHdheXMgZXhpdC4AAAALY2xvc2Vfb3JkZXIAAAAAAgAAAAAAAAAGc2VsbGVyAAAAAAATAAAAAAAAAAhvcmRlcl9pZAAAAAYAAAAA",
            "AAAAAAAAAEJIb3cgbWFueSBvcGVuIG9yZGVycyBgc2VsbGVyYCBoYXMsIG91dCBvZiBgbWF4X29yZGVyc19wZXJfc2VsbGVyYC4AAAAAAAtvcGVuX29yZGVycwAAAAABAAAAAAAAAAZzZWxsZXIAAAAAABMAAAABAAAABA==",
            "AAAAAAAAAAAAAAALc2hhcmVfdG9rZW4AAAAAAAAAAAEAAAAT",
            "AAAAAAAAAAAAAAAMYWNjZXB0X2FkbWluAAAAAAAAAAA=",
            "AAAAAAAAAAAAAAAMc2V0X29wZXJhdG9yAAAAAQAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAA==",
            "AAAAAAAAAehEZXBsb3ktdGltZSBpbml0aWFsaXphdGlvbiAocnVucyBleGFjdGx5IG9uY2UsIGF0b21pY2FsbHkgd2l0aCBkZXBsb3kpLgoKKiBgcmVnaXN0cnlgIC0gY29tcGxpYW5jZSByZWdpc3RyeSB0aGF0IGdhdGVzIGJvdGggc2lkZXMgb2YgYSB0cmFkZS4KKiBgZmVlX3RvYCAtIHJlY2VpdmVzIHRoZSBwbGF0Zm9ybSBjb21taXNzaW9uIGZyb20gZXZlcnkgZmlsbC4KKiBgY29tbWlzc2lvbl9icHNgIC0gY29tbWlzc2lvbiBpbiBiYXNpcyBwb2ludHMgKDIwMCA9IDIlKSwgPD0gMzAwMC4KKiBgbWluX3JhdGVgL2BtYXhfcmF0ZWAgLSBhbGxvd2VkIHBlci1zaGFyZSBwcmljZSBiYW5kLCBpbiBtaW5pbWFsCnVuaXRzIG9mIHRoZSBwYXltZW50IHRva2VuLgoKVHJhZGluZyBzdGFydHMgZW5hYmxlZDogdW5saWtlIHRoZSBwcmltYXJ5IHNhbGUgdGhlcmUgaXMgbm8gaW52ZW50b3J5CnRvIGRlcG9zaXQgZmlyc3QgLSB0aGUgYm9vayBzaW1wbHkgc3RhcnRzIGVtcHR5LgAAAA1fX2NvbnN0cnVjdG9yAAAAAAAACAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAtzaGFyZV90b2tlbgAAAAATAAAAAAAAAA1wYXltZW50X3Rva2VuAAAAAAAAEwAAAAAAAAAIcmVnaXN0cnkAAAATAAAAAAAAAAZmZWVfdG8AAAAAABMAAAAAAAAADmNvbW1pc3Npb25fYnBzAAAAAAAEAAAAAAAAAAhtaW5fcmF0ZQAAAAsAAAAAAAAACG1heF9yYXRlAAAACwAAAAA=",
            "AAAAAAAAAAAAAAANcGF5bWVudF90b2tlbgAAAAAAAAAAAAABAAAAEw==",
            "AAAAAAAAAAAAAAANcGVuZGluZ19hZG1pbgAAAAAAAAAAAAABAAAD6AAAABM=",
            "AAAAAAAAAW9EaXNhYmxlIHRyYWRpbmc6IGFkbWluIG9yIG9wZXJhdG9yLiBFbmFibGUgaXQ6IGFkbWluIG9ubHkuCgpUaGUgc2FtZSBhc3ltbWV0cnkgYXMgdGhlIHJlZ2lzdHJ5J3MgYHBhdXNlYCBhbmQgYHJlc3VtZWAuIFN0b3BwaW5nIGEKbWFya2V0IHRoYXQgdHVybnMgb3V0IHRvIGJlIGZpbmUgY29zdHMgYW4gaG91cjsgcmUtb3BlbmluZyBvbmUgdGhlCmFkbWluIGNsb3NlZCBkdXJpbmcgYW4gaW5jaWRlbnQgaXMgZXhhY3RseSB3aGF0IGEgc3RvbGVuIGhvdCBrZXkgd291bGQKYmUgdXNlZCBmb3IuIENhbmNlbGxpbmcgc3RheXMgb3BlbiBlaXRoZXIgd2F5LCBzbyBhIGhhbHRlZCBtYXJrZXQgbmV2ZXIKbG9ja3MgYSBzZWxsZXIncyBlc2Nyb3cgaW4uAAAAAA1zZXRfYXZhaWxhYmxlAAAAAAAAAgAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAAAAAAlhdmFpbGFibGUAAAAAAAABAAAAAA==",
            "AAAAAAAAASNDb2xsZWN0IHRoZSBzaGFyZXMgaGVsZCBmb3IgeW91IGZyb20gZm9yY2UtY2xvc2VkIG9yZGVycy4gU2lnbmVkIGJ5IHRoZQpzZWxsZXIsIGFuZCB0aGUgdG9rZW4gc3RpbGwgYXNrcyB0aGUgcmVnaXN0cnkgYWJvdXQgdGhlbSwgc28gdGhpcwpzdWNjZWVkcyBvbmNlIHRoZXkgYXJlIGVsaWdpYmxlIGFnYWluIGFuZCBub3QgYmVmb3JlLiBUaGUgc2hhcmVzIGNhbiBnbwp0byBub2JvZHkgZWxzZTogdGhlcmUgaXMgbm8gZW50cnlwb2ludCB0aGF0IHNlbmRzIHRoZW0gYW55d2hlcmUgYnV0CnRoZWlyIHNlbGxlci4AAAAADXdpdGhkcmF3X2hlbGQAAAAAAAABAAAAAAAAAAZzZWxsZXIAAAAAABMAAAAA",
            "AAAAAAAAAlFGb3JjZS1jYW5jZWwgYW55IG9yZGVyLiBBZG1pbiBvciBvcGVyYXRvciAtIHRoZSBlc2Nyb3cgcmV0dXJucyB0byBpdHMKc2VsbGVyIGFuZCBjYW4gZ28gbm93aGVyZSBlbHNlLCBzbyB0aGUgd29yc3QgYSBzdG9sZW4gaG90IGtleSBkb2VzIGhlcmUKaXMgaGFuZCBwZW9wbGUgdGhlaXIgb3duIHNoYXJlcyBiYWNrLgoKSWYgdGhlIHJlZ2lzdHJ5IHdpbGwgbm90IGxldCB0aGUgc2VsbGVyIHJlY2VpdmUgc2hhcmVzIC0gcmV2b2tlZCwKZnJvemVuLCBvciB0aGUgZGVwbG95bWVudCBoYWx0ZWQgLSB0aGUgb3JkZXIgaXMgc3RpbGwgcmVtb3ZlZCBmcm9tIHRoZQpib29rLCBhbmQgdGhlIHNoYXJlcyBhcmUgaGVsZCBoZXJlIGluIHRoZSBzZWxsZXIncyBuYW1lIHVudGlsCmB3aXRoZHJhd19oZWxkYC4gV2l0aG91dCB0aGF0LCBhIHNlbGxlciB3aG8gbG9zdCBlbGlnaWJpbGl0eSB3b3VsZCBrZWVwCnRoZWlyIHNsb3RzIGluIGEgYm9vayBvZiBgTUFYX09QRU5fT1JERVJTYCBmb3IgYXMgbG9uZyBhcyB0aGV5IHN0YXllZAppbmVsaWdpYmxlLCBhbmQgZW5vdWdoIG9mIHRoZW0gd291bGQgY2xvc2UgdGhlIG1hcmtldCB0byBldmVyeW9uZSBlbHNlLgAAAAAAAA5jbG9zZV9vcmRlcl9ieQAAAAAAAgAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAAAAAAhvcmRlcl9pZAAAAAYAAAAA",
            "AAAAAAAAAAAAAAAOY29tbWlzc2lvbl9icHMAAAAAAAAAAAABAAAABA==",
            "AAAAAAAAAAAAAAAOdHJhbnNmZXJfYWRtaW4AAAAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAAA",
            "AAAAAAAAACVNb3N0IG9yZGVycyB0aGUgYm9vayBjYXJyaWVzIGF0IG9uY2UuAAAAAAAAD21heF9vcGVuX29yZGVycwAAAAAAAAAAAQAAAAQ=",
            "AAAAAAAAAAAAAAAVY2FuY2VsX3RyYW5zZmVyX2FkbWluAAAAAAAAAAAAAAA=",
            "AAAAAAAAACVNb3N0IG9wZW4gb3JkZXJzIG9uZSBzZWxsZXIgbWF5IGhhdmUuAAAAAAAAFW1heF9vcmRlcnNfcGVyX3NlbGxlcgAAAAAAAAAAAAABAAAABA==",
            "AAAABAAAAUxDb2RlcyBhcmUgdW5pcXVlIGFjcm9zcyBldmVyeSBjb250cmFjdCBpbiB0aGlzIGRlcGxveW1lbnQgKHJlZ2lzdHJ5IDF4eCwKc2hhcmUtdG9rZW4gMnh4LCBzYWxlIDN4eCwgZXhjaGFuZ2UgNHh4LCByZXdhcmRzIDV4eCkuIEEgY3Jvc3MtY29udHJhY3QKY2FsbCBzdXJmYWNlcyB0aGUgSU5ORVIgY29udHJhY3QncyBjb2RlLCBhbmQgYSBzaGFyZWQgbnVtYmVyaW5nIGlzIHdoYXQKbGV0cyB0aGUgVUkgdHVybiB0aGF0IGNvZGUgaW50byB0aGUgcmlnaHQgc2VudGVuY2UgaW5zdGVhZCBvZiBndWVzc2luZwpmcm9tIHdoaWNoZXZlciBjb250cmFjdCBpdCBoYXBwZW5lZCB0byBjYWxsLgAAAAAAAAAFRXJyb3IAAAAAAAAOAAAAPlRyYWRpbmcgaXMgc3dpdGNoZWQgb2ZmIGJ5IHRoZSBhZG1pbiAoYHNldF9hdmFpbGFibGUoZmFsc2UpYCkuAAAAAAAURXhjaGFuZ2VOb3RBdmFpbGFibGUAAAGRAAAAM2BhbW91bnRgIG11c3QgYmUgYSBwb3NpdGl2ZSB3aG9sZSBudW1iZXIgb2Ygc2hhcmVzLgAAAAANSW52YWxpZEFtb3VudAAAAAAAAZIAAAA3YHJhdGVgIG11c3Qgc2l0IGluc2lkZSB0aGUgYFttaW5fcmF0ZSwgbWF4X3JhdGVdYCBiYW5kLgAAAAANUmF0ZU91dE9mQmFuZAAAAAAAAZMAAABDTm8gYWN0aXZlIG9yZGVyIHdpdGggdGhpcyBpZCAobmV2ZXIgZXhpc3RlZCwgZmlsbGVkLCBvciBjYW5jZWxsZWQpLgAAAAANT3JkZXJOb3RGb3VuZAAAAAAAAZQAAAA1QnV5aW5nIGZyb20geW91ciBvd24gb3JkZXIgaXMgcG9pbnRsZXNzLCBhbmQgYmxvY2tlZC4AAAAAAAAIT3duT3JkZXIAAAGVAAAAMVJlcXVlc3RlZCBtb3JlIHNoYXJlcyB0aGFuIHRoZSBvcmRlciBzdGlsbCBob2xkcy4AAAAAAAAQRXhjZWVkc09yZGVyU2l6ZQAAAZYAAAA8T25seSB0aGUgc2VsbGVyIHdobyBwbGFjZWQgdGhlIG9yZGVyIG1heSBjYW5jZWwgaXQgdGhpcyB3YXkuAAAADk5vdE9yZGVyU2VsbGVyAAAAAAGXAAAANFRoZSBidXllciBpcyBub3QgY2xlYXJlZCBieSB0aGUgY29tcGxpYW5jZSByZWdpc3RyeS4AAAAOTm90V2hpdGVsaXN0ZWQAAAAAAZgAAABHYW1vdW50ICogcmF0ZSBvdmVyZmxvd2VkIGkxMjguIFByYWN0aWNhbGx5IHVucmVhY2hhYmxlLCBjaGVja2VkIGFueXdheS4AAAAACE92ZXJmbG93AAABmQAAAEJDb25zdHJ1Y3RvciBnb3QgYW4gaW52YWxpZCBjb25maWcgdmFsdWUgKHJhdGUgYmFuZCBvciBjb21taXNzaW9uKS4AAAAAAA1JbnZhbGlkQ29uZmlnAAAAAAABmgAAALFUaGUgb3JkZXIncyBzZWxsZXIgaXMgbm8gbG9uZ2VyIGNsZWFyZWQgYnkgdGhlIHJlZ2lzdHJ5LCBzbyB0aGUgZmlsbAp3b3VsZCBwYXkgcHJvY2VlZHMgdG8gYSByZXZva2VkIGFkZHJlc3MuIFRoZWlyIGVzY3JvdyBzdGF5cyBmcm96ZW4KdW50aWwgdGhlIEtZQyBwcm92aWRlciBhZG1pdHMgdGhlbSBhZ2Fpbi4AAAAAAAAUU2VsbGVyTm90V2hpdGVsaXN0ZWQAAAGbAAAAOlRoZSBib29rIGFscmVhZHkgaG9sZHMgdGhlIG1vc3Qgb3BlbiBvcmRlcnMgaXQgd2lsbCBjYXJyeS4AAAAAAAhCb29rRnVsbAAAAZwAAABCVGhpcyBzZWxsZXIgYWxyZWFkeSBoYXMgdGhlIG1vc3Qgb3BlbiBvcmRlcnMgb25lIGFkZHJlc3MgbWF5IGhhdmUuAAAAAAANVG9vTWFueU9yZGVycwAAAAAAAZ0AAABBTm90aGluZyBpcyBiZWluZyBoZWxkIGZvciB0aGlzIGFkZHJlc3MgZnJvbSBhIGZvcmNlLWNsb3NlZCBvcmRlci4AAAAAAAALTm90aGluZ0hlbGQAAAABng==",
            "AAAABQAAATdBIGJ1eWVyIChwYXJ0aWFsbHkpIGZpbGxlZCBhbiBvcmRlci4KYHBheW91dGAgaXMgd2hhdCB0aGUgc2VsbGVyIHJlY2VpdmVkIGFmdGVyIHRoZSBwbGF0Zm9ybSBjb21taXNzaW9uLgoKQk9USCBzaWRlcyBhcmUgdG9waWNzIHNvIGEgd2FsbGV0IGNhbiBwdWxsIGl0cyBvd24gdHJhZGUgaGlzdG9yeSBmcm9tClJQQyB3aXRoIGEgc2luZ2xlIGBnZXRFdmVudHNgIGZpbHRlciAtIHdoZXJlIGEgcHJvZHVjdGlvbiBkZXBsb3ltZW50CmhhcyB0byBjb3JyZWxhdGUgRVJDLTIwIFRyYW5zZmVyIGxvZ3MgdG8gcmVjb3ZlciB0aGUgY291bnRlcnBhcnR5LgAAAAAAAAAACU9yZGVyU3dhcAAAAAAAAAEAAAAKb3JkZXJfc3dhcAAAAAAABgAAAAAAAAAFYnV5ZXIAAAAAAAATAAAAAQAAAAAAAAAGc2VsbGVyAAAAAAATAAAAAQAAAAAAAAAIb3JkZXJfaWQAAAAGAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAAEY29zdAAAAAsAAAAAAAAAAAAAAAZwYXlvdXQAAAAAAAsAAAAAAAAAAQ==",
            "AAAABQAAALxBbiBvcmRlciB3YXMgZm9yY2UtY2xvc2VkIHdoaWxlIGl0cyBzZWxsZXIgY291bGQgbm90IHJlY2VpdmUgc2hhcmVzLCBzbwp0aGUgZXNjcm93IHdhcyBub3QgcmV0dXJuZWQuIEl0IGlzIGhlbGQgZm9yIHRoZSBzZWxsZXIsIGFuZCBub2JvZHkgZWxzZSwKdW50aWwgdGhleSBjb2xsZWN0IGl0IHdpdGggYHdpdGhkcmF3X2hlbGRgLgAAAAAAAAAKRXNjcm93SGVsZAAAAAAAAQAAAAtlc2Nyb3dfaGVsZAAAAAADAAAAAAAAAAZzZWxsZXIAAAAAABMAAAABAAAAAAAAAAhvcmRlcl9pZAAAAAYAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAQ==",
            "AAAABQAAACxBIHNlbGxlciBlc2Nyb3dlZCBzaGFyZXMgYW5kIG9wZW5lZCBhbiBvcmRlcgAAAAAAAAAKT3JkZXJBZGRlZAAAAAAAAQAAAAtvcmRlcl9hZGRlZAAAAAAEAAAAAAAAAAZzZWxsZXIAAAAAABMAAAABAAAAAAAAAAhvcmRlcl9pZAAAAAYAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAARyYXRlAAAACwAAAAAAAAAB",
            "AAAABQAAAIxBbiBvcmRlciB3YXMgY2FuY2VsbGVkIGFuZCB0aGUgZXNjcm93ZWQgc2hhcmVzIHJldHVybmVkIHRvIHRoZSBzZWxsZXIuCmBieV9hZG1pbmAgc2VwYXJhdGVzIGEgc2VsbGVyIGNhbmNlbGxpbmcgZnJvbSBhbiBhZG1pbiBmb3JjZS1jbG9zaW5nLgAAAAAAAAALT3JkZXJDbG9zZWQAAAAAAQAAAAxvcmRlcl9jbG9zZWQAAAADAAAAAAAAAAZzZWxsZXIAAAAAABMAAAABAAAAAAAAAAhvcmRlcl9pZAAAAAYAAAAAAAAAAAAAAAhieV9hZG1pbgAAAAEAAAAAAAAAAQ==",
            "AAAABQAAAEVBIHNlbGxlciBjb2xsZWN0ZWQgdGhlIHNoYXJlcyBoZWxkIGZvciB0aGVtIGZyb20gZm9yY2UtY2xvc2VkIG9yZGVycy4AAAAAAAAAAAAADUhlbGRXaXRoZHJhd24AAAAAAAABAAAADmhlbGRfd2l0aGRyYXduAAAAAAACAAAAAAAAAAZzZWxsZXIAAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAA==",
            "AAAABQAAACZUcmFkaW5nIGVuYWJsZWQvZGlzYWJsZWQgYnkgdGhlIGFkbWluLgAAAAAAAAAAABNBdmFpbGFiaWxpdHlDaGFuZ2VkAAAAAAEAAAAUYXZhaWxhYmlsaXR5X2NoYW5nZWQAAAABAAAAAAAAAAlhdmFpbGFibGUAAAAAAAABAAAAAAAAAAA=",
            "AAAABQAAAItUaGUgY29udHJhY3QgaXMgbm93IHJ1bm5pbmcgZGlmZmVyZW50IGNvZGUuIFRoZSBoYXNoIGlzIHRoZSBvbmUgYW4KZXhwbG9yZXIgc2hvd3MgYWdhaW5zdCB0aGUgY29udHJhY3QsIHNvIHRoaXMgZXZlbnQgYW5kIHRoZSBsZWRnZXIgYWdyZWUuAAAAAAAAAAAIVXBncmFkZWQAAAABAAAACHVwZ3JhZGVkAAAAAQAAAAAAAAAJd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAAAA==",
            "AAAABAAAAYtOYW1lZCBhcGFydCBmcm9tIGVhY2ggY29udHJhY3QncyBvd24gYEVycm9yYCBzbyB0aGUgdHdvIG5ldmVyIGNvbGxpZGUgaW4KdGhlIGNvbnRyYWN0IHNwZWMgdGhlIGJpbmRpbmdzIGFyZSBnZW5lcmF0ZWQgZnJvbS4KCjl4eCBpcyByZXNlcnZlZCBmb3IgZ292ZXJuYW5jZSBpbiBldmVyeSBjb250cmFjdCBvZiB0aGlzIGRlcGxveW1lbnQKKHJlZ2lzdHJ5IDF4eCwgc2hhcmUtdG9rZW4gMnh4LCBzYWxlIDN4eCwgZXhjaGFuZ2UgNHh4LCByZXdhcmRzIDV4eCksIHNvIGEKY29kZSBhcnJpdmluZyBmcm9tIGEgY3Jvc3MtY29udHJhY3QgY2FsbCBzdGlsbCBzYXlzIHdoYXQgaGFwcGVuZWQgd2l0aG91dAp0aGUgY2FsbGVyIGhhdmluZyB0byBrbm93IHdoaWNoIGNvbnRyYWN0IHByb2R1Y2VkIGl0LgAAAAAAAAAAC0FjY2Vzc0Vycm9yAAAAAAIAAAA5VGhlIGNhbGxlciBob2xkcyBuZWl0aGVyIHRoZSBhZG1pbiBub3IgdGhlIG9wZXJhdG9yIHJvbGUuAAAAAAAADU5vdEF1dGhvcml6ZWQAAAAAAAOFAAAAN2BhY2NlcHRfYWRtaW5gIHdhcyBjYWxsZWQgd2l0aCBubyBoYW5kb3ZlciBpbiBwcm9ncmVzcy4AAAAAEU5vSGFuZG92ZXJQZW5kaW5nAAAAAAADhg==",
            "AAAABQAAAAAAAAAAAAAAD09wZXJhdG9yQ2hhbmdlZAAAAAABAAAAEG9wZXJhdG9yX2NoYW5nZWQAAAACAAAAAAAAAARmcm9tAAAAEwAAAAEAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAA=",
            "AAAABQAAAAAAAAAAAAAAEEFkbWluVHJhbnNmZXJyZWQAAAABAAAAEWFkbWluX3RyYW5zZmVycmVkAAAAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAABAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAA",
            "AAAABQAAAERBIHN1Y2Nlc3NvciB3YXMgbmFtZWQuIE5vdCB5ZXQgaW4gZm9yY2U6IG9ubHkgYEFkbWluVHJhbnNmZXJyZWRgIGlzLgAAAAAAAAAUQWRtaW5UcmFuc2ZlclN0YXJ0ZWQAAAABAAAAFmFkbWluX3RyYW5zZmVyX3N0YXJ0ZWQAAAAAAAIAAAAAAAAABGZyb20AAAATAAAAAQAAAAAAAAACdG8AAAAAABMAAAAAAAAAAA==",
            "AAAABQAAAKdUaGUgb2ZmZXIgd2FzIHdpdGhkcmF3bi4gUHVibGlzaGVkIGJlY2F1c2UgdGhlIGFsdGVybmF0aXZlIGlzIGEgbG9nIHdoZXJlIGEKaGFuZG92ZXIgc3RhcnRzIGFuZCBub3RoaW5nIGV2ZXIgc2F5cyBpdCBzdG9wcGVkLCB3aGljaCByZWFkcyBhcyBvbmUgc3RpbGwKcGVuZGluZyBmb3JldmVyLgAAAAAAAAAAFkFkbWluVHJhbnNmZXJDYW5jZWxsZWQAAAAAAAEAAAAYYWRtaW5fdHJhbnNmZXJfY2FuY2VsbGVkAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAAAAAAAAJY2FuY2VsbGVkAAAAAAAAEwAAAAAAAAAA"]), options);
        this.options = options;
    }
    fromJSON = {
        held: (this.txFromJSON),
        admin: (this.txFromJSON),
        order: (this.txFromJSON),
        fee_to: (this.txFromJSON),
        orders: (this.txFromJSON),
        upgrade: (this.txFromJSON),
        max_rate: (this.txFromJSON),
        min_rate: (this.txFromJSON),
        operator: (this.txFromJSON),
        registry: (this.txFromJSON),
        add_order: (this.txFromJSON),
        available: (this.txFromJSON),
        swap_order: (this.txFromJSON),
        close_order: (this.txFromJSON),
        open_orders: (this.txFromJSON),
        share_token: (this.txFromJSON),
        accept_admin: (this.txFromJSON),
        set_operator: (this.txFromJSON),
        payment_token: (this.txFromJSON),
        pending_admin: (this.txFromJSON),
        set_available: (this.txFromJSON),
        withdraw_held: (this.txFromJSON),
        close_order_by: (this.txFromJSON),
        commission_bps: (this.txFromJSON),
        transfer_admin: (this.txFromJSON),
        max_open_orders: (this.txFromJSON),
        cancel_transfer_admin: (this.txFromJSON),
        max_orders_per_seller: (this.txFromJSON)
    };
}
