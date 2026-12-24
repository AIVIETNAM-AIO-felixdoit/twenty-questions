//! `z:<tenant>:sealed-vault`: a yes/no vault that keeps a ledger of what its
//! answers already revealed. Based on Terminal 3's agent-vault-starter.
//!
//! Map `sealed-vault` (read/write for this contract only):
//! `hex(customer DID)` -> `{ record, ledger }` as JSON. The ledger is keyed by
//! customer, not by agent, so agents cannot pool their answers.

extern crate alloc;

pub mod ledger;
pub mod logic;

#[cfg(target_arch = "wasm32")]
mod guest {
    use alloc::format;
    use alloc::string::{String, ToString};
    use alloc::vec::Vec;

    use serde_json::json;

    use super::ledger::{self, Ledger};
    use super::logic::{self, CustomerRecord, VaultError};

    #[derive(serde::Serialize, serde::Deserialize)]
    struct Row {
        record: CustomerRecord,
        ledger: Ledger,
    }

    fn load(key: &[u8]) -> Result<Option<Row>, String> {
        kv_store::get(&vault_map(), key)?
            .map(|b| serde_json::from_slice(&b).map_err(|_| VaultError::CorruptRecord.to_string()))
            .transpose()
    }

    fn save(key: &[u8], row: &Row) -> Result<(), String> {
        let bytes = serde_json::to_vec(row).map_err(|e| e.to_string())?;
        kv_store::put(&vault_map(), key, &bytes)
    }

    wit_bindgen::generate!({
        world: "agent-vault",
        path: "wit",
        generate_all,
    });

    use exports::z::agent_vault::contracts::{GenericInput, Guest};
    use host::interfaces::{kv_store, logging};
    use host::tenant::tenant_context;

    fn vault_map() -> String {
        format!("z:{}:{}", hex::encode(tenant_context::tenant_did()), logic::VAULT_MAP_TAIL)
    }

    fn input(req: &GenericInput) -> Result<&[u8], String> {
        req.input.as_deref().ok_or_else(|| VaultError::InvalidInput("missing input".to_string()).to_string())
    }

    fn reply(value: serde_json::Value) -> Result<Vec<u8>, String> {
        serde_json::to_vec(&value).map_err(|e| e.to_string())
    }

    struct Component;

    impl Guest for Component {
        fn store(req: GenericInput) -> Result<Vec<u8>, String> {
            let key = logic::self_only_key(tenant_context::calling_user_did().as_deref(), tenant_context::is_delegated())
                .map_err(|e| e.to_string())?;
            let record = logic::parse_record(input(&req)?).map_err(|e| e.to_string())?;
            let ledger = match load(&key)? {
                Some(old) => old.ledger.carry_over(&old.record, &record),
                None => Ledger::default(),
            };
            save(&key, &Row { record, ledger })?;
            // Never log a value, only that something happened.
            logging::info("store: customer record saved")?;
            reply(json!({ "stored": true, "custom": { "vault_op": "store" } }))
        }

        fn check(req: GenericInput) -> Result<Vec<u8>, String> {
            let key = logic::subject_key(tenant_context::calling_user_did().as_deref()).map_err(|e| e.to_string())?;
            let rules = logic::parse_rules(input(&req)?).map_err(|e| e.to_string())?;
            let mut row = load(&key)?.ok_or_else(|| VaultError::NoRecord.to_string())?;
            let before = row.ledger.clone();
            let out = ledger::evaluate(&row.record, &rules, &mut row.ledger, tenant_context::cluster_timestamp_secs())
                .map_err(|e| e.to_string())?;
            // Written before the reply leaves the enclave: no answer without a ledger entry.
            if row.ledger != before {
                save(&key, &row)?;
            }
            // `custom` becomes labels on this call's activity-log entry.
            reply(json!({
                "answers": out.answers,
                "refused": out.refused,
                "known": row.ledger.ranges,
                "custom": {
                    "vault_op": "check",
                    "rules_answered": out.answers.len().to_string(),
                    "rules_refused": out.refused.len().to_string(),
                },
            }))
        }

        fn forget(_req: GenericInput) -> Result<Vec<u8>, String> {
            let key = logic::self_only_key(tenant_context::calling_user_did().as_deref(), tenant_context::is_delegated())
                .map_err(|e| e.to_string())?;
            let deleted = kv_store::delete(&vault_map(), &key)?;
            logging::info("forget: customer record deleted")?;
            reply(json!({ "deleted": deleted, "custom": { "vault_op": "forget" } }))
        }
    }

    export!(Component);
}
