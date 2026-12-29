import { CheckPage } from "./pages/Check.tsx";
import { CompanyPage } from "./pages/Company.tsx";
import { Home } from "./pages/Home.tsx";
import { OpenPage } from "./pages/Open.tsx";
import { SignPage } from "./pages/Sign.tsx";
import { useRoute } from "./useRoute.ts";
import { WalletProvider } from "./wallet.tsx";

export function App() {
  return (
    <WalletProvider>
      <Page />
    </WalletProvider>
  );
}

function Page() {
  const route = useRoute();
  switch (route.page) {
    case "check":
      return <CheckPage domain={route.domain} owner={false} />;
    case "get paid":
      return <CheckPage domain={route.domain} owner />;
    case "open":
      return <OpenPage />;
    case "company":
      return <CompanyPage key={route.account} account={route.account} payee={route.payee} />;
    case "sign":
      return <SignPage key={route.proposal} text={route.proposal} />;
    case "home":
      return <Home />;
  }
}
