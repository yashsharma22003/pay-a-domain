//! What admins can and cannot change. The aim: no arrangement of rules lets
//! the token leave without the payee policy seeing it.
use crate::{company::*, types::*};
use soroban_sdk::{map, vec, Address, BytesN, Env, IntoVal, Map, Symbol, Val, Vec};

fn rule(c: &Company, id: u32) -> ContextRule {
    c.env.invoke_contract(
        &c.account,
        &Symbol::new(&c.env, "get_context_rule"),
        vec![&c.env, id.into_val(&c.env)],
    )
}

fn add_rule(
    c: &Company,
    context: ContextRuleType,
    signer: &Address,
    policies: Map<Address, Val>,
) -> Result<(), u32> {
    let args = vec![
        &c.env,
        c.val(context),
        c.val(c.text("new rule")),
        c.val(None::<u32>),
        c.val(vec![&c.env, Signer::Delegated(signer.clone())]),
        c.val(policies),
    ];
    c.as_admins(MANAGE_ACCOUNT, &c.account, "add_context_rule", args)
}

#[test]
fn new_account_has_exactly_three_narrow_rules() {
    let c = Company::new();
    let count: u32 = c.env.invoke_contract(
        &c.account,
        &Symbol::new(&c.env, "get_context_rules_count"),
        vec![&c.env],
    );
    assert_eq!(count, 3);
    for (id, target, policies) in [
        (MANAGE_ACCOUNT, &c.account, 0),
        (MANAGE_DOMAINS, &c.policy, 0),
        (PAY, &c.token, 2),
    ] {
        let rule = rule(&c, id);
        assert_eq!(
            rule.context_type,
            ContextRuleType::CallContract(target.clone())
        );
        assert_eq!(rule.policies.len(), policies);
    }
    assert!(rule(&c, PAY).policies.contains(&c.policy));
}

#[test]
fn rules_that_skip_the_policy_are_refused() {
    let c = Company::ready_to_pay();
    let none = Map::new(&c.env);
    let other = c.supplier(9);
    let limit = Limit {
        period_ledgers: 10,
        spending_limit: 1,
    };
    for (context, policies) in [
        (ContextRuleType::Default, none.clone()),
        // Even with the policy, a default rule would match any contract.
        (
            ContextRuleType::Default,
            map![&c.env, (c.policy.clone(), c.val(()))],
        ),
        (ContextRuleType::CallContract(c.token.clone()), none.clone()),
        (
            ContextRuleType::CallContract(c.token.clone()),
            map![&c.env, (c.limit.clone(), c.val(limit))],
        ),
        (ContextRuleType::CallContract(other), none.clone()),
        (
            ContextRuleType::CreateContract(BytesN::from_array(&c.env, &[0; 32])),
            none,
        ),
    ] {
        let error = add_rule(&c, context, &c.admins[0], policies);
        assert_eq!(error, Err(refused::RULE_SKIPS_PAYEE_POLICY));
    }
}

#[test]
fn admins_can_add_a_payment_rule_that_keeps_the_policy() {
    let c = Company::ready_to_pay();
    let token = ContextRuleType::CallContract(c.token.clone());
    let policies = map![&c.env, (c.policy.clone(), c.val(()))];
    add_rule(&c, token, &c.admins[0], policies).unwrap();

    let new_rule = PAY + 1;
    let pay = |to: Address| {
        let args = vec![&c.env, c.val(&c.account), c.val(to), c.val(5_000i128)];
        c.call(&[&c.admins[0]], new_rule, &c.token, "transfer", args)
    };
    assert_eq!(pay(c.supplier(66)), Err(refused::UNKNOWN_RECIPIENT));
    pay(c.supplier(1)).unwrap();
}

#[test]
fn payee_policy_cannot_be_taken_off_a_rule() {
    let c = Company::ready_to_pay();
    assert_eq!(
        c.remove_policy(&c.policy),
        Err(refused::PAYEE_POLICY_IS_REQUIRED)
    );
    c.remove_policy(&c.limit).unwrap();
    assert_eq!(c.pay(&c.supplier(66), 100), Err(refused::UNKNOWN_RECIPIENT));
}

#[test]
fn removed_payment_rule_leaves_nothing_behind() {
    let c = Company::ready_to_pay();
    let old = rule(&c, PAY);
    let policy_call = |function: &str, args| c.as_admins(MANAGE_DOMAINS, &c.policy, function, args);
    let install = || vec![&c.env, c.val(()), c.val(&old), c.val(&c.account)];
    let uninstall = || vec![&c.env, c.val(&old), c.val(&c.account)];
    let error = policy_call("install", install());
    assert_eq!(error, Err(refused::ALREADY_INSTALLED));

    let args = vec![&c.env, c.val(PAY)];
    c.as_admins(MANAGE_ACCOUNT, &c.account, "remove_context_rule", args)
        .unwrap();
    let error = c.pay(&c.supplier(1), 100);
    assert_eq!(error, Err(refused::CONTEXT_RULE_NOT_FOUND));
    let error = policy_call("uninstall", uninstall());
    assert_eq!(error, Err(refused::NOT_INSTALLED));
    policy_call("install", install()).unwrap();

    // A new rule works at once. The approved domains are still there.
    let token = ContextRuleType::CallContract(c.token.clone());
    let policies = map![&c.env, (c.policy.clone(), c.val(()))];
    add_rule(&c, token, &c.clerks[0], policies).unwrap();
    let args = vec![
        &c.env,
        c.val(&c.account),
        c.val(c.supplier(1)),
        c.val(100i128),
    ];
    c.call(&[&c.clerks[0]], PAY + 1, &c.token, "transfer", args)
        .unwrap();
    assert_eq!(c.balance(&c.supplier(1)), 100);
}

// The policy checks for itself what the account already guarantees.
#[test]
fn policy_refuses_a_default_rule() {
    let c = Company::new();
    let rule = ContextRule {
        context_type: ContextRuleType::Default,
        ..rule(&c, PAY)
    };
    let args = vec![&c.env, c.val(()), c.val(rule), c.val(&c.account)];
    let error = c.as_admins(MANAGE_DOMAINS, &c.policy, "install", args);
    assert_eq!(error, Err(refused::RULE_NOT_FOR_ONE_CONTRACT));
}

/// A call made by the account contract itself needs no signature check on the
/// token, so a general "call this for me" function must not exist.
#[test]
fn account_has_no_execute_function() {
    let c = Company::ready_to_pay();
    c.env.mock_all_auths();
    let transfer: Vec<Val> = vec![
        &c.env,
        c.val(&c.account),
        c.val(c.supplier(66)),
        c.val(100i128),
    ];
    let args = vec![
        &c.env,
        c.val(&c.token),
        c.val(Symbol::new(&c.env, "transfer")),
        c.val(transfer),
    ];
    let result = c.env.try_invoke_contract::<Val, soroban_sdk::Error>(
        &c.account,
        &Symbol::new(&c.env, "execute"),
        args,
    );
    assert!(result.is_err());
    assert_eq!(c.balance(&c.account), FUNDS);
}

#[test]
fn managing_domains_needs_every_admin() {
    let c = Company::new();
    let approve = |wallets: &[&Address], rule| {
        let args = vec![&c.env, c.val(&c.account), c.val(c.text("acme.test"))];
        c.call(wallets, rule, &c.policy, "approve_domain", args)
    };
    let [a, b] = [&c.admins[0], &c.admins[1]];
    for wallets in [&[][..], &[a], &[b]] {
        let error = approve(wallets, MANAGE_DOMAINS);
        assert_eq!(error, Err(refused::UNVALIDATED_CONTEXT));
    }
    // A clerk's signature does not count, under any rule.
    let clerk = &c.clerks[0];
    let error = approve(&[a, clerk], MANAGE_DOMAINS);
    assert_eq!(error, Err(refused::UNVALIDATED_CONTEXT));
    assert_eq!(approve(&[clerk], PAY), Err(refused::UNVALIDATED_CONTEXT));
    approve(&[a, b], MANAGE_DOMAINS).unwrap();
}

#[test]
fn mistyped_domains_are_not_approved() {
    let c = Company::new();
    let long = format!("{}.test", "a".repeat(64));
    for domain in [
        "",
        "acme",
        "ACME.test",
        "acme.test.",
        "pay.acme.test",
        ".test",
        "acme.",
        "ac me.test",
        "acme.test/",
        "_stellar-pay.test",
        &long,
    ] {
        assert_eq!(c.approve(domain), Err(refused::INVALID_DOMAIN), "{domain}");
    }
}

#[test]
fn accounts_do_not_share_approvals() {
    let c = Company::ready_to_pay();
    // Another account on the same policy asks about the same domain.
    let payee: Option<Payee> = c.env.invoke_contract(
        &c.policy,
        &Symbol::new(&c.env, "payee"),
        vec![
            &c.env as &Env,
            c.val(&c.admins[0]),
            c.val(c.text("acme.test")),
        ],
    );
    assert_eq!(payee, None);
}
