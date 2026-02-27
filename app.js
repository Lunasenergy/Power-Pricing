const DAYS_PER_MONTH_2025 = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

const form = document.getElementById('calc-form');
const statusEl = document.getElementById('status');
const resultsSection = document.getElementById('results');
const tableBody = document.querySelector('#resultsTable tbody');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  statusEl.textContent = 'Calculating...';

  try {
    const inputs = readInputs();
    const prices = await readNumericFile(inputs.priceFile);

    if (prices.length !== 8760) {
      throw new Error(`Expected 8760 hourly prices for 2025, found ${prices.length}.`);
    }

    let pvHourly;
    if (inputs.pvProfileFile) {
      pvHourly = await readNumericFile(inputs.pvProfileFile);
      if (pvHourly.length !== 8760) {
        throw new Error(`Expected 8760 hourly PV generation values, found ${pvHourly.length}.`);
      }
    } else {
      pvHourly = estimatePvProfile(inputs.pvMw, inputs.capacityFactorPct / 100);
    }

    const monthlyResults = runDispatch(prices, pvHourly, inputs);
    renderResults(monthlyResults);
    statusEl.textContent = 'Done.';
  } catch (error) {
    statusEl.textContent = error.message;
    resultsSection.hidden = true;
  }
});

function readInputs() {
  return {
    pvMw: asNum('pvMw'),
    capacityFactorPct: asNum('capacityFactor'),
    bessPowerMw: asNum('bessPowerMw'),
    bessHours: asNum('bessHours'),
    rtePct: asNum('rte'),
    pvSharePct: asNum('pvShare'),
    monthlyIncome: parse12Monthly(document.getElementById('monthlyIncome').value),
    priceFile: document.getElementById('priceFile').files[0],
    pvProfileFile: document.getElementById('pvProfileFile').files[0] || null,
  };
}

function asNum(id) {
  return Number(document.getElementById(id).value);
}

function parse12Monthly(text) {
  const values = parseNumericText(text);
  if (values.length === 0) {
    return Array(12).fill(0);
  }
  if (values.length !== 12) {
    throw new Error(`Monthly PV income must contain exactly 12 values, found ${values.length}.`);
  }
  return values;
}

async function readNumericFile(file) {
  if (!file) {
    throw new Error('Please upload the required CSV file.');
  }

  const text = await file.text();
  return parseNumericText(text);
}

function parseNumericText(text) {
  return text
    .split(/[\s,;]+/)
    .map(token => token.trim())
    .filter(Boolean)
    .map(Number)
    .filter(num => Number.isFinite(num));
}

function estimatePvProfile(pvMw, annualCf) {
  const seasonWeights = [0.65, 0.72, 0.83, 0.93, 1.02, 1.07, 1.05, 0.99, 0.9, 0.8, 0.7, 0.63];
  const daylightHours = [10, 10.8, 11.8, 12.9, 13.8, 14.2, 13.9, 13.2, 12.2, 11.2, 10.3, 9.8];

  let profile = [];
  for (let m = 0; m < 12; m++) {
    const days = DAYS_PER_MONTH_2025[m];
    const dl = daylightHours[m];
    const sunrise = 12 - dl / 2;
    const sunset = 12 + dl / 2;

    for (let d = 0; d < days; d++) {
      for (let h = 0; h < 24; h++) {
        const hourMid = h + 0.5;
        let normalized = 0;
        if (hourMid >= sunrise && hourMid <= sunset) {
          const x = (hourMid - sunrise) / (sunset - sunrise);
          normalized = Math.sin(Math.PI * x);
        }
        profile.push(Math.max(0, normalized * seasonWeights[m]));
      }
    }
  }

  const targetAnnualMWh = pvMw * 8760 * annualCf;
  const scale = targetAnnualMWh / profile.reduce((a, b) => a + b, 0);
  return profile.map(v => v * scale);
}

function runDispatch(prices, pvHourly, inputs) {
  const eff = Math.sqrt(inputs.rtePct / 100);
  const capacityMWh = inputs.bessPowerMw * inputs.bessHours;
  const monthly = MONTH_NAMES.map((name, i) => ({
    month: name,
    pvGenMWh: 0,
    chargeMWh: 0,
    saleRevenue: 0,
    pvPaymentFromBess: 0,
    pvBaseIncome: inputs.monthlyIncome[i] || 0,
  }));

  let hourIndex = 0;
  for (let month = 0; month < 12; month++) {
    for (let day = 0; day < DAYS_PER_MONTH_2025[month]; day++) {
      const dayRows = [];
      for (let h = 0; h < 24; h++) {
        dayRows.push({
          hour: hourIndex,
          price: prices[hourIndex],
          pv: Math.max(0, pvHourly[hourIndex]),
        });
        monthly[month].pvGenMWh += Math.max(0, pvHourly[hourIndex]);
        hourIndex += 1;
      }

      const byCheap = [...dayRows].sort((a, b) => a.price - b.price);
      const byExpensive = [...dayRows].sort((a, b) => b.price - a.price);

      let chargePotential = 0;
      for (const row of byCheap) {
        const roomByPower = inputs.bessPowerMw;
        const chargeHere = Math.min(row.pv, roomByPower);
        const remainingRoom = capacityMWh - chargePotential;
        const actualCharge = Math.max(0, Math.min(chargeHere, remainingRoom));
        chargePotential += actualCharge;
        if (chargePotential >= capacityMWh - 1e-9) break;
      }

      const dischargeEnergy = chargePotential * eff;
      let dischargeUsed = 0;
      let revenue = 0;
      for (const row of byExpensive) {
        const canDischarge = Math.min(inputs.bessPowerMw, dischargeEnergy - dischargeUsed);
        if (canDischarge <= 0) break;
        dischargeUsed += canDischarge;
        revenue += canDischarge * row.price;
      }

      monthly[month].chargeMWh += chargePotential;
      monthly[month].saleRevenue += revenue;
    }
  }

  const share = inputs.pvSharePct / 100;
  monthly.forEach((m) => {
    m.pvPaymentFromBess = m.saleRevenue * share;
    m.pvTotalRevenue = m.pvBaseIncome + m.pvPaymentFromBess;
    m.bessNetRevenue = m.saleRevenue - m.pvPaymentFromBess;
  });

  return monthly;
}

function formatNumber(value, digits = 0) {
  return value.toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
}

function renderResults(rows) {
  tableBody.innerHTML = '';

  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${row.month}</td>
      <td>${formatNumber(row.pvGenMWh, 0)}</td>
      <td>${formatNumber(row.chargeMWh, 0)}</td>
      <td>${formatNumber(row.saleRevenue, 2)}</td>
      <td>${formatNumber(row.pvPaymentFromBess, 2)}</td>
      <td>${formatNumber(row.pvTotalRevenue, 2)}</td>
      <td>${formatNumber(row.bessNetRevenue, 2)}</td>
    `;
    tableBody.appendChild(tr);
  }

  resultsSection.hidden = false;
}
