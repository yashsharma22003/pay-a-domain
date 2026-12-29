import { type FormEvent, useCallback, useEffect, useState } from "react";
import { type Binding, deployment, prove, resolve } from "client";
import { ConnectWallet, Header } from "../components/Header.tsx";
import { Payee } from "../components/Payee.tsx";
import { Signatures } from "../components/Signatures.tsx";
import { RecordToAdd } from "../components/RecordToAdd.tsx";
import { Rosette } from "../components/Rosette.tsx";
import { CopyButton } from "../components/Share.tsx";
import { PrepareWallet, useWalletState } from "../components/TestMoney.tsx";
import { lookUp, ROOT } from "../dns.ts";
import { type Readiness, readinessOf } from "../readiness.ts";
import { cleaned, contractUrl, isDomain, short, when } from "../text.ts";
import { useAction } from "../useAction.ts";
import { checkUrl, getPaidUrl } from "../useRoute.ts";
import { useWallet } from "../wallet.tsx";

const EXAMPLES = ["paypal.com", "google.com", "ietf.org"];

type Check =
  | { state: "none" | "running" }
  | { state: "failed"; problem: string }
  | { state: "done"; result: Readiness };

interface Props {
  domain: string;
  /** The visitor owns the domain and wants to be paid at it. */
  owner: boolean;
}

/**
 * Says whether a domain can be paid, and what is missing. Checking needs no
 * wallet. The domain's owner can go on from there until it can be paid.
 */
export function CheckPage({ domain, owner }: Props) {
  const { signer } = useWallet();
  const wallet = useWalletState(owner ? signer : undefined);
  const url = owner ? getPaidUrl : checkUrl;
  const [input, setInput] = useState(domain);
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<Check>({ state: "none" });
  const typed = cleaned(input);

  useEffect(() => {
    setInput(domain);
    if (domain === "") return setCheck({ state: "none" });
    if (!isDomain(domain)) {
      return setCheck({
        state: "failed",
        problem: "Enter a domain directly below its ending, such as acme.com.",
      });
    }
    let current = true;
    const show = (check: Check) => current && setCheck(check);
    show({ state: "running" });
    readinessOf(domain).then(
      (result) => show({ state: "done", result }),
      (error: unknown) => {
        console.error(error);
        show({ state: "failed", problem: "Could not reach DNS or Stellar. Try again." });
      },
    );
    return () => {
      current = false;
    };
  }, [domain, attempt]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (typed === domain) setAttempt((count) => count + 1);
    else location.hash = url(typed);
  }

  const result = check.state === "done" ? check.result : undefined;
  const signed = !result || !isSigned(result) ? 0 : result.status === "ready" ? 6 : 5;
  const address = result?.status === "ready" ? result.address : domain;
  return (
    <div className="page">
      <Header>
        {!owner && <a href={getPaidUrl(domain)}>This is my domain</a>}
      </Header>
      <main className="cheque">
        <form className="slip" onSubmit={submit}>
          <div className="order">
            <h1>{owner ? "Get paid at your domain" : "Can this domain be paid?"}</h1>
            <Payee label="Domain" value={input} onChange={setInput} />
            <button className="primary" disabled={typed === "" || check.state === "running"}>
              {check.state === "running" ? "Checking the signatures…" : "Check it on Stellar"}
            </button>
            <div className="verdict" role="status">
              {check.state === "none" && owner && (
                <p>
                  Enter the domain that your customers know you by. You add one record to its DNS,
                  and from then on they pay the domain. Nobody can redirect them with an email.
                </p>
              )}
              {check.state === "none" && !owner && (
                <p>
                  Any company’s domain will do. A contract on Stellar checks its live DNS signatures
                  while you wait. Try{" "}
                  {EXAMPLES.map((example, i) => (
                    <span key={example}>
                      {i > 0 && (i === EXAMPLES.length - 1 ? " or " : ", ")}
                      <a href={checkUrl(example)}>{example}</a>
                    </span>
                  ))}
                  .
                </p>
              )}
              {check.state === "failed" && <p role="alert">{check.problem}</p>}
              {result && <Verdict domain={domain} result={result} owner={owner} />}
              {result?.status === "ready" && owner && <OnStellar domain={domain} address={result.address} />}
              {result && result.status !== "ready" && owner && (
                <button type="button" onClick={() => setAttempt((count) => count + 1)}>
                  Check again
                </button>
              )}
            </div>
          </div>
          <div className="seal">
            <Rosette address={address} signed={signed} />
            <p>
              {result?.status === "ready" && result.address !== "none" ? (
                <span className="address">{short(result.address)}</span>
              ) : signed === 5 ? (
                "The outer ring is its payment record"
              ) : (
                "One ring for each signature"
              )}
            </p>
          </div>
          {signed > 0 && (
            <Signatures domain={domain} address={address} signed={signed}>
              {signed === 6 ? "All six" : "Five of six"} signatures pass, checked just now by{" "}
              <a href={contractUrl(signed === 6 ? deployment.registries.real : deployment.probe)}>
                a contract on Stellar
              </a>
            </Signatures>
          )}
        </form>
      </main>
      <aside className="outside">
        <RecordToAdd
          domain={isDomain(domain) ? domain : "your domain"}
          result={result}
          wallet={owner ? signer?.address : undefined}
        />
        {owner && (
          <section className="dns">
            <h2>The wallet that gets the money</h2>
            {signer ? (
              <>
                <p>
                  The record names <span className="address">{short(signer.address)}</span>. Change
                  the address in the field if you want to be paid somewhere else.
                </p>
                <PrepareWallet signer={signer} usdc wallet={wallet} />
                {wallet.state?.exists && wallet.state.usdc && (
                  <p>It can receive XLM and Circle’s test USDC.</p>
                )}
              </>
            ) : (
              <ConnectWallet
                primary={false}
                why="Connect it to fill in its address, or type any Stellar address into the record."
              />
            )}
          </section>
        )}
      </aside>
    </div>
  );
}

const isSigned = ({ status }: Readiness) =>
  status === "ready" || status === "no record" || status === "bad record";

/** The last step for the owner: the proof on Stellar, which runs out after a week. */
function OnStellar({ domain, address }: { domain: string; address: string }) {
  const { signer } = useWallet();
  const { busy, error, run } = useAction();
  const [binding, setBinding] = useState<Binding | "none">();
  const load = useCallback(
    async () => setBinding((await resolve(ROOT, domain)) ?? "none"),
    [domain],
  );
  useEffect(() => {
    load().catch(console.error);
  }, [load, address]);

  if (binding === undefined) return null;
  const stored = binding === "none" ? "none" : binding.address;
  const publish = () =>
    run("Sign the proof in your wallet. Stellar then checks the signatures", async () => {
      const lookup = await lookUp(domain);
      if (!("steps" in lookup)) throw new Error("The record has disappeared from DNS. Check it again.");
      await prove(ROOT, signer!, lookup.steps);
      await load();
    });
  const button = (label: string, className = "primary") => (
    <button type="button" className={className} disabled={busy !== undefined} onClick={publish}>
      {busy ? `${busy}…` : label}
    </button>
  );
  if (stored === address) {
    return binding === "none" ? null : (
      <>
        <p>
          The proof is on Stellar and valid until {when(binding.expiresAt)}. Every company that
          approves {domain} can pay you now, after its waiting period.
        </p>
        <div className="actions">
          <CopyButton text={`Please pay us at ${domain}`} label="Copy the line for your customer" />
          {signer && button("Renew the proof", "")}
        </div>
        {error && <p role="alert">{error}</p>}
      </>
    );
  }
  return (
    <>
      <p>
        {stored === "none"
          ? "One step is left: put the proof on Stellar, where your customers’ accounts look it up."
          : `Stellar still has your old address ${short(stored)}. Put the new proof there.`}
      </p>
      {signer ? button("Put it on Stellar") : <ConnectWallet why="Any wallet with test XLM can send it." />}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function Verdict({ domain, result, owner }: { domain: string; result: Readiness; owner: boolean }) {
  const ending = domain.slice(domain.indexOf("."));
  switch (result.status) {
    case "ready":
      return result.address === "none" ? (
        <>
          <h2>Not at the moment</h2>
          <p>{domain} has published that it does not want to be paid for now.</p>
        </>
      ) : (
        <>
          <h2>{owner ? "Your record is right" : "Yes"}</h2>
          <p>
            {domain} has published <span className="address">{short(result.address)}</span>, and
            its signatures prove it.
          </p>
          {result.behind && (
            <p>
              The DNS server asked just now still gives an earlier record. This address comes from
              the newer one, which Stellar already has.
            </p>
          )}
        </>
      );
    case "no record":
      return (
        <>
          <h2>Almost: one record is missing</h2>
          <p>
            {domain} signs its DNS, and Stellar can check the signatures.{" "}
            {owner
              ? "Add the record below at your DNS provider. It can take a few minutes to show up here."
              : "It only has to publish where it wants to be paid."}
          </p>
        </>
      );
    case "bad record":
      return (
        <>
          <h2>Almost: its record has a mistake</h2>
          <p>{result.problem}</p>
          <p>If it was corrected just now, the old text can still show up here for up to an hour.</p>
        </>
      );
    case "unsigned":
      return (
        <>
          <h2>Not yet: its DNS is not signed</h2>
          <p>
            {domain} does not use DNSSEC, or does not exist. Without signatures nobody can prove
            what its DNS says. At many DNS providers, turning them on is one setting.
          </p>
        </>
      );
    case "unsupported":
      return (
        <>
          <h2>No: a key is not supported</h2>
          <p>
            {result.by === "ending"
              ? `The operator of ${ending} signs in a way this contract does not accept, usually with a key that is too short. No ${ending} domain can be paid for now.`
              : `${domain} signs its DNS in a way this contract does not accept, usually with a key that is too short. Its DNS provider can change that.`}
          </p>
        </>
      );
    case "broken":
      return (
        <>
          <h2>Not yet: its signatures do not add up</h2>
          <p>{result.problem}</p>
        </>
      );
  }
}
