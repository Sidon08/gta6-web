import type { PauseTabId } from './types.js';

export interface TitleScreenHandlers {
  onPlayFreeRoam(): void;
  onContinueSave(): void;
  onOpenPauseTab(tab: PauseTabId): void;
}

/**
 * Cinematic Live-World Rockstar GTA VI Title Screen:
 * Transparent center/right viewport showcasing the orbiting Ocean Drive / Ocean Beach
 * 3D world behind an editorial left-aligned Leonida lockup and frameless menu.
 */
export class TitleScreenController {
  private readonly handlers: TitleScreenHandlers;
  private container: HTMLElement | null = null;
  private continueBtn: HTMLButtonElement | null = null;
  private visible = false;
  private hasSave = true;

  public constructor(handlers: TitleScreenHandlers) {
    this.handlers = handlers;
  }

  public mount(rootEl: HTMLElement): void {
    if (this.container) return;

    const screen = document.createElement('div');
    screen.className = 'gta6-title-screen hidden';

    // Top-left brand lockup
    const brand = document.createElement('div');
    brand.className = 'gta6-title-brand';

    const eyebrow = document.createElement('div');
    eyebrow.className = 'gta6-title-eyebrow';
    eyebrow.textContent = 'GRAND THEFT AUTO';

    const lockup = document.createElement('div');
    lockup.className = 'gta6-title-lockup';

    const vi = document.createElement('div');
    vi.className = 'gta6-title-vi';
    vi.textContent = 'VI';

    const meta = document.createElement('div');
    meta.className = 'gta6-title-meta';
    const sub = document.createElement('div');
    sub.className = 'gta6-title-sub';
    sub.textContent = 'VICE CITY • LEONIDA';
    const tagline = document.createElement('div');
    tagline.className = 'gta6-title-tagline';
    tagline.textContent = 'OCEAN BEACH VERTICAL SLICE';
    meta.appendChild(sub);
    meta.appendChild(tagline);

    lockup.appendChild(vi);
    lockup.appendChild(meta);
    brand.appendChild(eyebrow);
    brand.appendChild(lockup);

    // Frameless left-aligned Rockstar menu
    const nav = document.createElement('div');
    nav.className = 'gta6-title-nav';

    const addItem = (
      label: string,
      primary: boolean,
      onClick: () => void
    ): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = primary ? 'gta6-title-item primary' : 'gta6-title-item';
      btn.textContent = label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      nav.appendChild(btn);
      return btn;
    };

    addItem('PLAY FREE ROAM', true, () => this.handlers.onPlayFreeRoam());
    this.continueBtn = addItem('CONTINUE (SAVE)', false, () => this.handlers.onContinueSave());
    this.continueBtn.disabled = !this.hasSave;
    addItem('CONTRACTS & RACES', false, () => this.handlers.onOpenPauseTab('contracts'));
    addItem('CHARACTERS (LUCIA / JASON)', false, () => this.handlers.onOpenPauseTab('stats'));
    addItem('SETTINGS', false, () => this.handlers.onOpenPauseTab('graphics'));
    addItem('CONTROLS', false, () => this.handlers.onOpenPauseTab('controls'));

    // Footer status
    const footer = document.createElement('div');
    footer.className = 'gta6-title-footer';
    const pill = document.createElement('span');
    pill.className = 'gta6-title-pill';
    pill.textContent = 'LIVE ENGINE • WEBGPU / RAPIER3D';
    const hint = document.createElement('span');
    hint.textContent = 'CLICK PLAY TO ENTER LEONIDA • ESC PAUSE • P SMARTPHONE';
    footer.appendChild(pill);
    footer.appendChild(hint);

    screen.appendChild(brand);
    screen.appendChild(nav);
    screen.appendChild(footer);
    rootEl.appendChild(screen);

    this.container = screen;
    if (this.visible) {
      this.container.classList.remove('hidden');
    }
  }

  public show(): void {
    this.visible = true;
    this.container?.classList.remove('hidden');
  }

  public hide(): void {
    this.visible = false;
    this.container?.classList.add('hidden');
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setHasSave(hasSave: boolean): void {
    this.hasSave = hasSave;
    if (this.continueBtn) {
      this.continueBtn.disabled = !hasSave;
    }
  }
}
