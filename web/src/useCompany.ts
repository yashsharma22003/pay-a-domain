import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Payee, type Payment, prove, type Reason, type Root, UNIT } from "client";
import { type Lookup, lookUp } from "./chains.ts";
import { type Clerk, companyOf, load, openSession, save, type Session, signers } from "./session.ts";

/** One line of the payments list. */
export interface Entry {
  id: string;
  /** What the clerk typed: a domain, or a bare address. */
  payee: string;
  address: string;
  amount: number;
  payment: Payment;
}

/** What is known about the domain on the payment slip. */
export interface Supplier {
  domain: string;
  lookup: Lookup;
  /** What the account would do now. */
  onStellar: Payee | Reason;
}

/** The last address the account had for a domain, and the one before it. */
export interface Known {
  address: string;
  before?: string;
}

export type Company = ReturnType<typeof useCompany>;

export function useCompany() {
  const [session, setSession] = useState(() => load<Session>("session"));
  const [entries, setEntries] = useState(() => load<Entry[]>("payments") ?? []);
  /** The last proof of each domain made here, by transaction. */
  const [proofs, setProofs] = useState(() => load<Record<string, string>>("proofs") ?? {});
  /** Kept here because the ledger does not list a domain's old addresses. */
  const [known, setKnown] = useState(() => load<Record<string, Known>>("known") ?? {});
  const [supplier, setSupplier] = useState<Supplier>();
  const [balance, setBalance] = useState<bigint>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  /** Only the newest look-up may set the supplier. */
  const latest = useRef("");

  useEffect(() => save("session", session), [session]);
  useEffect(() => save("payments", entries), [entries]);
  useEffect(() => save("proofs", proofs), [proofs]);
  useEffect(() => save("known", known), [known]);

  const company = useMemo(() => session && companyOf(session), [session?.account]);

  /** Runs one action at a time and shows what goes wrong. */
  const run = useCallback(async <T>(label: string, action: () => Promise<T>) => {
    setBusy(label);
    setError(undefined);
    try {
      return await action();
    } catch (cause) {
      console.error(cause);
      setError(explain(cause));
      return undefined;
    } finally {
      setBusy(undefined);
    }
  }, []);

  const refresh = useCallback(
    async (domain: string, current = session) => {
      if (current === undefined || company === undefined) return;
      latest.current = domain;
      const [lookup, onStellar] = await Promise.all([
        lookUp(current.root, domain, current.test),
        company.payee(domain),
      ]);
      if (typeof onStellar === "object") {
        setKnown((all) => ({ ...all, [domain]: remember(all[domain], onStellar.address) }));
      }
      if (latest.current === domain) setSupplier({ domain, lookup, onStellar });
      return { lookup, onStellar };
    },
    [session, company],
  );

  useEffect(() => {
    company?.balance().then(setBalance, console.error);
  }, [company, entries]);

  const open = (root: Root, clerk: Clerk) =>
    run("Starting", async () => {
      const opened = await openSession(root, clerk, setBusy);
      setSession(opened);
      return opened;
    });

  const close = () => {
    setSession(undefined);
    setEntries([]);
    setProofs({});
    setKnown({});
    setSupplier(undefined);
    setBalance(undefined);
  };

  const select = (domain: string) =>
    run("Reading the domain's DNS", async () => void (await refresh(domain)));

  const clear = () => {
    latest.current = "";
    setSupplier(undefined);
  };

  /**
   * Submits what a domain publishes now, and tells the account about it if
   * the account has approved the domain.
   */
  async function submit(current: Session, domain: string, approval: Promise<boolean>) {
    const { anyone } = signers(current);
    const lookup = await lookUp(current.root, domain, current.test);
    if (!("steps" in lookup)) return;
    setBusy("Stellar is checking the signatures");
    const [{ hash }, approved] = await Promise.all([
      prove(current.root, anyone, lookup.steps),
      approval,
    ]);
    setProofs((all) => ({ ...all, [domain]: hash }));
    if (approved && lookup.status === "published") {
      setBusy("Telling the account the address");
      await company!.link(anyone, domain);
    }
  }

  const approve = (domain: string) =>
    run("The admin is approving the domain", async () => {
      // Different people send these, so neither has to wait for the other.
      await submit(session!, domain, company!.approve(domain).then(() => true));
      await refresh(domain);
    });

  const stop = (domain: string) =>
    run("The admin is stopping the domain", async () => {
      await company!.remove(domain);
      await refresh(domain);
    });

  const update = (domain: string) =>
    run("Reading the domain's DNS", async () => {
      await submit(session!, domain, Promise.resolve(true));
      await refresh(domain);
    });

  /** Plays the supplier: changes the test domain's record and submits it. */
  const publish = (domain: string, address: string) =>
    run("The supplier is changing its DNS record", async () => {
      const changed = { ...session!, test: { ...session!.test, [domain]: address } };
      setSession(changed);
      const approved = company!.payee(domain).then((payee) => payee !== "DomainNotApproved");
      await submit(changed, domain, approved);
      if (latest.current === domain) await refresh(domain, changed);
    });

  const pay = (payee: string, address: string, amount: number) =>
    run("The account is deciding", async () => {
      const payment = await company!.pay(address, BigInt(Math.round(amount * 100)) * (UNIT / 100n));
      const id = crypto.randomUUID();
      setEntries((all) => [{ id, payee, address, amount, payment }, ...all]);
      return id;
    });

  return {
    session, entries, proofs, known, supplier, balance, busy, error,
    open, close, select, clear, approve, stop, update, publish, pay,
  };
}

function remember(last: Known | undefined, address: string): Known {
  if (last === undefined) return { address };
  return last.address === address ? last : { address, before: last.address };
}

function explain(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  // The Stellar SDK reports a request that got no answer as an AxiosError
  // without a response.
  const unanswered = cause.name === "AxiosError" && !("response" in cause && cause.response);
  if (unanswered || cause.name === "TypeError" || cause.name === "TimeoutError") {
    return "Could not reach the network. Check your connection and try again.";
  }
  // The first line says what happened. The rest is a log for developers.
  return cause.message.split("\n")[0]!;
}
