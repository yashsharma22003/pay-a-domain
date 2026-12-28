WASM := target/wasm32v1-none/release

.PHONY: build web web-build test browser-test demo demo-live watch fuzz budget compare coverage lint check

build:
	stellar contract build

node_modules: package-lock.json
	npm ci
	touch node_modules

# Signs test domains for the browser test. The app itself does not contain it.
TESTCHAIN := target/wasm32-unknown-unknown/release/testchain.wasm
$(TESTCHAIN): $(wildcard crates/testchain/src/*.rs crates/dnssec/src/*.rs) Cargo.lock
	cargo rustc -p testchain --lib --crate-type cdylib --release --target wasm32-unknown-unknown

# The app, at http://localhost:5173. It uses the contracts on testnet.
web: node_modules
	npm run dev -w web

# The app as static files in web/dist, for any web host.
web-build: node_modules
	npm run build -w web

# The integration tests run the built contracts.
test: build node_modules
	cargo test
	npm test

# A supplier, an admin, a clerk and a reviewer, each in a browser of their own,
# on testnet. A build of its own swaps in test wallets and test domains.
browser-test: node_modules $(TESTCHAIN)
	npx playwright install chromium
	npm run build:test -w web
	npm run test:browser -w web

# A scripted run on testnet: payments, allowed and refused. One program plays
# every role, with wallets and test domains of its own. Rust signs the test
# domains, so it is built before the first payment.
demo: node_modules
	cargo build --quiet -p testchain
	npm start -w demo --silent

# Pays a real domain that has published a payment record:
# make demo-live DOMAIN=example.com
demo-live: node_modules
	npm run live -w demo --silent -- $(DOMAIN)

# Submits every change in the domains' DNS to the registry, until stopped:
# make watch DOMAINS="acme.com other.net" ACCOUNT=C...
watch: node_modules
	npm run watch -w demo --silent -- $(if $(ACCOUNT),--account $(ACCOUNT)) $(DOMAINS)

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
		cargo test -- --ignored --nocapture proof_fits_the_budget

# Asks testnet which code each contract runs. Fails if this source does not
# build exactly that.
compare: build
	@scripts/compare-testnet.sh

# Lines of the verifier and the registry that tests reach. The other contracts
# are tested as built Wasm, which this cannot measure. Needs a one-time
# `cargo install cargo-llvm-cov`.
coverage:
	rustup component add llvm-tools
	cargo llvm-cov -p dnssec -p registry --summary-only --ignore-filename-regex test.rs

lint: node_modules
	cargo fmt --check
	cargo clippy --all-targets -- -D warnings
	npm run typecheck

check: test budget lint
