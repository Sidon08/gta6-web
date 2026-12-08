export const VICE_UI_STYLES = `
#gta6-ui-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
  color: #f6f2ff;
  user-select: none;
  z-index: 1000;
  overflow: hidden;
}

#gta6-ui-root * {
  box-sizing: border-box;
}

.vice-panel {
  background: linear-gradient(145deg, rgba(14, 10, 32, 0.88), rgba(24, 10, 44, 0.82));
  border: 1px solid rgba(0, 240, 255, 0.35);
  box-shadow: 0 0 18px rgba(255, 46, 147, 0.18), inset 0 0 12px rgba(0, 240, 255, 0.08);
  backdrop-filter: blur(8px);
  border-radius: 10px;
}

/* Top-right Wanted, Cash, Weapon, Radio */
.vice-top-right {
  position: absolute;
  top: 18px;
  right: 22px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}

.vice-wanted-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(10, 8, 24, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.vice-wanted-row.hidden {
  opacity: 0;
  transform: translateY(-6px);
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.vice-star {
  font-size: 20px;
  line-height: 1;
  color: rgba(255, 255, 255, 0.18);
  text-shadow: none;
  transition: color 0.12s ease;
}

.vice-star.active {
  color: #ffe875;
  text-shadow: 0 0 10px rgba(255, 210, 60, 0.9);
}

.vice-wanted-row.pursuit .vice-star.active {
  animation: vice-siren-flash 0.55s infinite alternate;
}

.vice-wanted-row.searching .vice-star.active {
  animation: vice-search-pulse 1.1s infinite ease-in-out;
}

@keyframes vice-siren-flash {
  0% { color: #ff2e63; text-shadow: 0 0 12px #ff2e63; }
  100% { color: #00e5ff; text-shadow: 0 0 12px #00e5ff; }
}

@keyframes vice-search-pulse {
  0%, 100% { opacity: 1; color: #ffd166; }
  50% { opacity: 0.28; color: #ffffff; }
}

.vice-wanted-cooldown {
  width: 64px;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.15);
  overflow: hidden;
  margin-left: 4px;
}

.vice-wanted-cooldown-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, #00f0ff, #ff2e93);
}

.vice-protagonist-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
}

.vice-protagonist-badge {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  padding: 3px 8px;
  border-radius: 4px;
  background: linear-gradient(90deg, #ff2e93, #ff7a45);
  color: #fff;
}

.vice-cash {
  font-size: 20px;
  font-weight: 800;
  letter-spacing: 0.03em;
  color: #5dffb0;
  text-shadow: 0 0 10px rgba(93, 255, 176, 0.4);
}

.vice-weapon-hud {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 12px;
}

.vice-weapon-name {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #00f0ff;
}

.vice-weapon-ammo {
  font-size: 15px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: #ffffff;
}

.vice-radio-banner {
  padding: 6px 14px;
  border-left: 3px solid #ff2e93;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  transition: opacity 0.25s ease;
}

.vice-radio-banner.hidden {
  opacity: 0;
}

.vice-radio-station {
  font-size: 13px;
  font-weight: 800;
  color: #ff6ec7;
  letter-spacing: 0.06em;
}

.vice-radio-genre {
  font-size: 11px;
  color: rgba(240, 235, 255, 0.72);
}

/* Top-left Mission + Toasts */
.vice-top-left {
  position: absolute;
  top: 18px;
  left: 22px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 340px;
}

.vice-mission-box {
  padding: 10px 14px;
  border-left: 3px solid #ffb84d;
}

.vice-mission-box.hidden {
  display: none;
}

.vice-mission-title {
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #ffb84d;
}

.vice-mission-obj {
  margin-top: 3px;
  font-size: 13px;
  color: #f6f2ff;
}

.vice-toast-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vice-toast {
  padding: 10px 14px;
  border-left: 3px solid #00f0ff;
  animation: vice-toast-in 0.2s ease-out;
}

.vice-toast-title {
  font-size: 12px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #00f0ff;
}

.vice-toast-msg {
  font-size: 12px;
  color: rgba(246, 242, 255, 0.9);
  margin-top: 2px;
}

@keyframes vice-toast-in {
  from { opacity: 0; transform: translateX(-12px); }
  to { opacity: 1; transform: translateX(0); }
}

/* Bottom-left Minimap + Vital Bars */
.vice-bottom-left {
  position: absolute;
  bottom: 20px;
  left: 22px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 224px;
}

.vice-minimap-frame {
  width: 224px;
  height: 224px;
  padding: 2px;
  border-radius: 14px;
  border: 2px solid rgba(0, 240, 255, 0.65);
  box-shadow: 0 0 22px rgba(255, 46, 147, 0.35), inset 0 0 14px rgba(0, 0, 0, 0.7);
  background: #070b1a;
  position: relative;
  overflow: hidden;
}

.vice-minimap-canvas {
  width: 100%;
  height: 100%;
  display: block;
  border-radius: 11px;
}

.vice-vitals {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 5px;
  padding: 6px 8px;
}

.vice-bar-track {
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;
}

.vice-bar-fill {
  height: 100%;
  width: 100%;
  transition: width 0.08s linear;
}

.vice-bar-health { background: linear-gradient(90deg, #ff2e63, #5dffb0); }
.vice-bar-armor { background: linear-gradient(90deg, #0099ff, #00f0ff); }
.vice-bar-stamina { background: linear-gradient(90deg, #ff9f1c, #ffe66d); }

/* Bottom-right Speedometer */
.vice-bottom-right {
  position: absolute;
  bottom: 20px;
  right: 22px;
}

.vice-speedo {
  padding: 12px 16px;
  min-width: 184px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-right: 3px solid #ff2e93;
}

.vice-speedo.hidden {
  display: none;
}

.vice-speedo-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.vice-speed-val {
  font-size: 32px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: #ffffff;
  text-shadow: 0 0 14px rgba(0, 240, 255, 0.65);
}

.vice-speed-unit {
  font-size: 11px;
  font-weight: 700;
  color: #00f0ff;
  margin-left: 4px;
}

.vice-gear-badge {
  font-size: 16px;
  font-weight: 900;
  padding: 3px 9px;
  border-radius: 6px;
  background: rgba(255, 46, 147, 0.22);
  border: 1px solid #ff2e93;
  color: #ff9be0;
}

.vice-rpm-track {
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
}

.vice-rpm-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, #00f0ff 0%, #ffb84d 72%, #ff2e63 100%);
}

.vice-speedo-flags {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.09em;
  color: rgba(255, 255, 255, 0.55);
}

.vice-flag-drift.active {
  color: #ffb84d;
  text-shadow: 0 0 8px rgba(255, 184, 77, 0.85);
}

.vice-nitro-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.vice-nitro-label {
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.08em;
  color: #00f0ff;
}

.vice-nitro-track {
  flex: 1;
  height: 5px;
  border-radius: 999px;
  background: rgba(0, 240, 255, 0.14);
  overflow: hidden;
}

.vice-nitro-fill {
  height: 100%;
  width: 100%;
  background: linear-gradient(90deg, #0099ff, #00f0ff, #ffffff);
  box-shadow: 0 0 8px rgba(0, 240, 255, 0.7);
}

/* Bottom-center Interaction Prompt */
.vice-interaction-prompt {
  position: absolute;
  bottom: 42px;
  left: 50%;
  transform: translateX(-50%);
  padding: 9px 18px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.04em;
  border-color: rgba(255, 46, 147, 0.7);
}

.vice-interaction-prompt.hidden {
  display: none;
}

/* Crosshair & Hitmarker */
.vice-crosshair {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 8px;
  height: 8px;
  margin: -4px 0 0 -4px;
  border-radius: 50%;
  border: 1.5px solid rgba(255, 255, 255, 0.75);
  box-shadow: 0 0 6px rgba(0, 240, 255, 0.7);
}

.vice-hitmarker {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 22px;
  height: 22px;
  margin: -11px 0 0 -11px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.06s ease-out;
}

.vice-hitmarker.active {
  opacity: 1;
}

.vice-hitmarker::before,
.vice-hitmarker::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 18px;
  height: 2px;
  background: #ff2e63;
  box-shadow: 0 0 8px rgba(255, 46, 99, 0.9);
}

.vice-hitmarker::before {
  transform: translate(-50%, -50%) rotate(45deg);
}

.vice-hitmarker::after {
  transform: translate(-50%, -50%) rotate(-45deg);
}

/* Modal & Wheel Overlay Backdrop */
.vice-overlay {
  position: absolute;
  inset: 0;
  background: rgba(6, 4, 16, 0.66);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
}

.vice-overlay.hidden {
  display: none;
  pointer-events: none;
}

/* Radial Wheel */
.vice-wheel-container {
  position: relative;
  width: 440px;
  height: 440px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(18, 12, 42, 0.94) 36%, rgba(10, 8, 28, 0.85) 100%);
  border: 2px solid rgba(0, 240, 255, 0.5);
  box-shadow: 0 0 42px rgba(255, 46, 147, 0.3);
}

.vice-wheel-center {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 150px;
  height: 150px;
  border-radius: 50%;
  background: rgba(8, 6, 20, 0.95);
  border: 1px solid rgba(255, 46, 147, 0.6);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 12px;
}

.vice-wheel-center-title {
  font-size: 13px;
  font-weight: 800;
  color: #00f0ff;
  text-transform: uppercase;
}

.vice-wheel-center-sub {
  margin-top: 4px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.72);
}

.vice-wheel-slot {
  position: absolute;
  width: 112px;
  padding: 7px 8px;
  border-radius: 8px;
  transform: translate(-50%, -50%);
  background: rgba(20, 14, 46, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.16);
  text-align: center;
  cursor: pointer;
  transition: transform 0.1s ease, border-color 0.1s ease, background 0.1s ease;
}

.vice-wheel-slot:hover,
.vice-wheel-slot.selected {
  border-color: #ff2e93;
  background: rgba(255, 46, 147, 0.25);
  box-shadow: 0 0 14px rgba(255, 46, 147, 0.45);
}

.vice-wheel-slot-name {
  font-size: 11px;
  font-weight: 800;
  color: #fff;
}

.vice-wheel-slot-meta {
  font-size: 10px;
  color: #00f0ff;
  margin-top: 2px;
}

/* Modal Windows (Pause Map, Trunk Stash, Settings) */
.vice-modal {
  width: min(920px, 92vw);
  max-height: 88vh;
  padding: 20px 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  pointer-events: auto;
}

.vice-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid rgba(0, 240, 255, 0.22);
  padding-bottom: 10px;
}

.vice-modal-title {
  font-size: 18px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  background: linear-gradient(90deg, #ff2e93, #00f0ff);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.vice-btn {
  padding: 7px 14px;
  border-radius: 6px;
  border: 1px solid rgba(0, 240, 255, 0.45);
  background: rgba(0, 240, 255, 0.12);
  color: #e8fdff;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  cursor: pointer;
}

.vice-btn:hover {
  background: rgba(0, 240, 255, 0.26);
}

.vice-btn.pink {
  border-color: rgba(255, 46, 147, 0.65);
  background: rgba(255, 46, 147, 0.2);
}

.vice-btn.pink:hover {
  background: rgba(255, 46, 147, 0.36);
}

.vice-btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.vice-pause-map-canvas {
  width: 100%;
  height: 460px;
  border-radius: 8px;
  border: 1px solid rgba(0, 240, 255, 0.35);
  background: #060a18;
  cursor: crosshair;
}

.vice-columns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  overflow-y: auto;
}

.vice-list-card {
  padding: 12px;
  border-radius: 8px;
  background: rgba(8, 6, 20, 0.6);
  border: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vice-list-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.04);
  font-size: 13px;
}

.vice-settings-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

.vice-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  font-size: 13px;
}

/* Telemetry Overlay (F3) */
.vice-telemetry {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 12px;
  font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
  font-size: 11px;
  line-height: 1.38;
  max-width: 500px;
  min-width: 0;
  border-color: rgba(93, 255, 176, 0.5);
}

.vice-shop-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-radius: 8px;
  background: rgba(8, 6, 20, 0.65);
  border: 1px solid rgba(93, 255, 176, 0.35);
}

.vice-shop-cash {
  font-size: 16px;
  font-weight: 900;
  color: #5dffb0;
}

.vice-shop-status {
  font-size: 12px;
  color: #00f0ff;
}

.vice-telemetry.hidden {
  display: none;
}

.vice-tel-ok { color: #5dffb0; }
.vice-tel-warn { color: #ffb84d; }
.vice-tel-bad { color: #ff2e63; }

.vice-settings-section-label {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #00f0ff;
  margin-top: 2px;
}

/* Controls Guide (H) */
.vice-controls-help {
  position: absolute;
  top: 50%;
  right: 22px;
  transform: translateY(-50%);
  width: 310px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-color: rgba(255, 46, 147, 0.55);
}

.vice-controls-help.hidden {
  display: none;
}

.vice-controls-title {
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #ff6ec7;
  border-bottom: 1px solid rgba(0, 240, 255, 0.25);
  padding-bottom: 6px;
}

.vice-controls-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
}

.vice-controls-item {
  display: flex;
  justify-content: space-between;
  gap: 10px;
}

.vice-controls-key {
  font-weight: 800;
  color: #00f0ff;
  white-space: nowrap;
}

.vice-controls-desc {
  color: rgba(246, 242, 255, 0.85);
  text-align: right;
}

/* Cinematic Center Banner (MISSION PASSED / WASTED / VICE CITY COMPLETE) */
.vice-banner {
  position: absolute;
  top: 26%;
  left: 50%;
  transform: translate(-50%, -50%);
  min-width: 380px;
  max-width: 720px;
  padding: 20px 36px;
  text-align: center;
  border-radius: 12px;
  background: linear-gradient(145deg, rgba(10, 6, 24, 0.92), rgba(26, 10, 44, 0.9));
  border: 2px solid #ffb84d;
  box-shadow: 0 0 42px rgba(255, 184, 77, 0.42);
  animation: vice-banner-in 0.28s ease-out;
}

.vice-banner.hidden {
  display: none;
}

.vice-banner.accent-gold {
  border-color: #ffb84d;
  box-shadow: 0 0 42px rgba(255, 184, 77, 0.45);
}

.vice-banner.accent-pink {
  border-color: #ff2e93;
  box-shadow: 0 0 42px rgba(255, 46, 147, 0.5);
}

.vice-banner.accent-red {
  border-color: #ff2e63;
  box-shadow: 0 0 46px rgba(255, 46, 99, 0.55);
}

.vice-banner.accent-cyan {
  border-color: #00f0ff;
  box-shadow: 0 0 42px rgba(0, 240, 255, 0.45);
}

.vice-banner-title {
  font-size: 34px;
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #ffffff;
  text-shadow: 0 0 18px rgba(255, 255, 255, 0.45);
}

.vice-banner.accent-gold .vice-banner-title { color: #ffd166; text-shadow: 0 0 18px rgba(255, 209, 102, 0.7); }
.vice-banner.accent-pink .vice-banner-title { color: #ff6ec7; text-shadow: 0 0 18px rgba(255, 46, 147, 0.75); }
.vice-banner.accent-red .vice-banner-title { color: #ff2e63; text-shadow: 0 0 18px rgba(255, 46, 99, 0.8); }
.vice-banner.accent-cyan .vice-banner-title { color: #00f0ff; text-shadow: 0 0 18px rgba(0, 240, 255, 0.75); }

.vice-banner-sub {
  margin-top: 6px;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.05em;
  color: rgba(246, 242, 255, 0.9);
}

@keyframes vice-banner-in {
  from { opacity: 0; transform: translate(-50%, -56%) scale(0.94); }
  to { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}
`;
