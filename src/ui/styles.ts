export const VICE_UI_STYLES = `
#gta6-ui-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
  color: #f4f5f7;
  user-select: none;
  z-index: 1000;
  overflow: hidden;
}

#gta6-ui-root * {
  box-sizing: border-box;
}

.gta6-display {
  font-family: 'Oswald', 'Barlow Condensed', 'Impact', 'Arial Narrow', system-ui, sans-serif;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.gta6-tabular {
  font-variant-numeric: tabular-nums;
}

.gta6-glass {
  background: rgba(10, 12, 18, 0.78);
  border: 1px solid rgba(255, 255, 255, 0.12);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border-radius: 6px;
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.52);
}

/* =========================================================
   CINEMATIC LIVE-WORLD TITLE SCREEN
   ========================================================= */
.gta6-title-screen {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 54px 64px;
  background:
    linear-gradient(90deg, rgba(6, 8, 14, 0.90) 0%, rgba(8, 10, 16, 0.56) 36%, rgba(8, 10, 16, 0.0) 70%),
    linear-gradient(180deg, rgba(6, 8, 14, 0.35) 0%, rgba(6, 8, 14, 0.0) 28%, rgba(6, 8, 14, 0.72) 100%);
  z-index: 1200;
  transition: opacity 0.35s ease;
}

.gta6-title-screen.hidden {
  display: none;
  pointer-events: none;
}

.gta6-title-brand {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: 480px;
}

.gta6-title-eyebrow {
  font-family: 'Oswald', 'Barlow Condensed', 'Impact', system-ui, sans-serif;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.42em;
  text-transform: uppercase;
  color: rgba(244, 245, 247, 0.82);
}

.gta6-title-lockup {
  display: flex;
  align-items: baseline;
  gap: 16px;
  margin-top: 4px;
}

.gta6-title-vi {
  font-family: 'Oswald', 'Barlow Condensed', 'Impact', system-ui, sans-serif;
  font-size: 118px;
  font-weight: 900;
  line-height: 0.88;
  letter-spacing: -0.02em;
  background: linear-gradient(135deg, #ff7e5f 0%, #feb47b 52%, #2dd4bf 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 10px 28px rgba(255, 126, 95, 0.35));
}

.gta6-title-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.gta6-title-sub {
  font-family: 'Oswald', 'Barlow Condensed', 'Impact', system-ui, sans-serif;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.24em;
  color: #feb47b;
}

.gta6-title-tagline {
  font-size: 12px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: rgba(244, 245, 247, 0.62);
}

.gta6-title-nav {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  max-width: 380px;
  margin: auto 0;
}

.gta6-title-item {
  position: relative;
  background: transparent;
  border: none;
  padding: 10px 18px 10px 16px;
  color: rgba(244, 245, 247, 0.72);
  font-family: 'Oswald', 'Barlow Condensed', 'Impact', system-ui, sans-serif;
  font-size: 23px;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  cursor: pointer;
  text-align: left;
  transition: color 0.14s ease, transform 0.14s ease, background 0.14s ease;
  border-left: 3px solid transparent;
}

.gta6-title-item:hover,
.gta6-title-item.primary {
  color: #ffffff;
  transform: translateX(8px);
  border-left-color: #ff7e5f;
  background: linear-gradient(90deg, rgba(255, 126, 95, 0.16), rgba(255, 126, 95, 0));
}

.gta6-title-item.primary {
  color: #feb47b;
}

.gta6-title-item:disabled {
  opacity: 0.35;
  cursor: default;
  transform: none;
  border-left-color: transparent;
  background: transparent;
}

.gta6-title-footer {
  display: flex;
  align-items: center;
  gap: 18px;
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: rgba(244, 245, 247, 0.56);
}

.gta6-title-pill {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(45, 212, 191, 0.4);
  color: #2dd4bf;
  background: rgba(10, 12, 18, 0.65);
}

/* =========================================================
   HUD TOP-RIGHT (CASH, WANTED, WEAPON, RADIO)
   ========================================================= */
.gta6-hud-layer.hidden {
  display: none;
}

.gta6-top-right {
  position: absolute;
  top: 20px;
  right: 26px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 7px;
}

.gta6-wanted-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 4px;
  background: rgba(10, 12, 18, 0.78);
  border: 1px solid rgba(255, 255, 255, 0.14);
}

.gta6-wanted-row.hidden {
  opacity: 0;
  transform: translateY(-4px);
  pointer-events: none;
}

.gta6-star {
  font-size: 18px;
  line-height: 1;
  color: rgba(255, 255, 255, 0.16);
}

.gta6-star.active {
  color: #f8fafc;
}

.gta6-wanted-row.pursuit .gta6-star.active {
  animation: gta6-police-flash 0.52s infinite alternate;
}

.gta6-wanted-row.searching .gta6-star.active {
  animation: gta6-search-pulse 1.1s infinite ease-in-out;
}

@keyframes gta6-police-flash {
  0% { color: #ef4444; text-shadow: 0 0 10px rgba(239, 68, 68, 0.85); }
  100% { color: #38bdf8; text-shadow: 0 0 10px rgba(56, 189, 248, 0.85); }
}

@keyframes gta6-search-pulse {
  0%, 100% { opacity: 1; color: #f8fafc; }
  50% { opacity: 0.3; color: #94a3b8; }
}

.gta6-wanted-cooldown {
  width: 56px;
  height: 3px;
  background: rgba(255, 255, 255, 0.15);
  border-radius: 999px;
  overflow: hidden;
  margin-left: 4px;
}

.gta6-wanted-cooldown-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, #38bdf8, #ef4444);
}

.gta6-cash-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 12px;
}

.gta6-protagonist-tag {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  padding: 2px 7px;
  border-radius: 3px;
  background: linear-gradient(135deg, #ff7e5f, #feb47b);
  color: #0b0d14;
}

.gta6-cash-val {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 24px;
  font-weight: 700;
  line-height: 1;
  color: #4ade80;
  letter-spacing: 0.04em;
  font-variant-numeric: tabular-nums;
}

.gta6-weapon-pill {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 12px;
}

.gta6-weapon-name {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: #feb47b;
}

.gta6-weapon-ammo {
  font-size: 14px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #f4f5f7;
}

.gta6-mission-pill {
  max-width: 310px;
  padding: 8px 12px;
  border-left: 3px solid #feb47b;
  text-align: right;
}

.gta6-mission-pill.hidden {
  display: none;
}

.gta6-mission-title {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #feb47b;
}

.gta6-mission-obj {
  margin-top: 2px;
  font-size: 12px;
  color: rgba(244, 245, 247, 0.9);
}

.gta6-radio-banner {
  padding: 6px 12px;
  border-right: 3px solid #2dd4bf;
  text-align: right;
  transition: opacity 0.25s ease;
}

.gta6-radio-banner.hidden {
  opacity: 0;
  pointer-events: none;
}

.gta6-radio-station {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #2dd4bf;
}

.gta6-radio-genre {
  font-size: 11px;
  color: rgba(244, 245, 247, 0.68);
}

/* =========================================================
   TOP-LEFT TOASTS & COMPACT F3 TELEMETRY
   ========================================================= */
.gta6-top-left {
  position: absolute;
  top: 20px;
  left: 26px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 340px;
}

.gta6-telemetry {
  padding: 7px 11px;
  font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
  font-size: 11px;
  line-height: 1.38;
  max-width: 440px;
  border-left: 3px solid #2dd4bf;
}

.gta6-telemetry.hidden {
  display: none;
}

.gta6-tel-ok { color: #4ade80; }
.gta6-tel-warn { color: #fbbf24; }
.gta6-tel-bad { color: #ef4444; }

.gta6-toast-stack {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.gta6-toast {
  padding: 9px 13px;
  border-left: 3px solid #ff7e5f;
  animation: gta6-toast-in 0.2s ease-out;
}

.gta6-toast-title {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #feb47b;
}

.gta6-toast-msg {
  font-size: 12px;
  color: rgba(244, 245, 247, 0.88);
  margin-top: 2px;
}

@keyframes gta6-toast-in {
  from { opacity: 0; transform: translateX(-10px); }
  to { opacity: 1; transform: translateX(0); }
}

/* =========================================================
   TOP-CENTER LIVE STREET RACE HUD
   ========================================================= */
.gta6-race-hud {
  position: absolute;
  top: 18px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 20px;
  display: flex;
  align-items: center;
  gap: 18px;
  border-bottom: 2px solid #ff7e5f;
}

.gta6-race-hud.hidden {
  display: none;
}

.gta6-race-title {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: #feb47b;
}

.gta6-race-cp {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 16px;
  font-weight: 700;
  color: #ffffff;
  font-variant-numeric: tabular-nums;
}

.gta6-race-time {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: #2dd4bf;
  font-variant-numeric: tabular-nums;
}

/* =========================================================
   BOTTOM-LEFT ROCKSTAR ANGLED MINIMAP + 3 FLUSH BARS
   ========================================================= */
.gta6-bottom-left {
  position: absolute;
  bottom: 24px;
  left: 26px;
  width: 244px;
  display: flex;
  flex-direction: column;
  gap: 0;
  transform: perspective(650px) rotateY(4deg);
  transform-origin: bottom left;
}

.gta6-minimap-frame {
  width: 244px;
  height: 186px;
  background: #0a0d14;
  border: 2px solid rgba(255, 255, 255, 0.22);
  border-bottom: none;
  border-radius: 5px 5px 0 0;
  overflow: hidden;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.58);
}

.gta6-minimap-canvas {
  width: 100%;
  height: 100%;
  display: block;
}

.gta6-vitals-strip {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 3px;
  padding: 4px;
  background: rgba(10, 12, 18, 0.92);
  border: 2px solid rgba(255, 255, 255, 0.22);
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 0 0 5px 5px;
}

.gta6-bar-track {
  height: 7px;
  background: rgba(255, 255, 255, 0.12);
  border-radius: 2px;
  overflow: hidden;
}

.gta6-bar-fill {
  height: 100%;
  width: 100%;
  transition: width 0.08s linear;
}

.gta6-bar-health { background: #22c55e; }
.gta6-bar-armor { background: #38bdf8; }
.gta6-bar-stamina { background: #fbbf24; }

/* =========================================================
   BOTTOM-RIGHT VEHICLE SPEEDOMETER & NITRO
   ========================================================= */
.gta6-bottom-right {
  position: absolute;
  bottom: 24px;
  right: 26px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
}

.gta6-speedo {
  min-width: 196px;
  padding: 10px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-right: 3px solid #ff7e5f;
}

.gta6-speedo.hidden {
  display: none;
}

.gta6-speedo-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
}

.gta6-speed-val {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 36px;
  font-weight: 700;
  line-height: 1;
  color: #ffffff;
  font-variant-numeric: tabular-nums;
}

.gta6-speed-unit {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: #feb47b;
  margin-left: 5px;
}

.gta6-gear-badge {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 16px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 4px;
  background: rgba(255, 126, 95, 0.18);
  border: 1px solid rgba(255, 126, 95, 0.55);
  color: #feb47b;
}

.gta6-rpm-track {
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;
}

.gta6-rpm-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, #2dd4bf 0%, #feb47b 72%, #ef4444 100%);
}

.gta6-speedo-flags {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: rgba(244, 245, 247, 0.52);
}

.gta6-flag-drift.active {
  color: #feb47b;
}

.gta6-nitro-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.gta6-nitro-label {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: #2dd4bf;
}

.gta6-nitro-track {
  flex: 1;
  height: 4px;
  border-radius: 999px;
  background: rgba(45, 212, 191, 0.16);
  overflow: hidden;
}

.gta6-nitro-fill {
  height: 100%;
  width: 100%;
  background: linear-gradient(90deg, #0ea5e9, #2dd4bf);
}

/* =========================================================
   INTERACTION PROMPT, DISTRICT BANNER, CROSSHAIR, PHOTO MODE
   ========================================================= */
.gta6-interaction-prompt {
  position: absolute;
  bottom: 44px;
  left: 50%;
  transform: translateX(-50%);
  padding: 9px 18px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  border-left: 3px solid #feb47b;
}

.gta6-interaction-prompt.hidden {
  display: none;
}

.gta6-district-banner {
  position: absolute;
  bottom: 112px;
  left: 50%;
  transform: translateX(-50%);
  text-align: center;
  padding: 10px 28px;
  background: linear-gradient(90deg, rgba(10, 12, 18, 0), rgba(10, 12, 18, 0.82) 22%, rgba(10, 12, 18, 0.82) 78%, rgba(10, 12, 18, 0));
  border-top: 1px solid rgba(254, 180, 123, 0.35);
  border-bottom: 1px solid rgba(254, 180, 123, 0.35);
  transition: opacity 0.35s ease;
}

.gta6-district-banner.hidden {
  opacity: 0;
  pointer-events: none;
}

.gta6-district-name {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: 0.18em;
  color: #feb47b;
}

.gta6-district-sub {
  font-size: 11px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: rgba(244, 245, 247, 0.72);
}

.gta6-crosshair {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 6px;
  height: 6px;
  margin: -3px 0 0 -3px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.88);
  box-shadow: 0 0 6px rgba(0, 0, 0, 0.8);
}

.gta6-hitmarker {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 22px;
  height: 22px;
  margin: -11px 0 0 -11px;
  opacity: 0;
  transition: opacity 0.06s ease-out;
}

.gta6-hitmarker.active {
  opacity: 1;
}

.gta6-hitmarker::before,
.gta6-hitmarker::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 16px;
  height: 2px;
  background: #ff7e5f;
}

.gta6-hitmarker::before { transform: translate(-50%, -50%) rotate(45deg); }
.gta6-hitmarker::after { transform: translate(-50%, -50%) rotate(-45deg); }

.gta6-photo-hint {
  position: absolute;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 14px;
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: rgba(244, 245, 247, 0.78);
}

.gta6-photo-hint.hidden {
  display: none;
}

/* =========================================================
   CONTROLS QUICK-GUIDE (H) & CINEMATIC CENTER BANNER
   ========================================================= */
.gta6-controls-help {
  position: absolute;
  top: 50%;
  right: 26px;
  transform: translateY(-50%);
  width: 318px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-left: 3px solid #ff7e5f;
}

.gta6-controls-help.hidden {
  display: none;
}

.gta6-controls-title {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: #feb47b;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  padding-bottom: 6px;
}

.gta6-controls-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
}

.gta6-controls-item {
  display: flex;
  justify-content: space-between;
  gap: 10px;
}

.gta6-controls-key {
  font-weight: 700;
  color: #2dd4bf;
  white-space: nowrap;
}

.gta6-controls-desc {
  color: rgba(244, 245, 247, 0.85);
  text-align: right;
}

.gta6-banner {
  position: absolute;
  top: 28%;
  left: 50%;
  transform: translate(-50%, -50%);
  min-width: 400px;
  max-width: 720px;
  padding: 22px 42px;
  text-align: center;
  border-radius: 6px;
  background: rgba(10, 12, 18, 0.90);
  border: 1px solid rgba(255, 255, 255, 0.16);
  backdrop-filter: blur(18px);
  box-shadow: 0 22px 55px rgba(0, 0, 0, 0.72);
  animation: gta6-banner-in 0.28s ease-out;
}

.gta6-banner.hidden {
  display: none;
}

.gta6-banner-title {
  font-family: 'Oswald', 'Barlow Condensed', 'Impact', system-ui, sans-serif;
  font-size: 40px;
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #feb47b;
}

.gta6-banner.accent-gold { border-top: 3px solid #feb47b; }
.gta6-banner.accent-gold .gta6-banner-title { color: #feb47b; }
.gta6-banner.accent-pink { border-top: 3px solid #ff7e5f; }
.gta6-banner.accent-pink .gta6-banner-title { color: #ff7e5f; }
.gta6-banner.accent-red { border-top: 3px solid #ef4444; }
.gta6-banner.accent-red .gta6-banner-title { color: #ef4444; }
.gta6-banner.accent-cyan { border-top: 3px solid #2dd4bf; }
.gta6-banner.accent-cyan .gta6-banner-title { color: #2dd4bf; }

.gta6-banner-sub {
  margin-top: 6px;
  font-size: 14px;
  font-weight: 500;
  letter-spacing: 0.06em;
  color: rgba(244, 245, 247, 0.88);
}

@keyframes gta6-banner-in {
  from { opacity: 0; transform: translate(-50%, -56%) scale(0.96); }
  to { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}

/* =========================================================
   SMARTPHONE (P / ArrowUp)
   ========================================================= */
.gta6-phone {
  position: absolute;
  bottom: 24px;
  right: 26px;
  width: 262px;
  border-radius: 26px;
  padding: 14px 14px 18px;
  background:
    linear-gradient(160deg, rgba(255, 126, 95, 0.22) 0%, rgba(16, 20, 32, 0.94) 48%, rgba(45, 212, 191, 0.16) 100%);
  border: 2px solid rgba(255, 255, 255, 0.2);
  box-shadow: 0 22px 48px rgba(0, 0, 0, 0.68);
  backdrop-filter: blur(20px);
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  z-index: 1050;
}

.gta6-phone.hidden {
  display: none;
  pointer-events: none;
}

.gta6-phone-notch {
  width: 66px;
  height: 5px;
  margin: 0 auto 2px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.24);
}

.gta6-phone-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 2px 4px;
}

.gta6-phone-clock {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 26px;
  font-weight: 700;
  color: #ffffff;
  font-variant-numeric: tabular-nums;
}

.gta6-phone-district {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #feb47b;
}

.gta6-phone-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.gta6-phone-app {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 10px 4px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.06);
  color: #f4f5f7;
  cursor: pointer;
  transition: transform 0.12s ease, background 0.12s ease, border-color 0.12s ease;
}

.gta6-phone-app:hover {
  transform: translateY(-2px);
  background: rgba(255, 126, 95, 0.22);
  border-color: #ff7e5f;
}

.gta6-phone-icon {
  font-size: 18px;
  line-height: 1;
}

.gta6-phone-label {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-align: center;
}

.gta6-phone-status {
  min-height: 16px;
  font-size: 11px;
  text-align: center;
  color: #2dd4bf;
}

/* =========================================================
   OVERLAY BACKDROP, WHEELS & FULL-SCREEN ROCKSTAR PAUSE MENU
   ========================================================= */
.gta6-overlay {
  position: absolute;
  inset: 0;
  background: rgba(6, 8, 14, 0.72);
  backdrop-filter: blur(12px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  z-index: 1100;
}

.gta6-overlay.hidden {
  display: none;
  pointer-events: none;
}

.gta6-wheel-container {
  position: relative;
  width: 440px;
  height: 440px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(14, 16, 24, 0.92) 38%, rgba(10, 12, 18, 0.86) 100%);
  border: 1px solid rgba(255, 255, 255, 0.16);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.75);
}

.gta6-wheel-center {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 156px;
  height: 156px;
  border-radius: 50%;
  background: rgba(8, 10, 16, 0.95);
  border: 1px solid rgba(254, 180, 123, 0.45);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 14px;
}

.gta6-wheel-center-title {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: #feb47b;
  text-transform: uppercase;
}

.gta6-wheel-center-sub {
  margin-top: 4px;
  font-size: 11px;
  color: rgba(244, 245, 247, 0.78);
}

.gta6-wheel-slot {
  position: absolute;
  width: 116px;
  padding: 8px 9px;
  border-radius: 6px;
  transform: translate(-50%, -50%);
  background: rgba(16, 19, 28, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.14);
  text-align: center;
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease;
}

.gta6-wheel-slot:hover,
.gta6-wheel-slot.selected {
  border-color: #ff7e5f;
  background: rgba(255, 126, 95, 0.22);
}

.gta6-wheel-slot-name {
  font-size: 11px;
  font-weight: 700;
  color: #ffffff;
}

.gta6-wheel-slot-meta {
  font-size: 10px;
  color: #2dd4bf;
  margin-top: 2px;
}

/* Full-screen Rockstar Pause Menu */
.gta6-pause-shell {
  width: min(1140px, 94vw);
  height: min(740px, 88vh);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 8px;
}

.gta6-pause-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(6, 8, 13, 0.75);
}

.gta6-pause-brand {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 19px;
  font-weight: 800;
  letter-spacing: 0.15em;
  background: linear-gradient(135deg, #ff7e5f, #feb47b);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  padding-bottom: 11px;
  white-space: nowrap;
  flex-shrink: 0;
}

.gta6-pause-tabs {
  display: flex;
  align-items: stretch;
  justify-content: center;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.gta6-pause-tab {
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 8px 11px 11px;
  color: rgba(244, 245, 247, 0.62);
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: color 0.14s ease, border-color 0.14s ease;
}

.gta6-pause-tab:hover {
  color: #ffffff;
}

.gta6-pause-tab.active {
  color: #feb47b;
  border-bottom-color: #ff7e5f;
}

.gta6-pause-body {
  flex: 1;
  overflow-y: auto;
  padding: 20px 22px;
}

.gta6-btn {
  padding: 7px 14px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
  color: #f4f5f7;
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}

.gta6-btn:hover {
  background: rgba(255, 255, 255, 0.14);
  border-color: rgba(255, 255, 255, 0.34);
}

.gta6-btn.accent {
  border-color: #ff7e5f;
  background: linear-gradient(135deg, rgba(255, 126, 95, 0.28), rgba(254, 180, 123, 0.2));
  color: #ffffff;
}

.gta6-btn.accent:hover {
  background: linear-gradient(135deg, rgba(255, 126, 95, 0.46), rgba(254, 180, 123, 0.35));
}

.gta6-btn.teal {
  border-color: rgba(45, 212, 191, 0.55);
  background: rgba(45, 212, 191, 0.16);
  color: #ccfbf1;
}

.gta6-btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.gta6-map-layout {
  display: grid;
  grid-template-columns: 1fr 270px;
  gap: 16px;
  height: 100%;
  min-height: 460px;
}

.gta6-pause-map-canvas {
  width: 100%;
  height: 100%;
  min-height: 440px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #060a14;
  cursor: crosshair;
}

.gta6-card {
  padding: 14px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.gta6-card-title {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #feb47b;
}

.gta6-grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

.gta6-list-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
  font-size: 13px;
}

.gta6-stat-bar-track {
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
  margin-top: 4px;
}

.gta6-stat-bar-fill {
  height: 100%;
  background: linear-gradient(90deg, #ff7e5f, #feb47b);
}

.gta6-slider-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.04);
  font-size: 13px;
}

.gta6-slider-row input[type="range"] {
  accent-color: #ff7e5f;
  width: 150px;
}

.gta6-modal-standalone {
  width: min(860px, 92vw);
  max-height: 86vh;
  padding: 20px 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.gta6-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  padding-bottom: 10px;
}

.gta6-shop-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 12px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(74, 222, 128, 0.35);
}

.gta6-shop-cash {
  font-family: 'Oswald', 'Barlow Condensed', system-ui, sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: #4ade80;
}

.gta6-shop-status {
  font-size: 12px;
  color: #2dd4bf;
}
`;
