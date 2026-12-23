WASM := target/wasm32v1-none/release

.PHONY: build web web-build test demo demo-live fuzz budget check

build:
	stellar contract build

node_modules: package-lock.json
	npm ci
	touch node_modules

# Signs test domains in the browser, with the same code that the tests use.
TESTCHAIN := target/wasm32-unknown-unknown/release/testchain.wasm
$(TESTCHAIN): $(wildcard crates/testchain/src/*.rs crates/dnssec/src/*.rs) Cargo.lock
	rustup target add wasm32-unknown-unknown
	cargo rustc -p testchain --lib --crate-type cdylib --release --target wasm32-unknown-unknown

# The app, at http://localhost:5173. It uses the contracts on testnet.
web: node_modules $(TESTCHAIN)
	npm run dev -w web

# The app as static files in web/dist, for any web host.
web-build: node_modules $(TESTCHAIN)
	npm run build -w web

# The integration tests run the built contracts.
test: build node_modules
	cargo test
	npm test

# Real payments on testnet, allowed and refused. Creates its own wallets.
demo: node_modules
	npm start -w demo --silent

# Pays a real domain that has published a payment record:
# make demo-live DOMAIN=example.com
demo-live: node_modules
	npm run live -w demo --silent -- $(DOMAIN)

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
	npm run typecheck
