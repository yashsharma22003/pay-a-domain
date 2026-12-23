WASM := target/wasm32v1-none/release

.PHONY: build test fuzz budget check

build:
	stellar contract build

test:
	cargo test
	npm ci --prefix prover
	npm test --prefix prover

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
