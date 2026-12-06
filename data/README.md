# Dataset

`hsdpa/` contains the public **Commute Path Bandwidth Traces from 3G Networks** (HSDPA logs, Oslo, 2010–2011).

- Authors: H. Riiser, P. Vigmostad, C. Griwodz, P. Halvorsen
- Paper: "Commute Path Bandwidth Traces from 3G Networks: Analysis and Applications", ACM MMSys 2013. DOI 10.1145/2483977.2483991
- Source: https://skulddata.cs.umass.edu/traces/mmsys/2013/pathbandwidth/ (mirror of https://datasets.simula.no/hsdpa/)

Line format: `unix_seconds  monotonic_ms  latitude  longitude  bytes_since_previous  ms_since_previous`

Run `npm run evaluate` to regenerate `src/data/dataset-results.json` from these files.
