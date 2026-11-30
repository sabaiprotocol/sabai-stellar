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
     * The caller has no accrued rewards to claim right now.
     */
    501: { message: "NothingToClaim" },
    /**
     * Amounts must be positive whole numbers.
     */
    502: { message: "InvalidAmount" },
    /**
     * Accumulator arithmetic overflowed i128. Practically unreachable.
     */
    503: { message: "Overflow" },
    /**
     * The holder is suspended in the compliance registry. Their rewards keep
     * accruing and stay in the pool until the suspension is lifted.
     */
    504: { message: "HolderFrozen" },
    /**
     * The share token is not connected to this distributor, so it would not
     * be told when shares move. No round is accepted until it is.
     */
    505: { message: "HookNotWired" },
    /**
     * `total_shares` is not the share token's supply cap. Every round is
     * divided by this number, so a smaller one would promise holders more
     * than was deposited.
     */
    506: { message: "SupplyMismatch" }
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
    { admin, share_token, payment_token, registry, total_shares }, 
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options) {
        return ContractClient.deploy({ admin, share_token, payment_token, registry, total_shares }, options);
    }
    constructor(options) {
        super(new ContractSpec(["AAAAAQAAACpBIGhvbGRlcidzIHBvc2l0aW9uIGFzIG9mIHRoZSBsYXN0IHNldHRsZS4AAAAAAAAAAAAIUG9zaXRpb24AAAACAAAAIUFjY3VtdWxhdG9yIGxldmVsIGF0IHRoYXQgbW9tZW50LgAAAAAAAANhY2MAAAAACwAAADlTaGFyZXMgdGhlIGhvbGRlciBoYWQgd2hlbiB0aGUgcG9zaXRpb24gd2FzIGxhc3Qgc2V0dGxlZC4AAAAAAAAHYmFsYW5jZQAAAAAL",
            "AAAAAAAAAflQYXltZW50IHRva2VuIHRoaXMgY29udHJhY3QgaXMgYWN0dWFsbHkgaG9sZGluZy4KClRvZ2V0aGVyIHdpdGggYG91dHN0YW5kaW5nYCB0aGlzIGlzIHRoZSBzb2x2ZW5jeSBjaGVjaywgYW5kIGl0IGlzIGEKY2hlY2sgYW55b25lIGNhbiBydW4gZnJvbSBhbiBleHBsb3JlciB3aXRob3V0IHRydXN0aW5nIGEgd29yZCBvZiB0aGlzCmRvY3VtZW50YXRpb24uIE91ciBQb2x5Z29uIGNvbnRyYWN0cyBleHBvc2UgdGhlIHNhbWUgcGFpcgooYHJld2FyZFN0b3JhZ2VgIC8gYG5lZWRSZXdhcmRTdG9yYWdlYCk7IHRoZSBkaWZmZXJlbmNlIGlzIHRoYXQgdGhlcmUKdGhlIGFkbWluIGNhbiB3aXRoZHJhdyB0aGUgYmFja2luZyBhbmQgdGhlIGRpc2NpcGxpbmUgaXMgb2ZmLWNoYWluLAp3aGVyZWFzIHRoaXMgY29udHJhY3QgaGFzIG5vIHdpdGhkcmF3YWwgZW50cnlwb2ludCBhdCBhbGwuIERlcG9zaXRlZApyZW50IGNhbiBvbmx5IGV2ZXIgbGVhdmUgdGhyb3VnaCBhIGhvbGRlcidzIGBjbGFpbWAuAAAAAAAABHBvb2wAAAAAAAAAAQAAAAs=",
            "AAAAAAAAAkFCYW5rIHdoYXQgYGhvbGRlcmAgZWFybmVkIG9uIHRoZSBzaGFyZXMgdGhleSBoZWxkLCB0aGVuIHN0YXJ0IGNvdW50aW5nCmFnYWluc3QgdGhlIG5ldyBiYWxhbmNlLiBDYWxsYWJsZSBieSB0aGUgc2hhcmUgdG9rZW4gYW5kIG5vYm9keSBlbHNlLgoKVGhpcyBpcyB3aGF0IGtlZXBzIGV2ZXJ5IHBvc2l0aW9uIGVxdWFsIHRvIHRoZSBiYWxhbmNlIGl0IGRlc2NyaWJlcy4KU2hhcmVzIGVhcm4gZm9yIHdob2V2ZXIgaG9sZHMgdGhlbSBmcm9tIHRoZSBsZWRnZXIgdGhleSBhcnJpdmUsIHN0b3AKdGhlIGxlZGdlciB0aGV5IGxlYXZlLCBhbmQgd2hhdCB3YXMgZWFybmVkIGluIGJldHdlZW4gc3RheXMgYmFua2VkIGZvcgp0aGUgaG9sZGVyIHdobyBlYXJuZWQgaXQgLSBub25lIG9mIHdoaWNoIHRoZSBob2xkZXIgaGFzIHRvIGFzayBmb3IuCgpObyBldmVudDogdGhlIHRva2VuJ3Mgb3duIGBUcmFuc2ZlcmAsIGBNaW50YCBvciBgQnVybmAgaW4gdGhlIHNhbWUKdHJhbnNhY3Rpb24gYWxyZWFkeSBzYXlzIHdoYXQgbW92ZWQsIGFuZCBhbiBpbmRleGVyIGNhbiByZWJ1aWxkIGV2ZXJ5CnBvc2l0aW9uIGZyb20gdGhvc2UuAAAAAAAABHN5bmMAAAADAAAAAAAAAAZob2xkZXIAAAAAABMAAAAAAAAABmJlZm9yZQAAAAAACwAAAAAAAAAFYWZ0ZXIAAAAAAAALAAAAAA==",
            "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAABM=",
            "AAAAAAAAAGtDbGFpbSBldmVyeXRoaW5nIGFjY3J1ZWQgdG8gdGhlIGNhbGxlci4gU2V0dGxlcyBmaXJzdCwgc28gYSBjbGFpbSBpcwphbHdheXMgYWdhaW5zdCBhbiB1cC10by1kYXRlIHBvc2l0aW9uLgAAAAAFY2xhaW0AAAAAAAABAAAAAAAAAAR1c2VyAAAAEwAAAAA=",
            "AAAAAAAAAEFMaWZldGltZSByZXdhcmRzIGZvciB0aGUgaG9sZGVyOiBhbHJlYWR5IGNsYWltZWQgKyBjbGFpbWFibGUgbm93LgAAAAAAAAZlYXJuZWQAAAAAAAEAAAAAAAAABHVzZXIAAAATAAAAAQAAAAs=",
            "AAAAAAAAAZtCcmluZyBhbiBhZGRyZXNzIHVwIHRvIGRhdGUgd2l0aG91dCBwYXlpbmcgYW55dGhpbmcgb3V0LiBQZXJtaXNzaW9ubGVzcwphbmQgZnJlZSBvZiBhdXRob3JpemF0aW9uIG9uIHB1cnBvc2U6IGl0IGNhbiBvbmx5IGV2ZXIgbW92ZSByZXdhcmRzCmZyb20gImFjY3J1aW5nIiB0byAiYmFua2VkIiBmb3IgdGhlIGFkZHJlc3MgbmFtZWQsIHNvIGFueW9uZSBtYXkgcnVuIGl0CmZvciBhbnlvbmUuCgpUaGUgdG9rZW4ncyBob29rIGFscmVhZHkgZG9lcyB0aGlzIG9uIGV2ZXJ5IG1vdmVtZW50IG9mIHNoYXJlcywgc28gZm9yCmEgcG9zaXRpb24gaXQga2VlcHMgaW4gc3RlcCB0aGlzIGNoYW5nZXMgbm90aGluZy4gSXQgaXMgaGVyZSBmb3IgYW4KYWRkcmVzcyB3aG9zZSBwb3NpdGlvbiBwcmVkYXRlcyB0aGUgY29ubmVjdGlvbi4AAAAABnNldHRsZQAAAAAAAQAAAAAAAAAEdXNlcgAAABMAAAAA",
            "AAAAAAAAAC5MaWZldGltZSB0b3RhbCB0aGUgaG9sZGVyIGhhcyBhbHJlYWR5IGNsYWltZWQuAAAAAAAHY2xhaW1lZAAAAAABAAAAAAAAAAR1c2VyAAAAEwAAAAEAAAAL",
            "AAAAAAAAAi1EZXBvc2l0IGEgcmV3YXJkIHJvdW5kIGZvciBldmVyeW9uZSBob2xkaW5nIHNoYXJlcyByaWdodCBub3cuIEFkbWluIG9yCm9wZXJhdG9yOyBvbiB0aGUgcGxhdGZvcm0gdGhpcyBpcyB0aGUgd3JpdGVyIGJvdCBkaXN0cmlidXRpbmcgcmVudAppbmNvbWUsIG1vbnRoIGFmdGVyIG1vbnRoLCB3aGljaCBpcyBleGFjdGx5IHRoZSBqb2IgYSBob3Qga2V5IGV4aXN0cwpmb3IuIEl0IGlzIGFsc28gdGhlIHNhZmVzdCBjYWxsIGluIHRoZSBkZXBsb3ltZW50IHRvIGdpdmUgYXdheTogdGhlCm1vbmV5IG1vdmVzIGZyb20gYGZyb21gIGludG8gdGhlIHBvb2wsIGFuZCB0aGlzIGNvbnRyYWN0IGhhcyBubwplbnRyeXBvaW50IHRoYXQgbW92ZXMgaXQgYmFjayBvdXQgdG8gYW55b25lIGJ1dCBhIGhvbGRlciBjbGFpbWluZy4KCkhvbGRlcnMgd2hvIGFjcXVpcmUgc2hhcmVzIGFmdGVyIHRoaXMgY2FsbCBlYXJuIG5vdGhpbmcgZnJvbSBpdCwgd2hpY2gKaXMgdGhlIHBvaW50OiB5b3UgY2Fubm90IGJlIHBhaWQgcmVudCBmb3IgYSBtb250aCB5b3UgZGlkIG5vdCBvd24gdGhlCnByb3BlcnR5LgAAAAAAAAdkZXBvc2l0AAAAAAIAAAAAAAAABGZyb20AAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAA",
            "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAAA",
            "AAAAAAAAACxUaGUgaG90IGtleSB0aGF0IG1heSBkZXBvc2l0IGEgcmV3YXJkIHJvdW5kLgAAAAhvcGVyYXRvcgAAAAAAAAABAAAAEw==",
            "AAAAAAAAANBUaGUgaG9sZGVyJ3MgcG9zaXRpb24gYXMgbGFzdCBzdGFtcGVkLiBgYmFsYW5jZWAgaXMgaG93IG1hbnkgc2hhcmVzCmFyZSBlYXJuaW5nIGZvciB0aGVtLiBJdCBlcXVhbHMgd2hhdCB0aGV5IGhvbGQsIGV4Y2VwdCBmb3IgYW4gYWRkcmVzcwpmcm9tIGJlZm9yZSB0aGUgdG9rZW4gd2FzIGNvbm5lY3RlZCwgd2hpY2ggYHNldHRsZWAgYnJpbmdzIHVwIHRvIGRhdGUuAAAACHBvc2l0aW9uAAAAAQAAAAAAAAAEdXNlcgAAABMAAAABAAAH0AAAAAhQb3NpdGlvbg==",
            "AAAAAAAAADJUaGUgY29tcGxpYW5jZSByZWdpc3RyeSBjb25zdWx0ZWQgYmVmb3JlIGEgcGF5b3V0LgAAAAAACHJlZ2lzdHJ5AAAAAAAAAAEAAAAT",
            "AAAAAAAAACdSZXdhcmRzIHRoZSBob2xkZXIgY2FuIGNsYWltIHJpZ2h0IG5vdy4AAAAACWNsYWltYWJsZQAAAAAAAAEAAAAAAAAABHVzZXIAAAATAAAAAQAAAAs=",
            "AAAAAAAAAX1VcHBlciBib3VuZCBvbiB3aGF0IGV2ZXJ5IGhvbGRlciBjb3VsZCBzdGlsbCBjbGFpbS4KCkRlcG9zaXRlZCBtaW51cyBjbGFpbWVkLCB3aGljaCBvdmVyLXN0YXRlcyB0aGUgcmVhbCBsaWFiaWxpdHk6IHJvdW5kcwp0aGF0IGFjY3J1ZWQgdG8gc2hhcmVzIGhlbGQgYnkgdGhlIHNhbGUgY29udHJhY3QsIG9yIGZvcmZlaXRlZCBieSBhCnRyYW5zZmVyIGJlZm9yZSBhIHNldHRsZSwgYXJlIGNvdW50ZWQgaGVyZSBhbmQgd2lsbCBuZXZlciBiZSBjbGFpbWVkLgpPdmVyLXN0YXRpbmcgaXMgdGhlIHNhZmUgZGlyZWN0aW9uIC0gYHBvb2wgPj0gb3V0c3RhbmRpbmdgIHByb3Zlcwpzb2x2ZW5jeSwgYW5kIGl0IHN0YXlzIHRydWUgZXZlbiBhcyB0aGUgYm91bmQgbG9vc2Vucy4AAAAAAAALb3V0c3RhbmRpbmcAAAAAAAAAAAEAAAAL",
            "AAAAAAAAAH9UaGUgdG9rZW4gd2hvc2UgaG9sZGVycyB0aGlzIGNvbnRyYWN0IHBheXMuIFJlYWRzIHN0b3JhZ2UgYW5kIGNhbGxzCm5vdGhpbmcsIHNvIHRoZSB0b2tlbiBjYW4gYXNrIGl0IHdoaWxlIGNvbm5lY3RpbmcgdGhlIGhvb2suAAAAAAtzaGFyZV90b2tlbgAAAAAAAAAAAQAAABM=",
            "AAAAAAAAAAAAAAAMYWNjZXB0X2FkbWluAAAAAAAAAAA=",
            "AAAAAAAAAAAAAAAMc2V0X29wZXJhdG9yAAAAAQAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAA==",
            "AAAAAAAAAAAAAAAMdG90YWxfc2hhcmVzAAAAAAAAAAEAAAAL",
            "AAAAAAAAASFEZXBsb3ktdGltZSBpbml0aWFsaXphdGlvbi4KCiogYHRvdGFsX3NoYXJlc2AgLSB0aGUgZml4ZWQgc2hhcmUgc3VwcGx5IHRoZSBwcm8tcmF0YSBtYXRoIGRpdmlkZXMgYnkuCkl0IGhhcyB0byBlcXVhbCB0aGUgc2hhcmUgdG9rZW4ncyBzdXBwbHkgY2FwLCBhbmQgdGhlIGNvbnN0cnVjdG9yCmFza3MgdGhlIHRva2VuOiBhIHNtYWxsZXIgbnVtYmVyIHdvdWxkIGxldCB0aGUgZGlzdHJpYnV0b3IgcHJvbWlzZQptb3JlIHRoYW4gaXQgaG9sZHMsIHNvIGEgbWlzbWF0Y2ggZmFpbHMgdGhlIGRlcGxveW1lbnQuAAAAAAAADV9fY29uc3RydWN0b3IAAAAAAAAFAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAC3NoYXJlX3Rva2VuAAAAABMAAAAAAAAADXBheW1lbnRfdG9rZW4AAAAAAAATAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAAAAAADHRvdGFsX3NoYXJlcwAAAAsAAAAA",
            "AAAAAAAAAAAAAAANcGF5bWVudF90b2tlbgAAAAAAAAAAAAABAAAAEw==",
            "AAAAAAAAAAAAAAANcGVuZGluZ19hZG1pbgAAAAAAAAAAAAABAAAD6AAAABM=",
            "AAAAAAAAACNUb3RhbCBwYWlkIG91dCBhY3Jvc3MgZXZlcnkgaG9sZGVyLgAAAAANdG90YWxfY2xhaW1lZAAAAAAAAAAAAAABAAAACw==",
            "AAAAAAAAAAAAAAAOdHJhbnNmZXJfYWRtaW4AAAAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAAA",
            "AAAAAAAAACtUb3RhbCByZXdhcmRzIGV2ZXIgZGVwb3NpdGVkIGJ5IHRoZSBpc3N1ZXIuAAAAAA90b3RhbF9kZXBvc2l0ZWQAAAAAAAAAAAEAAAAL",
            "AAAAAAAAAAAAAAAVY2FuY2VsX3RyYW5zZmVyX2FkbWluAAAAAAAAAAAAAAA=",
            "AAAABAAAAUxDb2RlcyBhcmUgdW5pcXVlIGFjcm9zcyBldmVyeSBjb250cmFjdCBpbiB0aGlzIGRlcGxveW1lbnQgKHJlZ2lzdHJ5IDF4eCwKc2hhcmUtdG9rZW4gMnh4LCBzYWxlIDN4eCwgZXhjaGFuZ2UgNHh4LCByZXdhcmRzIDV4eCkuIEEgY3Jvc3MtY29udHJhY3QKY2FsbCBzdXJmYWNlcyB0aGUgSU5ORVIgY29udHJhY3QncyBjb2RlLCBhbmQgYSBzaGFyZWQgbnVtYmVyaW5nIGlzIHdoYXQKbGV0cyB0aGUgVUkgdHVybiB0aGF0IGNvZGUgaW50byB0aGUgcmlnaHQgc2VudGVuY2UgaW5zdGVhZCBvZiBndWVzc2luZwpmcm9tIHdoaWNoZXZlciBjb250cmFjdCBpdCBoYXBwZW5lZCB0byBjYWxsLgAAAAAAAAAFRXJyb3IAAAAAAAAGAAAANVRoZSBjYWxsZXIgaGFzIG5vIGFjY3J1ZWQgcmV3YXJkcyB0byBjbGFpbSByaWdodCBub3cuAAAAAAAADk5vdGhpbmdUb0NsYWltAAAAAAH1AAAAJ0Ftb3VudHMgbXVzdCBiZSBwb3NpdGl2ZSB3aG9sZSBudW1iZXJzLgAAAAANSW52YWxpZEFtb3VudAAAAAAAAfYAAABAQWNjdW11bGF0b3IgYXJpdGhtZXRpYyBvdmVyZmxvd2VkIGkxMjguIFByYWN0aWNhbGx5IHVucmVhY2hhYmxlLgAAAAhPdmVyZmxvdwAAAfcAAACEVGhlIGhvbGRlciBpcyBzdXNwZW5kZWQgaW4gdGhlIGNvbXBsaWFuY2UgcmVnaXN0cnkuIFRoZWlyIHJld2FyZHMga2VlcAphY2NydWluZyBhbmQgc3RheSBpbiB0aGUgcG9vbCB1bnRpbCB0aGUgc3VzcGVuc2lvbiBpcyBsaWZ0ZWQuAAAADEhvbGRlckZyb3plbgAAAfgAAACBVGhlIHNoYXJlIHRva2VuIGlzIG5vdCBjb25uZWN0ZWQgdG8gdGhpcyBkaXN0cmlidXRvciwgc28gaXQgd291bGQgbm90CmJlIHRvbGQgd2hlbiBzaGFyZXMgbW92ZS4gTm8gcm91bmQgaXMgYWNjZXB0ZWQgdW50aWwgaXQgaXMuAAAAAAAADEhvb2tOb3RXaXJlZAAAAfkAAACaYHRvdGFsX3NoYXJlc2AgaXMgbm90IHRoZSBzaGFyZSB0b2tlbidzIHN1cHBseSBjYXAuIEV2ZXJ5IHJvdW5kIGlzCmRpdmlkZWQgYnkgdGhpcyBudW1iZXIsIHNvIGEgc21hbGxlciBvbmUgd291bGQgcHJvbWlzZSBob2xkZXJzIG1vcmUKdGhhbiB3YXMgZGVwb3NpdGVkLgAAAAAADlN1cHBseU1pc21hdGNoAAAAAAH6",
            "AAAABQAAACdBIGhvbGRlciBjbGFpbWVkIHRoZWlyIGFjY3J1ZWQgcmV3YXJkcy4AAAAAAAAAAAVDbGFpbQAAAAAAAAEAAAAFY2xhaW0AAAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAB",
            "AAAABQAAAEpBZG1pbiBkZXBvc2l0ZWQgYSByZXdhcmQgcm91bmQgZm9yIGV2ZXJ5b25lIGhvbGRpbmcgc2hhcmVzIGF0IHRoYXQgbGVkZ2VyLgAAAAAAAAAAAAdEZXBvc2l0AAAAAAEAAAAHZGVwb3NpdAAAAAACAAAAAAAAAARmcm9tAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAB",
            "AAAABQAAAJFBIGhvbGRlcidzIHBvc2l0aW9uIHdhcyBicm91Z2h0IHVwIHRvIGRhdGUuIGBlYXJuaW5nYCBpcyBob3cgbWFueSBzaGFyZXMKbm93IGFjY3J1ZSBmb3IgdGhlbSwgYG93ZWRgIGlzIHdoYXQgaXMgYmFua2VkIGFuZCB3YWl0aW5nIHRvIGJlIGNsYWltZWQuAAAAAAAAAAAAAAdTZXR0bGVkAAAAAAEAAAAHc2V0dGxlZAAAAAADAAAAAAAAAAR1c2VyAAAAEwAAAAEAAAAAAAAAB2Vhcm5pbmcAAAAACwAAAAAAAAAAAAAABG93ZWQAAAALAAAAAAAAAAE=",
            "AAAABQAAAItUaGUgY29udHJhY3QgaXMgbm93IHJ1bm5pbmcgZGlmZmVyZW50IGNvZGUuIFRoZSBoYXNoIGlzIHRoZSBvbmUgYW4KZXhwbG9yZXIgc2hvd3MgYWdhaW5zdCB0aGUgY29udHJhY3QsIHNvIHRoaXMgZXZlbnQgYW5kIHRoZSBsZWRnZXIgYWdyZWUuAAAAAAAAAAAIVXBncmFkZWQAAAABAAAACHVwZ3JhZGVkAAAAAQAAAAAAAAAJd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAAAA==",
            "AAAABAAAAYtOYW1lZCBhcGFydCBmcm9tIGVhY2ggY29udHJhY3QncyBvd24gYEVycm9yYCBzbyB0aGUgdHdvIG5ldmVyIGNvbGxpZGUgaW4KdGhlIGNvbnRyYWN0IHNwZWMgdGhlIGJpbmRpbmdzIGFyZSBnZW5lcmF0ZWQgZnJvbS4KCjl4eCBpcyByZXNlcnZlZCBmb3IgZ292ZXJuYW5jZSBpbiBldmVyeSBjb250cmFjdCBvZiB0aGlzIGRlcGxveW1lbnQKKHJlZ2lzdHJ5IDF4eCwgc2hhcmUtdG9rZW4gMnh4LCBzYWxlIDN4eCwgZXhjaGFuZ2UgNHh4LCByZXdhcmRzIDV4eCksIHNvIGEKY29kZSBhcnJpdmluZyBmcm9tIGEgY3Jvc3MtY29udHJhY3QgY2FsbCBzdGlsbCBzYXlzIHdoYXQgaGFwcGVuZWQgd2l0aG91dAp0aGUgY2FsbGVyIGhhdmluZyB0byBrbm93IHdoaWNoIGNvbnRyYWN0IHByb2R1Y2VkIGl0LgAAAAAAAAAAC0FjY2Vzc0Vycm9yAAAAAAIAAAA5VGhlIGNhbGxlciBob2xkcyBuZWl0aGVyIHRoZSBhZG1pbiBub3IgdGhlIG9wZXJhdG9yIHJvbGUuAAAAAAAADU5vdEF1dGhvcml6ZWQAAAAAAAOFAAAAN2BhY2NlcHRfYWRtaW5gIHdhcyBjYWxsZWQgd2l0aCBubyBoYW5kb3ZlciBpbiBwcm9ncmVzcy4AAAAAEU5vSGFuZG92ZXJQZW5kaW5nAAAAAAADhg==",
            "AAAABQAAAAAAAAAAAAAAD09wZXJhdG9yQ2hhbmdlZAAAAAABAAAAEG9wZXJhdG9yX2NoYW5nZWQAAAACAAAAAAAAAARmcm9tAAAAEwAAAAEAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAA=",
            "AAAABQAAAAAAAAAAAAAAEEFkbWluVHJhbnNmZXJyZWQAAAABAAAAEWFkbWluX3RyYW5zZmVycmVkAAAAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAABAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAA",
            "AAAABQAAAERBIHN1Y2Nlc3NvciB3YXMgbmFtZWQuIE5vdCB5ZXQgaW4gZm9yY2U6IG9ubHkgYEFkbWluVHJhbnNmZXJyZWRgIGlzLgAAAAAAAAAUQWRtaW5UcmFuc2ZlclN0YXJ0ZWQAAAABAAAAFmFkbWluX3RyYW5zZmVyX3N0YXJ0ZWQAAAAAAAIAAAAAAAAABGZyb20AAAATAAAAAQAAAAAAAAACdG8AAAAAABMAAAAAAAAAAA==",
            "AAAABQAAAKdUaGUgb2ZmZXIgd2FzIHdpdGhkcmF3bi4gUHVibGlzaGVkIGJlY2F1c2UgdGhlIGFsdGVybmF0aXZlIGlzIGEgbG9nIHdoZXJlIGEKaGFuZG92ZXIgc3RhcnRzIGFuZCBub3RoaW5nIGV2ZXIgc2F5cyBpdCBzdG9wcGVkLCB3aGljaCByZWFkcyBhcyBvbmUgc3RpbGwKcGVuZGluZyBmb3JldmVyLgAAAAAAAAAAFkFkbWluVHJhbnNmZXJDYW5jZWxsZWQAAAAAAAEAAAAYYWRtaW5fdHJhbnNmZXJfY2FuY2VsbGVkAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAAAAAAAAJY2FuY2VsbGVkAAAAAAAAEwAAAAAAAAAA"]), options);
        this.options = options;
    }
    fromJSON = {
        pool: (this.txFromJSON),
        sync: (this.txFromJSON),
        admin: (this.txFromJSON),
        claim: (this.txFromJSON),
        earned: (this.txFromJSON),
        settle: (this.txFromJSON),
        claimed: (this.txFromJSON),
        deposit: (this.txFromJSON),
        upgrade: (this.txFromJSON),
        operator: (this.txFromJSON),
        position: (this.txFromJSON),
        registry: (this.txFromJSON),
        claimable: (this.txFromJSON),
        outstanding: (this.txFromJSON),
        share_token: (this.txFromJSON),
        accept_admin: (this.txFromJSON),
        set_operator: (this.txFromJSON),
        total_shares: (this.txFromJSON),
        payment_token: (this.txFromJSON),
        pending_admin: (this.txFromJSON),
        total_claimed: (this.txFromJSON),
        transfer_admin: (this.txFromJSON),
        total_deposited: (this.txFromJSON),
        cancel_transfer_admin: (this.txFromJSON)
    };
}
