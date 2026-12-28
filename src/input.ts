import type { InputState } from './sim/types';

/** Each pointer has one owner for its entire gesture. Steering is a floating joystick. */
export class DrivingInput {
  readonly keys = new Set<string>();
  private steer = 0;
  private steeringPointer: number | null = null;
  private originX = 0;
  private held = { drift: new Set<number>(), nitro: new Set<number>() };
  private captures = new Map<number, HTMLElement>();

  constructor(canvas: HTMLCanvasElement, drift: HTMLButtonElement, nitro: HTMLButtonElement,
    private enabled: () => boolean, private unlock: () => void) {
    canvas.addEventListener('pointerdown', e => {
      if (!this.enabled() || this.steeringPointer !== null || e.button > 0) return;
      this.unlock();
      this.steeringPointer = e.pointerId;
      this.originX = e.clientX;
      this.capture(canvas, e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (e.pointerId !== this.steeringPointer) return;
      const radius = Math.max(45, Math.min(90, window.innerWidth * 0.16));
      this.steer = Math.max(-1, Math.min(1, (e.clientX - this.originX) / radius));
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.steeringPointer) return;
      this.steeringPointer = null;
      this.steer = 0;
      this.captures.delete(e.pointerId);
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(event, release);
    this.bindButton(drift, 'drift');
    this.bindButton(nitro, 'nitro');
  }

  private capture(element: HTMLElement, id: number): void {
    element.setPointerCapture(id);
    this.captures.set(id, element);
  }

  private bindButton(button: HTMLButtonElement, action: 'drift' | 'nitro'): void {
    button.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      if (!this.enabled()) return;
      this.unlock();
      this.held[action].add(e.pointerId);
      this.capture(button, e.pointerId);
      button.classList.add('pressed');
    });
    const release = (e: PointerEvent) => {
      this.held[action].delete(e.pointerId);
      this.captures.delete(e.pointerId);
      button.classList.toggle('pressed', this.held[action].size > 0);
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) button.addEventListener(event, release);
  }

  clear(): void {
    this.keys.clear();
    this.steer = 0;
    this.steeringPointer = null;
    this.held.drift.clear();
    this.held.nitro.clear();
    for (const [id, element] of this.captures) {
      element.classList.remove('pressed');
      if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    }
    this.captures.clear();
  }

  read(): InputState {
    const left = this.keys.has('ArrowLeft') || this.keys.has('KeyA');
    const right = this.keys.has('ArrowRight') || this.keys.has('KeyD');
    return {
      steer: left || right ? Number(right) - Number(left) : this.steer,
      drift: this.held.drift.size > 0 || ['ShiftLeft', 'ShiftRight', 'ArrowDown', 'KeyS'].some(key => this.keys.has(key)),
      nitro: this.held.nitro.size > 0 || ['Space', 'ArrowUp', 'KeyW'].some(key => this.keys.has(key)),
    };
  }
}
