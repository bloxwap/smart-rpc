import { describe, expect, test } from "vitest";

import {
  compileSafeTronMethod,
  isHeadSensitiveTronMethod,
  isSafeTronMethod,
  isTronAlreadyKnown,
  isTronHttpMethod,
  isTronRateLimit,
  isTronRebroadcast,
  isTronRestriction,
  normalizeTronMethod,
  parseTronHead,
  shouldTronFailover,
  tronCachePolicy,
  tronHeadFromResult,
  tronRebroadcastResult,
} from "../src/methods.js";

describe("Tron method classification and parsing", () => {
  test("normalizes native HTTP paths and distinguishes native vs JSON-RPC methods", () => {
    expect(isTronHttpMethod("wallet/getnowblock")).toBe(true);
    expect(isTronHttpMethod("/wallet/getAccount")).toBe(true);
    expect(isTronHttpMethod("/walletsolidity/getnowblock")).toBe(true);
    expect(isTronHttpMethod("eth_blockNumber")).toBe(false);

    expect(normalizeTronMethod("/wallet/getNowBlock")).toBe("wallet/getnowblock");
    expect(normalizeTronMethod("wallet/getaccount")).toBe("wallet/getaccount");
    expect(normalizeTronMethod("eth_getBalance")).toBe("eth_getBalance");
  });

  test("classifies safe reads, writes, overrides, and rebroadcasts", () => {
    expect(isSafeTronMethod("wallet/getnowblock")).toBe(true);
    expect(isSafeTronMethod("/walletsolidity/gettransactioninfobyid")).toBe(true);
    expect(isSafeTronMethod("eth_getBalance")).toBe(true);
    expect(isSafeTronMethod("wallet/broadcasttransaction")).toBe(false);
    expect(isSafeTronMethod("wallet/triggersmartcontract")).toBe(false);
    expect(isSafeTronMethod("eth_sendRawTransaction")).toBe(false);
    expect(isSafeTronMethod("eth_sendRawTransactionSync")).toBe(false);

    // Caller overrides: nonSafeMethods blocks; safeMethods allows custom reads but never writes.
    expect(isSafeTronMethod("wallet/getnowblock", ["/wallet/getnowblock"])).toBe(false);
    expect(isSafeTronMethod("wallet/customread", [], ["wallet/customread"])).toBe(true);
    expect(isSafeTronMethod("wallet/broadcasttransaction", [], ["wallet/broadcasttransaction"])).toBe(false);
    expect(isSafeTronMethod("tron_customRead", [], ["tron_customRead"])).toBe(true);
    expect(isSafeTronMethod("tron_sendCustom", [], ["tron_sendCustom"])).toBe(false);

    const compiled = compileSafeTronMethod(
      ["/wallet/getnowblock"],
      ["/wallet/customRead", "wallet/broadcasttransaction", "tron_customRead", "tron_sendCustom"],
    );
    expect(compiled("wallet/getnowblock")).toBe(false);
    expect(compiled("/wallet/customread")).toBe(true);
    expect(compiled("wallet/broadcasttransaction")).toBe(false);
    expect(compiled("eth_sendRawTransaction")).toBe(false);
    expect(compiled("eth_sendRawTransactionSync")).toBe(false);
    expect(compiled("eth_getBalance")).toBe(true);
    expect(compiled("tron_customRead")).toBe(true);
    expect(compiled("tron_sendCustom")).toBe(false);
    expect(compiled("unknown_method")).toBe(false);

    expect(isTronRebroadcast("wallet/broadcasttransaction")).toBe(true);
    expect(isTronRebroadcast("/wallet/broadcasthex")).toBe(true);
    expect(isTronRebroadcast("wallet/getnowblock")).toBe(false);
  });

  test("classifies Tron errors (already known, rate limits, restrictions, terminal vs failover) and rebroadcast results", () => {
    const withCode = (msg: string, tronCode: string): Error => {
      const err = new Error(msg);
      Object.defineProperty(err, "tronCode", { value: tronCode });
      return err;
    };

    expect(isTronAlreadyKnown(withCode("dup", "DUP_TRANSACTION_ERROR"))).toBe(true);
    expect(isTronAlreadyKnown(new Error("DUP_TRANSACTION failed"))).toBe(true);
    expect(isTronAlreadyKnown(new Error("already known"))).toBe(true);
    expect(isTronAlreadyKnown(new Error("random failure"))).toBe(false);

    expect(tronRebroadcastResult("wallet/broadcasttransaction", { txID: "abc123" })).toEqual({
      result: true,
      txid: "abc123",
    });
    expect(tronRebroadcastResult("/wallet/broadcasttransaction", [{ txID: "def456" }])).toEqual({
      result: true,
      txid: "def456",
    });
    expect(tronRebroadcastResult("wallet/broadcasttransaction", {})).toBeUndefined();
    expect(tronRebroadcastResult("wallet/broadcasttransaction", undefined)).toBeUndefined();
    expect(tronRebroadcastResult("wallet/broadcasthex", { txID: "abc" })).toBeUndefined();

    expect(isTronRateLimit(new Error("request credit rate exceeded, suspended for 5 s"))).toBe(true);
    expect(isTronRateLimit(new Error("Too Many Requests - Rate Limit Exceeded"))).toBe(true);
    expect(isTronRateLimit(new Error("normal error"))).toBe(false);

    expect(isTronRestriction(new Error("method is not available on free plan, please upgrade"))).toBe(true);
    expect(isTronRestriction(new Error("API key is not allowed to access blockchain"))).toBe(true);
    expect(isTronRestriction(new Error("timeout"))).toBe(false);
    expect(isTronRestriction(new Error("please upgrade your plan"))).toBe(true);
    // "not allowed" must follow "api key"; long repeats stay linear.
    expect(isTronRestriction(new Error("not allowed: api key"))).toBe(false);
    expect(isTronRestriction(new Error(`${"api key ".repeat(50_000)}!`))).toBe(false);

    expect(shouldTronFailover(withCode("bad sig", "SIGERROR"))).toBe(false);
    expect(shouldTronFailover(withCode("busy", "SERVER_BUSY"))).toBe(true);
    expect(shouldTronFailover(new Error("socket hang up"))).toBe(true);
  });

  test("parses head heights and classifies head-sensitive reads and cache policy", () => {
    expect(parseTronHead("0x10")).toBe(16);
    expect(parseTronHead({ block_header: { raw_data: { number: 88_545_775 } } })).toBe(88_545_775);
    expect(parseTronHead({ block_header: { raw_data: {} } })).toBeNull();
    expect(parseTronHead("invalid")).toBeNull();

    expect(tronHeadFromResult("wallet/getnowblock", { block_header: { raw_data: { number: 42 } } })).toBe(42);
    expect(tronHeadFromResult("/walletsolidity/getnowblock", { block_header: { raw_data: { number: 40 } } })).toBe(40);
    expect(tronHeadFromResult("eth_blockNumber", "0x2a")).toBe(42);

    expect(isHeadSensitiveTronMethod("wallet/getnowblock", {})).toBe(true);
    expect(isHeadSensitiveTronMethod("wallet/getblockbynum", { num: 1 })).toBe(false);
    expect(isHeadSensitiveTronMethod("eth_getBalance", ["0x0", "latest"])).toBe(true);
    expect(isHeadSensitiveTronMethod("eth_getBalance", ["0x0", "0x10"])).toBe(false);

    const cache = tronCachePolicy();
    expect(cache.classify("walletsolidity/getblockbynum", { num: 1 })).toBe("immutable");
    expect(cache.classify("wallet/getaccount", { address: "T1" })).toBe("fresh");
    expect(cache.classify("wallet/broadcasttransaction", {})).toBe(false);
    expect(cache.classify("eth_chainId", [])).toBe("immutable");
    expect(cache.classify("eth_getBalance", ["0x0", "latest"])).toBe("fresh");
    expect(cache.classify("eth_getBalance", ["0x0", "0x1"])).toBe("immutable");
    expect(cache.classify("eth_sendRawTransaction", ["0x0"])).toBe(false);
  });
});
