# Test fixtures that can be published

- `session_parity.json`: 400 request sessions from the Web robot detection server log by Lagopoulos and Tsoumakas,
  Zenodo record 3477932, licensed CC BY 4.0 (https://zenodo.org/records/3477932). It contains request paths,
  methods, status codes and timestamps, but no IP addresses. Written by `notebooks/m3_abuse_shield.py`.
- `bandit_choice.json`: synthetic arm statistics and choice probabilities, written by `notebooks/m4_bandit_sim.py`.

Fixtures derived from the PetFinder.my competition data (`parity.json`, `onnx_parity.json`, `demo_tensors.f32`)
must not be redistributed under the competition rules. They stay in the git-ignored `data/fixtures/`, so the tests
that use them run locally only.
