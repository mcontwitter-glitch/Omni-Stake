// Minimal, dependency-free client for MultiCollectionStaking (selectors from cast sig).
import { CHAINS, type ChainId } from "../../shared/schema.ts";
import type { Eip1193 } from "./wallets.ts";

const SEL = {
  batchStake: "0x1bbda52b",
  batchUnstake: "0x008afd4e",
  claimRewards: "0xb0ee5e28",
  emergencyUnstake: "0x56b9f7b1",
  pendingRewards: "0x33efcb00",
  quoteFee: "0x2205f568",
  stakedTokensOf: "0x0d3e3a24",
  setApprovalForAll: "0xa22cb465",
  isApprovedForAll: "0xe985e9c5",
  balanceOf: "0x70a08231",
  tokenOfOwnerByIndex: "0x2f745c59",
} as const;

const word = (v: bigint) => v.toString(16).padStart(64, "0");
const addrWord = (a: string) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");

export function encodeBatch(selector: string, poolId: bigint, ids: bigint[]): string {
  return selector + word(poolId) + word(64n) + word(BigInt(ids.length)) + ids.map(word).join("");
}

export function decodeWords(hex: string): bigint[] {
  const h = hex.replace(/^0x/, "");
  const out: bigint[] = [];
  for (let i = 0; i + 64 <= h.length; i += 64) out.push(BigInt("0x" + h.slice(i, i + 64)));
  return out;
}

/** Decode a single dynamic uint256[] that starts at word offset (bytes / 32). */
export function decodeUintArray(words: bigint[], offsetWord: number): bigint[] {
  const len = Number(words[offsetWord]);
  return words.slice(offsetWord + 1, offsetWord + 1 + len);
}

export class StakingClient {
  constructor(
    private provider: Eip1193,
    private contract: string,
    private poolId: bigint,
    private account: string,
  ) {}

  private call(data: string, to = this.contract) {
    return this.provider.request({ method: "eth_call", params: [{ to, data }, "latest"] }) as Promise<string>;
  }

  private send(data: string, value = 0n, to = this.contract) {
    return this.provider.request({
      method: "eth_sendTransaction",
      params: [{ from: this.account, to, data, value: "0x" + value.toString(16) }],
    }) as Promise<string>;
  }

  async ensureChain(chain: ChainId) {
    const id = CHAINS[chain].evmChainId;
    if (!id) return;
    const current = (await this.provider.request({ method: "eth_chainId" })) as string;
    if (parseInt(current, 16) !== id) {
      await this.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + id.toString(16) }] });
    }
  }

  async quoteFee(n: number): Promise<bigint> {
    return decodeWords(await this.call(SEL.quoteFee + word(BigInt(n))))[0] ?? 0n;
  }

  async stakedTokens(): Promise<bigint[]> {
    const w = decodeWords(await this.call(SEL.stakedTokensOf + word(this.poolId) + addrWord(this.account)));
    return decodeUintArray(w, Number(w[0] / 32n));
  }

  async pending(ids: bigint[]): Promise<bigint> {
    if (!ids.length) return 0n;
    return decodeWords(await this.call(encodeBatch(SEL.pendingRewards, this.poolId, ids)))[0] ?? 0n;
  }

  /** ERC721Enumerable wallet scan (falls back to [] for non-enumerable collections). */
  async ownedTokens(collection: string, max = 60): Promise<bigint[]> {
    try {
      const bal = Number(decodeWords(await this.call(SEL.balanceOf + addrWord(this.account), collection))[0] ?? 0n);
      const out: bigint[] = [];
      for (let i = 0; i < Math.min(bal, max); i++) {
        out.push(decodeWords(await this.call(SEL.tokenOfOwnerByIndex + addrWord(this.account) + word(BigInt(i)), collection))[0]);
      }
      return out;
    } catch {
      return [];
    }
  }

  async ensureApproval(collection: string) {
    const ok = decodeWords(await this.call(SEL.isApprovedForAll + addrWord(this.account) + addrWord(this.contract), collection))[0];
    if (ok !== 1n) await this.send(SEL.setApprovalForAll + addrWord(this.contract) + word(1n), 0n, collection);
  }

  async stake(ids: bigint[]) {
    return this.send(encodeBatch(SEL.batchStake, this.poolId, ids), await this.quoteFee(ids.length));
  }
  async unstake(ids: bigint[]) {
    return this.send(encodeBatch(SEL.batchUnstake, this.poolId, ids), await this.quoteFee(ids.length));
  }
  async claim(ids: bigint[]) {
    return this.send(encodeBatch(SEL.claimRewards, this.poolId, ids), await this.quoteFee(Math.max(1, ids.length)));
  }
  async emergencyUnstake(ids: bigint[]) {
    return this.send(encodeBatch(SEL.emergencyUnstake, this.poolId, ids));
  }
}
