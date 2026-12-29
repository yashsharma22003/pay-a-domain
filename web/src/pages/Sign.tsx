import { useEffect, useState } from "react";
import {
  actionOf,
  type AdminAction,
  type CompanyRecord,
  complete,
  cosign,
  isOpen,
  type Proposal,
  readCompany,
  readProposal,
} from "client";
import { ForOthers } from "../components/ForOthers.tsx";
import { ConnectWallet, Header } from "../components/Header.tsx";
import { ROOT } from "../dns.ts";
import { currencyOf, explain, money, transactionUrl } from "../text.ts";
import { useAction } from "../useAction.ts";
import { companyUrl } from "../useRoute.ts";
import { useWallet } from "../wallet.tsx";

interface Request {
  proposal: Proposal;
  record: CompanyRecord;
  action: AdminAction;
  open: boolean;
}

/**
 * Where the other admins of a company sign what one of them started. The page
 * says what the call does from the call itself, not from the person who sent
 * the link.
 */
export function SignPage({ text }: { text: string }) {
  const { signer } = useWallet();
  const { busy, error, run } = useAction();
  const [request, setRequest] = useState<Request>();
  const [problem, setProblem] = useState<string>();
  const [passedOn, setPassedOn] = useState<Proposal>();
  const [done, setDone] = useState<string>();

  useEffect(() => {
    read(text).then(setRequest, (cause: unknown) => {
      console.error(cause);
      setProblem(explain(cause));
    });
  }, [text]);

  if (request === undefined) {
    return (
      <div className="page">
        <Header />
        <main>
          <p role={problem ? "alert" : "status"}>{problem ?? "Reading what there is to sign…"}</p>
        </main>
      </div>
    );
  }
  const { proposal, record, action, open } = request;
  const missing = record.admins.filter((admin) => !proposal.signed.includes(admin));
  const back = companyUrl(record.account, "domain" in action ? action.domain : "");
  const isNext = signer !== undefined && missing.includes(signer.address);

  const sign = () =>
    run("Sign in your wallet", async () => {
      if (missing.length > 1) setPassedOn(await cosign(signer!, proposal));
      else setDone((await complete(signer!, proposal)).hash);
    });

  return (
    <div className="page">
      <Header />
      <main className="cheque">
        <section className="slip form">
          <div className="order">
            <h1>Sign for the company</h1>
            <p>
              <strong>{describe(action, record)}</strong>
            </p>
            <p>
              This is for the <a href={companyUrl(record.account)}>company account</a>{" "}
              <span className="address long">{record.account}</span>. {proposal.signed.length} of{" "}
              {record.admins.length} admins have signed.
            </p>
            {done ? (
              <p role="status">
                Done. <a href={transactionUrl(done)}>See it on Stellar</a> or{" "}
                <a href={back}>go to the company</a>
              </p>
            ) : passedOn ? null : !open ? (
              <p role="alert">The time to sign this is over. Ask the first admin to start again.</p>
            ) : signer === undefined ? (
              <ConnectWallet why="Connect the wallet of a company admin." />
            ) : isNext ? (
              <>
                <button className="primary" disabled={busy !== undefined} onClick={() => void sign()}>
                  {busy ? `${busy}…` : missing.length > 1 ? "Sign" : "Sign and do it"}
                </button>
                {error && <p role="alert">{error}</p>}
              </>
            ) : (
              <p>
                {proposal.signed.includes(signer.address)
                  ? "This wallet has signed already. Send the link to another admin."
                  : "This wallet is not an admin of the company."}
              </p>
            )}
          </div>
        </section>
      </main>
      {passedOn && (
        <aside className="outside">
          <ForOthers proposal={passedOn} admins={record.admins} />
        </aside>
      )}
    </div>
  );
}

async function read(text: string): Promise<Request> {
  const proposal = readProposal(text);
  const [record, open] = await Promise.all([readCompany(ROOT, proposal.account), isOpen(proposal)]);
  const action = await actionOf(proposal);
  if (action === undefined) throw new Error("This app does not know what this would do, so do not sign it.");
  return { proposal, record, action, open };
}

function describe(action: AdminAction, record: CompanyRecord): string {
  const currency = currencyOf(record.token);
  switch (action.type) {
    case "approve":
      return `Allow payments to ${action.domain}.`;
    case "stop":
      return `Stop all payments to ${action.domain}.`;
    case "add clerk":
      return `Let ${action.address} pay for the company.`;
    case "remove clerk": {
      const clerk = record.clerks.find(({ id }) => id === action.id);
      return clerk ? `Take ${clerk.address} off the clerks.` : "Remove a clerk who is no longer on the list.";
    }
    case "set limit":
      return `Set the daily limit to ${money(action.limit)} ${currency}, for these clerks: ${action.clerks.join(", ")}.`;
    case "remove limit":
      return action.rule === record.payRule
        ? "Remove the current daily limit. Without it, nobody can pay."
        : "Remove an earlier daily limit, so that only the current one counts.";
  }
}
