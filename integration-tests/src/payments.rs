//! What a clerk can and cannot pay.
use crate::{company::*, types::refused};
use soroban_sdk::{testutils::MuxedAddress as _, vec, Env, MuxedAddress, Val, Vec};

/// Checks that a payment is refused for `reason` and moves nothing.
fn refused(c: &Company, to: &soroban_sdk::Address, reason: u32) {
    assert_eq!(c.pay(to, 100), Err(reason));
    assert_eq!(c.balance(&c.account), FUNDS);
    assert_eq!(c.balance(to), 0);
}

#[test]
fn proven_address_of_an_approved_domain_is_paid() {
    let c = Company::new();
    let supplier = c.supplier(1);
    // Each step is needed.
    refused(&c, &supplier, refused::UNKNOWN_RECIPIENT);
    assert_eq!(c.link("acme.test"), Err(refused::DOMAIN_NOT_APPROVED));
    c.approve("acme.test").unwrap();
    assert_eq!(c.link("acme.test"), Err(refused::NO_CURRENT_ADDRESS));
    c.prove("acme.test", 1);
    refused(&c, &supplier, refused::UNKNOWN_RECIPIENT);
    let payee = c.link("acme.test").unwrap();
    assert_eq!(payee.address, supplier);
    assert_eq!(payee.payable_from, NOW + WAIT);

    c.pass(WAIT - 1);
    refused(&c, &supplier, refused::TOO_EARLY);
    c.pass(1);
    c.pay(&supplier, 100).unwrap();
    assert_eq!(c.balance(&supplier), 100);
    assert_eq!(c.balance(&c.account), FUNDS - 100);
}

// "We changed our wallet, please use this one."
#[test]
fn address_from_an_email_is_refused() {
    let c = Company::ready_to_pay();
    refused(&c, &c.supplier(66), refused::UNKNOWN_RECIPIENT);
}

#[test]
fn lookalike_domain_is_refused() {
    let c = Company::ready_to_pay();
    c.prove("acme-pay.test", 66);
    assert_eq!(c.link("acme-pay.test"), Err(refused::DOMAIN_NOT_APPROVED));
    refused(&c, &c.supplier(66), refused::UNKNOWN_RECIPIENT);
}

// The case a plain list of approved addresses gets wrong.
#[test]
fn real_wallet_change_moves_payments_to_the_new_address() {
    let c = Company::ready_to_pay();
    c.prove("acme.test", 2);
    // The old address stops at once, before anyone tells the account.
    refused(&c, &c.supplier(1), refused::ADDRESS_CHANGED);
    refused(&c, &c.supplier(2), refused::UNKNOWN_RECIPIENT);
    c.link("acme.test").unwrap();
    refused(&c, &c.supplier(2), refused::TOO_EARLY);
    c.pass(WAIT);
    c.pay(&c.supplier(2), 100).unwrap();
    assert_eq!(c.pay(&c.supplier(1), 100), Err(refused::ADDRESS_CHANGED));
}

#[test]
fn supplier_can_stop_payments() {
    let c = Company::ready_to_pay();
    c.publish("acme.test", "none", DAY);
    refused(&c, &c.supplier(1), refused::NO_CURRENT_ADDRESS);
}

#[test]
fn expired_proof_must_be_renewed_but_does_not_wait_again() {
    let c = Company::ready_to_pay();
    c.pass(10 * DAY);
    refused(&c, &c.supplier(1), refused::NO_CURRENT_ADDRESS);
    c.prove("acme.test", 1);
    c.pay(&c.supplier(1), 100).unwrap();
}

#[test]
fn removed_domain_is_no_longer_paid() {
    let c = Company::ready_to_pay();
    c.remove("acme.test").unwrap();
    refused(&c, &c.supplier(1), refused::DOMAIN_NOT_APPROVED);
    assert_eq!(c.remove("acme.test"), Err(refused::DOMAIN_NOT_APPROVED));

    // Approving it again starts a new waiting period.
    c.approve("acme.test").unwrap();
    refused(&c, &c.supplier(1), refused::TOO_EARLY);
}

// Someone got into the supplier's DNS. The warning is only worth something if
// the company can still act on it.
#[test]
fn changed_address_can_be_stopped_during_the_wait() {
    let c = Company::ready_to_pay();
    c.prove("acme.test", 66);
    c.link("acme.test").unwrap();
    c.pass(WAIT - 1);
    c.remove("acme.test").unwrap();
    c.pass(WAIT);
    refused(&c, &c.supplier(66), refused::DOMAIN_NOT_APPROVED);
    assert_eq!(c.link("acme.test"), Err(refused::DOMAIN_NOT_APPROVED));
}

// A supplier's smart wallet is a contract.
#[test]
fn contract_address_is_paid() {
    let c = Company::ready_to_pay();
    let wallet = c.admins[0].clone();
    let address = std::format!("{}", wallet.to_string());
    c.publish("acme.test", &address, 30 * DAY);
    assert_eq!(c.link("acme.test").unwrap().address, wallet);
    c.pass(WAIT);
    c.pay(&wallet, 100).unwrap();
    assert_eq!(c.balance(&wallet), 100);
}

// Another approved supplier publishes acme.test's address to hold up its
// payments.
#[test]
fn shared_address_stays_with_the_domain_paid_sooner() {
    let c = Company::ready_to_pay();
    c.approve("other.test").unwrap();
    c.prove("other.test", 1);
    c.link("other.test").unwrap();
    c.pay(&c.supplier(1), 100).unwrap();

    // Once acme.test is gone, the address can belong to the other domain.
    c.remove("acme.test").unwrap();
    assert_eq!(
        c.pay(&c.supplier(1), 100),
        Err(refused::DOMAIN_NOT_APPROVED)
    );
    c.link("other.test").unwrap();
    assert_eq!(c.pay(&c.supplier(1), 100), Err(refused::TOO_EARLY));
    c.pass(WAIT);
    c.pay(&c.supplier(1), 100).unwrap();
}

// Two brands of one supplier, for example, or a company that moves to a new
// domain and keeps its wallet.
#[test]
fn address_can_move_from_one_approved_domain_to_another() {
    let c = Company::ready_to_pay();
    c.approve("other.test").unwrap();
    c.prove("acme.test", 2);
    c.prove("other.test", 1);
    refused(&c, &c.supplier(1), refused::ADDRESS_CHANGED);
    c.link("other.test").unwrap();
    c.pass(WAIT);
    c.pay(&c.supplier(1), 100).unwrap();
}

// The app and the watcher show people these dates.
#[test]
fn payee_says_what_can_be_paid_and_when() {
    let c = Company::new();
    c.prove("acme.test", 1);
    assert_eq!(c.payee("acme.test"), None);

    c.pass(HOUR);
    c.approve("acme.test").unwrap();
    let payee = c.payee("acme.test").unwrap();
    assert_eq!(payee.address, c.supplier(1));
    assert_eq!(payee.expires_at, NOW + 7 * DAY);
    assert_eq!(payee.payable_from, NOW + HOUR + WAIT);
    assert_eq!(c.link("acme.test"), Ok(payee));

    // Another address waits from the moment it was proven.
    c.pass(HOUR);
    c.prove("acme.test", 2);
    let payee = c.payee("acme.test").unwrap();
    assert_eq!(payee.address, c.supplier(2));
    assert_eq!(payee.payable_from, NOW + 2 * HOUR + WAIT);

    c.pass(HOUR);
    c.publish("acme.test", "none", DAY);
    assert_eq!(c.payee("acme.test"), None);
}

// Someone may have proven an address long ago. The company still gets the full
// waiting period to notice a wrong approval.
#[test]
fn waiting_period_also_runs_from_the_approval() {
    let c = Company::new();
    c.prove("acme.test", 1);
    c.pass(3 * DAY);
    c.approve("acme.test").unwrap();
    c.link("acme.test").unwrap();
    refused(&c, &c.supplier(1), refused::TOO_EARLY);
    // Approving twice does not start it again.
    c.pass(WAIT - 1);
    c.approve("acme.test").unwrap();
    c.pass(1);
    c.pay(&c.supplier(1), 100).unwrap();
}

#[test]
fn payment_with_a_reference_number_goes_to_the_same_account() {
    let c = Company::ready_to_pay();
    let pay = |seed: u8| {
        let to = MuxedAddress::new(c.supplier(seed), 7);
        c.call(&[&c.clerks[0]], PAY, &c.token, "transfer", transfer(&c, to))
    };
    pay(1).unwrap();
    assert_eq!(c.balance(&c.supplier(1)), 100);
    assert_eq!(pay(66), Err(refused::UNKNOWN_RECIPIENT));
}

fn transfer(c: &Company, to: impl soroban_sdk::IntoVal<Env, Val>) -> Vec<Val> {
    vec![&c.env, c.val(&c.account), c.val(to), c.val(100i128)]
}

#[test]
fn spending_limit_applies_to_real_suppliers_too() {
    let c = Company::ready_to_pay();
    c.pay(&c.supplier(1), LIMIT - 100).unwrap();
    let error = c.pay(&c.supplier(1), 101);
    assert_eq!(error, Err(refused::SPENDING_LIMIT_EXCEEDED));
    c.pay(&c.supplier(1), 100).unwrap();
    assert_eq!(c.balance(&c.supplier(1)), LIMIT);
}

#[test]
fn only_a_plain_transfer_is_allowed() {
    let c = Company::ready_to_pay();
    // The spending limit also refuses these. The payee policy must do so alone.
    c.remove_policy(&c.limit).unwrap();
    let supplier = c.supplier(1);
    let clerk = [&c.clerks[0]];
    let (account, to) = (c.val(&c.account), c.val(&supplier));
    let amount = c.val(100i128);

    let approve = vec![&c.env, account, to, amount, c.val(1000u32)];
    let error = c.call(&clerk, PAY, &c.token, "approve", approve);
    assert_eq!(error, Err(refused::NOT_A_TRANSFER));
    let burn = vec![&c.env, account, amount];
    let error = c.call(&clerk, PAY, &c.token, "burn", burn);
    assert_eq!(error, Err(refused::NOT_A_TRANSFER));
    // Its arguments look exactly like those of a transfer to the supplier.
    let burn_from = vec![&c.env, account, to, amount];
    let error = c.call(&clerk, PAY, &c.token, "burn_from", burn_from);
    assert_eq!(error, Err(refused::NOT_A_TRANSFER));

    let from = c.val(&c.clerks[1]);
    let from_other = vec![&c.env, from, to, amount];
    let error = c.call(&clerk, PAY, &c.token, "transfer", from_other);
    assert_eq!(error, Err(refused::WRONG_SENDER));

    for bad in [0, -100] {
        assert_eq!(c.pay(&supplier, bad), Err(refused::INVALID_AMOUNT));
    }
    assert_eq!(c.balance(&c.account), FUNDS);
}

#[test]
fn a_clerk_must_sign() {
    let c = Company::ready_to_pay();
    c.remove_policy(&c.limit).unwrap();
    let args = || transfer(&c, c.supplier(1));
    let pay = |wallets: &[&_], rule| c.call(wallets, rule, &c.token, "transfer", args());

    assert_eq!(pay(&[], PAY), Err(refused::NOT_SIGNED));
    let error = pay(&[&c.admins[0], &c.admins[1]], PAY);
    assert_eq!(error, Err(refused::UNAUTHORIZED_SIGNER));
    // Naming another rule does not help.
    for rule in [MANAGE_ACCOUNT, MANAGE_DOMAINS] {
        for wallets in [[&c.clerks[0], &c.clerks[1]], [&c.admins[0], &c.admins[1]]] {
            assert_eq!(pay(&wallets, rule), Err(refused::UNVALIDATED_CONTEXT));
        }
    }
    assert_eq!(c.balance(&c.account), FUNDS);
    // Any one clerk is enough.
    pay(&[&c.clerks[1]], PAY).unwrap();
}
