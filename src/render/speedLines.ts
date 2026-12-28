interface SpeedLine {
  angle: number;
  dist: number;
  speed: number;
  length: number;
  width: number;
}

export class SpeedLineOverlay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private lines: SpeedLine[] = [];
  private width = 1;
  private height = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D context for speed lines overlay');
    }
    this.ctx = ctx;

    for (let i = 0; i < 42; i++) {
      this.lines.push({
        angle: (i / 42) * Math.PI * 2 + (i % 3) * 0.04,
        dist: 0.25 + ((i * 37) % 100) / 140,
        speed: 1.4 + ((i * 19) % 10) * 0.14,
        length: 0.12 + ((i * 13) % 10) * 0.018,
        width: 1.2 + (i % 3) * 0.8,
      });
    }
  }

  public resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public render(
    dt: number,
    speedKmh: number,
    nitroActive: boolean,
    flashColor: string | null,
    flashAlpha: number
  ): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Radial speed lines fade in above 240 km/h and surge during Nitro
    const intensity = nitroActive
      ? 0.85
      : Math.max(0, Math.min(0.45, (speedKmh - 235) / 180));

    if (intensity > 0.02) {
      const cx = this.width * 0.5;
      const cy = this.height * 0.44;
      const maxR = Math.hypot(cx, cy) * 1.15;

      ctx.save();
      ctx.lineCap = 'round';
      for (const l of this.lines) {
        l.dist += dt * l.speed * (nitroActive ? 2.4 : 1.15);
        if (l.dist > 1.05) {
          l.dist = 0.24 + (l.dist % 0.25);
        }
        const r0 = l.dist * maxR;
        const r1 = (l.dist + l.length * (nitroActive ? 1.55 : 0.9)) * maxR;
        const cos = Math.cos(l.angle);
        const sin = Math.sin(l.angle);

        ctx.strokeStyle = nitroActive
          ? `rgba(255, 218, 102, ${(intensity * 0.58).toFixed(3)})`
          : `rgba(0, 240, 255, ${(intensity * 0.45).toFixed(3)})`;
        ctx.lineWidth = nitroActive ? l.width * 1.35 : l.width;
        ctx.beginPath();
        ctx.moveTo(cx + cos * r0, cy + sin * r0);
        ctx.lineTo(cx + cos * r1, cy + sin * r1);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Brief edge flash / impact vignette on Near-Miss, Smash, Shield Break
    if (flashColor && flashAlpha > 0.01) {
      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      const outer = Math.hypot(cx, cy);
      const grad = ctx.createRadialGradient(cx, cy, outer * 0.35, cx, cy, outer);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, flashColor);
      ctx.save();
      ctx.globalAlpha = Math.min(0.6, flashAlpha);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.restore();
    }
  }
}
