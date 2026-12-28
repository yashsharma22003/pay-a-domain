import { UNIT } from "client";
import { useRef, useState } from "react";
import { CheckPage } from "./components/CheckPage.tsx";
import { DnsRecord } from "./components/DnsRecord.tsx";
import { Email } from "./components/Email.tsx";
import { Header } from "./components/Header.tsx";
import { Opening } from "./components/Opening.tsx";
import { Payments } from "./components/Payments.tsx";
import { PaymentSlip } from "./components/PaymentSlip.tsx";
import { contractUrl } from "./text.ts";
import { useCompany } from "./useCompany.ts";
import { checkUrl, useCheckedDomain } from "./useRoute.ts";

export function App() {
  const checked = useCheckedDomain();
  return checked === undefined ? <PayPage /> : <CheckPage domain={checked} />;
}

function PayPage() {
  const company = useCompany();
  const { session, balance, busy } = company;
  const [payee, setPayee] = useState(session?.root === "demo" ? session.supplier : "");
  const cheque = useRef<HTMLDivElement>(null);

  if (session === undefined) {
    return (
      <Opening
        busy={busy}
        error={company.error}
        onOpen={async (root, clerk) => {
          const opened = await company.open(root, clerk);
          setPayee(opened?.root === "demo" ? opened.supplier : "");
        }}
      />
    );
  }

  /** What happens outside the company changes the cheque, so it must be in view. */
  const showCheque = () => {
    if (cheque.current!.getBoundingClientRect().top < 0) cheque.current!.scrollIntoView();
  };
  return (
    <div className="page">
      <Header>
        <a href={checkUrl()}>Check a real domain</a>
        <a href={contractUrl(session.account)}>
          {balance === undefined ? "Account" : (Number(balance) / Number(UNIT)).toLocaleString()}{" "}
          {balance !== undefined && session.currency}
        </a>
        <button className="link" onClick={company.close} disabled={busy !== undefined}>
          Start over
        </button>
      </Header>
      <main className="cheque" ref={cheque}>
        <PaymentSlip
          // A new company starts with an empty slip.
          key={session.account}
          company={company}
          session={session}
          payee={payee}
          onPayee={setPayee}
        />
        <Payments company={company} />
      </main>
      <aside className="outside">
        <DnsRecord company={company} session={session} onChange={showCheque} />
        {session.root === "demo" && (
          <Email
            session={session}
            onPay={(payee) => {
              setPayee(payee);
              showCheque();
            }}
          />
        )}
      </aside>
    </div>
  );
}
