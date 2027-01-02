/** 減衰つきのばね。target へ寄る。zeta が1未満なら、行き過ぎてから落ち着く */
export class Spring {
  value = 0;
  target = 0;
  private velocity = 0;

  constructor(
    public omega: number,
    private readonly zeta: number,
  ) {}

  /** 今の所から、おおよそ peak だけ跳ねさせる */
  punch(peak: number): void {
    const { omega, zeta } = this;
    const k = Math.sqrt(1 - zeta * zeta);
    this.velocity += peak * omega * Math.exp((zeta / k) * Math.acos(zeta));
  }

  update(dt: number): number {
    // 大きい刻みでは発散するので、4ms以下に刻む
    const n = Math.min(64, Math.ceil(dt / 0.004));
    const h = n > 0 ? dt / n : 0;
    for (let i = 0; i < n; i += 1) {
      const pull = this.omega * this.omega * (this.target - this.value);
      this.velocity += (pull - 2 * this.zeta * this.omega * this.velocity) * Math.min(h, 0.004);
      this.value += this.velocity * Math.min(h, 0.004);
    }
    return this.value;
  }

  reset(): void {
    this.value = this.velocity = this.target = 0;
  }
}
