use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger as _},
};

const NOW: u64 = 1_800_000_000;
const WAIT: u64 = 3_600;

/// Stands in for the registry: returns whatever binding a test sets.
#[contract]
struct FakeRegistry;

#[contractimpl]
impl FakeRegistry {
    pub fn set(env: Env, binding: Option<Binding>) {
        env.storage()
            .instance()
            .set(&symbol_short!("binding"), &binding);
    }

    pub fn resolve(env: Env, _domain: String) -> Option<Binding> {
        env.storage().instance().get(&symbol_short!("binding"))?
    }
}

struct Setup {
    env: Env,
    payout: GrantPayoutClient<'static>,
    registry: FakeRegistryClient<'static>,
    token: token::Client<'static>,
    domain: String,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let issuer = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(issuer).address();
    let registry = env.register(FakeRegistry, ());
    let settings = Settings {
        admin: Address::generate(&env),
        registry: registry.clone(),
        token: token.clone(),
        waiting_period: WAIT,
    };
    let payout = env.register(GrantPayout, (settings,));
    token::StellarAssetClient::new(&env, &token).mint(&payout, &1_000);
    Setup {
        payout: GrantPayoutClient::new(&env, &payout),
        registry: FakeRegistryClient::new(&env, &registry),
        token: token::Client::new(&env, &token),
        domain: String::from_str(&env, "acme.com"),
        env,
    }
}

impl Setup {
    /// Makes the domain publish a new address that was first seen at `since`.
    fn publish(&self, since: u64) -> Address {
        let address = Address::generate(&self.env);
        self.registry.set(&Some(Binding {
            address: address.clone(),
            expires_at: NOW + 1,
            since,
            signed_at: since,
        }));
        address
    }

    fn refusal(&self) -> Error {
        self.payout.try_pay(&self.domain).unwrap_err().unwrap()
    }
}

#[test]
fn a_grant_goes_to_the_domains_current_address_once() {
    let s = setup();
    s.publish(NOW - 2 * WAIT);
    s.payout.award(&s.domain, &300);
    let moved_to = s.publish(NOW - WAIT);

    assert_eq!(s.payout.pay(&s.domain), moved_to);
    assert_eq!(s.token.balance(&moved_to), 300);
    assert_eq!(s.refusal(), Error::NoGrant);
}

#[test]
fn nothing_is_paid_without_a_current_address() {
    let s = setup();
    s.payout.award(&s.domain, &300);
    assert_eq!(s.refusal(), Error::NoCurrentAddress);
}

#[test]
fn a_new_address_has_to_wait() {
    let s = setup();
    s.payout.award(&s.domain, &300);
    s.publish(NOW - WAIT + 1);
    assert_eq!(s.refusal(), Error::TooEarly);
}

#[test]
fn only_the_administrator_awards_grants() {
    let s = setup();
    assert_eq!(
        s.payout.try_award(&s.domain, &0).unwrap_err().unwrap(),
        Error::InvalidAmount
    );
    s.env.set_auths(&[]);
    assert!(s.payout.try_award(&s.domain, &300).is_err());
}
