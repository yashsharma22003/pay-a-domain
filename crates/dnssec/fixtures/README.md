# Test fixtures

- `test_rsa_key.json`: throwaway RSA key made for the synthetic test chain.
- `test_rsa_keys_other_sizes.json`: throwaway keys of the other supported sizes.
- `live_cloudflare_com_2026-12-22.json`: the DNSSEC chain from the root to the
  `_dmarc.cloudflare.com` TXT record, captured by `prover` on 2026-12-22 at
  12:50:14 UTC. Tests verify it at that time; its first signature expired the
  next day.
- `live_clabs-ether_online_2026-12-29.json`: the chain of `clabs-ether.online`, a
  domain of this project, down to its `_stellar-pay` record. Fetched from Google
  Public DNS on 2026-12-29 at 07:15:56 UTC.
- `real_domains_2026-12-23.json`: chains from the root to the keys of 51 signed
  domains, fetched from Google Public DNS on 2026-12-23. Each distinct signed
  set is stored once, and `chains` lists the five sets for each domain.
- `real_domains_2026-12-29.json`: the same for six domains with less common keys:
  RSA-2560, RSA-4096 and Ed25519. Fetched on 2026-12-29.
- `root-anchors.xml`: published by IANA at
  <https://data.iana.org/root-anchors/root-anchors.xml>, fetched 2026-12-22.
- `ens_2019.json`: real DNSSEC record sets for `_ens.ethlab.xyz` from March 2019,
  taken from the ENS test suite (URL inside the file). Data only, no code.
  Used under the MIT licence below.

## Licence for `ens_2019.json`

Copyright (c) 2018, ENS Labs Limited

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
