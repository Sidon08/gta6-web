export interface SmartphoneHandlers {
  onQuickJobs(): void;
  onMechanic(): void;
  onFixer(): void;
  onArmor(): void;
  onCloudSave(): void;
  onPhotoMode(): void;
  onRadio(): void;
  onCycleWeather(): void;
  onMap(): void;
}

function formatClock(hour24: number): string {
  const norm = ((hour24 % 24) + 24) % 24;
  const hh = Math.floor(norm);
  const mm = Math.floor((norm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Interactive GTA VI Smartphone (P / ArrowUp):
 * Rounded dark-glass chassis with Leonida wallpaper, live in-game clock, district badge,
 * and 3x3 quick-service app grid.
 */
export class SmartphoneController {
  private readonly handlers: SmartphoneHandlers;
  private phoneEl: HTMLElement | null = null;
  private clockEl: HTMLElement | null = null;
  private districtEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;

  private visible = false;
  private currentHour = 17.4;
  private currentDistrict = 'VICE STRIP';
  private prevClockStr = '';
  private prevDistrictStr = '';

  public constructor(handlers: SmartphoneHandlers) {
    this.handlers = handlers;
  }

  public mount(rootEl: HTMLElement): void {
    if (this.phoneEl) return;

    const phone = document.createElement('div');
    phone.className = 'gta6-phone hidden';

    const notch = document.createElement('div');
    notch.className = 'gta6-phone-notch';

    const header = document.createElement('div');
    header.className = 'gta6-phone-header';
    this.clockEl = document.createElement('div');
    this.clockEl.className = 'gta6-phone-clock';
    this.clockEl.textContent = formatClock(this.currentHour);
    this.districtEl = document.createElement('div');
    this.districtEl.className = 'gta6-phone-district';
    this.districtEl.textContent = this.currentDistrict;
    header.appendChild(this.clockEl);
    header.appendChild(this.districtEl);

    const grid = document.createElement('div');
    grid.className = 'gta6-phone-grid';

    const apps: readonly {
      readonly icon: string;
      readonly label: string;
      readonly action: () => void;
    }[] = [
      { icon: '⚡', label: 'Quick Jobs', action: () => this.handlers.onQuickJobs() },
      { icon: '🔧', label: 'Mechanic', action: () => this.handlers.onMechanic() },
      { icon: '🕶️', label: 'Fixer ($500)', action: () => this.handlers.onFixer() },
      { icon: '🛡️', label: 'Armor ($300)', action: () => this.handlers.onArmor() },
      { icon: '☁️', label: 'Cloud Save', action: () => this.handlers.onCloudSave() },
      { icon: '📷', label: 'Photo Mode', action: () => this.handlers.onPhotoMode() },
      { icon: '📻', label: 'Radio', action: () => this.handlers.onRadio() },
      { icon: '🌦️', label: 'Weather', action: () => this.handlers.onCycleWeather() },
      { icon: '🗺️', label: 'Map', action: () => this.handlers.onMap() },
    ];

    for (const app of apps) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gta6-phone-app';

      const ic = document.createElement('span');
      ic.className = 'gta6-phone-icon';
      ic.textContent = app.icon;
      const lbl = document.createElement('span');
      lbl.className = 'gta6-phone-label';
      lbl.textContent = app.label;

      btn.appendChild(ic);
      btn.appendChild(lbl);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        app.action();
      });
      grid.appendChild(btn);
    }

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'gta6-phone-status';
    this.statusEl.textContent = 'Leonida OS • [P] Close';

    phone.appendChild(notch);
    phone.appendChild(header);
    phone.appendChild(grid);
    phone.appendChild(this.statusEl);
    rootEl.appendChild(phone);

    this.phoneEl = phone;
    if (this.visible) {
      this.phoneEl.classList.remove('hidden');
    }
  }

  public toggle(): void {
    if (this.visible) {
      this.close();
    } else {
      this.open();
    }
  }

  public open(): void {
    this.visible = true;
    this.phoneEl?.classList.remove('hidden');
  }

  public close(): void {
    this.visible = false;
    this.phoneEl?.classList.add('hidden');
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setClockAndDistrict(hour24: number, districtName: string): void {
    this.currentHour = hour24;
    this.currentDistrict = districtName;

    const clockStr = formatClock(hour24);
    if (this.clockEl && clockStr !== this.prevClockStr) {
      this.prevClockStr = clockStr;
      this.clockEl.textContent = clockStr;
    }

    const distUpper = districtName.toUpperCase();
    if (this.districtEl && distUpper !== this.prevDistrictStr) {
      this.prevDistrictStr = distUpper;
      this.districtEl.textContent = distUpper;
    }
  }

  public setStatusMessage(message: string): void {
    if (this.statusEl) {
      this.statusEl.textContent = message;
    }
  }
}
