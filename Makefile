WASM := target/wasm32v1-none/release

.PHONY: build test demo fuzz budget check

build:
	stellar contract build

# The integration tests run the built contracts.
test: build
	cargo test
	npm ci --prefix prover
	npm test --prefix prover

# Real payments on testnet, allowed and refused. Creates its own wallets.
demo:
	npm ci --prefix demo
	npm start --prefix demo --silent

# The random-input tests again, longer and from a new seed. To repeat a run,
# pass the seed it printed: make fuzz SEED=123
SEED ?= $(shell date +%s)
fuzz:
	@echo "seed $(SEED)"
	FUZZ_SEED=$(SEED) FUZZ_ROUNDS=15000 \
		cargo test --release -p dnssec --test second_verifier -- --nocapture random_input

# Runs the built registry and fails if one proof uses over 200M instructions.
budget: build
	REGISTRY_WASM=$(CURDIR)/$(WASM)/registry.wasm \
		cargo test -p registry -- --ignored --nocapture proof_fits_the_budget

check: test budget
	cargo fmt --check
	cargo clippy --all-targets -- -D warnings
	npm run typecheck --prefix prover
	npm ci --prefix demo
	npm run typecheck --prefix demo
