# PV + BESS Feasibility Web App

Simple browser app to estimate monthly economics for adding battery storage to a PV plant using hourly 2025 pricing.

## What it calculates

For each month, the app estimates:
- PV generation (MWh)
- PV energy used to charge BESS (MWh)
- BESS energy sale revenue (at high-price hours)
- Payment from BESS to PV plant (configurable share)
- PV total revenue (base PV sales + BESS payment)
- BESS net revenue

## Inputs

- PV plant size (MW)
- Annual average PV capacity factor (%)
- Battery power limit (MW)
- Battery duration (hours)
- Battery round-trip efficiency (%)
- Share of BESS sales paid to PV plant (%)
- Monthly PV income (12 values)
- Required: 2025 hourly prices (8760 values)
- Optional: 2025 hourly PV generation profile (8760 MWh values)

If no hourly PV profile is uploaded, the app builds a synthetic hourly profile from PV size and annual capacity factor.

## Run

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.
