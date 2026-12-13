/** تنبيه صوتي قصير (3 نغمات) عند انتهاء الوقت المحدد. */
export function beep(): void {
  try {
    const ctx = new AudioContext();
    [0, 0.25, 0.5].forEach((t) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.15;
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + 0.15);
    });
  } catch {
    // المتصفح قد يمنع الصوت قبل أول تفاعل
  }
}
