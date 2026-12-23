import { type CSSProperties, type FormEvent, useEffect, useState } from "react";
import { deployment } from "client";
import { type Readiness, readinessOf } from "../readiness.ts";
import { contractUrl, isDomain, short } from "../text.ts";
import { checkUrl } from "../useRoute.ts";
import { ProofSteps } from "./Proof.tsx";
import { RecordToAdd } from "./RecordToAdd.tsx";

const EXAMPLES = ["paypal.com", "google.com", "ietf.org"];

type Check =
  | { state: "none" | "running" }
  | { state: "failed"; problem: string }
  | { state: "done"; result: Readiness };

/** Says whether any real domain could be paid. Needs no wallet. */
export function CheckPage({ domain }: { domain: string }) {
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
    else location.hash = checkUrl(typed);
  }

  const result = check.state === "done" ? check.result : undefined;
  return (
    <div className="page check">
      <main className="pay">
        <header className="bar">
          <a className="wordmark" href="#">
            Pay a Domain
          </a>
          <a href="#">Try a payment</a>
        </header>
        <form className="slip" onSubmit={submit}>
          <h1 className="question">Can this domain be paid?</h1>
          <label className="payee">
            <span className="hidden">Domain</span>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="supplier.com"
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="off"
              inputMode="url"
              style={{ "--letters": Math.max(input.length, 12) } as CSSProperties}
            />
          </label>
          <div className="actions">
            <button className="primary" disabled={typed === "" || check.state === "running"}>
              {check.state === "running" ? "Checking the signatures…" : "Check it on Stellar"}
            </button>
          </div>
          <div className="verdict" role="status">
            {check.state === "none" && (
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
            {result && <Verdict domain={domain} result={result} />}
          </div>
          {result && isSigned(result) && (
            <ProofSteps domain={domain} checked={result.status === "ready" ? 6 : 5}>
              {result.status === "ready" ? "All six" : "Five of six"} signatures pass, checked just
              now by{" "}
              <a
                href={contractUrl(
                  result.status === "ready" ? deployment.registries.real : deployment.probe,
                )}
              >
                a contract on Stellar
              </a>
            </ProofSteps>
          )}
        </form>
      </main>
      <aside className="outside">
        <RecordToAdd domain={isDomain(domain) ? domain : "your domain"} result={result} />
      </aside>
    </div>
  );
}

const isSigned = ({ status }: Readiness) =>
  status === "ready" || status === "no record" || status === "bad record";

/** Accepts a pasted web address too. */
const cleaned = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");

function Verdict({ domain, result }: { domain: string; result: Readiness }) {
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
          <h2>Yes</h2>
          <p>
            {domain} has published <span className="address">{short(result.address)}</span>, and
            its signatures prove it.
          </p>
        </>
      );
    case "no record":
      return (
        <>
          <h2>Almost: one record is missing</h2>
          <p>
            {domain} signs its DNS, and Stellar can check the signatures. It only has to publish
            where it wants to be paid.
          </p>
        </>
      );
    case "bad record":
      return (
        <>
          <h2>Almost: its record has a mistake</h2>
          <p>{result.problem}</p>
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
