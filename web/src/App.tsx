import { UNIT } from "client";
import { useState } from "react";
import { CheckPage } from "./components/CheckPage.tsx";
import { DnsRecord } from "./components/DnsRecord.tsx";
import { Email } from "./components/Email.tsx";
import { Opening } from "./components/Opening.tsx";
import { Payments } from "./components/Payments.tsx";
import { PaymentSlip } from "./components/PaymentSlip.tsx";
import { contractUrl } from "./text.ts";
import { useCompany } from "./useCompany.ts";
import { useCheckedDomain } from "./useRoute.ts";

export function App() {
  const checked = useCheckedDomain();
  return checked === undefined ? <PayPage /> : <CheckPage domain={checked} />;
}

function PayPage() {
  const company = useCompany();
  const { session, balance, busy } = company;
  const [payee, setPayee] = useState(session?.root === "demo" ? session.supplier : "");

  return (
    <div className="page">
      <main className="pay">
        <header className="bar">
          <span className="wordmark">Pay a Domain</span>
          {session && (
            <span className="account">
              <a href={contractUrl(session.account)}>
                {balance === undefined ? "Account" : (Number(balance) / Number(UNIT)).toLocaleString()}{" "}
                {balance !== undefined && session.currency}
              </a>
              <button className="quiet" onClick={company.close} disabled={busy !== undefined}>
                Start over
              </button>
            </span>
          )}
        </header>
        {session ? (
          <PaymentSlip
            // A new company starts with an empty slip.
            key={session.account}
            company={company}
            session={session}
            payee={payee}
            onPayee={setPayee}
          />
        ) : (
          <Opening
            busy={busy}
            error={company.error}
            onOpen={async (root, clerk) => {
              const opened = await company.open(root, clerk);
              setPayee(opened?.root === "demo" ? opened.supplier : "");
            }}
          />
        )}
      </main>
      <aside className="outside">
        <DnsRecord company={company} />
        {session?.root === "demo" && <Email session={session} onPay={setPayee} />}
      </aside>
      <Payments company={company} />
    </div>
  );
}
