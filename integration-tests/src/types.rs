//! Types of the account and policy contracts, declared for this crate's SDK.
use soroban_sdk::{contracttype, Address, Bytes, BytesN, Map, String, Vec};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Signer {
    Delegated(Address),
    External(Address, Bytes),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ContextRuleType {
    Default,
    CallContract(Address),
    CreateContract(BytesN<32>),
    CreateContractExternalRef(Address, String),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContextRule {
    pub context_type: ContextRuleType,
    pub id: u32,
    pub name: String,
    pub policies: Vec<Address>,
    pub policy_ids: Vec<u32>,
    pub signer_ids: Vec<u32>,
    pub signers: Vec<Signer>,
    pub valid_until: Option<u32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthPayload {
    pub context_rule_ids: Vec<u32>,
    pub signers: Map<Signer, Bytes>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthDigestPreimage {
    pub account: Address,
    pub context_rule_ids: Vec<u32>,
    pub signature_payload: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Contracts {
    pub payee_policy: Address,
    pub spending_limit: Address,
    pub token: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Limit {
    pub period_ledgers: u32,
    pub spending_limit: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Payee {
    pub address: Address,
    pub expires_at: u64,
    pub payable_from: u64,
}

/// Errors of the payee policy.
pub mod refused {
    pub const RULE_NOT_FOR_ONE_CONTRACT: u32 = 100;
    pub const ALREADY_INSTALLED: u32 = 101;
    pub const NOT_INSTALLED: u32 = 102;
    pub const INVALID_DOMAIN: u32 = 103;
    pub const DOMAIN_NOT_APPROVED: u32 = 104;
    pub const NOT_SIGNED: u32 = 110;
    pub const NOT_A_TRANSFER: u32 = 112;
    pub const WRONG_SENDER: u32 = 113;
    pub const INVALID_AMOUNT: u32 = 114;
    pub const UNKNOWN_RECIPIENT: u32 = 115;
    pub const NO_CURRENT_ADDRESS: u32 = 116;
    pub const ADDRESS_CHANGED: u32 = 117;
    pub const TOO_EARLY: u32 = 118;
    // The account
    pub const RULE_SKIPS_PAYEE_POLICY: u32 = 200;
    pub const PAYEE_POLICY_IS_REQUIRED: u32 = 201;
    // OpenZeppelin
    pub const CONTEXT_RULE_NOT_FOUND: u32 = 3000;
    pub const UNVALIDATED_CONTEXT: u32 = 3002;
    pub const UNAUTHORIZED_SIGNER: u32 = 3016;
    pub const SPENDING_LIMIT_EXCEEDED: u32 = 3221;
}
