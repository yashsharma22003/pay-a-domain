import { setTimeout as sleep } from "node:timers/promises";
import { deployment } from "client";

export function report(step: string, outcome: string, hash: string) {
  const url = `https://stellar.expert/explorer/testnet/tx/${hash}`;
  console.log(`${outcome.padEnd(26)} ${step}\n${" ".repeat(27)}${url}`);
}

/** Lets the waiting period pass, and a little more for slow ledgers. */
export async function wait() {
  const seconds = Number(deployment.waitingPeriods.demo);
  console.log(`Waiting ${seconds} seconds, the time to notice a mistake...`);
  await sleep((seconds + 10) * 1000);
}
