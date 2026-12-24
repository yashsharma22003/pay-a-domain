//! What a company can still do after a key is lost or stolen.
use crate::{company::*, types::*};
use soroban_sdk::{vec, Address, Map, Symbol};

/// Wallets that sign, and the rule they sign under.
type By<'a> = (&'a [&'a Address], u32);

fn add_signer(c: &Company, (wallets, with): By, rule: u32, new: &Address) -> Result<(), u32> {
    let signer = c.val(Signer::Delegated(new.clone()));
    let args = vec![&c.env, c.val(rule), signer];
    c.call(wallets, with, &c.account, "add_signer", args)
}

fn remove_signer(c: &Company, (wallets, with): By, rule: u32, old: &Address) -> Result<(), u32> {
    let id: u32 = c.env.invoke_contract(
        &c.account,
        &Symbol::new(&c.env, "get_signer_id"),
        vec![&c.env, c.val(Signer::Delegated(old.clone()))],
    );
    let args = vec![&c.env, c.val(rule), c.val(id)];
    c.call(wallets, with, &c.account, "remove_signer", args)
}

fn pay(c: &Company, clerk: &Address) -> Result<(), u32> {
    let args = vec![
        &c.env,
        c.val(&c.account),
        c.val(c.supplier(1)),
        c.val(100i128),
    ];
    c.call(&[clerk], PAY, &c.token, "transfer", args)
}

fn approve(c: &Company, admins: [&Address; 2], domain: &str) -> Result<(), u32> {
    let args = vec![&c.env, c.val(&c.account), c.val(c.text(domain))];
    c.call(&admins, MANAGE_DOMAINS, &c.policy, "approve_domain", args)
}

#[test]
fn admins_replace_a_stolen_clerk_key() {
    let c = Company::ready_to_pay();
    let [a, b] = &c.admins;
    let [stolen, other] = &c.clerks;
    let new = c.wallet();
    let admins = (&[a, b][..], MANAGE_ACCOUNT);
    remove_signer(&c, admins, PAY, stolen).unwrap();
    add_signer(&c, admins, PAY, &new).unwrap();
    assert_eq!(pay(&c, stolen), Err(refused::UNAUTHORIZED_SIGNER));
    pay(&c, other).unwrap();
    pay(&c, &new).unwrap();
}

// An admin is on two rules, and has to be replaced on both.
#[test]
fn admins_replace_one_of_themselves() {
    let c = Company::new();
    let [a, b] = &c.admins;
    let new = c.wallet();
    let admins = (&[a, b][..], MANAGE_ACCOUNT);
    remove_signer(&c, admins, MANAGE_DOMAINS, b).unwrap();
    add_signer(&c, admins, MANAGE_DOMAINS, &new).unwrap();
    add_signer(&c, admins, MANAGE_ACCOUNT, &new).unwrap();
    // The new key counts at once, so it has to sign too.
    let error = remove_signer(&c, admins, MANAGE_ACCOUNT, b);
    assert_eq!(error, Err(refused::UNVALIDATED_CONTEXT));
    remove_signer(&c, (&[a, b, &new], MANAGE_ACCOUNT), MANAGE_ACCOUNT, b).unwrap();

    assert!(approve(&c, [a, b], "acme.test").is_err());
    approve(&c, [a, &new], "acme.test").unwrap();
}

/// Admin actions need every admin, so a lost key ends them for good. The money
/// can still leave through a domain of the company's own, approved while both
/// admins were there.
#[test]
fn lost_admin_key_does_not_lock_up_the_money() {
    let c = Company::new();
    let [a, lost] = &c.admins;
    approve(&c, [a, lost], "ourselves.test").unwrap();

    let error = remove_signer(&c, (&[a], MANAGE_ACCOUNT), MANAGE_ACCOUNT, lost);
    assert_eq!(error, Err(refused::UNVALIDATED_CONTEXT));
    let args = vec![&c.env, c.val(&c.account), c.val(c.text("acme.test"))];
    let error = c.call(&[a], MANAGE_DOMAINS, &c.policy, "approve_domain", args);
    assert_eq!(error, Err(refused::UNVALIDATED_CONTEXT));

    // The address can be a new one, published after the key was lost.
    c.prove("ourselves.test", 5);
    c.link("ourselves.test").unwrap();
    c.pass(WAIT);
    c.pay(&c.supplier(5), LIMIT).unwrap();
    assert_eq!(c.balance(&c.supplier(5)), LIMIT);
}

/// The limit of that way out: it needs a proof that is still valid.
#[test]
fn money_stays_put_when_no_proof_is_valid() {
    let c = Company::ready_to_pay();
    c.pass(8 * DAY);
    let error = c.pay(&c.supplier(1), 100);
    assert_eq!(error, Err(refused::NO_CURRENT_ADDRESS));
}

/// Admins can also prepare: a rule that lets a backup key replace them.
#[test]
fn backup_key_replaces_a_lost_admin() {
    let c = Company::new();
    let [a, lost] = &c.admins;
    let (backup, new) = (c.wallet(), c.wallet());
    let args = vec![
        &c.env,
        c.val(ContextRuleType::CallContract(c.account.clone())),
        c.val(c.text("backup")),
        c.val(None::<u32>),
        c.val(vec![
            &c.env,
            Signer::Delegated(a.clone()),
            Signer::Delegated(backup.clone()),
        ]),
        c.val(Map::<Address, soroban_sdk::Val>::new(&c.env)),
    ];
    c.as_admins(MANAGE_ACCOUNT, &c.account, "add_context_rule", args)
        .unwrap();

    let by_backup = (&[a, &backup][..], PAY + 1);
    for rule in [MANAGE_DOMAINS, MANAGE_ACCOUNT] {
        remove_signer(&c, by_backup, rule, lost).unwrap();
        add_signer(&c, by_backup, rule, &new).unwrap();
    }
    approve(&c, [a, &new], "acme.test").unwrap();
}
