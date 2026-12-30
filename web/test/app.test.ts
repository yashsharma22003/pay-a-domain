/**
 * The journeys of a supplier, an admin, a clerk and a visitor, each in a
 * browser of their own, against the contracts on testnet.
 *
 * Only the wallets and the supplier's DNS are stand-ins: see test/stand-ins.
 * `make browser-test` builds that version of the app and provides Chromium.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

let server: PreviewServer;
let browser: Browser;
/** What the suppliers publish in DNS. */
const records: Record<string, string> = {};

before(async () => {
  const root = `${import.meta.dirname}/..`;
  server = await preview({ root, mode: "test", preview: { port: 0 } });
  const proxy = process.env.HTTPS_PROXY;
  browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: "localhost" } } : {});
});
after(async () => {
  await browser?.close();
  await server?.close();
});

/** A person at their own computer, with a wallet or without one. */
async function person(key?: Keypair) {
  const context = await browser.newContext();
  if (key) {
    await context.addInitScript((secret) => {
      (globalThis as unknown as { walletKey: string }).walletKey = secret;
    }, key.secret());
  }
  await context.route("**/records.json", (route) => route.fulfill({ json: records }));
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") console.error(message.text());
  });
  // Every step waits for ledgers, and a new address for the waiting period.
  page.setDefaultTimeout(120_000);
  const press = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const open = (hash: string) => page.goto(server.resolvedUrls!.local[0]! + hash);
  return { page, press, open };
}

/** Connects the wallet, and gets the test XLM that every new wallet needs. */
async function connect({ page, press }: { page: Page; press(name: string): Promise<void> }) {
  await press("Connect Varial");
  await press("Get test XLM");
  await page.getByRole("button", { name: /Asking|Get test XLM/ }).waitFor({ state: "detached" });
}

test("each role does its part, and the thief gets nothing", async () => {
  const [supplierKey, nextKey, thiefKey] = [Keypair.random(), Keypair.random(), Keypair.random()];
  const clerkKey = Keypair.random();
  const domain = `acme-${randomBytes(3).toString("hex")}.test`;
  const [supplier, admin, clerk, visitor] = await Promise.all([
    person(supplierKey),
    person(Keypair.random()),
    person(clerkKey),
    person(),
  ]);

  // The supplier publishes a record and puts the proof on Stellar. Meanwhile
  // the admin opens the account.
  const getPaid = async () => {
    await supplier.open(`#/get-paid/${domain}`);
    await supplier.page.getByText("Almost: one record is missing").waitFor();
    await connect(supplier);
    const text = await supplier.page.locator(".record code").innerText();
    assert.equal(text, `v=sp1; net=testnet; addr=${supplierKey.publicKey()}`);
    records[domain] = supplierKey.publicKey();
    await supplier.press("Check again");
    await supplier.press("Put it on Stellar");
    await supplier.page.getByText("The proof is on Stellar").waitFor();
  };
  const openCompany = async () => {
    await admin.open("#/open");
    await connect(admin);
    await admin.page.getByLabel("Wallet address of the clerk").fill(clerkKey.publicKey());
    await admin.page.getByLabel("XLM, Stellar’s own coin").check();
    await admin.press("Open the account");
    await admin.page.waitForURL(/#\/company\/C/);
    const money = admin.page.locator("section", { has: admin.page.getByRole("heading", { name: "Money" }) });
    const deposit = admin.page.getByLabel("Add money from your wallet, in XLM");
    await deposit.fill("1000");
    // A declined signature is explained beside the button, and the amount stays.
    const declines = (value: boolean) =>
      admin.page.evaluate((value) => void Object.assign(globalThis, { declines: value }), value);
    await declines(true);
    await admin.press("Add it");
    await money.getByRole("alert").filter({ hasText: "You did not sign this" }).waitFor();
    assert.equal(await deposit.inputValue(), "1000");
    await declines(false);
    await admin.press("Add it");
    await admin.page.getByText("1,000 XLM in the account").waitFor();
  };
  await Promise.all([getPaid(), openCompany()]);
  // A pasted web address will do.
  await admin.page.getByPlaceholder("supplier.com").fill(`https://www.${domain.toUpperCase()}/`);
  await admin.press(`Approve ${domain}`);
  await admin.page.getByText("It is new, so the account waits").waitFor();

  // Anyone with the link sees the same, and has no button to change it.
  const company = new URL(admin.page.url()).hash;
  await visitor.open(company);
  await visitor.page.locator(".rows").getByRole("button", { name: domain }).click();
  await visitor.page.getByText("The domain’s own signatures prove this address").waitFor();
  assert.equal(await visitor.page.getByRole("button", { name: /^(Pay|Stop|Approve|Add)/ }).count(), 0);
  // Without a wallet, the account's own answer is still a click away.
  const tryOut = async (payee: string, stamp: string, why: RegExp) => {
    await visitor.page.getByPlaceholder("supplier.com").fill(payee);
    await visitor.press("Would the account pay this?");
    const answer = visitor.page.locator(".answer");
    await answer.getByText(stamp, { exact: true }).waitFor();
    assert.match(await answer.innerText(), why);
    assert.equal(await answer.getByRole("link").count(), 0);
  };
  await tryOut(thiefKey.publicKey(), "Refused", /does not belong to any domain the company approved/);

  // The clerk pays the domain, and then falls for an email.
  await clerk.open(`${company}/${domain}`);
  await connect(clerk);
  await clerk.page.getByLabel("Amount").fill("100");
  // The payment arrives, but the connection drops before the answer does. The
  // app must not tell the clerk to pay again.
  let dropped = 0;
  await clerk.page.route("https://soroban-testnet.stellar.org/**", async (route) => {
    if (dropped > 0 || !route.request().postData()?.includes('"sendTransaction"')) return route.fallback();
    dropped++;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await clerk.press("Pay 100 XLM");
  const answer = clerk.page.locator(".answer");
  await answer.getByText("Paid").waitFor();
  assert.equal(dropped, 1);
  await clerk.page.getByPlaceholder("supplier.com").fill(thiefKey.publicKey());
  await clerk.press("Pay 100 XLM");
  await answer.getByText("Refused").waitFor();
  assert.match(await answer.innerText(), /does not belong to any domain the company approved/);
  assert.equal(await answer.getByRole("link", { name: "See it on Stellar" }).count(), 1);
  await tryOut(domain, "Allowed", /would pay this address.*nothing was sent/s);

  // Someone changes the record. The admin sees it and stops the domain.
  records[domain] = nextKey.publicKey();
  await supplier.press("Check it on Stellar");
  await supplier.press("Put it on Stellar");
  await supplier.page.getByText("The proof is on Stellar").waitFor();
  await clerk.page.getByPlaceholder("supplier.com").fill(domain);
  await clerk.press("Check it on Stellar");
  await visitor.page.getByText("New address. Check it").waitFor();
  // The admin's page has been open all along, and has to notice by itself.
  const warning = admin.page.getByRole("alert").filter({ hasText: "changed its address" });
  await warning.waitFor();
  await warning.getByRole("button", { name: `Stop paying ${domain}` }).click();
  await admin.page.getByText("The company has not approved this domain.").waitFor();

  // The visitor's page follows by itself.
  await visitor.page.getByText("Stopped", { exact: true }).waitFor();
  assert.match(await visitor.page.locator(".stubs li").innerText(), new RegExp(`^100 XLM\\s+${domain}`));

  // Two weeks later the public node has forgotten all of it. The payment and
  // the stop still show.
  const later = await person();
  await later.page.route("https://soroban-testnet.stellar.org/**", async (route) => {
    const { id, method } = route.request().postDataJSON();
    if (method !== "getEvents") return route.fallback();
    const range = { oldestLedger: 1, latestLedger: 2, cursor: "" };
    await route.fulfill({ json: { jsonrpc: "2.0", id, result: { events: [], ...range } } });
  });
  await later.open(company);
  await later.page.getByText("Stopped", { exact: true }).waitFor();
  assert.match(await later.page.locator(".stubs li").innerText(), new RegExp(`^100 XLM\\s+${domain}`));
});

test("two admins sign everything together, and change the daily limit", async () => {
  const [firstKey, secondKey, clerkKey] = [Keypair.random(), Keypair.random(), Keypair.random()];
  const [first, second] = await Promise.all([person(firstKey), person(secondKey)]);
  await Promise.all([
    first.open("#/open").then(() => connect(first)),
    second.open("#/open").then(() => connect(second)),
  ]);
  await first.page.getByLabel("Wallet address of the clerk").fill(clerkKey.publicKey());
  await first.press("Add an admin who has to agree");
  await first.page.getByLabel("Admin 2").fill(secondKey.publicKey());
  await first.page.getByLabel("XLM, Stellar’s own coin").check();
  await first.press("Open the account");
  await first.page.waitForURL(/#\/company\/C/);

  /** The first admin has started something. The second one gets the link. */
  const signTogether = async (what: string) => {
    await first.page.getByText("Signed by 1 of 2 admins").waitFor();
    await first.page.evaluate(() => {
      navigator.clipboard.writeText = async (text) => void Object.assign(globalThis, { copied: text });
    });
    await first.press("Copy the link to sign");
    const link = await first.page.evaluate(() => (globalThis as unknown as { copied: string }).copied);
    await second.open(new URL(link).hash);
    await second.page.getByText(what).waitFor();
    await second.press("Sign and do it");
    await second.page.getByText("See it on Stellar").waitFor();
  };

  const domain = `acme-${randomBytes(3).toString("hex")}.test`;
  await first.page.getByPlaceholder("supplier.com").fill(domain);
  await first.press(`Approve ${domain}`);
  await signTogether(`Allow payments to ${domain}.`);
  await first.page.getByText("Approved", { exact: true }).waitFor();

  await first.page.getByLabel("New daily limit, in XLM").fill("50");
  await first.press("Change it");
  await signTogether("Set the daily limit to 50 XLM");
  await first.press("Remove the old limit");
  await signTogether("Remove an earlier daily limit");
  await first.page.getByText("50 XLM, of which 50 is left").waitFor();
  await first.page.getByLabel("New daily limit, in XLM").waitFor();
});
