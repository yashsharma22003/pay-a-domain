import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type AdminAction,
  type Answer,
  Company,
  type CompanyEvent,
  companyHistory,
  type CompanyRecord,
  linkedDomain,
  NotACompany,
  type Past,
  pastOf,
  type Payee,
  type Payment,
  type Proposal,
  prove,
  readCompany,
  type Reason,
  resolve,
  transfer,
} from "client";
import { signedAt } from "prover";
import { type Lookup, lookUp, ROOT } from "./dns.ts";
import { explain, units } from "./text.ts";
import { useAction } from "./useAction.ts";
import { useWallet } from "./wallet.tsx";

export type Role = "admin" | "clerk" | "visitor";
/** Parts of the page with buttons. Each reports on its own actions. */
export type Part = "slip" | "money" | "people";

/** What is known about the domain on the payment slip. */
export interface Supplier {
  domain: string;
  lookup: Lookup;
  /** What the account would do now. */
  onStellar: Payee | Reason;
  /** The account knows whose address this is. Payments need that. */
  linked: boolean;
  /** The address the account knew before this one, if it changed lately. */
  before: string | undefined;
}

/** The last payment asked for, with the account's answer. A visitor only gets a preview. */
export interface Attempt {
  address: string;
  payment: Payment | Answer;
}

export type CompanyView = ReturnType<typeof useCompany>;

/** How often to look for what others did. */
const REFRESH_MS = 15_000;

/** One company, as the ledger has it, and what the connected wallet may do. */
export function useCompany(account: string) {
  const { signer } = useWallet();
  const { busy, error, run: act, say } = useAction();
  const [part, setPart] = useState<Part>("slip");
  const [record, setRecord] = useState<CompanyRecord>();
  const [events, setEvents] = useState<CompanyEvent[]>();
  /** Payments older than the events. Missing until they are read, or if they cannot be. */
  const [past, setPast] = useState<Past>();
  const [problem, setProblem] = useState<string>();
  const [supplier, setSupplier] = useState<Supplier>();
  const [attempt, setAttempt] = useState<Attempt>();
  /** The last problem was only that the domain could not be read. */
  const [unread, setUnread] = useState(false);
  /** What the other admins still have to sign. */
  const [proposal, setProposal] = useState<Proposal>();
  /** Only the newest look-up may set the supplier. */
  const latest = useRef("");
  /** Looks at the domain on the slip again, also if that failed, unless someone is signing. */
  const lookAgain = useRef<() => Promise<unknown>>(undefined);

  const refresh = useCallback(async () => {
    const [record, history] = await Promise.all([
      readCompany(ROOT, account),
      companyHistory(account),
    ]);
    setRecord(record);
    setEvents(history);
    setProblem(undefined);
    return { record, history };
  }, [account]);

  useEffect(() => {
    const load = () =>
      (lookAgain.current ?? refresh)().catch((cause: unknown) => {
        console.error(cause);
        setProblem(explain(cause));
        // Nothing will change about a wrong address.
        if (cause instanceof NotACompany) clearInterval(timer);
      });
    const timer = setInterval(load, REFRESH_MS);
    void load();
    return () => clearInterval(timer);
  }, [refresh]);

  const clerks = record?.clerks.map(({ address }) => address).join();
  useEffect(() => {
    if (!record) return;
    let gone = false;
    const load = () =>
      pastOf(record).then(
        (past) => gone || (setPast(past), clearInterval(timer)),
        (cause: unknown) => console.error(cause),
      );
    const timer = setInterval(load, 4 * REFRESH_MS);
    void load();
    return () => {
      gone = true;
      clearInterval(timer);
    };
    // Old payments stay as they are, so they are read once for each group of clerks.
  }, [record?.account, clerks]);

  const history = useMemo(() => events && together(past, events), [past, events]);

  const roles: Role[] = [];
  if (signer && record?.admins.includes(signer.address)) roles.push("admin");
  if (signer && record?.clerks.some(({ address }) => address === signer.address)) roles.push("clerk");

  const company = useMemo(
    () =>
      record &&
      new Company({
        account,
        token: record.token,
        payRule: record.payRule,
        admins: record.admins,
        admin: signer,
        clerk: signer,
      }),
    // Admins and token only change along with the rules, and a new record
    // comes every few seconds.
    [account, record?.token, record?.payRule, record?.admins.join(), signer],
  );

  async function look(domain: string): Promise<Supplier> {
    const [answer, onStellar, newest, { history }] = await Promise.all([
      lookUp(domain),
      company!.payee(domain),
      resolve(ROOT, domain),
      refresh(),
    ]);
    // For an hour after a change, DNS can still give an older record than
    // the one on Stellar.
    const isOld =
      newest !== undefined &&
      "steps" in answer &&
      signedAt(answer.steps) * 1000 < newest.signedAt.getTime();
    const lookup: Lookup = isOld
      ? { status: "published", address: newest.address, steps: answer.steps }
      : answer;
    const address = typeof onStellar === "object" ? onStellar.address : undefined;
    return {
      domain,
      lookup,
      onStellar,
      linked: address !== undefined && (await linkedDomain(account, address)) !== undefined,
      before: address && lastOther(together(past, history), domain, address),
    };
  }

  async function show(domain: string) {
    latest.current = domain;
    const found = await look(domain);
    if (latest.current === domain) setSupplier(found);
  }

  lookAgain.current =
    company && latest.current && !busy ? () => show(latest.current) : undefined;

  const run = (label: string, action: () => Promise<unknown>, from: Part = "slip") => {
    setPart(from);
    setUnread(false);
    return act(label, action);
  };

  const select = async (domain: string) =>
    setUnread(!(await run("Reading the domain’s DNS", () => show(domain))));

  const clear = () => {
    latest.current = "";
    setSupplier(undefined);
  };

  /** What anyone may do: submit the proof, and tell the account about it. */
  async function bringUpToDate(domain: string) {
    say("Reading the domain’s DNS");
    let { lookup, onStellar, linked } = await look(domain);
    if (!("steps" in lookup)) return;
    const published = lookup.status === "published" ? lookup.address : undefined;
    const proven = typeof onStellar === "object" ? onStellar.address : undefined;
    if (published !== proven) {
      say("Sign the proof in your wallet. Stellar then checks the signatures");
      await prove(ROOT, signer!, lookup.steps);
      ({ linked } = await look(domain));
    }
    if (published !== undefined && !linked) {
      say("Sign once more, to tell the account whose address this is");
      await company!.link(signer!, domain);
    }
  }

  /**
   * Does what an admin wants, or prepares it if other admins have to sign too.
   * Answers whether it is done.
   */
  async function decide(action: AdminAction): Promise<boolean> {
    setProposal(undefined);
    if (company!.needsOthers) {
      setProposal(await company!.propose(action));
      return false;
    }
    await company!.manage(action);
    return true;
  }

  const approve = (domain: string) =>
    run("Sign the approval in your wallet", async () => {
      if (await decide({ type: "approve", domain })) await bringUpToDate(domain);
      await show(domain);
    });

  const stop = (domain: string) =>
    run("Sign in your wallet to stop this domain", async () => {
      await decide({ type: "stop", domain });
      await show(domain);
    });

  const update = (domain: string) =>
    run("Reading the domain’s DNS", async () => {
      await bringUpToDate(domain);
      await show(domain);
    });

  const renew = (domain: string) =>
    run("Sign the proof in your wallet", async () => {
      const lookup = await lookUp(domain);
      if ("steps" in lookup) await prove(ROOT, signer!, lookup.steps);
      await show(domain);
    });

  /**
   * Shows the result of something that is on the ledger already. It must not
   * look as if that had failed, and the page refreshes again by itself.
   */
  const reload = () => refresh().catch(console.error);

  const pay = (address: string, amount: number) =>
    run("Sign the payment in your wallet. The account then decides", async () => {
      setAttempt(undefined);
      setAttempt({ address, payment: await company!.pay(address, units(amount)) });
      await reload();
    });

  /** Asks the account what it would say to one of its clerks. Sends nothing. */
  const ask = (address: string, amount: number) =>
    run("The account is deciding", async () => {
      setAttempt(undefined);
      const payment = await company!.wouldPay(record!.clerks[0]!.address, address, units(amount));
      setAttempt({ address, payment });
    });

  const deposit = (amount: number) =>
    run("Sign the deposit in your wallet", async () => {
      await transfer(signer!, record!.token, account, units(amount));
      await reload();
    }, "money");

  const addClerk = (address: string) =>
    run("Sign in your wallet to add the clerk", async () => {
      await decide({ type: "add clerk", address });
      await reload();
    }, "people");

  const removeClerk = (id: number) =>
    run("Sign in your wallet to remove the clerk", async () => {
      await decide({ type: "remove clerk", id });
      await reload();
    }, "people");

  /** Two steps, because one rule replaces another. Until the second, both limits count. */
  const setLimit = (amount: number) =>
    run("Sign the new limit in your wallet", async () => {
      const { clerks, payRule } = record!;
      const limit = units(amount);
      if (await decide({ type: "set limit", limit, clerks: clerks.map(({ address }) => address) })) {
        say("Sign once more, to remove the old limit");
        await decide({ type: "remove limit", rule: payRule });
      }
      await reload();
    }, "money");

  const removeOldLimit = () =>
    run("Sign in your wallet to remove the old limit", async () => {
      await decide({ type: "remove limit", rule: record!.oldPayRules[0]! });
      await reload();
    }, "money");

  return {
    account, record, history, past, problem, roles, supplier, attempt, busy, error, unread, part,
    select, clear, approve, stop, update, renew, pay, ask, deposit, addClerk, removeClerk,
    setLimit, removeOldLimit, proposal,
    forget: () => setAttempt(undefined),
    retry: () => void run("Reading the ledger", refresh),
  };
}

/** Older payments, then all events of the last week. The two overlap. */
function together(past: Past | undefined, events: CompanyEvent[]): CompanyEvent[] {
  const known = new Set(events.map(({ hash }) => hash));
  return [...(past?.payments ?? []).filter(({ hash }) => !known.has(hash)), ...events];
}

/** Domains that were paid, or came up in the last week, the newest first. */
export function domainsOf(history: CompanyEvent[], past?: Past) {
  const domains = new Map<string, DomainRow>();
  for (const event of history) {
    const { domain, type } = event;
    const row = domains.get(domain) ?? {
      domain,
      state: past?.stopped.includes(domain) ? "stopped" : "approved",
    };
    // A payment says nothing about today. The other events are of the last week.
    if (type !== "paid") row.state = type === "removed" ? "stopped" : "approved";
    if (event.type === "paid") row.address = event.address;
    if (event.type === "linked") {
      if (row.address !== undefined && row.address !== event.address) row.changedAt = event.time;
      row.address = event.address;
    }
    domains.delete(domain);
    domains.set(domain, row);
  }
  return [...domains.values()].reverse();
}

interface DomainRow {
  domain: string;
  state: "approved" | "stopped";
  address?: string;
  /** When the account was told about a different address than before. */
  changedAt?: Date;
}

export const paymentsOf = (history: CompanyEvent[]) =>
  history.filter((event) => event.type === "paid").reverse();

/** The address that a domain's current one replaced: known in the last week, or the last one paid. */
function lastOther(history: CompanyEvent[], domain: string, address: string): string | undefined {
  const addresses = (type: CompanyEvent["type"]) =>
    history.flatMap((event) =>
      event.type === type && event.domain === domain && "address" in event ? [event.address] : [],
    );
  const paid = addresses("paid").at(-1);
  return (
    addresses("linked").findLast((known) => known !== address) ?? (paid === address ? undefined : paid)
  );
}
