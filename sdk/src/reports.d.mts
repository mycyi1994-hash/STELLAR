import type { SourceKey } from "./feeds.mjs";
/** A report as the nodes signed it, in hex. */
export type Signed = { context: string; report: string; signatures: string[] };
export type Round = { round: bigint; price: bigint; time: number; updatedAt: number };
/** `Report` of the feed contract. */
export type ContractReport = { asset: string; context: Uint8Array; report: Uint8Array; signatures: Uint8Array[] };
export function rpc(source: SourceKey, method: string, params: unknown[]): Promise<any>;
export function aggregator(source: SourceKey, feed: string): Promise<string>;
export function config(source: SourceKey, aggregator: string): Promise<{ count: number; digest: string }>;
export function round(source: SourceKey, feed: string, number?: bigint): Promise<Round>;
export function roundAt(source: SourceKey, feed: string, time: number): Promise<Round>;
export function signedReport(source: SourceKey, feed: string, r?: Round): Promise<Signed & { tx: string; price: bigint; time: number }>;
export function reportIn(input: string): Signed;
export function contents(report: string): { price: bigint; time: number; low: bigint; high: bigint; observations: bigint[] };
export function toContract(asset: string, r: Signed): ContractReport;
