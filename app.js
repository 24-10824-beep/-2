/**
 * ThermaSense BMS Monitor - Battery Capacity Monitoring System
 * Core Simulation & Coulomb Counting Estimation
 */

// Initialize Lucide Icons on load
document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide) {
    window.lucide.createIcons();
  }
});

// ==========================================
// 1. Chemistry Profiles & OCV-SoC Curve Lookup
// ==========================================
const CHEMISTRY_PROFILES = {
  li_ion: {
    name: '리튬 이온 (Li-ion)',
    nominalV: 3.7,
    maxV: 4.2,
    minV: 3.0,
    rInternal: 0.025, // ohms per cell
    defaultOvp: 4.25,
    defaultUvp: 2.8,
    // OCV curve: maps SoC (0-100) to Cell Voltage (V)
    ocvCurve: [
      { soc: 100, v: 4.20 },
      { soc: 95, v: 4.15 },
      { soc: 90, v: 4.08 },
      { soc: 80, v: 3.98 },
      { soc: 70, v: 3.88 },
      { soc: 60, v: 3.82 },
      { soc: 50, v: 3.77 },
      { soc: 40, v: 3.73 },
      { soc: 30, v: 3.69 },
      { soc: 20, v: 3.62 },
      { soc: 10, v: 3.52 },
      { soc: 5, v: 3.35 },
      { soc: 0, v: 3.00 }
    ]
  },
  lifepo4: {
    name: '리튬 인산철 (LiFePO4)',
    nominalV: 3.2,
    maxV: 3.65,
    minV: 2.5,
    rInternal: 0.018, // LFP has lower internal resistance
    defaultOvp: 3.70,
    defaultUvp: 2.30,
    ocvCurve: [
      { soc: 100, v: 3.60 },
      { soc: 95, v: 3.40 },
      { soc: 90, v: 3.35 },
      { soc: 80, v: 3.31 },
      { soc: 70, v: 3.30 },
      { soc: 60, v: 3.28 },
      { soc: 50, v: 3.26 },
      { soc: 40, v: 3.25 },
      { soc: 30, v: 3.22 },
      { soc: 20, v: 3.20 },
      { soc: 10, v: 3.12 },
      { soc: 5, v: 3.00 },
      { soc: 0, v: 2.50 }
    ]
  },
  lead_acid: {
    // Lead-Acid treated as 12V nominal block, operating per-cell values (2.0V nominal)
    name: '납축전지 (Lead-Acid)',
    nominalV: 2.0, // 6 cells inside a 12V block
    maxV: 2.4,   // 14.4V block max
    minV: 1.75,  // 10.5V block min
    rInternal: 0.035, // Lead-Acid has higher resistance
    defaultOvp: 2.50,
    defaultUvp: 1.68,
    ocvCurve: [
      { soc: 100, v: 2.40 },
      { soc: 95, v: 2.25 },
      { soc: 90, v: 2.15 },
      { soc: 80, v: 2.12 },
      { soc: 70, v: 2.10 },
      { soc: 60, v: 2.07 },
      { soc: 50, v: 2.05 },
      { soc: 40, v: 2.02 },
      { soc: 30, v: 2.00 },
      { soc: 20, v: 1.95 },
      { soc: 10, v: 1.85 },
      { soc: 5, v: 1.80 },
      { soc: 0, v: 1.75 }
    ]
  }
};

// ==========================================
// 2. Application State Variables
// ==========================================
const bmsState = {
  // Configs
  chemistry: 'li_ion',
  cellCapacityAh: 5.0, // single cell capacity in Ah
  nominalCapacityAh: 5.0, // total pack capacity = cellCapacityAh * cellsInParallel
  cellsInSeries: 1, // S configuration (Series)
  cellsInParallel: 1, // P configuration (Parallel)
  
  // Real-time measurements
  soc: 80.0, // State of Charge in percentage
  capacityAh: 4.0, // capacity in Ah
  voltage: 3.82, // Total Pack Voltage (V)
  current: 0.0, // current: positive for charging, negative for discharging
  power: 0.0, // power (W)
  temperature: 25.0, // temperature in °C
  
  // BMS protection limits
  thresholdOvp: 4.25, // Cell Max Limit
  thresholdUvp: 2.80, // Cell Min Limit
  thresholdOcp: 12.0, // Pack Max discharge current
  thresholdOtp: 60.0, // Max Cell Temperature
  
  // Safety flags
  flagOvp: false,
  flagUvp: false,
  flagOcp: false,
  flagOtp: false,
  isTripped: false, // safety relay open
  
  // Controls
  simSpeedRatio: 1, // acceleration factor: 1x, 10x, 60x
  isChargerEnabled: false,
  sliderLoadCurrent: 0.0,
  sliderChargeCurrent: 2.0,
  sliderChargeVoltageSetting: 4.20,
  
  // Accumulated cycles & stats
  coulombsDriftFactor: 1.0, // Simulates sensor offset errors
  recalibrationStatus: 'Calibrated', // status description
  logs: [],
  telemetryHistory: [], // stored dataset for plotting
  
  // Timers
  startTime: Date.now(),
  lastTickTime: Date.now(),
  intervalId: null
};

// ==========================================
// 3. Audio & Notification System
// ==========================================
function playBeep(frequency = 600, duration = 0.15) {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    
    osc.type = 'sine';
    osc.frequency.value = frequency;
    
    gain.gain.setValueAtTime(0, audioCtx.currentTime);
    gain.gain.linearRampToValueAtTime(0.15, audioCtx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);
    
    osc.start(audioCtx.currentTime);
    osc.stop(audioCtx.currentTime + duration);
  } catch (e) {
    console.warn("Audio Context blocked by browser permission settings.");
  }
}

function playTripSound() {
  playBeep(440, 0.2);
  setTimeout(() => playBeep(330, 0.25), 180);
}

function showToast(title, message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  
  let iconName = 'info';
  if (type === 'success') iconName = 'check';
  if (type === 'danger') iconName = 'shield-alert';
  
  toast.innerHTML = `
    <div class="toast-icon"><i data-lucide="${iconName}"></i></div>
    <div class="toast-body">
      <h5>${title}</h5>
      <p>${message}</p>
    </div>
  `;
  
  container.appendChild(toast);
  if (window.lucide) window.lucide.createIcons();
  
  setTimeout(() => {
    toast.style.animation = 'slide-in-right 0.3s reverse forwards';
    toast.addEventListener('animationend', () => toast.remove());
  }, 3500);
}

// Log event helper
function logBMSActivity(message, isTrip = false, isRecal = false) {
  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0];
  
  const record = {
    time: timeStr,
    voltage: bmsState.voltage.toFixed(2),
    current: bmsState.current.toFixed(2),
    soc: bmsState.soc.toFixed(1),
    temp: bmsState.temperature.toFixed(1),
    desc: message,
    isTrip: isTrip,
    isRecal: isRecal
  };
  
  bmsState.logs.unshift(record);
  
  // Cap logs list
  if (bmsState.logs.length > 100) bmsState.logs.pop();
  
  renderBMSLogsTable();
}

// ==========================================
// 4. Interpolations & Math Formulations
// ==========================================

// Lookup OCV cell voltage corresponding to SoC
function getOcvFromSoc(socPercent, profile) {
  const curve = profile.ocvCurve;
  
  // Handle boundaries
  if (socPercent >= 100) return curve[0].v;
  if (socPercent <= 0) return curve[curve.length - 1].v;
  
  // Linearly interpolate
  for (let i = 0; i < curve.length - 1; i++) {
    const p1 = curve[i];
    const p2 = curve[i+1];
    
    // curve is sorted descending by SoC
    if (socPercent <= p1.soc && socPercent >= p2.soc) {
      const ratio = (socPercent - p2.soc) / (p1.soc - p2.soc);
      return p2.v + ratio * (p1.v - p2.v);
    }
  }
  return profile.nominalV;
}

// Lookup SoC corresponding to measured OCV
function getSocFromOcv(cellVoltage, profile) {
  const curve = profile.ocvCurve;
  
  // Boundaries
  if (cellVoltage >= curve[0].v) return 100;
  if (cellVoltage <= curve[curve.length - 1].v) return 0;
  
  for (let i = 0; i < curve.length - 1; i++) {
    const p1 = curve[i]; // Higher voltage, higher SoC
    const p2 = curve[i+1]; // Lower voltage, lower SoC
    
    if (cellVoltage <= p1.v && cellVoltage >= p2.v) {
      const ratio = (cellVoltage - p2.v) / (p1.v - p2.v);
      return p2.soc + ratio * (p1.soc - p2.soc);
    }
  }
  return 50; // fallback
}

// Initialize SoC from voltage (OCV estimation at startup)
function initializeSocFromOcv() {
  const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
  const cellV = bmsState.voltage / bmsState.cellsInSeries;
  
  bmsState.soc = getSocFromOcv(cellV, profile);
  bmsState.capacityAh = (bmsState.soc / 100) * bmsState.nominalCapacityAh;
  
  bmsState.recalibrationStatus = 'Calibrated (OCV)';
  
  logBMSActivity(`배터리 구동 시작. OCV 측정을 통해 초기 SoC 설정: ${bmsState.soc.toFixed(1)}%`, false, true);
}

// ==========================================
// 5. BMS Safety Controller
// ==========================================
function checkBMSSafetyTrips() {
  const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
  const cellV = bmsState.voltage / bmsState.cellsInSeries;
  
  // Clear previous flags
  let triggered = false;
  
  // OVP (Over-Voltage)
  if (cellV >= bmsState.thresholdOvp) {
    if (!bmsState.flagOvp) {
      bmsState.flagOvp = true;
      logBMSActivity(`[BMS 차단] 과전압 차단 트리거! 셀 전압: ${cellV.toFixed(3)}V (설정 임계치: ${bmsState.thresholdOvp}V)`, true);
      triggered = true;
    }
  } else {
    if (!bmsState.isTripped) {
      bmsState.flagOvp = false;
    }
  }
  
  // UVP (Under-Voltage)
  if (cellV <= bmsState.thresholdUvp) {
    if (!bmsState.flagUvp) {
      bmsState.flagUvp = true;
      logBMSActivity(`[BMS 차단] 저전압 차단 트리거! 셀 전압: ${cellV.toFixed(3)}V (설정 임계치: ${bmsState.thresholdUvp}V)`, true);
      triggered = true;
    }
  } else {
    if (!bmsState.isTripped) {
      bmsState.flagUvp = false;
    }
  }
  
  // OCP (Over-Current) - Discharging and charging limit
  const currentDraw = Math.abs(bmsState.current);
  if (currentDraw >= bmsState.thresholdOcp) {
    if (!bmsState.flagOcp) {
      bmsState.flagOcp = true;
      logBMSActivity(`[BMS 차단] 과전류 차단 트리거! 전류량: ${currentDraw.toFixed(2)}A (설정 임계치: ${bmsState.thresholdOcp}A)`, true);
      triggered = true;
    }
  } else {
    if (!bmsState.isTripped) {
      bmsState.flagOcp = false;
    }
  }
  
  // OTP (Over-Temperature)
  if (bmsState.temperature >= bmsState.thresholdOtp) {
    if (!bmsState.flagOtp) {
      bmsState.flagOtp = true;
      logBMSActivity(`[BMS 차단] 과온도 차단 트리거! 셀 온도: ${bmsState.temperature.toFixed(1)}°C (설정 임계치: ${bmsState.thresholdOtp}°C)`, true);
      triggered = true;
    }
  } else {
    if (!bmsState.isTripped) {
      bmsState.flagOtp = false;
    }
  }
  
  if (triggered) {
    bmsState.isTripped = true;
    playTripSound();
    showToast('BMS 차단 활성화', '보호 계전기가 작동하여 배터리 충방전 회로가 차단되었습니다.', 'danger');
    
    // Enable Arm recovery button
    document.getElementById('btn-bms-reset').disabled = false;
  }
  
  updateSafetyCardsUI();
}

// Reset BMS state safety lock
function resetBMSLock() {
  const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
  const cellV = bmsState.voltage / bmsState.cellsInSeries;
  
  // Check if conditions are now normal
  if (cellV >= bmsState.thresholdOvp || cellV <= bmsState.thresholdUvp) {
    showToast('복구 불가', '배터리 전압이 여전히 안전 범위를 벗어나 차단 해제가 불가능합니다.', 'danger');
    playBeep(300, 0.3);
    return;
  }
  
  if (Math.abs(bmsState.sliderLoadCurrent) >= bmsState.thresholdOcp) {
    showToast('복구 불가', '방전 회로의 로드 전류 설정이 여전히 과전류 범위 내에 있습니다.', 'danger');
    playBeep(300, 0.3);
    return;
  }
  
  if (bmsState.temperature >= bmsState.thresholdOtp) {
    showToast('복구 불가', '배터리 온도가 여전히 높습니다. 냉각 후 복구해 주세요.', 'danger');
    playBeep(300, 0.3);
    return;
  }
  
  // Rearm safety relays
  bmsState.isTripped = false;
  bmsState.flagOvp = false;
  bmsState.flagUvp = false;
  bmsState.flagOcp = false;
  bmsState.flagOtp = false;
  
  logBMSActivity(`BMS 복구 작동. 회로 차단기 정상 재연결 완료.`, false, false);
  showToast('BMS 복구 성공', '배터리 회로가 다시 결합되어 전력이 공급됩니다.', 'success');
  playBeep(659.25, 0.15);
  
  document.getElementById('btn-bms-reset').disabled = true;
  updateSafetyCardsUI();
}

// ==========================================
// 6. Dynamic Simulator Engine (Telemetry loop)
// ==========================================
function performBMSTick() {
  const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
  const now = Date.now();
  
  // Compute simulation elapsed delta time in hours (scaled by ratio speed)
  const realDeltaSeconds = (now - bmsState.lastTickTime) / 1000;
  const simDeltaHours = (realDeltaSeconds * bmsState.simSpeedRatio) / 3600;
  bmsState.lastTickTime = now;
  
  // 1. Calculate Active Current flowing in/out
  let targetCurrent = 0.0;
  
  if (!bmsState.isTripped) {
    // If charger toggle is ON, charger feeds current, otherwise load draws
    if (bmsState.isChargerEnabled) {
      // Simple CC-CV Charger behavior:
      // If voltage climbs to charger voltage limit, current decays (CV stage)
      const maxChargerV = bmsState.sliderChargeVoltageSetting * bmsState.cellsInSeries;
      
      if (bmsState.voltage >= maxChargerV) {
        // CV decay formula: current drops proportionally to voltage delta
        const deltaV = maxChargerV - bmsState.voltage;
        targetCurrent = Math.max(0.02, deltaV * 15.0); // decay current
      } else {
        targetCurrent = bmsState.sliderChargeCurrent; // CC stage
      }
    }
    
    // Load draws current (subtracted)
    targetCurrent -= bmsState.sliderLoadCurrent;
  }
  
  bmsState.current = targetCurrent;

  // 2. Coulomb Counting Integration ($Capacity(t) = Capacity(t-1) + \int I dt$)
  // Coulomb drift simulation: adds 1.5% artificial sensor drift to show correction
  const currentDrift = bmsState.current * bmsState.coulombsDriftFactor;
  let newCapacity = bmsState.capacityAh + currentDrift * simDeltaHours;
  
  // Cap remaining Ah bounds
  newCapacity = Math.max(0.0, Math.min(bmsState.nominalCapacityAh, newCapacity));
  bmsState.capacityAh = newCapacity;
  bmsState.soc = (newCapacity / bmsState.nominalCapacityAh) * 100.0;

  // 3. Compute Voltage under load ($V = OCV(SoC) \pm I \times R$)
  const baseOcv = getOcvFromSoc(bmsState.soc, profile);
  // Internal resistance scales: series increases, parallel splits/decreases
  const packResistance = (profile.rInternal * bmsState.cellsInSeries) / bmsState.cellsInParallel;
  
  // Voltage equation: Ohm's Law (V = OCV + I * R)
  let targetVoltage = (baseOcv * bmsState.cellsInSeries) + (bmsState.current * packResistance);
  
  // Capping hardware limit clamps
  targetVoltage = Math.max(0, targetVoltage);
  bmsState.voltage = targetVoltage;
  
  // Calculate Power (P = V * I)
  bmsState.power = bmsState.voltage * bmsState.current;

  // Render Physics Calculator dynamically in the UI
  const ohmEl = document.getElementById('calc-ohms-law');
  const pwrEl = document.getElementById('calc-power-law');
  const clmEl = document.getElementById('calc-coulomb-law');
  
  if (ohmEl && pwrEl && clmEl) {
    const ocvTotal = baseOcv * bmsState.cellsInSeries;
    const vDrop = bmsState.current * packResistance;
    const sign = vDrop >= 0 ? '+' : '-';
    
    // V_pack = S * V_ocv + I * R_pack
    ohmEl.innerHTML = `
      <strong>${bmsState.voltage.toFixed(2)} V</strong> = 
      ${ocvTotal.toFixed(2)}V (OCV) ${sign} ${Math.abs(vDrop).toFixed(2)}V (R_pack 전압변동)<br>
      <span style="font-size:0.68rem; color:var(--text-muted); display:block; margin-top:0.1rem;">
        [옴의법칙 상세: ${bmsState.cellsInSeries}S * ${baseOcv.toFixed(2)}V + ${bmsState.current.toFixed(2)}A * (${bmsState.cellsInSeries}*${profile.rInternal.toFixed(3)}Ω / ${bmsState.cellsInParallel}P)]
      </span>
    `;
    
    // P = V * I
    pwrEl.innerHTML = `
      <strong>${bmsState.power.toFixed(1)} W</strong> = 
      ${bmsState.voltage.toFixed(2)}V * ${bmsState.current.toFixed(2)}A
    `;
    
    // Coulomb Counting: ΔQ = (I * Δt) / 3600
    const deltaQ = currentDrift * simDeltaHours;
    clmEl.innerHTML = `
      <strong>ΔQ = ${deltaQ >= 0 ? '+' : ''}${(deltaQ).toFixed(6)} Ah</strong><br>
      <span style="font-size:0.68rem; color:var(--text-muted); display:block; margin-top:0.1rem;">
        [적산량 상세: 전류(${bmsState.current.toFixed(2)}A) * 시간(${(realDeltaSeconds * bmsState.simSpeedRatio).toFixed(1)}초)]
      </span>
    `;
  }

  // 4. Temperature Simulation (Joule heating vs thermal dissipation)
  // Loss power = I^2 * R
  const ploss = Math.pow(bmsState.current, 2) * packResistance;
  const ambientTemp = 24.5;
  const thermalMassCoeff = 0.04; // rate of heating
  const dissipationCoeff = 0.008; // cooling speed
  
  // Rate equation
  const tempDiff = bmsState.temperature - ambientTemp;
  const tempRise = (ploss * thermalMassCoeff - tempDiff * dissipationCoeff) * (realDeltaSeconds * bmsState.simSpeedRatio);
  
  let newTemp = bmsState.temperature + tempRise;
  newTemp = Math.max(ambientTemp, Math.min(85, newTemp));
  bmsState.temperature = newTemp;

  // 5. Automatic BMS Recalibrations (Resets Drift Errors)
  // 100% recalibration (Charging complete criteria)
  if (bmsState.isChargerEnabled && !bmsState.isTripped && bmsState.current > 0 && bmsState.current < 0.1) {
    const cellV = bmsState.voltage / bmsState.cellsInSeries;
    if (cellV >= profile.maxV - 0.02 && bmsState.soc < 99.8) {
      bmsState.capacityAh = bmsState.nominalCapacityAh;
      bmsState.soc = 100.0;
      bmsState.recalibrationStatus = 'Calibrated (100% Full)';
      logBMSActivity(`[BMS 보정] 충전 완료 기준 도달. 잔존 용량 100%로 보정 완료.`, false, false, true);
      showToast('SoC 100% 보정', '충전 전압 포화 기준에 맞추어 쿨롱 카운터 오차가 리셋되었습니다.', 'success');
      playBeep(880, 0.2);
    }
  }
  
  // 0% recalibration (Undervoltage criteria under very light loads)
  if (!bmsState.isTripped && bmsState.voltage / bmsState.cellsInSeries <= profile.minV + 0.05 && bmsState.soc > 0.5) {
    bmsState.capacityAh = 0.0;
    bmsState.soc = 0.0;
    bmsState.recalibrationStatus = 'Calibrated (0% Empty)';
    logBMSActivity(`[BMS 보정] 방전 종지 전압 도달. 잔존 용량 0%로 보정 완료.`, false, false, true);
    showToast('SoC 0% 보정', '방전 종지 전압 도달에 맞춰 쿨롱 카운터 오차가 리셋되었습니다.', 'success');
    playBeep(350, 0.25);
  }

  // 6. Check Trips Safety
  checkBMSSafetyTrips();

  // 7. Update Telemetry log curves
  const timeLabel = new Date().toTimeString().split(' ')[0];
  bmsState.telemetryHistory.push({
    time: timeLabel,
    v: bmsState.voltage,
    a: bmsState.current,
    soc: bmsState.soc
  });
  if (bmsState.telemetryHistory.length > 30) bmsState.telemetryHistory.shift();

  // 8. Render All Dashboard UI
  updateDashboardDisplay();
}

// Update runtime clock text
function updateRuntimeClock() {
  const clock = document.getElementById('runtime-display');
  const diff = Date.now() - bmsState.startTime;
  
  const pad = (n) => String(n).padStart(2, '0');
  const hrs = Math.floor(diff / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  const secs = Math.floor((diff % 60000) / 1000);
  
  clock.textContent = `가동 시간: ${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

// ==========================================
// 7. UI Display Render & Updates
// ==========================================

function updateSafetyCardsUI() {
  const updateCard = (cardId, isTripped, statusText) => {
    const card = document.getElementById(cardId);
    const statusVal = document.getElementById(`${cardId}-status`);
    
    if (isTripped) {
      card.className = 'safety-indicator-card trip';
      statusVal.textContent = statusText;
    } else {
      card.className = 'safety-indicator-card ok';
      statusVal.textContent = '정상 (PASS)';
    }
  };

  updateCard('flag-ovp', bmsState.flagOvp, '차단 (OVER VOLT)');
  updateCard('flag-uvp', bmsState.flagUvp, '차단 (LOW VOLT)');
  updateCard('flag-ocp', bmsState.flagOcp, '차단 (OVER AMP)');
  updateCard('flag-otp', bmsState.flagOtp, '차단 (OVER TEMP)');
}

function updateDashboardDisplay() {
  const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
  const WhNominal = bmsState.nominalCapacityAh * (profile.nominalV * bmsState.cellsInSeries);
  const WhCurrent = bmsState.capacityAh * (profile.nominalV * bmsState.cellsInSeries);
  
  // 1. Text displays
  document.getElementById('soc-percent').textContent = `${bmsState.soc.toFixed(1)}%`;
  document.getElementById('capacity-ratio').textContent = `${bmsState.capacityAh.toFixed(3)} Ah / ${bmsState.nominalCapacityAh.toFixed(1)} Ah`;
  document.getElementById('energy-ratio').textContent = `${WhCurrent.toFixed(1)} Wh / ${WhNominal.toFixed(1)} Wh`;
  
  document.getElementById('recalibration-indicator').textContent = `BMS: ${bmsState.recalibrationStatus}`;
  
  // 2. Meters values
  document.getElementById('meter-voltage').textContent = `${bmsState.voltage.toFixed(2)} V`;
  document.getElementById('avg-cell-voltage').textContent = `${(bmsState.voltage / bmsState.cellsInSeries).toFixed(3)} V`;
  
  document.getElementById('meter-current').textContent = `${bmsState.current >= 0 ? '+' : ''}${bmsState.current.toFixed(2)} A`;
  document.getElementById('meter-power').textContent = `${bmsState.power.toFixed(1)} W`;
  document.getElementById('meter-temp').textContent = `${bmsState.temperature.toFixed(1)} °C`;
  
  // 3. Current flow indicator description
  const dirIcon = document.getElementById('current-direction-icon');
  const dirDesc = document.getElementById('current-status-desc');
  const powerDesc = document.getElementById('power-direction');
  const tempDesc = document.getElementById('temp-status-desc');
  
  if (bmsState.isTripped) {
    dirIcon.setAttribute('data-lucide', 'shield-x');
    dirDesc.textContent = '차단됨';
    powerDesc.textContent = '차단 회로 개방';
  } else if (bmsState.current > 0.02) {
    dirIcon.setAttribute('data-lucide', 'arrow-left-circle');
    dirDesc.textContent = '충전 중';
    powerDesc.textContent = `${bmsState.power.toFixed(1)}W 흡수`;
  } else if (bmsState.current < -0.02) {
    dirIcon.setAttribute('data-lucide', 'arrow-right-circle');
    dirDesc.textContent = '방전 중';
    powerDesc.textContent = `${Math.abs(bmsState.power).toFixed(1)}W 방출`;
  } else {
    dirIcon.setAttribute('data-lucide', 'play');
    dirDesc.textContent = '대기 중 (부하 없음)';
    powerDesc.textContent = '0.0 W';
  }
  
  // Temp indicator
  if (bmsState.temperature >= 50) {
    tempDesc.textContent = '과열 (냉각 필요)';
    tempDesc.style.color = 'var(--danger)';
  } else if (bmsState.temperature >= 38) {
    tempDesc.textContent = '상승 (발열 있음)';
    tempDesc.style.color = 'var(--warning)';
  } else {
    tempDesc.textContent = '안정 (정상)';
    tempDesc.style.color = 'var(--success)';
  }

  // 4. Battery visually fill
  const fillBar = document.getElementById('battery-level-fill');
  fillBar.style.height = `${bmsState.soc}%`;
  
  // Dynamic color matching percentage
  if (bmsState.soc > 40) {
    fillBar.style.backgroundColor = 'var(--success)';
    fillBar.style.boxShadow = '0 0 15px var(--success-glow)';
  } else if (bmsState.soc > 15) {
    fillBar.style.backgroundColor = 'var(--warning)';
    fillBar.style.boxShadow = '0 0 15px var(--warning-glow)';
  } else {
    fillBar.style.backgroundColor = 'var(--danger)';
    fillBar.style.boxShadow = '0 0 15px var(--danger-glow)';
  }

  // Lightning bolt charging overlay
  const bolt = document.getElementById('charge-overlay');
  bolt.classList.toggle('active', bmsState.current > 0.05 && !bmsState.isTripped);
  
  // Dynamic bubble spawning for charging animation
  renderChargingBubbles();

  // 5. Time remaining computations
  const timeText = document.getElementById('time-estimate-text');
  
  if (bmsState.isTripped) {
    timeText.textContent = '계산 중단 (차단)';
  } else if (bmsState.current > 0.02) {
    // Charging (Time to Full)
    const neededAh = bmsState.nominalCapacityAh - bmsState.capacityAh;
    const efficiency = 0.95; // assumption
    const hrs = neededAh / (bmsState.current * efficiency);
    
    if (hrs <= 0.01) {
      timeText.textContent = '완전 충전됨';
    } else {
      timeText.textContent = `완충까지: ${formatHours(hrs)}`;
    }
  } else if (bmsState.current < -0.02) {
    // Discharging (Time to Empty)
    const hrs = bmsState.capacityAh / Math.abs(bmsState.current);
    timeText.textContent = `방전까지: ${formatHours(hrs)}`;
  } else {
    timeText.textContent = '대기 상태';
  }

  // 6. BMS state badge styling
  const stateBadge = document.getElementById('bms-state-badge');
  const stateText = document.getElementById('bms-state-text');
  
  stateBadge.className = 'state-badge';
  
  if (bmsState.isTripped) {
    stateBadge.classList.add('state-trip');
    stateText.textContent = '보호 차단됨';
  } else if (bmsState.current > 0.05) {
    stateBadge.classList.add('state-charging');
    stateText.textContent = '충전 중';
  } else if (bmsState.current < -0.05) {
    stateBadge.classList.add('state-discharging');
    stateText.textContent = '방전 중';
  } else if (bmsState.soc >= 99.8) {
    stateBadge.classList.add('state-full');
    stateText.textContent = '충전 완료';
  } else {
    stateBadge.classList.add('state-standby');
    stateText.textContent = '대기 모드';
  }

  if (window.lucide) window.lucide.createIcons();

  // 7. Update Chart.js curve plot
  updateBMSChartData();
}

// Format floating hours to HH:MM:SS
function formatHours(hours) {
  if (hours > 999) return '> 99시간';
  const totalSeconds = Math.round(hours * 3600);
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

// Floating bubbles drawing
function renderChargingBubbles() {
  const container = document.getElementById('bubble-container');
  
  // Clear if not charging
  if (bmsState.current <= 0.05 || bmsState.isTripped) {
    container.innerHTML = '';
    return;
  }
  
  // Limit active bubbles elements count
  if (container.children.length > 15) return;
  
  // Spawn a bubble
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  
  const size = Math.random() * 6 + 3; // size between 3px and 9px
  bubble.style.width = `${size}px`;
  bubble.style.height = `${size}px`;
  bubble.style.left = `${Math.random() * 90}%`;
  
  // Vary animation speed
  const speed = 2 + Math.random() * 2;
  bubble.style.animationDuration = `${speed}s`;
  
  container.appendChild(bubble);
  
  bubble.addEventListener('animationend', () => bubble.remove());
}

function renderBMSLogsTable() {
  const tbody = document.getElementById('bms-logs-body');
  tbody.innerHTML = '';
  
  if (bmsState.logs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">기록된 이벤트가 없습니다.</td></tr>`;
    return;
  }
  
  bmsState.logs.forEach(log => {
    const tr = document.createElement('tr');
    if (log.isTrip) tr.className = 'log-row-trip';
    
    let textClass = 'text-log-event';
    if (log.isTrip) textClass = 'text-log-trip';
    if (log.isRecal) textClass = 'text-log-recal';
    
    tr.innerHTML = `
      <td>${log.time}</td>
      <td style="color: var(--voltage-color); font-weight: 600;">${log.voltage} V</td>
      <td style="color: var(--current-color); font-weight: 600;">${parseFloat(log.current) >= 0 ? '+' : ''}${log.current} A</td>
      <td style="color: var(--primary); font-weight: 600;">${log.soc}%</td>
      <td style="color: var(--temp-color); font-weight: 600;">${log.temp} °C</td>
      <td class="${textClass}">${log.desc}</td>
    `;
    tbody.appendChild(tr);
  });
}

// ==========================================
// 8. Chart.js Implementation
// ==========================================
let bmsChartInstance = null;

function initBMSChart() {
  const ctx = document.getElementById('bmsChart');
  if (!ctx) return;
  
  const isDark = document.documentElement.classList.contains('dark');
  const gridColor = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)';
  const textColor = isDark ? '#94a3b8' : '#475569';
  
  bmsChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: [],
      datasets: [
        {
          label: '전압(V)',
          yAxisID: 'yVolt',
          data: [],
          borderColor: '#f59e0b',
          backgroundColor: 'transparent',
          borderWidth: 2.5,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.2
        },
        {
          label: '전류(A)',
          yAxisID: 'yCurrent',
          data: [],
          borderColor: '#10b981',
          backgroundColor: 'transparent',
          borderWidth: 2.5,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.2
        },
        {
          label: 'SoC(%)',
          yAxisID: 'ySoc',
          data: [],
          borderColor: '#3b82f6',
          backgroundColor: 'rgba(59, 130, 246, 0.03)',
          borderWidth: 2.5,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.2,
          fill: true
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          mode: 'index',
          intersect: false,
          backgroundColor: isDark ? '#1e293b' : '#ffffff',
          titleColor: isDark ? '#f8fafc' : '#0f172a',
          bodyColor: isDark ? '#e2e8f0' : '#334155',
          borderColor: 'rgba(255, 255, 255, 0.05)',
          borderWidth: 1
        }
      },
      scales: {
        x: {
          grid: { color: 'transparent' },
          ticks: { color: textColor, font: { family: 'Outfit' } }
        },
        yVolt: {
          position: 'left',
          grid: { color: gridColor },
          ticks: {
            color: '#f59e0b',
            font: { family: 'Outfit', weight: '600' },
            callback: value => `${value}V`
          },
          title: {
            display: true,
            text: '전압 (V)',
            color: '#f59e0b',
            font: { family: 'Outfit', weight: '600' }
          }
        },
        yCurrent: {
          position: 'right',
          grid: { drawOnChartArea: false },
          ticks: {
            color: '#10b981',
            font: { family: 'Outfit', weight: '600' },
            callback: value => `${value}A`
          },
          title: {
            display: true,
            text: '전류 (A)',
            color: '#10b981',
            font: { family: 'Outfit', weight: '600' }
          }
        },
        ySoc: {
          position: 'right',
          grid: { drawOnChartArea: false },
          min: 0,
          max: 100,
          ticks: {
            color: '#3b82f6',
            font: { family: 'Outfit', weight: '600' },
            callback: value => `${value}%`
          },
          title: {
            display: true,
            text: '잔량 (%)',
            color: '#3b82f6',
            font: { family: 'Outfit', weight: '600' }
          }
        }
      }
    }
  });
}

function updateBMSChartData() {
  if (!bmsChartInstance) return;
  
  const labels = bmsState.telemetryHistory.map(h => h.time);
  const volts = bmsState.telemetryHistory.map(h => h.v);
  const amps = bmsState.telemetryHistory.map(h => h.a);
  const socs = bmsState.telemetryHistory.map(h => h.soc);
  
  bmsChartInstance.data.labels = labels;
  bmsChartInstance.data.datasets[0].data = volts;
  bmsChartInstance.data.datasets[1].data = amps;
  bmsChartInstance.data.datasets[2].data = socs;
  
  bmsChartInstance.update('none'); // silent update
}

// Redraw chart styles on theme toggle
function handleChartsThemeUpdate() {
  if (!bmsChartInstance) return;
  
  const isDark = document.documentElement.classList.contains('dark');
  const gridColor = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)';
  const textColor = isDark ? '#94a3b8' : '#475569';
  
  bmsChartInstance.options.plugins.tooltip.backgroundColor = isDark ? '#1e293b' : '#ffffff';
  bmsChartInstance.options.plugins.tooltip.titleColor = isDark ? '#f8fafc' : '#0f172a';
  bmsChartInstance.options.plugins.tooltip.bodyColor = isDark ? '#e2e8f0' : '#334155';
  
  bmsChartInstance.options.scales.x.ticks.color = textColor;
  bmsChartInstance.options.scales.yVolt.grid.color = gridColor;
  
  bmsChartInstance.update();
}

// ==========================================
// 9. Input & Event Listeners
// ==========================================

function setupConfigEventListeners() {
  // Chemistry Selector
  const chemSelect = document.getElementById('battery-chemistry');
  chemSelect.addEventListener('change', (e) => {
    bmsState.chemistry = e.target.value;
    const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
    
    // Autofill OVP, UVP
    document.getElementById('threshold-ovp').value = profile.defaultOvp;
    document.getElementById('threshold-uvp').value = profile.defaultUvp;
    bmsState.thresholdOvp = profile.defaultOvp;
    bmsState.thresholdUvp = profile.defaultUvp;
    
    updateHelperTexts();
    
    // Recalculate pack voltages
    const baseOcv = getOcvFromSoc(bmsState.soc, profile);
    bmsState.voltage = baseOcv * bmsState.cellsInSeries;
    
    logBMSActivity(`배터리 화학 사양 변경 -> ${profile.name}`, false, false);
    showToast('배터리 화학 변경', `배터리 종류가 ${profile.name}로 재배치되었습니다.`, 'info');
    
    updateDashboardDisplay();
  });

  // Series connection (S) config
  const cellSInput = document.getElementById('cell-configuration');
  cellSInput.addEventListener('input', (e) => {
    let s = parseInt(e.target.value) || 1;
    s = Math.max(1, Math.min(16, s));
    bmsState.cellsInSeries = s;
    
    updateHelperTexts();
    
    const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
    const baseOcv = getOcvFromSoc(bmsState.soc, profile);
    bmsState.voltage = baseOcv * bmsState.cellsInSeries;
    
    logBMSActivity(`배터리 셀 직렬 조합 변경 -> ${s}S`, false, false);
    updateDashboardDisplay();
  });

  // Parallel connection (P) config
  const cellPInput = document.getElementById('cell-configuration-p');
  if (cellPInput) {
    cellPInput.addEventListener('input', (e) => {
      let p = parseInt(e.target.value) || 1;
      p = Math.max(1, Math.min(10, p));
      bmsState.cellsInParallel = p;
      
      // Scale nominal capacity based on P
      const ratio = bmsState.capacityAh / bmsState.nominalCapacityAh;
      bmsState.nominalCapacityAh = bmsState.cellCapacityAh * p;
      bmsState.capacityAh = ratio * bmsState.nominalCapacityAh;
      
      updateHelperTexts();
      
      logBMSActivity(`배터리 셀 병렬 조합 변경 -> ${p}P (팩 용량: ${bmsState.nominalCapacityAh.toFixed(1)}Ah)`, false, false);
      updateDashboardDisplay();
    });
  }

  // Capacity config
  const capInput = document.getElementById('nominal-capacity');
  capInput.addEventListener('change', (e) => {
    let cellCap = parseFloat(e.target.value) || 1.0;
    cellCap = Math.max(0.5, Math.min(100.0, cellCap));
    e.target.value = cellCap.toFixed(1);
    
    bmsState.cellCapacityAh = cellCap;
    
    // Scale total capacity based on cell capacity * P
    const ratio = bmsState.capacityAh / bmsState.nominalCapacityAh;
    bmsState.nominalCapacityAh = cellCap * bmsState.cellsInParallel;
    bmsState.capacityAh = ratio * bmsState.nominalCapacityAh;
    
    updateHelperTexts();
    
    logBMSActivity(`셀 공칭 용량 변경 -> ${cellCap.toFixed(1)}Ah (팩 총 용량: ${bmsState.nominalCapacityAh.toFixed(1)}Ah)`, false, false);
    updateDashboardDisplay();
  });

  // Safety thresholds input
  document.getElementById('threshold-ovp').addEventListener('input', (e) => {
    bmsState.thresholdOvp = parseFloat(e.target.value) || 4.2;
  });
  document.getElementById('threshold-uvp').addEventListener('input', (e) => {
    bmsState.thresholdUvp = parseFloat(e.target.value) || 2.5;
  });
  document.getElementById('threshold-ocp').addEventListener('input', (e) => {
    bmsState.thresholdOcp = parseFloat(e.target.value) || 10;
  });
}

function updateHelperTexts() {
  const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
  const s = bmsState.cellsInSeries;
  const p = bmsState.cellsInParallel;
  
  const minPack = (profile.minV * s).toFixed(1);
  const nominalPack = (profile.nominalV * s).toFixed(1);
  const maxPack = (profile.maxV * s).toFixed(1);
  
  document.getElementById('pack-voltage-range').textContent = `정격 전압: ${nominalPack} V (${minPack}V ~ ${maxPack}V)`;
  
  // Update pack capacity total text helper
  const totalCap = bmsState.cellCapacityAh * p;
  document.getElementById('pack-capacity-total').textContent = `총 용량: ${totalCap.toFixed(1)} Ah (${bmsState.cellCapacityAh.toFixed(1)}Ah * ${p}P)`;
  
  // Sync charger set voltage setting limit inside charger panel (scales with S)
  const chrVSlider = document.getElementById('slider-charge-voltage');
  chrVSlider.min = ((profile.nominalV - 0.2) * s).toFixed(2);
  chrVSlider.max = ((profile.maxV + 0.3) * s).toFixed(2);
  chrVSlider.value = (profile.maxV * s).toFixed(2);
  bmsState.sliderChargeVoltageSetting = profile.maxV * s;
  document.getElementById('val-charge-voltage').textContent = `${(profile.maxV * s).toFixed(2)} V`;
}

function setupSimulatorControls() {
  // Load Slider
  const sliderLoad = document.getElementById('slider-load');
  sliderLoad.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    bmsState.sliderLoadCurrent = val;
    document.getElementById('val-load-current').textContent = `${val.toFixed(1)} A`;
  });

  // Charger Power Toggle Button
  const chargerBtn = document.getElementById('btn-charger-toggle');
  chargerBtn.addEventListener('click', () => {
    bmsState.isChargerEnabled = !bmsState.isChargerEnabled;
    chargerBtn.classList.toggle('active', bmsState.isChargerEnabled);
    chargerBtn.textContent = bmsState.isChargerEnabled ? 'ON' : 'OFF';
    
    // Toggle sliders disabled state
    const cCurrSlider = document.getElementById('slider-charge-current');
    const cVoltSlider = document.getElementById('slider-charge-voltage');
    
    cCurrSlider.disabled = !bmsState.isChargerEnabled;
    cVoltSlider.disabled = !bmsState.isChargerEnabled;
    
    if (bmsState.isChargerEnabled) {
      showToast('충전기 연결됨', '배터리에 충전 전원이 공급되기 시작합니다.', 'success');
      logBMSActivity(`가상 충전기 전원 인가 ON (설정치: ${bmsState.sliderChargeCurrent.toFixed(1)}A / ${bmsState.sliderChargeVoltageSetting.toFixed(2)}V)`);
      playBeep(523.25, 0.1);
    } else {
      showToast('충전기 해제됨', '충전 전원 공급이 해제되었습니다.', 'info');
      logBMSActivity(`가상 충전기 전원 차단 OFF`);
    }
  });

  // Charger Settings Sliders
  const sliderChrCurr = document.getElementById('slider-charge-current');
  sliderChrCurr.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    bmsState.sliderChargeCurrent = val;
    document.getElementById('val-charge-current').textContent = `${val.toFixed(1)} A`;
  });
  
  const sliderChrVolt = document.getElementById('slider-charge-voltage');
  sliderChrVolt.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    bmsState.sliderChargeVoltageSetting = val;
    document.getElementById('val-charge-voltage').textContent = `${val.toFixed(2)} V`;
  });

  // Simulation Acceleration Ratio (1x, 10x, 60x)
  const speedBtns = document.querySelectorAll('.btn-speed');
  speedBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      speedBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      
      const ratio = parseInt(btn.getAttribute('data-ratio'));
      bmsState.simSpeedRatio = ratio;
      
      showToast('시뮬레이션 속도 변경', `시간 진행 속도가 ${ratio}배 속도로 증가했습니다.`, 'info');
    });
  });

  // Short Circuit Spike Test
  document.getElementById('btn-simulate-spike').addEventListener('click', () => {
    if (bmsState.isTripped) {
      showToast('경고', '이미 BMS 차단 상태입니다. 단락을 시뮬레이션 할 수 없습니다.', 'warning');
      return;
    }
    
    // Simulate instant overcurrent
    bmsState.current = -35.0; // massive load current!
    bmsState.voltage = bmsState.voltage - 1.5; // voltage sag
    logBMSActivity(`[이벤트] 강력한 순간 쇼트(Short-Circuit) 트리거 감지!`, false, false);
    
    // Check trips immediately
    checkBMSSafetyTrips();
  });

  // Rearm recovery trigger
  document.getElementById('btn-bms-reset').addEventListener('click', () => {
    resetBMSLock();
  });

  // BMS Fault Injection Test Button Listeners
  document.getElementById('btn-test-ovp').addEventListener('click', () => {
    if (bmsState.isTripped) {
      showToast('테스트 불가', '이미 BMS 차단 상태입니다. 고장 테스트를 실행하려면 먼저 Rearm을 진행하세요.', 'warning');
      return;
    }
    // OVP: Set pack voltage to threshold + 0.1V per cell
    bmsState.voltage = (bmsState.thresholdOvp + 0.1) * bmsState.cellsInSeries;
    logBMSActivity(`[BMS 테스트] 과전압(OVP) 고장 인위적 강제 주입!`, false, false);
    checkBMSSafetyTrips();
  });

  document.getElementById('btn-test-uvp').addEventListener('click', () => {
    if (bmsState.isTripped) {
      showToast('테스트 불가', '이미 BMS 차단 상태입니다. 고장 테스트를 실행하려면 먼저 Rearm을 진행하세요.', 'warning');
      return;
    }
    // UVP: Set pack voltage to threshold - 0.1V per cell
    bmsState.voltage = (bmsState.thresholdUvp - 0.1) * bmsState.cellsInSeries;
    logBMSActivity(`[BMS 테스트] 저전압(UVP) 고장 인위적 강제 주입!`, false, false);
    checkBMSSafetyTrips();
  });

  document.getElementById('btn-test-ocp').addEventListener('click', () => {
    if (bmsState.isTripped) {
      showToast('테스트 불가', '이미 BMS 차단 상태입니다. 고장 테스트를 실행하려면 먼저 Rearm을 진행하세요.', 'warning');
      return;
    }
    // OCP: Set discharge current to threshold + 3.0A
    bmsState.current = -bmsState.thresholdOcp - 3.0;
    logBMSActivity(`[BMS 테스트] 과전류(OCP) 고장 인위적 강제 주입!`, false, false);
    checkBMSSafetyTrips();
  });

  document.getElementById('btn-test-otp').addEventListener('click', () => {
    if (bmsState.isTripped) {
      showToast('테스트 불가', '이미 BMS 차단 상태입니다. 고장 테스트를 실행하려면 먼저 Rearm을 진행하세요.', 'warning');
      return;
    }
    // OTP: Heat up pack to threshold + 5.0°C
    bmsState.temperature = bmsState.thresholdOtp + 5.0;
    logBMSActivity(`[BMS 테스트] 과온도(OTP) 고장 인위적 강제 주입!`, false, false);
    checkBMSSafetyTrips();
  });
}

function setupGlobalThemeToggle() {
  const btn = document.getElementById('theme-toggle-btn');
  const savedTheme = localStorage.getItem('theme') || 'dark';
  document.documentElement.className = savedTheme;

  btn.addEventListener('click', () => {
    const isDark = document.documentElement.classList.contains('dark');
    const newTheme = isDark ? 'light' : 'dark';
    
    document.documentElement.className = newTheme;
    localStorage.setItem('theme', newTheme);
    
    showToast('테마 변경', `${newTheme === 'dark' ? '다크 모드' : '라이트 모드'}로 테마가 변경되었습니다.`, 'success');
    handleChartsThemeUpdate();
  });
}

function setupCSVLogsExporter() {
  document.getElementById('btn-export-logs').addEventListener('click', () => {
    if (bmsState.logs.length === 0) {
      showToast('내보내기 실패', '저장된 이벤트 로그가 없습니다.', 'warning');
      return;
    }
    
    let csv = "\ufeff"; // BOM inclusion for Excel Korean compatibility
    csv += "Time,Voltage(V),Current(A),SoC(%),Temperature(C),Details\n";
    
    bmsState.logs.forEach(log => {
      csv += `${log.time},${log.voltage},${log.current},${log.soc},${log.temp},"${log.desc}"\n`;
    });
    
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    
    const now = new Date();
    const dateStr = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}`;
    link.setAttribute("download", `BMS_Monitor_Log_${dateStr}.csv`);
    
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    
    showToast('CSV 다운로드 완료', 'BMS 데이터 기록이 성공적으로 내보내졌습니다.', 'success');
  });
}

// ==========================================
// 10. System Initialization Launch
// ==========================================
function init() {
  const profile = CHEMISTRY_PROFILES[bmsState.chemistry];
  
  // Set default initial values
  bmsState.cellCapacityAh = 5.0; // init base cell capacity
  bmsState.nominalCapacityAh = bmsState.cellCapacityAh * bmsState.cellsInParallel;
  bmsState.voltage = profile.nominalV * bmsState.cellsInSeries;
  bmsState.thresholdOvp = profile.defaultOvp;
  bmsState.thresholdUvp = profile.defaultUvp;
  
  initializeSocFromOcv();
  updateHelperTexts();
  
  // Listeners
  setupConfigEventListeners();
  setupSimulatorControls();
  setupGlobalThemeToggle();
  setupCSVLogsExporter();
  
  // Init charts
  setTimeout(() => {
    initBMSChart();
  }, 100);

  // Start Clock and Simulator Telemetry Thread
  setInterval(updateRuntimeClock, 1000);
  bmsState.intervalId = setInterval(performBMSTick, 500); // refresh twice a second (500ms)
  
  showToast('BMS 초기화 완료', '가상 배터리 관리 회로 모니터가 온라인 상태입니다.', 'success');
}

window.addEventListener('load', init);
