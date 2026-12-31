# Bike Telemetry & Mileage Suite

A lightweight, dark-mode motorcycle telemetry, mileage, fuel spend, service/repair, and 5-speed gear simulator web application backed by a zero-dependency **Python + SQLite** server.

## Features
- **Cockpit Home**: Precision numbered mileage gauge, digital odometer, 11.2 L fuel tank estimator, reserve/eco/service telltales, and live sparklines.
- **Petrol**: Full fill history (with edit/delete), monthly spend chart with hover tooltips, monthly budget tracking, and next-month forecast.
- **Kilometres**: Odometer history chart, mileage trend, next refill estimate, trip cost calculator, and Mon–Fri internship commute calculator.
- **Service & Repairs**: 1st–3rd free services + 6,000 km / 6-month intervals, repairs/damages cost log, and JSON backup export/import.
- **Total Spend**: Complete bike ownership cost (purchase price + petrol + service + repairs) with visual breakdown.
- **Gears & Speed**: Interactive 5-speed simulator with tachometer, redline indicator, keyboard controls (`W`/`↑`, `S`/`↓`, `A`/`D`, `←`/`→`), big-CC synthesized engine audio, best-speed-per-gear guide, and live fuel-waste calculation.
- **Security**: Strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Origin` + `X-CSRF-Token` mutation checks, parameterized SQLite queries, and HTML escaping.

## How to Run Locally
Requires **Python 3.10+** (no external packages needed):

```bash
python server.py
```

Or on Windows, double-click `start-cockpit.bat`, then open `http://127.0.0.1:8125/`.
