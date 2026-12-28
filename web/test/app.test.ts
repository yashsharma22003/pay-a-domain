/**
 * One visitor's story in a real browser, against the contracts on testnet: a
 * payment goes through, the address from an email is refused, and a changed
 * address can be stopped before the account pays it.
 *
 * Needs the built app and Chromium. `make browser-test` provides both.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

let server: PreviewServer;
let browser: Browser;
let page: Page;

before(async () => {
  server = await preview({ root: `${import.meta.dirname}/..`, preview: { port: 0 } });
  const proxy = process.env.HTTPS_PROXY;
  browser = await chromium.launch(
    proxy ? { proxy: { server: proxy, bypass: "localhost" } } : {},
  );
  page = await browser.newPage();
  // Every step waits for ledgers, and a new address for the waiting period.
  page.setDefaultTimeout(150_000);
});
after(async () => {
  await browser?.close();
  await server?.close();
});

test("pay a supplier, refuse a scam, stop a changed address", async () => {
  const press = (name: string | RegExp) => page.getByRole("button", { name, exact: true }).click();
  const answer = page.getByRole("status");
  const payments = page.getByRole("listitem").filter({ hasText: "TESTUSD to" });

  await page.goto(server.resolvedUrls!.local[0]!);
  await press("Open a test company");
  await press(/^Approve acme-/);
  await page.getByText("The account will pay it.").waitFor();
  await press("Pay 100 TESTUSD");
  await answer.getByText("Paid").waitFor();

  await press("Pay this address");
  await press("Pay 100 TESTUSD");
  await answer.getByText("Refused").waitFor();
  assert.match(await answer.innerText(), /does not belong to any domain the company approved/);

  // Back to the supplier, whose record now changes.
  const supplier = await page.getByRole("heading", { name: /DNS$/ }).innerText();
  await page.getByPlaceholder("supplier.com").fill(supplier.split(" ")[0]!);
  await press("Move to a new wallet");
  const warning = page.getByRole("alert").filter({ hasText: "changed its address" });
  await warning.waitFor();
  await warning.getByRole("button", { name: "Stop paying this domain" }).click();
  await page.getByText("Your company stopped paying this domain.").waitFor();

  // The first payment, once more. It is at the bottom of the list.
  await payments.last().getByRole("button", { name: "Pay this address again" }).click();
  await payments.nth(2).waitFor();
  assert.match(await payments.first().innerText(), /^Refused/);
  assert.match(await payments.first().innerText(), /has not approved this domain/);
  assert.match(await payments.last().innerText(), /^Paid/);
});
